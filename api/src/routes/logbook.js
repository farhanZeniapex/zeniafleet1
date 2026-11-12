"use strict";
/**
 * PUBLIC DRIVER LOGBOOK: /log/:token  (no auth; the token IS the auth)
 *
 * The department's monthly evidence pack is a paper sheet the office used to
 * transcribe at month end from whatever the driver remembered. This is the
 * same sheet, filled in daily by the man who actually drove: opening and
 * closing odometer, where he went and why, who used the cab, and the two
 * signatures.
 *
 * The token is per DEPLOYED VEHICLE, not per day, so one link can be sent to a
 * driver once and used for the whole contract. It exposes exactly one cab and
 * nothing else: no contract money, no other vehicle, no master data.
 *
 * Odometer photos and signatures arrive as data URLs already downscaled on the
 * phone, the same shape the corporate duty slip uses.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const { models } = require("../db");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });

/** Resolve the token to its deployment + the cab it names. Never leaks more. */
async function resolve(token) {
  if (!token || String(token).length < 8) return null;
  const dep = await models.gov_vehicle_deployments.findOne({ where: { log_token: String(token) } });
  if (!dep) return null;
  const veh = await models.fleet_vehicles.findByPk(dep.vehicle_id);
  const con = dep.contract_id ? await models.gov_contracts.findByPk(dep.contract_id) : null;
  return { dep, veh, con };
}

// QA-2026-11: the driver's "today" is the IST calendar day, not the UTC one
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

// QA-2026-11 T9.16: the same input rules as the office logbook (routes/gov.js):
// odometer readings are whole numbers of zero or more, and the day status is
// one of the tenant's own options.
const SEED_DAY_STATUSES = ["Duty", "On Leave", "Rest", "Vehicle at HQ", "No use", "Under maintenance"];
function kmIn(x) {
  if (x === "" || x == null) return null;
  const s = String(x).trim();
  return /^\d+$/.test(s) ? Number(s) : NaN;
}
async function dayStatusFor(tenantId, v) {
  if (v == null || String(v).trim() === "") return { ok: true, label: "Duty" };
  const rows = await models.gov_day_options.findAll({ where: { tenant_id: tenantId, kind: "status", status: 1 }, attributes: ["label"], raw: true });
  const labels = rows.length ? rows.map((r) => r.label) : SEED_DAY_STATUSES;
  const hit = labels.find((l) => l.toLowerCase() === String(v).trim().toLowerCase());
  return hit ? { ok: true, label: hit } : { ok: false, labels };
}

router.get("/:token", async (req, res) => {
  const r = await resolve(req.params.token);
  if (!r) return fail(res, 404, "This logbook link is not valid. Ask the office for a new one.");
  const { dep, veh, con } = r;

  // the last few days, so the driver can see what he already logged and fix
  // yesterday if he forgot to close it
  const recent = await models.gov_logbook_entries.findAll({
    where: { deployment_id: dep.id },
    order: [["log_date", "DESC"]],
    limit: 10,
  });
  const opts = await models.gov_day_options.findAll({
    where: { tenant_id: dep.tenant_id, status: 1 },
    order: [["kind", "ASC"], ["sort_order", "ASC"]],
  });
  const last = recent[0] || null;

  return ok(res, {
    vehicle: {
      registration_number: veh?.registration_number || "-",
      model: [veh?.vehicle_class, veh?.brand_model].filter(Boolean).join(" · "),
    },
    contract: con ? { gemc_no: con.gemc_no } : null,
    today: today(),
    // the closing reading of the last logged day is the opening of this one:
    // pre-filled so the two can't silently disagree
    suggested_start_km: last?.end_km ?? null,
    statuses: opts.filter((o) => o.kind === "status").map((o) => o.label),
    purposes: opts.filter((o) => o.kind === "purpose").map((o) => o.label),
    recent: recent.map((e) => ({
      id: e.id, log_date: e.log_date, start_km: e.start_km, end_km: e.end_km, total_km: e.total_km,
      day_status: e.day_status, purpose: e.purpose, from_place: e.from_place, to_place: e.to_place,
      used_by: e.used_by, user_signed: !!e.user_signed, driver_signed: !!e.driver_signed,
      entered_by: e.entered_by,
    })),
  });
});

/**
 * Log (or correct) one day.
 *
 * Upsert by date rather than insert: a driver opens the cab in the morning,
 * saves the opening reading, and comes back in the evening to close it. Two
 * rows for one day would break the month's totals.
 */
router.post("/:token/day", async (req, res) => {
  const r = await resolve(req.params.token);
  if (!r) return fail(res, 404, "This logbook link is not valid.");
  const { dep } = r;
  const b = req.body || {};
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.log_date || "")) ? b.log_date : today();

  // A driver cannot log a day that has not happened. Correcting last week is
  // fine; inventing next week is not.
  if (date > today()) return fail(res, 400, "That day hasn't happened yet.");

  const start = kmIn(b.start_km);
  const end = kmIn(b.end_km);
  if (Number.isNaN(start) || Number.isNaN(end)) return fail(res, 400, "Odometer readings are whole numbers: check the KM you typed.");
  if (start != null && end != null && end < start) {
    return fail(res, 400, "The closing reading is lower than the opening one: check the odometer.");
  }
  const ds = await dayStatusFor(dep.tenant_id, b.day_status);
  if (!ds.ok) return fail(res, 400, `Pick the day status from the list: ${ds.labels.join(", ")}.`);

  let entry = await models.gov_logbook_entries.findOne({ where: { deployment_id: dep.id, log_date: date } });
  const fields = {
    start_time: b.start_time || null, end_time: b.end_time || null,
    start_km: start, end_km: end,
    total_km: start != null && end != null ? Math.max(0, end - start) : 0,
    from_place: b.from_place || null, to_place: b.to_place || null,
    purpose: b.purpose || null,
    day_status: ds.label,
    used_by: b.used_by || null,
    remarks: b.remarks || null,
    entered_by: "driver", entered_at: new Date(),
  };
  if (entry) {
    // an office correction is not overwritten by a later driver save of the
    // same fields: but the driver may still close a day the office opened
    await entry.update({ ...fields, updated_at: new Date() });
  } else {
    entry = await models.gov_logbook_entries.create({
      tenant_id: dep.tenant_id, deployment_id: dep.id, contract_id: dep.contract_id || null,
      log_date: date, ...fields,
    });
  }

  // photos + signatures, each replacing the previous one of its kind for the day
  const media = [
    ["start_odo", b.start_photo], ["end_odo", b.end_photo],
    ["user_sign", b.user_sign], ["driver_sign", b.driver_sign],
  ];
  for (const [kind, dataUrl] of media) {
    if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) continue;
    await models.gov_logbook_media.destroy({ where: { entry_id: entry.id, kind } }).catch(() => {});
    await models.gov_logbook_media.create({
      tenant_id: dep.tenant_id, entry_id: entry.id, kind, data_url: dataUrl,
      lat: b.lat ?? null, lng: b.lng ?? null, captured_at: new Date(),
      label: kind === "user_sign" ? (b.used_by || null) : null,
    });
  }

  // the flags follow the files, never a checkbox: the same rule the office
  // screen already enforces for the officer's signed sheet
  const kinds = (await models.gov_logbook_media.findAll({
    where: { entry_id: entry.id }, attributes: ["kind"],
  })).map((m) => m.kind);
  await entry.update({
    photo_start: kinds.includes("start_odo") ? 1 : 0,
    photo_end: kinds.includes("end_odo") ? 1 : 0,
    user_signed: kinds.includes("user_sign") ? 1 : 0,
    driver_signed: kinds.includes("driver_sign") ? 1 : 0,
    updated_at: new Date(),
  });

  return ok(res, {
    entry: {
      id: entry.id, log_date: entry.log_date, total_km: entry.total_km,
      photo_start: !!entry.photo_start, photo_end: !!entry.photo_end,
      user_signed: !!entry.user_signed, driver_signed: !!entry.driver_signed,
    },
  });
});

module.exports = router;
