"use strict";
/**
 * Self-Drive Rental R5 - the SaaS configuration resolver.
 *
 * One place answers "what are this tenant's rules?" - booking limits, the GPS
 * control-tower thresholds, the compliance gates, the finance defaults, and the
 * notification channel map. Shipped defaults are the floor; a rental_settings
 * row overrides them. Cached briefly so the hot path (every GPS ping) does not
 * hit the DB. Also owns the role-template catalog and the notification catalog.
 */
const { models } = require("../db");
const ops = require("./rental-ops");

// Shipped defaults. These were the hardcoded constants in R1..R4.
const DEFAULTS = {
  min_booking_hours: 4,
  self_drive_lead_hours: 12,   // a customer must book a self-drive car at least this far ahead (office may book sooner)
  default_buffer_min: 0,
  default_deposit: 5000,
  min_driver_age: 21,
  overspeed_kmph: 120,
  offline_min: 30,
  overdue_grace_min: 30,
  online_min: 15,
  police_gate_handover: 0,     // advisory by default; a tenant can make it a hard gate
  require_onboarding_photos: 1,
  handover_min_photos: 4,      // enforced server-side at handover on every door (0 turns it off)
  return_min_photos: 4,        // enforced server-side at return on every door
  doc_expiry_days: [90, 30, 15, 7],
  default_sac_code: "9973",
  default_gst_pct: null,        // CA-set per tenant; never a hardcoded rate
};

const NUMERIC = ["min_booking_hours", "self_drive_lead_hours", "default_buffer_min", "default_deposit", "min_driver_age", "overspeed_kmph", "offline_min", "overdue_grace_min", "online_min", "default_gst_pct", "handover_min_photos", "return_min_photos"];
const BOOL = ["police_gate_handover", "require_onboarding_photos"];

const _cache = new Map(); // tenantId -> { at, config }
const TTL_MS = 30000;

async function getConfig(tenantId) {
  const hit = _cache.get(tenantId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.config;
  const row = await models.rental_settings.findOne({ where: { tenant_id: tenantId } }).catch(() => null);
  const merged = { ...DEFAULTS };
  if (row) for (const k of Object.keys(DEFAULTS)) if (row[k] != null) merged[k] = row[k];
  merged.notifications = (row && row.config && row.config.notifications) || {};
  merged.flags = (row && row.config && row.config.flags) || {};
  _cache.set(tenantId, { at: Date.now(), config: merged });
  return merged;
}
function invalidate(tenantId) { _cache.delete(tenantId); }

async function updateConfig({ tenantId, fields = {}, actor }) {
  const [row] = await models.rental_settings.findOrCreate({ where: { tenant_id: tenantId }, defaults: { tenant_id: tenantId } });
  for (const k of NUMERIC) if (fields[k] !== undefined) row[k] = fields[k] === "" || fields[k] === null ? null : Number(fields[k]);
  for (const k of BOOL) if (fields[k] !== undefined) row[k] = fields[k] ? 1 : 0;
  if (fields.default_sac_code !== undefined) row.default_sac_code = fields.default_sac_code || null;
  if (fields.doc_expiry_days !== undefined) row.doc_expiry_days = Array.isArray(fields.doc_expiry_days) ? fields.doc_expiry_days : row.doc_expiry_days;
  if (fields.notifications !== undefined || fields.flags !== undefined) {
    const cfg = row.config || {};
    if (fields.notifications !== undefined) cfg.notifications = fields.notifications;
    if (fields.flags !== undefined) cfg.flags = fields.flags;
    row.config = cfg; row.changed("config", true);
  }
  row.updated_by = actor?.id != null ? String(actor.id) : null; row.updated_at = new Date();
  await row.save();
  invalidate(tenantId);
  await ops.audit(tenantId, actor, "rental_settings", row.id, "update", null, row.toJSON());
  return getConfig(tenantId);
}

// ---------------------------------------------------------------- role templates
// The 11 rental role templates. Each lists the rental modules it may open. They
// seed into the tenant's own roles / role_grants, so the real RBAC enforces them.
const RENTAL_MODULES = ["rental.reservations", "rental.availability", "rental.agreements", "rental.handover", "rental.returns", "rental.claims", "rental.leasing"];
const ROLE_TEMPLATES = [
  // Full rental workspace through explicit grants. NOT an admin role: is_admin
  // bypasses every grant, which opened Corporate, Finance and Gov as well.
  { key: "rental_admin", label: "Rental Admin", sub: "Full rental workspace", modules: RENTAL_MODULES },
  { key: "rental_ops_manager", label: "Operations Manager", sub: "Day-to-day operations", modules: ["rental.reservations", "rental.availability", "rental.handover", "rental.returns", "rental.claims"] },
  { key: "rental_location_supervisor", label: "Location Supervisor", sub: "One city/hub (location-scoped)", modules: ["rental.reservations", "rental.availability", "rental.handover", "rental.returns"] },
  { key: "rental_fleet_manager", label: "Fleet Manager", sub: "Vehicles, availability, tracking", modules: ["rental.availability", "rental.reservations"] },
  { key: "rental_onboarding_officer", label: "Onboarding Officer", sub: "Vehicle onboarding + compliance", modules: ["rental.availability"] },
  { key: "rental_compliance_officer", label: "Compliance Officer", sub: "Documents, verification, incidents", modules: ["rental.availability", "rental.claims"] },
  { key: "rental_handover_agent", label: "Handover Agent", sub: "Handover + return inspections", modules: ["rental.handover", "rental.returns"] },
  { key: "rental_control_tower", label: "Control-Tower Operator", sub: "Live tracking + alerts", modules: ["rental.reservations"] },
  { key: "rental_finance", label: "Finance / Accounts", sub: "Billing, settlement, payouts", modules: ["rental.returns", "rental.claims"] },
  { key: "rental_leasing", label: "Corporate Leasing", sub: "B2B leasing pipeline", modules: ["rental.leasing", "rental.reservations"] },
  { key: "rental_auditor", label: "Read-only Auditor", sub: "View everything, change nothing", modules: RENTAL_MODULES },
];

async function seedRoleTemplates({ tenantId, actor }) {
  const created = [];
  for (const t of ROLE_TEMPLATES) {
    const [role, isNew] = await models.roles.findOrCreate({
      where: { tenant_id: tenantId, key: t.key },
      defaults: { tenant_id: tenantId, key: t.key, label: t.label, sub: t.sub, is_admin: t.is_admin || 0, status: 1 },
    });
    for (const mk of t.modules) {
      await models.role_grants.findOrCreate({ where: { role_id: role.id, module_key: mk }, defaults: { tenant_id: tenantId, role_id: role.id, module_key: mk } });
    }
    if (isNew) created.push(t.key);
  }
  await ops.audit(tenantId, actor, "rental_roles", null, "seed", null, { created });
  return { created, total: ROLE_TEMPLATES.length };
}

async function listRentalRoles({ tenantId }) {
  const keys = ROLE_TEMPLATES.map((t) => t.key);
  const roles = await models.roles.findAll({ where: { tenant_id: tenantId } });
  const rental = roles.filter((r) => keys.includes(r.key));
  const grants = rental.length ? await models.role_grants.findAll({ where: { role_id: rental.map((r) => r.id) } }) : [];
  const byRole = {}; for (const g of grants) (byRole[g.role_id] ||= []).push(g.module_key);
  return {
    seeded: rental.length,
    templates: ROLE_TEMPLATES.map((t) => {
      const live = rental.find((r) => r.key === t.key);
      return { ...t, id: live ? live.id : null, present: !!live, granted_modules: live ? (byRole[live.id] || []) : t.modules };
    }),
  };
}

// ---------------------------------------------------------------- notifications
// The rental events a tenant can route to channels. inapp is always on.
const NOTIFY_EVENTS = [
  { key: "booking_confirmed", label: "Booking confirmed" },
  { key: "handover_done", label: "Handover completed" },
  { key: "return_done", label: "Return + charges" },
  { key: "payment_received", label: "Payment received" },
  { key: "overdue", label: "Vehicle overdue" },
  { key: "doc_expiring", label: "Document expiring" },
  { key: "gps_alert", label: "GPS / geofence alert" },
  { key: "incident_logged", label: "Incident logged" },
  { key: "owner_payout", label: "Owner payout" },
];
const CHANNELS = ["inapp", "email", "sms", "whatsapp"];

async function getNotifications({ tenantId }) {
  const cfg = await getConfig(tenantId);
  const map = cfg.notifications || {};
  return {
    channels: CHANNELS,
    events: NOTIFY_EVENTS.map((e) => ({ ...e, channels: map[e.key] || { inapp: true, email: false, sms: false, whatsapp: false } })),
  };
}

module.exports = {
  DEFAULTS, getConfig, invalidate, updateConfig,
  ROLE_TEMPLATES, seedRoleTemplates, listRentalRoles,
  NOTIFY_EVENTS, CHANNELS, getNotifications,
};
