"use strict";
/**
 * Self-Drive Rental R3 - Onboarding + Compliance engine.
 *
 * THREE jobs, one truth:
 *   1. Onboarding gate - a vehicle is `listed` only when nine real checks pass.
 *      The steps are computed live from the masters, never a stored checkbox,
 *      so the gate cannot lie.
 *   2. Document policy - a typed register (rental_compliance_docs) with the
 *      90/30/15/7 expiry sweep that raises control-tower alerts.
 *   3. Verification + incidents - the police/background workflow and the
 *      accident/theft/breakdown log.
 */
const { Op } = require("sequelize");
const { models } = require("../db");
const ops = require("./rental-ops");
const gps = require("./rental-gps");

const DOC_THRESHOLDS = [90, 30, 15, 7]; // day buckets for the expiry policy

// Required compliance documents per subject. expiry:true = an expiry date is
// mandatory and the doc is invalid once past it.
const REQUIRED_DOCS = {
  vehicle: [
    { type: "rc", label: "Registration Certificate", expiry: false },
    { type: "insurance", label: "Insurance policy", expiry: true },
    { type: "permit", label: "Self-drive permit", expiry: true },
    { type: "fitness", label: "Fitness certificate", expiry: true },
    { type: "puc", label: "PUC certificate", expiry: true },
  ],
  owner: [
    { type: "agreement", label: "Owner agreement", expiry: false },
    { type: "pan", label: "PAN card", expiry: false },
    { type: "cheque", label: "Cancelled cheque", expiry: false },
  ],
  customer: [
    { type: "dl", label: "Driving licence", expiry: true },
    { type: "police", label: "Police verification", expiry: false },
  ],
};

// Mandatory stamped photos to onboard a vehicle. Stored as `documents` rows
// (owner_type rental_photo), captured with a time + geo stamp on the device.
const REQUIRED_PHOTOS = ["front", "back", "left", "right", "interior", "odometer"];

/** valid | expiring | expired | none, with the crossed threshold bucket. */
function expiryState(expiresOn) {
  if (!expiresOn) return { state: "none", days: null, bucket: null };
  const end = new Date(`${String(expiresOn).slice(0, 10)}T23:59:59+05:30`);
  if (Number.isNaN(end.getTime())) return { state: "none", days: null, bucket: null };
  const days = Math.ceil((end - Date.now()) / 86400000);
  if (days < 0) return { state: "expired", days, bucket: null };
  const bucket = DOC_THRESHOLDS.filter((t) => days <= t).sort((a, b) => a - b)[0] || null;
  return { state: days <= DOC_THRESHOLDS[0] ? "expiring" : "valid", days, bucket };
}

// ---------------------------------------------------------------- documents
async function docsForSubject({ tenantId, subjectType, subjectId }) {
  const req = REQUIRED_DOCS[subjectType] || [];
  const rows = await models.rental_compliance_docs.findAll({ where: { tenant_id: tenantId, subject_type: subjectType, subject_id: subjectId } });
  const byType = Object.fromEntries(rows.map((r) => [r.doc_type, r]));
  return req.map((spec) => {
    const row = byType[spec.type];
    const exp = row ? expiryState(row.expires_on) : { state: "none", days: null, bucket: null };
    const present = !!row;
    const verified = present && row.status === "verified";
    const expired = exp.state === "expired";
    const ok = present && verified && (!spec.expiry || (!!row.expires_on && !expired));
    return {
      doc_type: spec.type, label: spec.label, expiry_required: spec.expiry,
      present, verified, status: row ? row.status : "missing",
      doc_no: row ? row.doc_no : null, expires_on: row ? row.expires_on : null,
      expiry_state: exp.state, days_left: exp.days, ok, id: row ? row.id : null,
    };
  });
}

async function upsertComplianceDoc({ tenantId, subjectType, subjectId, docType, fields = {}, actor }) {
  if (!REQUIRED_DOCS[subjectType]) throw new ops.OpError(400, "BAD_SUBJECT", "subject_type must be vehicle, owner or customer");
  const where = { tenant_id: tenantId, subject_type: subjectType, subject_id: subjectId, doc_type: docType };
  let row = await models.rental_compliance_docs.findOne({ where });
  const data = {
    doc_no: fields.doc_no ?? (row ? row.doc_no : null), issued_on: fields.issued_on ?? (row ? row.issued_on : null),
    expires_on: fields.expires_on ?? (row ? row.expires_on : null), doc_id: fields.doc_id ?? (row ? row.doc_id : null),
    notes: fields.notes ?? (row ? row.notes : null),
    status: fields.status ?? (row ? row.status : "pending"),
  };
  if (row) { Object.assign(row, data); row.updated_at = new Date(); await row.save(); }
  else row = await models.rental_compliance_docs.create({ ...where, ...data });
  await ops.audit(tenantId, actor, "rental_compliance_doc", row.id, "upsert", null, row.toJSON());
  return row;
}

async function verifyComplianceDoc({ tenantId, id, verified, reason, actor }) {
  const row = await models.rental_compliance_docs.findOne({ where: { tenant_id: tenantId, id } });
  if (!row) throw new ops.OpError(404, "NOT_FOUND", "compliance document not found");
  row.status = verified ? "verified" : "rejected"; row.verified_by = actor?.id != null ? String(actor.id) : null; row.verified_at = new Date();
  if (!verified && reason) row.notes = reason;
  await row.save();
  await ops.audit(tenantId, actor, "rental_compliance_doc", row.id, verified ? "verify" : "reject", null, row.toJSON());
  return row;
}

// ---------------------------------------------------------------- onboarding
/** The nine gated steps, computed live. Returns {steps, ready, done, total}. */
async function computeOnboarding({ tenantId, vehicleId }) {
  const [veh, cfg, own, docs, photos, device, vers] = await Promise.all([
    models.fleet_vehicles.findOne({ where: { tenant_id: tenantId, id: vehicleId } }),
    models.rental_vehicle_config.findOne({ where: { tenant_id: tenantId, vehicle_id: vehicleId } }),
    models.rental_vehicle_ownership.findOne({ where: { tenant_id: tenantId, vehicle_id: vehicleId, active: 1 } }),
    docsForSubject({ tenantId, subjectType: "vehicle", subjectId: vehicleId }),
    models.documents.count({ where: { tenant_id: tenantId, owner_type: "rental_photo", owner_id: vehicleId } }),
    models.rental_gps_devices.findOne({ where: { tenant_id: tenantId, vehicle_id: vehicleId, active: 1 } }),
    models.rental_verifications.findAll({ where: { tenant_id: tenantId, subject_type: "vehicle", subject_id: vehicleId } }),
  ]);
  let plan = null, location = null;
  if (cfg) {
    if (cfg.branch_id != null) location = await models.rental_locations.findOne({ where: { tenant_id: tenantId, id: cfg.branch_id } });
    plan = await ops.pickRatePlan({ tenantId, vehicleId, vehicleClass: veh ? veh.vehicle_class : null, locationId: cfg.branch_id || null });
  }
  const ownVers = own ? await models.rental_verifications.findAll({ where: { tenant_id: tenantId, subject_type: "owner", subject_id: own.owner_id } }) : [];
  // A company-owned car needs no owner record. A partner car belongs to a
  // Vendor Master row (fleet_vehicles.ownership = "vendor", vendor_id) that is
  // an APPROVED member of the rental partner network.
  const companyOwned = !!veh && (!veh.ownership || ["owned", "own", "in_house"].includes(veh.ownership)) && !veh.vendor_id;
  let partner = null, partnerRow = null;
  if (veh && veh.ownership === "vendor" && veh.vendor_id) {
    partner = await models.vendors.findOne({ where: { tenant_id: tenantId, id: veh.vendor_id } });
    partnerRow = await models.rental_partners.findOne({ where: { tenant_id: tenantId, vendor_id: veh.vendor_id } });
  }
  const partnerOk = !!partner && !!partnerRow && partnerRow.status === "approved";
  const cleared = [...vers, ...ownVers].some((v) => ["police", "background"].includes(v.kind) && v.status === "cleared");
  const docsOk = docs.every((d) => d.ok);
  const missingDocs = docs.filter((d) => !d.ok).map((d) => d.label);

  const steps = [
    { key: "basics", label: "Vehicle basics", done: !!(veh && veh.registration_number && veh.vehicle_class), detail: veh ? `${veh.registration_number || "no reg"} - ${veh.vehicle_class || "no class"}` : "vehicle not found" },
    { key: "config", label: "Rental setup", done: !!cfg, detail: cfg ? `fuel ${cfg.fuel_policy}, deposit ${cfg.deposit_default || "-"}` : "not configured for rental" },
    { key: "owner", label: "Owner / partner", done: !!own || companyOwned || partnerOk, detail: own ? `${own.payout_type} payout` : partner ? `partner ${partner.name}${partnerOk ? "" : " (not approved in the partner network yet)"}` : companyOwned ? "company owned fleet" : "no active ownership record" },
    { key: "location", label: "Home location", done: !!location, detail: location ? location.name : "no yard/hub assigned (R1)" },
    { key: "documents", label: "Compliance documents", done: docsOk, detail: docsOk ? "all verified and current" : `pending: ${missingDocs.join(", ")}` },
    { key: "photos", label: "Stamped photo set", done: photos >= REQUIRED_PHOTOS.length, detail: `${photos}/${REQUIRED_PHOTOS.length} photos` },
    { key: "pricing", label: "Rate plan", done: !!plan, detail: plan ? `${plan.name} (${plan.daily_rate}/day)` : "no resolvable rate plan (R1)" },
    { key: "gps", label: "GPS device", done: !!device, detail: device ? `${device.provider}:${device.device_uid}` : "no tracker assigned (R2)" },
    { key: "verification", label: "Police / background", done: cleared, detail: cleared ? "cleared" : "no cleared verification" },
  ];
  const done = steps.filter((s) => s.done).length;
  return { vehicle_id: vehicleId, steps, done, total: steps.length, ready: done === steps.length };
}

async function getOrCreateOnboarding({ tenantId, vehicleId }) {
  let row = await models.rental_onboarding.findOne({ where: { tenant_id: tenantId, vehicle_id: vehicleId } });
  if (!row) row = await models.rental_onboarding.create({ tenant_id: tenantId, vehicle_id: vehicleId, status: "draft" });
  return row;
}

async function submitOnboarding({ tenantId, vehicleId, actor }) {
  const row = await getOrCreateOnboarding({ tenantId, vehicleId });
  const chk = await computeOnboarding({ tenantId, vehicleId });
  row.status = chk.ready ? "ready_for_review" : "in_progress";
  row.submitted_at = new Date(); row.submitted_by = actor?.id != null ? String(actor.id) : null; row.updated_at = new Date();
  await row.save();
  return { onboarding: row, check: chk };
}

/** THE gate. Lists a vehicle only when all nine steps pass. */
async function listVehicle({ tenantId, vehicleId, actor }) {
  const chk = await computeOnboarding({ tenantId, vehicleId });
  if (!chk.ready) {
    const pending = chk.steps.filter((s) => !s.done).map((s) => s.label);
    throw new ops.OpError(409, "NOT_READY", `Cannot list: ${pending.join(", ")}`);
  }
  const cfg = await models.rental_vehicle_config.findOne({ where: { tenant_id: tenantId, vehicle_id: vehicleId } });
  cfg.listed = 1; cfg.updated_at = new Date(); await cfg.save();
  const row = await getOrCreateOnboarding({ tenantId, vehicleId });
  row.status = "listed"; row.approved_at = new Date(); row.approved_by = actor?.id != null ? String(actor.id) : null; await row.save();
  await ops.audit(tenantId, actor, "rental_onboarding", row.id, "list", null, { vehicle_id: vehicleId });
  const vv = await models.fleet_vehicles.findOne({ where: { tenant_id: tenantId, id: vehicleId }, attributes: ["registration_number", "brand_model"] });
  const home = cfg.branch_id != null ? await models.rental_locations.findOne({ where: { tenant_id: tenantId, id: cfg.branch_id }, attributes: ["name"] }) : null;
  await ops.fire(tenantId, "rental.vehicle_listed", { vars: { vehicle_number: vv ? vv.registration_number : "", vehicle_model: vv ? vv.brand_model || "" : "", home_location: home ? home.name : "" } });
  return { onboarding: row, check: chk };
}

async function decideOnboarding({ tenantId, vehicleId, approve, reason, actor }) {
  const row = await getOrCreateOnboarding({ tenantId, vehicleId });
  if (approve) { row.status = "approved"; row.approved_at = new Date(); row.approved_by = actor?.id != null ? String(actor.id) : null; }
  else { row.status = "rejected"; row.rejected_reason = reason || null; }
  row.updated_at = new Date(); await row.save();
  await ops.audit(tenantId, actor, "rental_onboarding", row.id, approve ? "approve" : "reject", null, row.toJSON());
  return row;
}

// ---------------------------------------------------------------- verifications
async function createVerification({ tenantId, subjectType, subjectId, kind, refNo, provider, notes, actor }) {
  if (!["customer", "owner", "vehicle"].includes(subjectType)) throw new ops.OpError(400, "BAD_SUBJECT", "subject_type must be customer, owner or vehicle");
  const row = await models.rental_verifications.create({
    tenant_id: tenantId, subject_type: subjectType, subject_id: subjectId, kind: kind || "police",
    status: "submitted", ref_no: refNo || null, provider: provider || null, notes: notes || null,
    requested_at: new Date(), requested_by: actor?.id != null ? String(actor.id) : null,
  });
  await ops.audit(tenantId, actor, "rental_verification", row.id, "create", null, row.toJSON());
  return row;
}

async function updateVerification({ tenantId, id, status, notes, actor }) {
  const ALLOWED = ["pending", "submitted", "in_review", "cleared", "rejected"];
  const row = await models.rental_verifications.findOne({ where: { tenant_id: tenantId, id } });
  if (!row) throw new ops.OpError(404, "NOT_FOUND", "verification not found");
  if (status) { if (!ALLOWED.includes(status)) throw new ops.OpError(400, "BAD_STATUS", "invalid status"); row.status = status; }
  if (notes !== undefined) row.notes = notes;
  if (status === "cleared" || status === "rejected") { row.verified_by = actor?.id != null ? String(actor.id) : null; row.verified_at = new Date(); }
  row.updated_at = new Date(); await row.save();
  await ops.audit(tenantId, actor, "rental_verification", row.id, "status", null, { status: row.status });
  return row;
}

/** Whether a customer's police/DL verification is clear (for the handover gate). */
async function customerVerified({ tenantId, customerRef }) {
  const vers = await models.rental_verifications.findAll({ where: { tenant_id: tenantId, subject_type: "customer", subject_id: customerRef } });
  const police = vers.find((v) => v.kind === "police");
  return { police_cleared: !!(police && police.status === "cleared"), has_any: vers.length > 0, verifications: vers };
}

// ---------------------------------------------------------------- incidents
async function createIncident({ tenantId, fields = {}, actor }) {
  if (!fields.title) throw new ops.OpError(400, "BAD_REQUEST", "title is required");
  const row = await models.rental_incidents.create({
    tenant_id: tenantId, booking_id: fields.booking_id || null, vehicle_id: fields.vehicle_id || null, customer_ref: fields.customer_ref || null,
    type: fields.type || "other", severity: fields.severity || "moderate", title: fields.title, description: fields.description || null,
    location: fields.location || null, lat: fields.lat ?? null, lng: fields.lng ?? null, occurred_at: fields.occurred_at || new Date(),
    reported_by: actor?.id != null ? String(actor.id) : null, status: "open",
  });
  await ops.audit(tenantId, actor, "rental_incident", row.id, "create", null, row.toJSON());
  // QA-2026-11: pass the template variables, not loose fields (they were dropped).
  const veh = row.vehicle_id ? await models.fleet_vehicles.findByPk(row.vehicle_id, { attributes: ["registration_number"] }).catch(() => null) : null;
  await ops.fire(tenantId, "rental.incident_logged", {
    entity: { type: "rental_incident", id: row.id },
    vars: { incident_type: row.type, severity: row.severity, vehicle_number: veh?.registration_number || "", detail: row.title + (row.description ? ": " + row.description : "") },
  });
  return row;
}

async function updateIncident({ tenantId, id, fields = {}, actor }) {
  const row = await models.rental_incidents.findOne({ where: { tenant_id: tenantId, id } });
  if (!row) throw new ops.OpError(404, "NOT_FOUND", "incident not found");
  for (const f of ["type", "severity", "title", "description", "location", "status", "resolution", "cost"]) if (fields[f] !== undefined) row[f] = fields[f];
  row.updated_at = new Date(); await row.save();
  await ops.audit(tenantId, actor, "rental_incident", row.id, "update", null, row.toJSON());
  return row;
}

// ---------------------------------------------------------------- damage body map
/** Conditions (with body-map coordinates) for a booking, grouped by inspection kind. */
async function bookingDamageMap({ tenantId, bookingId }) {
  const inspections = await models.rental_inspections.findAll({ where: { tenant_id: tenantId, booking_id: bookingId }, order: [["id", "ASC"]] });
  const kindByInsp = Object.fromEntries(inspections.map((i) => [i.id, i.kind]));
  const conds = await models.rental_vehicle_conditions.findAll({ where: { tenant_id: tenantId, booking_id: bookingId }, order: [["id", "ASC"]] });
  const points = conds.map((c) => ({
    id: c.id, inspection_id: c.inspection_id, inspection_kind: kindByInsp[c.inspection_id] || null,
    part: c.part, damage_type: c.damage_type, severity: c.severity, description: c.description,
    est_cost: c.est_cost != null ? Number(c.est_cost) : null, is_existing: !!c.is_existing, is_new: !!c.is_new,
    pos_x: c.pos_x != null ? Number(c.pos_x) : null, pos_y: c.pos_y != null ? Number(c.pos_y) : null, photo_doc_id: c.photo_doc_id,
  }));
  return { booking_id: bookingId, inspections: inspections.map((i) => ({ id: i.id, kind: i.kind, odo_km: i.odo_km, signed_at: i.signed_at })), points };
}

async function addCondition({ tenantId, inspectionId, fields = {}, actor }) {
  const insp = await models.rental_inspections.findOne({ where: { tenant_id: tenantId, id: inspectionId } });
  if (!insp) throw new ops.OpError(404, "NOT_FOUND", "inspection not found");
  if (!fields.part) throw new ops.OpError(400, "BAD_REQUEST", "part is required");
  const row = await models.rental_vehicle_conditions.create({
    tenant_id: tenantId, inspection_id: inspectionId, booking_id: insp.booking_id,
    part: fields.part, damage_type: fields.damage_type || null, severity: fields.severity || null, description: fields.description || null,
    est_cost: fields.est_cost ?? null, is_existing: fields.is_existing ? 1 : 0, is_new: fields.is_new ? 1 : 0,
    pos_x: fields.pos_x ?? null, pos_y: fields.pos_y ?? null, photo_doc_id: fields.photo_doc_id || null,
  });
  await ops.audit(tenantId, actor, "rental_condition", row.id, "create", null, row.toJSON());
  return row;
}

// ---------------------------------------------------------------- expiry sweep
/** 90/30/15/7 policy: raise a control-tower alert as each threshold is crossed. */
async function sweepDocExpiry({ tenantId }) {
  const rows = await models.rental_compliance_docs.findAll({ where: { tenant_id: tenantId, expires_on: { [Op.ne]: null } } });
  let raised = 0, expiredMarked = 0;
  for (const d of rows) {
    const exp = expiryState(d.expires_on);
    if (exp.state === "expired") {
      if (d.status !== "expired") { d.status = "expired"; await d.save(); expiredMarked++; }
      const vehicleId = d.subject_type === "vehicle" ? d.subject_id : null;
      const a = await gps.raiseAlert({ tenantId, vehicleId, kind: "doc_expired", severity: "high", detail: `${d.subject_type} ${d.doc_type} expired ${Math.abs(exp.days)}d ago` });
      if (a) raised++;
    } else if (exp.state === "expiring") {
      // expiring = inside the widest policy window (90d). The alert names the
      // tightest threshold bucket crossed; dedupe stops per-sweep repeats.
      const vehicleId = d.subject_type === "vehicle" ? d.subject_id : null;
      const a = await gps.raiseAlert({ tenantId, vehicleId, kind: "doc_expiring", severity: exp.days <= 7 ? "high" : "warn", detail: `${d.subject_type} ${d.doc_type} expires in ${exp.days}d`, value: exp.days });
      if (a) raised++;
    }
  }
  return { checked: rows.length, raised, expiredMarked };
}

async function sweepAllCompliance() {
  const rows = await models.rental_compliance_docs.findAll({ attributes: ["tenant_id"], group: ["tenant_id"] });
  let raised = 0;
  for (const r of rows) { try { raised += (await sweepDocExpiry({ tenantId: r.tenant_id })).raised; } catch (_) {} }
  return { tenants: rows.length, raised };
}

module.exports = {
  REQUIRED_DOCS, REQUIRED_PHOTOS, DOC_THRESHOLDS, expiryState,
  docsForSubject, upsertComplianceDoc, verifyComplianceDoc,
  computeOnboarding, submitOnboarding, listVehicle, decideOnboarding, getOrCreateOnboarding,
  createVerification, updateVerification, customerVerified,
  createIncident, updateIncident,
  bookingDamageMap, addCondition,
  sweepDocExpiry, sweepAllCompliance,
};
