"use strict";
/**
 * Employee Transport (ETMS) workspace API: mounted under /admin/v1/etms AFTER
 * the admin auth + requireModule middleware, so req.admin and req.tenantId are
 * already set and every /etms/* path is gated to its module key (see modules.js
 * ROUTE_MAP). Every query is tenant-scoped.
 *
 * WS-B ships here: the masters (sites, shifts, employees + bulk import), the
 * roster + calendar, and leave / non-travel. Allocation, dispatch, tracking,
 * SOS and billing land in WS-C onward.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const { models } = require("../db");
const { applyPhones, normalisePhone } = require("../phone");
const { sequelize } = require("../db");
const { toHttp } = require("../lib/async-errors");
const ops = require("../services/etms-ops");
const invoiceNo = require("../services/invoice-no");
const distance = require("../services/distance");
const tenantCfg = require("../services/tenant-config");

/** Run a shared etms-ops function and translate OpError -> HTTP. */
async function runOp(res, fn) {
  try { return await fn(); }
  catch (e) {
    if (e instanceof ops.OpError) { res.status(e.status).json({ ok: false, code: e.code, message: e.message }); return null; }
    res.status(500).json({ ok: false, message: e.message }); return null;
  }
}
const adminActor = (req) => ({ kind: "admin", id: req.admin?.email || req.admin?.id });

const ok = (res, data) => res.json({ ok: true, ...data });
// QA-2026-11: a caught DB/validation error maps to its 4xx (bad date, bad number,
// duplicate) instead of a raw 500; a real fault stays a 500.
const fail = (res, code, message) => {
  if (code === 500 && message && typeof message === "object") { const h = toHttp(message); return res.status(h.status).json({ ok: false, message: h.status < 500 ? h.message : message.message }); }
  return res.status(code).json({ ok: false, message });
};
const sc = (req, where = {}) => (req.tenantId == null ? where : { ...where, tenant_id: req.tenantId });

// QA-2026-11 P2: every :id in this router must be a positive integer (was a 500 "Unknown column NaN")
router.param("id", (req, res, next, v) => (/^\d+$/.test(String(v)) ? next() : res.status(400).json({ ok: false, code: "BAD_ID", message: "The id in the address is not valid" })));

/** A thrown 4xx that the route catch blocks turn into a JSON answer. */
class ReqError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
/** QA-2026-11 P1-16: the customer must belong to the caller's tenant. */
async function assertCustomer(req, id) {
  if (id == null || id === "" || !/^\d+$/.test(String(id))) throw new ReqError(400, "customer_id is required");
  const c = await models.customers.findOne({ where: sc(req, { id: Number(id) }) });
  if (!c) throw new ReqError(404, "Customer not found");
  return c;
}
async function assertSite(req, id, customerId) {
  if (!/^\d+$/.test(String(id || ""))) throw new ReqError(400, "site_id is required");
  const s = await models.etms_sites.findOne({ where: sc(req, { id: Number(id) }) });
  if (!s) throw new ReqError(404, "Site not found");
  if (customerId != null && Number(s.customer_id) !== Number(customerId)) throw new ReqError(400, "This site belongs to another client");
  return s;
}
async function assertShift(req, id) {
  if (!/^\d+$/.test(String(id || ""))) throw new ReqError(400, "shift_id is required");
  const s = await models.etms_shifts.findOne({ where: sc(req, { id: Number(id) }) });
  if (!s) throw new ReqError(404, "Shift not found");
  return s;
}
async function assertEmployee(req, id, customerId) {
  if (!/^\d+$/.test(String(id || ""))) throw new ReqError(400, "employee_id is required");
  const e = await models.etms_employees.findOne({ where: sc(req, { id: Number(id) }) });
  if (!e) throw new ReqError(404, "Employee not found");
  if (customerId != null && Number(e.customer_id) !== Number(customerId)) throw new ReqError(400, "This employee belongs to another client");
  return e;
}
/** Route catch: a ReqError / OpError is its own status; anything else goes through toHttp. */
function failE(res, e) {
  if (e instanceof ReqError || e instanceof ops.OpError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message });
  return fail(res, 500, e);
}
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isDate = (d) => DATE_RE.test(String(d || "")) && !Number.isNaN(new Date(String(d) + "T00:00:00Z").getTime());
const hhmm = (t) => (t ? String(t).slice(0, 5) : null);
/** A shift whose logout time is earlier than its login time ends the next day. */
const crossesMidnight = (shift) => !!(shift && shift.login_time && shift.logout_time && hhmm(shift.logout_time) < hhmm(shift.login_time));
function addDays(d, n) { const x = new Date(String(d).slice(0, 10) + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
/**
 * QA-2026-11 E05: the calendar date a leg actually runs on. Roster dates are
 * SHIFT dates; the logout leg of a shift that crosses midnight runs the next day.
 */
const legDate = (shift, direction, shiftDate) => (direction === "logout" && crossesMidnight(shift) ? addDays(shiftDate, 1) : String(shiftDate).slice(0, 10));
const ROSTER_STATUSES = ["planned", "booked", "allocated", "cancelled", "no_show", "completed"];

/** Append-only audit trail. Safety-relevant changes MUST call this (SOS-12/CMP-7). */
async function audit(req, entity, entity_id, action, before, after) {
  try {
    await models.etms_audit_log.create({
      tenant_id: req.tenantId,
      entity, entity_id: entity_id || null, action,
      actor_kind: "admin",
      actor_id: req.admin?.email || String(req.admin?.id || ""),
      before_json: before || null,
      after_json: after || null,
    });
  } catch (_) { /* audit must never break the operation */ }
}

const iso = (d) => new Date(d).toISOString().slice(0, 10);
function eachDate(from, to) {
  const out = [];
  const a = new Date(from + "T00:00:00Z"), b = new Date(to + "T00:00:00Z");
  for (let d = a; d <= b; d.setUTCDate(d.getUTCDate() + 1)) out.push(iso(d));
  return out;
}

// ======================================================================
// SITES  (etms.employees module gate)
// ======================================================================
router.get("/sites", async (req, res) => {
  try {
    const where = sc(req, {});
    if (req.query.customer_id) where.customer_id = Number(req.query.customer_id);
    const rows = await models.etms_sites.findAll({ where, order: [["name", "ASC"]] });
    ok(res, { sites: rows });
  } catch (e) { failE(res, e); }
});

router.post("/sites", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.customer_id || !b.name) return fail(res, 400, "customer_id and name are required");
    await assertCustomer(req, b.customer_id); // QA-2026-11 E02
    if (b.geofence_radius_m != null && !(Number(b.geofence_radius_m) > 0)) return fail(res, 400, "geofence_radius_m must be a positive number of metres");
    const row = await models.etms_sites.create({
      tenant_id: req.tenantId, customer_id: b.customer_id, name: b.name, code: b.code || null,
      address: b.address || null, lat: b.lat ?? null, lng: b.lng ?? null,
      geofence_radius_m: b.geofence_radius_m || 200, timezone: b.timezone || "Asia/Kolkata",
    });
    await audit(req, "site", row.id, "create", null, row.toJSON());
    ok(res, { site: row });
  } catch (e) { failE(res, e); }
});

router.patch("/sites/:id", async (req, res) => {
  try {
    const row = await models.etms_sites.findOne({ where: sc(req, { id: Number(req.params.id) }) });
    if (!row) return fail(res, 404, "Site not found");
    const before = row.toJSON();
    const b = req.body || {};
    // QA-2026-11 E41: a site with live trips cannot be switched off
    if ("status" in b && Number(b.status) === 0 && Number(row.status) !== 0) {
      const live = await models.etms_trips.count({ where: sc(req, { site_id: row.id, status: { [Op.in]: ["planned", "allocated", "dispatched", "arriving", "on_trip"] } }) });
      if (live) return res.status(409).json({ ok: false, code: "SITE_HAS_TRIPS", message: `This site has ${live} open trip(s). Complete or cancel them before deactivating the site.` });
    }
    for (const k of ["name", "code", "address", "lat", "lng", "geofence_radius_m", "timezone", "status"]) {
      if (k in b) row[k] = b[k];
    }
    row.updated_at = new Date();
    await row.save();
    await audit(req, "site", row.id, "update", before, row.toJSON());
    ok(res, { site: row });
  } catch (e) { failE(res, e); }
});

// ======================================================================
// SHIFTS  (etms.roster module gate)
// ======================================================================
router.get("/shifts", async (req, res) => {
  try {
    const where = sc(req, {});
    if (req.query.site_id) where.site_id = Number(req.query.site_id);
    const rows = await models.etms_shifts.findAll({ where, order: [["code", "ASC"]] });
    ok(res, { shifts: rows });
  } catch (e) { failE(res, e); }
});

router.post("/shifts", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.customer_id || !b.site_id || !b.code) return fail(res, 400, "customer_id, site_id and code are required");
    await assertCustomer(req, b.customer_id);
    await assertSite(req, b.site_id, b.customer_id);
    for (const k of ["login_time", "logout_time", "night_window_start", "night_window_end"]) {
      if (b[k] && !TIME_RE.test(String(b[k]))) return fail(res, 400, `${k} must be a time like 22:00`);
    }
    if (b.direction && !["login", "logout", "both"].includes(b.direction)) return fail(res, 400, "direction must be login, logout or both");
    const row = await models.etms_shifts.create({
      tenant_id: req.tenantId, customer_id: b.customer_id, site_id: b.site_id,
      code: b.code, name: b.name || null, direction: b.direction || "both",
      login_time: b.login_time || null, logout_time: b.logout_time || null,
      week_pattern: b.week_pattern || null, is_night: b.is_night ? 1 : 0,
      night_window_start: b.night_window_start || "20:00:00",
      night_window_end: b.night_window_end || "06:00:00",
      rule_pack: b.rule_pack || null,
    });
    await audit(req, "shift", row.id, "create", null, row.toJSON());
    ok(res, { shift: row, crosses_midnight: crossesMidnight(row) });
  } catch (e) { failE(res, e); }
});

router.patch("/shifts/:id", async (req, res) => {
  try {
    const row = await models.etms_shifts.findOne({ where: sc(req, { id: Number(req.params.id) }) });
    if (!row) return fail(res, 404, "Shift not found");
    const before = row.toJSON();
    const b = req.body || {};
    for (const k of ["login_time", "logout_time", "night_window_start", "night_window_end"]) {
      if (b[k] && !TIME_RE.test(String(b[k]))) return fail(res, 400, `${k} must be a time like 22:00`);
    }
    for (const k of ["name", "direction", "login_time", "logout_time", "week_pattern",
      "is_night", "night_window_start", "night_window_end", "rule_pack", "status"]) {
      if (k in b) row[k] = b[k];
    }
    row.updated_at = new Date();
    await row.save();
    await audit(req, "shift", row.id, "update", before, row.toJSON());
    // announce a timing change to affected employees (SOS-relevant for night shifts)
    if (before.login_time !== row.login_time || before.logout_time !== row.logout_time) {
      await fire(req, "etms.shift_changed", {
        vars: { old_shift: `${before.login_time || ""}/${before.logout_time || ""}`, new_shift: `${row.login_time || ""}/${row.logout_time || ""}` },
      });
    }
    ok(res, { shift: row });
  } catch (e) { failE(res, e); }
});

// ======================================================================
// EMPLOYEES  (etms.employees module gate)
// ======================================================================
router.get("/employees", async (req, res) => {
  try {
    const where = sc(req, {});
    if (req.query.customer_id) where.customer_id = Number(req.query.customer_id);
    if (req.query.site_id) where.site_id = Number(req.query.site_id);
    if (req.query.q) {
      const q = `%${req.query.q}%`;
      where[Op.or] = [{ name: { [Op.like]: q } }, { emp_code: { [Op.like]: q } }, { phone: { [Op.like]: q } }];
    }
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Number(req.query.limit) || 50);
    const { rows, count } = await models.etms_employees.findAndCountAll({
      where, order: [["name", "ASC"]], offset: (page - 1) * limit, limit,
    });
    ok(res, { employees: rows, page, limit, total: count });
  } catch (e) { failE(res, e); }
});

router.post("/employees", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.customer_id || !b.emp_code || !b.name) return fail(res, 400, "customer_id, emp_code and name are required");
    await assertCustomer(req, b.customer_id); // QA-2026-11 E08
    if (b.site_id) await assertSite(req, b.site_id, b.customer_id);
    if (b.phone) { const n = normalisePhone(b.phone); if (!n.ok) return fail(res, 400, n.message); b.phone = n.value; }
    const row = await models.etms_employees.create({
      tenant_id: req.tenantId, customer_id: b.customer_id, site_id: b.site_id || null,
      emp_code: String(b.emp_code), name: b.name, phone: b.phone || null, email: b.email || null,
      gender: (b.gender || "U").toUpperCase().slice(0, 1), department: b.department || null,
      grade: b.grade || null, cost_centre_id: b.cost_centre_id || null,
      home_address: b.home_address || null, home_lat: b.home_lat ?? null, home_lng: b.home_lng ?? null,
      pickup_point: b.pickup_point || null, pickup_lat: b.pickup_lat ?? null, pickup_lng: b.pickup_lng ?? null,
      eligibility: b.eligibility || null, emergency_contact: b.emergency_contact || null,
    });
    await audit(req, "employee", row.id, "create", null, row.toJSON());
    ok(res, { employee: row });
  } catch (e) {
    if (e.name === "SequelizeUniqueConstraintError") return fail(res, 409, "An employee with this code already exists");
    failE(res, e);
  }
});

router.patch("/employees/:id", async (req, res) => {
  try {
    const row = await models.etms_employees.findOne({ where: sc(req, { id: Number(req.params.id) }) });
    if (!row) return fail(res, 404, "Employee not found");
    const before = row.toJSON();
    const b = req.body || {};
    if (b.site_id) await assertSite(req, b.site_id, row.customer_id);
    if (b.phone) { const n = normalisePhone(b.phone); if (!n.ok) return fail(res, 400, n.message); b.phone = n.value; }
    for (const k of ["site_id", "name", "phone", "email", "gender", "department", "grade", "cost_centre_id",
      "home_address", "home_lat", "home_lng", "pickup_point", "pickup_lat", "pickup_lng",
      "eligibility", "emergency_contact", "active"]) {
      if (k in b) row[k] = k === "gender" ? String(b[k]).toUpperCase().slice(0, 1) : b[k];
    }
    row.updated_at = new Date();
    await row.save();
    await audit(req, "employee", row.id, "update", before, row.toJSON());
    ok(res, { employee: row });
  } catch (e) { failE(res, e); }
});

/**
 * HRMS-agnostic bulk import. The admin frontend parses the client's CSV/Excel
 * into rows of a fixed column spec and posts them here; we upsert by emp_code.
 * Column spec: emp_code*, name*, phone, email, gender, department, grade,
 * home_address, home_lat, home_lng, pickup_point.
 */
router.post("/employees/import", async (req, res) => {
  try {
    const b = req.body || {};
    const rows = Array.isArray(b.rows) ? b.rows : null;
    if (!b.customer_id || !rows) return fail(res, 400, "customer_id and rows[] are required");
    await assertCustomer(req, b.customer_id);
    if (b.site_id) await assertSite(req, b.site_id, b.customer_id);
    let created = 0, updated = 0; const errors = [];
    const seen = new Map(); // QA-2026-11 E09: emp_code -> first row number in this batch
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {};
      if (!r.emp_code || !r.name) { errors.push({ row: i + 1, error: "emp_code and name required" }); continue; }
      const codeKey = String(r.emp_code).trim().toUpperCase();
      if (seen.has(codeKey)) { errors.push({ row: i + 1, emp_code: String(r.emp_code), error: `duplicate emp_code in this file (first seen on row ${seen.get(codeKey)})` }); continue; }
      seen.set(codeKey, i + 1);
      // QA-2026-11 E09: every imported employee needs a valid 10-digit mobile (app login + alerts)
      const ph = normalisePhone(r.phone == null ? "" : String(r.phone).trim());
      if (!ph.ok || !ph.value) { errors.push({ row: i + 1, emp_code: String(r.emp_code), error: ph.ok ? "phone is required (10 digits)" : `phone: ${ph.message}` }); continue; }
      if (r.site_id && !b.site_id) {
        const site = await models.etms_sites.findOne({ where: sc(req, { id: Number(r.site_id) || 0, customer_id: b.customer_id }) });
        if (!site) { errors.push({ row: i + 1, emp_code: String(r.emp_code), error: "site_id not found for this client" }); continue; }
      }
      const fields = {
        site_id: b.site_id || r.site_id || null, name: r.name,
        phone: ph.value, email: r.email || null,
        gender: (r.gender || "U").toUpperCase().slice(0, 1), department: r.department || null,
        grade: r.grade || null, home_address: r.home_address || null,
        home_lat: r.home_lat ?? null, home_lng: r.home_lng ?? null,
        pickup_point: r.pickup_point || null, updated_at: new Date(),
      };
      const existing = await models.etms_employees.findOne({
        where: sc(req, { customer_id: b.customer_id, emp_code: String(r.emp_code) }),
      });
      if (existing) { await existing.update(fields); updated++; }
      else {
        await models.etms_employees.create({
          tenant_id: req.tenantId, customer_id: b.customer_id, emp_code: String(r.emp_code), ...fields,
        });
        created++;
      }
    }
    await audit(req, "employee", null, "import", null, { created, updated, errors: errors.length });
    ok(res, { created, updated, errors });
  } catch (e) { failE(res, e); }
});

// ======================================================================
// LEAVES  (etms.roster module gate)
// ======================================================================
router.get("/leaves", async (req, res) => {
  try {
    const where = sc(req, {});
    if (req.query.employee_id) where.employee_id = Number(req.query.employee_id);
    const rows = await models.etms_leaves.findAll({ where, order: [["from_date", "DESC"]] });
    ok(res, { leaves: rows });
  } catch (e) { failE(res, e); }
});

router.post("/leaves", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.customer_id || !b.employee_id || !b.from_date || !b.to_date) {
      return fail(res, 400, "customer_id, employee_id, from_date and to_date are required");
    }
    // QA-2026-11 E10: valid dates in order, client and employee of this tenant
    if (!isDate(b.from_date) || !isDate(b.to_date)) return fail(res, 400, "from_date and to_date must be YYYY-MM-DD");
    if (String(b.from_date) > String(b.to_date)) return fail(res, 400, "The leave start date must be on or before the end date");
    await assertCustomer(req, b.customer_id);
    await assertEmployee(req, b.employee_id, b.customer_id);
    const row = await models.etms_leaves.create({
      tenant_id: req.tenantId, customer_id: b.customer_id, employee_id: b.employee_id,
      from_date: b.from_date, to_date: b.to_date, kind: b.kind || "non_travel",
      reason: b.reason || null, created_by: req.admin?.email || null,
    });
    await audit(req, "leave", row.id, "create", null, row.toJSON());
    ok(res, { leave: row });
  } catch (e) { failE(res, e); }
});

/** Employee ids that are on leave / week-off overlapping a given date. */
async function suppressedOn(req, ride_date, employeeIds) {
  const leaves = await models.etms_leaves.findAll({
    where: sc(req, {
      employee_id: { [Op.in]: employeeIds },
      from_date: { [Op.lte]: ride_date },
      to_date: { [Op.gte]: ride_date },
    }),
  });
  return new Set(leaves.map((l) => l.employee_id));
}

// ======================================================================
// ROSTER + CALENDAR  (etms.roster module gate)
// ======================================================================
router.get("/roster", async (req, res) => {
  try {
    const where = sc(req, {});
    if (req.query.site_id) where.site_id = Number(req.query.site_id);
    if (req.query.from && req.query.to) where.ride_date = { [Op.between]: [req.query.from, req.query.to] };
    else if (req.query.date) where.ride_date = req.query.date;
    const rows = await models.etms_rosters.findAll({
      where, order: [["ride_date", "ASC"], ["shift_id", "ASC"]],
      include: [
        { model: models.etms_employees, attributes: ["id", "name", "emp_code", "gender", "phone"] },
        { model: models.etms_shifts, attributes: ["id", "code", "name", "direction", "is_night"] },
      ],
    });
    ok(res, { roster: rows });
  } catch (e) { failE(res, e); }
});

router.post("/roster", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.customer_id || !b.site_id || !b.employee_id || !b.shift_id || !b.ride_date || !b.direction) {
      return fail(res, 400, "customer_id, site_id, employee_id, shift_id, ride_date and direction are required");
    }
    if (!["login", "logout"].includes(b.direction)) return fail(res, 400, "direction must be login or logout");
    if (!isDate(b.ride_date)) return fail(res, 400, "ride_date must be YYYY-MM-DD");
    await assertCustomer(req, b.customer_id);
    await assertSite(req, b.site_id, b.customer_id);
    const emp = await assertEmployee(req, b.employee_id, b.customer_id);
    const shift = await assertShift(req, b.shift_id);
    // QA-2026-11 E05: ride_date is the shift date; a cross-midnight logout leg runs the next day
    const rideDate = legDate(shift, b.direction, b.ride_date);
    // QA-2026-11 E11: one roster line per employee + date + direction (any shift)
    const other = await models.etms_rosters.findOne({ where: sc(req, { employee_id: emp.id, ride_date: rideDate, direction: b.direction, shift_id: { [Op.ne]: shift.id }, status: { [Op.ne]: "cancelled" } }) });
    if (other) return res.status(409).json({ ok: false, code: "ALREADY_ROSTERED", message: `${emp.name} is already rostered for ${b.direction} on ${rideDate} (line ${other.id}). Cancel that line first.` });
    const [row] = await models.etms_rosters.findOrCreate({
      where: sc(req, { employee_id: emp.id, ride_date: rideDate, direction: b.direction, shift_id: shift.id }),
      defaults: {
        tenant_id: req.tenantId, customer_id: b.customer_id, site_id: b.site_id,
        employee_id: emp.id, shift_id: shift.id, ride_date: rideDate,
        direction: b.direction, pickup_point: b.pickup_point || null,
        source: b.source || "adhoc", cutoff_at: b.cutoff_at || null,
      },
    });
    ok(res, { roster_line: row, ...(rideDate !== String(b.ride_date) ? { ride_date_note: "Shift crosses midnight: the logout leg runs on " + rideDate } : {}) });
  } catch (e) { failE(res, e); }
});

/**
 * Build roster lines in bulk across a date range for a set of employees on a
 * shift. Skips dates where an employee is on leave / week-off, and skips
 * weekdays not in `weekdays` (0=Sun..6=Sat) when provided.
 */
router.post("/roster/generate", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.customer_id || !b.site_id || !b.shift_id || !b.direction || !b.from || !b.to || !Array.isArray(b.employee_ids)) {
      return fail(res, 400, "customer_id, site_id, shift_id, direction, from, to and employee_ids[] are required");
    }
    if (!["login", "logout"].includes(b.direction)) return fail(res, 400, "direction must be login or logout");
    if (!isDate(b.from) || !isDate(b.to) || b.from > b.to) return fail(res, 400, "from and to must be YYYY-MM-DD with from on or before to");
    if ((new Date(b.to) - new Date(b.from)) / 86400000 > 62) return fail(res, 400, "Generate at most 62 days at a time");
    await assertCustomer(req, b.customer_id);
    await assertSite(req, b.site_id, b.customer_id);
    const shift = await assertShift(req, b.shift_id);
    const empRows = await models.etms_employees.findAll({ where: sc(req, { id: { [Op.in]: b.employee_ids.map(Number).filter(Number.isFinite) }, customer_id: b.customer_id }), attributes: ["id"] });
    const known = new Set(empRows.map((e) => e.id));
    const unknown = b.employee_ids.filter((x) => !known.has(Number(x)));
    if (unknown.length) return fail(res, 400, `Employee(s) not found for this client: ${unknown.join(", ")}`);
    b.employee_ids = b.employee_ids.map(Number);
    const weekdays = Array.isArray(b.weekdays) ? new Set(b.weekdays.map(Number)) : null;
    const dates = eachDate(b.from, b.to);
    let created = 0, suppressed = 0, existing = 0, conflicts = 0;
    for (const d of dates) {
      if (weekdays && !weekdays.has(new Date(d + "T00:00:00Z").getUTCDay())) continue;
      const onLeave = await suppressedOn(req, d, b.employee_ids);
      for (const empId of b.employee_ids) {
        if (onLeave.has(empId)) { suppressed++; continue; }
        const rd = legDate(shift, b.direction, d); // QA-2026-11 E05
        // QA-2026-11 E11: skip when the employee already rides this date + direction on another shift
        const other = await models.etms_rosters.findOne({ where: sc(req, { employee_id: empId, ride_date: rd, direction: b.direction, shift_id: { [Op.ne]: shift.id }, status: { [Op.ne]: "cancelled" } }), attributes: ["id"] });
        if (other) { conflicts++; continue; }
        const [, was] = await models.etms_rosters.findOrCreate({
          where: sc(req, { employee_id: empId, ride_date: rd, direction: b.direction, shift_id: shift.id }),
          defaults: {
            tenant_id: req.tenantId, customer_id: b.customer_id, site_id: b.site_id,
            employee_id: empId, shift_id: shift.id, ride_date: rd, direction: b.direction,
            source: "recurring",
          },
        });
        if (was) created++; else existing++;
      }
    }
    await audit(req, "roster", null, "generate", null, { from: b.from, to: b.to, created, suppressed, existing, conflicts });
    ok(res, { created, suppressed, existing, conflicts, crosses_midnight: crossesMidnight(shift) });
  } catch (e) { failE(res, e); }
});

/** Freeze a day's roster (status planned -> booked) and announce it. */
router.post("/roster/publish", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.site_id || !b.ride_date) return fail(res, 400, "site_id and ride_date are required");
    const [n] = await models.etms_rosters.update(
      { status: "booked", updated_at: new Date() },
      { where: sc(req, { site_id: b.site_id, ride_date: b.ride_date, status: "planned" }) }
    );
    await audit(req, "roster", null, "publish", null, { site_id: b.site_id, ride_date: b.ride_date, count: n });
    // catalogued event (live:false until the engine is switched on): safe no-op today
    try {
      const notify = require("../services/notify");
      await notify.emit(req, "etms.roster_published", { site_id: b.site_id, ride_date: b.ride_date, count: n });
    } catch (_) { /* engine optional in dev */ }
    ok(res, { published: n });
  } catch (e) { failE(res, e); }
});

router.patch("/roster/:id", async (req, res) => {
  try {
    const row = await models.etms_rosters.findOne({ where: sc(req, { id: Number(req.params.id) }) });
    if (!row) return fail(res, 404, "Roster line not found");
    const before = row.toJSON();
    const b = req.body || {};
    // QA-2026-11 E13: statuses and directions are a closed list; a new shift must be this tenant's
    if ("status" in b && !ROSTER_STATUSES.includes(b.status)) return fail(res, 400, `status must be one of ${ROSTER_STATUSES.join(", ")}`);
    if ("direction" in b && !["login", "logout"].includes(b.direction)) return fail(res, 400, "direction must be login or logout");
    if ("shift_id" in b) await assertShift(req, b.shift_id);
    for (const k of ["status", "pickup_point", "shift_id", "direction"]) if (k in b) row[k] = b[k];
    row.updated_at = new Date();
    await row.save();
    await audit(req, "roster", row.id, "update", before, row.toJSON());
    ok(res, { roster_line: row });
  } catch (e) { failE(res, e); }
});

// ======================================================================
// WS-D: allocation, trip lifecycle, dual-OTP boarding, tracking
// ======================================================================
const GEOFENCE_DEFAULT_M = 200;
const NO_SHOW_WAIT_SECS = 120;

function haversineM(aLat, aLng, bLat, bLng) {
  const R = 6371000, t = (x) => (x * Math.PI) / 180;
  const dLa = t(bLat - aLat), dLo = t(bLng - aLng);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(t(aLat)) * Math.cos(t(bLat)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const dOnly = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/** Compliance + availability gate for a driver on a ride date (SOS-6, NAV-2). */
function driverIssues(dr, onDate) {
  const i = [];
  if (!dr) return ["driver not found"];
  if (dr.driver_status && dr.driver_status !== "active") i.push(`driver is ${dr.driver_status}`);
  if (dr.availability && dr.availability !== "available") i.push(`driver is ${dr.availability}`);
  if (dr.dl_expiry && dOnly(dr.dl_expiry) < onDate) i.push("licence (DL) expired");
  if (dr.psv_expiry && dOnly(dr.psv_expiry) < onDate) i.push("PSV badge expired");
  return i;
}
/** Compliance + availability gate for a vehicle on a ride date (SOS-6, NAV-3). */
function vehicleIssues(v, onDate) {
  const i = [];
  if (!v) return ["vehicle not found"];
  if (v.veh_status && v.veh_status !== "active") i.push(`vehicle is ${v.veh_status}`);
  if (v.availability && v.availability !== "available") i.push(`vehicle is ${v.availability}`);
  for (const f of ["rc_expiry", "insurance_expiry", "puc_expiry", "permit_expiry", "fitness_expiry"]) {
    if (v[f] && dOnly(v[f]) < onDate) i.push(`${f.replace("_expiry", "").toUpperCase()} expired`);
  }
  return i;
}

// ---- escorts (etms.sos gate) ----
router.get("/escorts", async (req, res) => {
  try {
    const rows = await models.etms_escorts.findAll({ where: sc(req, {}), order: [["name", "ASC"]] });
    ok(res, { escorts: rows });
  } catch (e) { failE(res, e); }
});
router.post("/escorts", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.name) return fail(res, 400, "name is required");
    const row = await models.etms_escorts.create({
      tenant_id: req.tenantId, customer_id: b.customer_id || null, vendor_id: b.vendor_id || null,
      name: b.name, phone: b.phone || null, gender: (b.gender || "U").toUpperCase().slice(0, 1),
    });
    ok(res, { escort: row });
  } catch (e) { failE(res, e); }
});

/** Build a trip and its stops from roster lines (or ad-hoc employee_ids). */
router.post("/trips", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.customer_id || !b.site_id || !b.shift_id || !b.ride_date || !b.direction) {
      return fail(res, 400, "customer_id, site_id, shift_id, ride_date and direction are required");
    }
    if (!["login", "logout"].includes(b.direction)) return fail(res, 400, "direction must be login or logout");
    await assertCustomer(req, b.customer_id); // QA-2026-11 P1-16
    await assertSite(req, b.site_id, b.customer_id);
    const cabSource = b.cab_source || "owned";
    if (!["owned", "vendor"].includes(cabSource)) return fail(res, 400, "cab_source must be owned or vendor");
    // QA-2026-11 E14: a vendor-sourced trip records which vendor runs it
    let vendorId = null;
    if (b.vendor_id != null && b.vendor_id !== "") {
      const v = await models.vendors.findOne({ where: sc(req, { id: Number(b.vendor_id) || 0 }), attributes: ["id"] });
      if (!v) return fail(res, 404, "Vendor not found");
      vendorId = v.id;
    }
    if (cabSource === "vendor" && !vendorId) return fail(res, 400, "vendor_id is required when cab_source is vendor");
    let empIds = [];
    let rosterLines = [];
    if (Array.isArray(b.roster_ids) && b.roster_ids.length) {
      rosterLines = await models.etms_rosters.findAll({ where: sc(req, { id: { [Op.in]: b.roster_ids } }) });
      empIds = rosterLines.map((r) => r.employee_id);
    } else if (Array.isArray(b.employee_ids) && b.employee_ids.length) {
      empIds = b.employee_ids;
    } else {
      return fail(res, 400, "roster_ids[] or employee_ids[] is required");
    }
    const shift = await assertShift(req, b.shift_id);
    empIds = [...new Set(empIds.map(Number))];
    const emps = await models.etms_employees.findAll({ where: sc(req, { id: { [Op.in]: empIds }, customer_id: b.customer_id }) });
    const empById = Object.fromEntries(emps.map((e) => [e.id, e]));
    const missing = empIds.filter((id) => !empById[id]);
    if (missing.length) return fail(res, 400, `Employee(s) not found for this client: ${missing.join(", ")}`);
    // QA-2026-11 E05: roster lines already carry the leg date; b.shift_date derives it for ad-hoc trips
    let rideDate = b.ride_date;
    if (rosterLines.length) rideDate = dOnly(rosterLines[0].ride_date);
    else if (b.shift_date) rideDate = legDate(shift, b.direction, b.shift_date);
    if (!isDate(rideDate)) return fail(res, 400, "ride_date must be YYYY-MM-DD");
    // QA-2026-11 E15: an employee rides at most one open trip per date + direction
    const clash = await models.etms_trip_stops.findAll({
      where: sc(req, { employee_id: { [Op.in]: empIds }, boarding_status: { [Op.ne]: "no_show" } }),
      include: [{ model: models.etms_trips, required: true, attributes: ["id"], where: sc(req, { ride_date: rideDate, direction: b.direction, status: { [Op.ne]: "cancelled" } }) }],
      attributes: ["employee_id", "trip_id"],
    });
    if (clash.length) {
      const names = clash.map((c) => `${empById[c.employee_id]?.name || c.employee_id} (trip ${c.trip_id})`);
      return res.status(409).json({ ok: false, code: "ALREADY_ON_TRIP", message: `Already on a ${b.direction} trip for ${rideDate}: ${names.join(", ")}` });
    }

    const trip = await models.etms_trips.create({
      tenant_id: req.tenantId, customer_id: b.customer_id, site_id: b.site_id, shift_id: shift.id,
      ride_date: rideDate, direction: b.direction, cab_source: cabSource, vendor_id: vendorId,
      seats_total: b.seats_total || null, is_night: shift.is_night ? 1 : 0, status: "planned",
    });

    const kind = b.direction === "login" ? "pickup" : "drop";
    const n = empIds.length;
    let seq = 0;
    for (const empId of empIds) {
      seq++;
      const e = empById[empId];
      await models.etms_trip_stops.create({
        tenant_id: req.tenantId, trip_id: trip.id, employee_id: empId, seq, kind,
        point_addr: e ? (e.pickup_point || e.home_address) : null,
        lat: e ? (e.pickup_lat ?? e.home_lat) : null,
        lng: e ? (e.pickup_lng ?? e.home_lng) : null,
        is_first: seq === 1 ? 1 : 0, is_last: seq === n ? 1 : 0,
        is_female: e && e.gender === "F" ? 1 : 0,
      });
    }
    trip.seats_filled = n;
    await trip.save();
    for (const rl of rosterLines) { rl.trip_id = trip.id; rl.status = "allocated"; rl.updated_at = new Date(); await rl.save(); }
    await audit(req, "trip", trip.id, "create", null, { stops: n, is_night: trip.is_night });

    const full = await models.etms_trips.findByPk(trip.id, { include: [{ model: models.etms_trip_stops, attributes: { exclude: ["otp_code"] } }] });
    ok(res, { trip: full });
  } catch (e) { failE(res, e); }
});

/**
 * Allocate a cab + driver (+ escort) to a trip. Enforces:
 *  - driver/vehicle compliance + availability gate (SOS-6, NAV-2/3) -> 422
 *  - night women-safety: a female first-pickup or last-drop on a night trip
 *    requires an escort (SOS-3/SOS-4, CMP-2) -> 422
 * Optionally reorders stops (recomputing first/last).
 */
router.patch("/trips/:id/assign", async (req, res) => {
  try {
    const trip = await models.etms_trips.findOne({ where: sc(req, { id: Number(req.params.id) }) });
    if (!trip) return fail(res, 404, "Trip not found");
    // QA-2026-11 E40: a running, finished or billed trip cannot be re-allocated
    if (!["planned", "allocated", "dispatched"].includes(trip.status)) return res.status(409).json({ ok: false, code: "BAD_TRIP_STATUS", message: `This trip is ${trip.status} and cannot be re-allocated` });
    const before = trip.toJSON();
    const b = req.body || {};
    const onDate = dOnly(trip.ride_date);
    if (b.vendor_id != null && b.vendor_id !== "") {
      const v = await models.vendors.findOne({ where: sc(req, { id: Number(b.vendor_id) || 0 }), attributes: ["id"] });
      if (!v) return fail(res, 404, "Vendor not found");
    }
    if (b.escort_id) {
      const es = await models.etms_escorts.findOne({ where: sc(req, { id: Number(b.escort_id) || 0 }), attributes: ["id"] });
      if (!es) return fail(res, 404, "Escort not found");
    }

    // optional stop reorder (first/last recomputed)
    if (Array.isArray(b.stop_order) && b.stop_order.length) {
      const stops = await models.etms_trip_stops.findAll({ where: sc(req, { trip_id: trip.id }) });
      const n = b.stop_order.length;
      for (let idx = 0; idx < b.stop_order.length; idx++) {
        const s = stops.find((x) => x.id === b.stop_order[idx]);
        if (!s) continue;
        s.seq = idx + 1; s.is_first = idx === 0 ? 1 : 0; s.is_last = idx === n - 1 ? 1 : 0;
        s.updated_at = new Date(); await s.save();
      }
    }

    // compliance gate
    if (b.driver_id) {
      const dr = await models.drivers.findOne({ where: sc(req, { id: b.driver_id }) });
      const issues = driverIssues(dr, onDate);
      if (issues.length) return res.status(422).json({ ok: false, code: "DRIVER_NOT_ELIGIBLE", issues, message: `Driver cannot be assigned: ${issues.join(", ")}` });
    }
    if (b.vehicle_id) {
      const v = await models.fleet_vehicles.findOne({ where: sc(req, { id: b.vehicle_id }) });
      const issues = vehicleIssues(v, onDate);
      if (issues.length) return res.status(422).json({ ok: false, code: "VEHICLE_NOT_ELIGIBLE", issues, message: `Vehicle cannot be assigned: ${issues.join(", ")}` });
    }

    // night women-safety gate
    const escortId = "escort_id" in b ? b.escort_id : trip.escort_id;
    if (trip.is_night) {
      const flagged = await models.etms_trip_stops.findOne({
        where: sc(req, { trip_id: trip.id, is_female: 1, [Op.or]: [{ is_first: 1 }, { is_last: 1 }] }),
      });
      if (flagged && !escortId) {
        return res.status(422).json({
          ok: false, code: "ESCORT_REQUIRED",
          message: "Night-safety rule: a woman employee is first pickup or last drop. Assign an escort, or reorder so she is not first or last.",
        });
      }
    }

    for (const k of ["cab_source", "vendor_id", "vehicle_id", "vehicle_label", "driver_id", "escort_id", "seats_total"]) {
      if (k in b) trip[k] = b[k];
    }
    // a dispatched trip keeps its status (OTPs stay valid); otherwise it is allocated
    if (trip.status !== "dispatched") trip.status = "allocated";
    trip.updated_at = new Date();
    await trip.save();
    await audit(req, "trip", trip.id, "assign", before, trip.toJSON());
    // NOT-14 compliance per-trip notice: vehicle + driver + shift on cab allocation.
    const dr = trip.driver_id ? await models.drivers.findByPk(trip.driver_id) : null;
    await fire(req, "etms.cab_allocated", {
      vars: {
        shift_date: dOnly(trip.ride_date), driver_name: dr?.name, driver_phone: dr?.phone_number,
        vehicle_number: trip.vehicle_label || (dr && dr.vehicle_label) || "", co_passengers: trip.seats_filled,
      },
    });
    const full = await models.etms_trips.findByPk(trip.id, { include: [{ model: models.etms_trip_stops, attributes: { exclude: ["otp_code"] } }] });
    ok(res, { trip: full });
  } catch (e) { failE(res, e); }
});

/** Dispatch: generate a per-stop boarding OTP and open the run for the driver. */
router.post("/trips/:id/dispatch", async (req, res) => {
  const r = await runOp(res, () => ops.dispatchTrip({ tenantId: req.tenantId, tripId: Number(req.params.id), actor: adminActor(req) }));
  if (r) ok(res, r);
});

/** Driver opens the run (mirrors the duty-slip open: GPS + time). */
router.post("/trips/:id/start", async (req, res) => {
  const b = req.body || {};
  const trip = await runOp(res, () => ops.startTrip({ tenantId: req.tenantId, tripId: Number(req.params.id), actor: adminActor(req), lat: b.lat, lng: b.lng }));
  if (trip) ok(res, { trip });
});

/** Dual-OTP boarding, gated by geofence to the stop (DSP-3). */
router.post("/stops/:id/board", async (req, res) => {
  const b = req.body || {};
  const stop = await runOp(res, () => ops.boardStop({ tenantId: req.tenantId, stopId: Number(req.params.id), otp: b.otp, lat: b.lat, lng: b.lng, actor: adminActor(req) }));
  if (stop) ok(res, { stop });
});

/** No-show: the driver must have waited the minimum window (evidence: GPS). */
router.post("/stops/:id/no-show", async (req, res) => {
  const b = req.body || {};
  const r = await runOp(res, () => ops.noShowStop({ tenantId: req.tenantId, stopId: Number(req.params.id), reason: b.reason, actor: adminActor(req) }));
  if (r) ok(res, r);
});

/** Close the run: trip-sheet (distance from pings when odometer absent). */
router.post("/trips/:id/end", async (req, res) => {
  const b = req.body || {};
  const trip = await runOp(res, () => ops.endTrip({ tenantId: req.tenantId, tripId: Number(req.params.id), distance_km: b.distance_km, actor: adminActor(req) }));
  if (trip) ok(res, { trip });
});

/** GPS ingestion from the driver app (batch from the native outbox). */
router.post("/gps", async (req, res) => {
  const b = req.body || {};
  const pings = Array.isArray(b) ? b : (Array.isArray(b.pings) ? b.pings : (b.trip_id ? [b] : []));
  const r = await runOp(res, () => ops.ingestGps({ tenantId: req.tenantId, pings }));
  if (r) ok(res, r);
});

// ---- trip reads + tower-live ----
router.get("/trips", async (req, res) => {
  try {
    const where = sc(req, {});
    for (const k of ["site_id", "driver_id"]) if (req.query[k]) where[k] = Number(req.query[k]);
    if (req.query.status) where.status = req.query.status;
    if (req.query.ride_date) where.ride_date = req.query.ride_date;
    const rows = await models.etms_trips.findAll({ where, order: [["ride_date", "DESC"], ["id", "DESC"]], limit: Math.min(500, Number(req.query.limit) || 200) });
    ok(res, { trips: rows });
  } catch (e) { failE(res, e); }
});

router.get("/trips/:id", async (req, res) => {
  try {
    const trip = await models.etms_trips.findOne({
      where: sc(req, { id: Number(req.params.id) }),
      include: [
        // QA-2026-11 P0-9 / P1-15: the boarding OTP never leaves the employee's own app
        { model: models.etms_trip_stops, attributes: { exclude: ["otp_code"] } },
        { model: models.drivers, attributes: ["id", "name", "phone_number", "vehicle_label"] },
        { model: models.fleet_vehicles, attributes: ["id", "registration_number", "vehicle_class", "seats"] },
      ],
    });
    if (!trip) return fail(res, 404, "Trip not found");
    const issued = new Set((await models.etms_trip_stops.findAll({ where: sc(req, { trip_id: trip.id, otp_code: { [Op.ne]: null } }), attributes: ["id"] })).map((x) => x.id));
    const out = trip.toJSON();
    out.etms_trip_stops = (out.etms_trip_stops || []).map((st) => ({ ...st, otp_issued: issued.has(st.id) }));
    ok(res, { trip: out });
  } catch (e) { failE(res, e); }
});

router.get("/tower/live", async (req, res) => {
  try {
    const trips = await models.etms_trips.findAll({ where: sc(req, { status: { [Op.in]: ["dispatched", "arriving", "on_trip"] } }), order: [["id", "DESC"]] });
    const out = [];
    for (const t of trips) {
      const last = await models.etms_gps_pings.findOne({ where: sc(req, { trip_id: t.id }), order: [["recorded_at", "DESC"]] });
      out.push({ trip: t, last: last ? { lat: last.lat, lng: last.lng, speed_kmph: last.speed_kmph, recorded_at: last.recorded_at } : null });
    }
    ok(res, { live: out });
  } catch (e) { failE(res, e); }
});

// ---- WS-E: control-tower alerts (overspeed / halt) + trip replay ----
router.get("/tower/alerts", async (req, res) => {
  try {
    const where = sc(req, {});
    if (req.query.trip_id) where.trip_id = Number(req.query.trip_id);
    if (req.query.unacked === "1") where.acknowledged = 0;
    const rows = await models.etms_alerts.findAll({ where, order: [["at", "DESC"]], limit: 200 });
    ok(res, { alerts: rows });
  } catch (e) { failE(res, e); }
});

router.post("/tower/alerts/:id/ack", async (req, res) => {
  try {
    const a = await models.etms_alerts.findOne({ where: sc(req, { id: Number(req.params.id) }) });
    if (!a) return fail(res, 404, "Alert not found");
    a.acknowledged = 1; a.ack_by = req.admin?.email || null; a.ack_at = new Date();
    await a.save();
    ok(res, { alert: a });
  } catch (e) { failE(res, e); }
});

/** Road distance between two points, using THIS tenant's Google Maps key
 *  (services/tenant-config.mapsKey) when they have set one, else the shared
 *  platform key, else a haversine fallback. Powers route/ETA in allocation. */
router.get("/geo/distance", async (req, res) => {
  try {
    const q = req.query;
    const key = await tenantCfg.mapsKey(req.tenantId);
    const km = await distance.getDistanceKm({
      pickup: q.from, drop: q.to,
      pickup_lat: q.from_lat, pickup_long: q.from_lng, drop_lat: q.to_lat, drop_long: q.to_lng,
    }, key);
    ok(res, { km, using: key ? "google" : "haversine" });
  } catch (e) { failE(res, e); }
});

router.get("/trips/:id/replay", async (req, res) => {
  try {
    const trip = await models.etms_trips.findOne({ where: sc(req, { id: Number(req.params.id) }) });
    if (!trip) return fail(res, 404, "Trip not found");
    const pings = await models.etms_gps_pings.findAll({ where: sc(req, { trip_id: trip.id }), order: [["recorded_at", "ASC"]], attributes: ["lat", "lng", "speed_kmph", "heading", "recorded_at"] });
    const alerts = await models.etms_alerts.findAll({ where: sc(req, { trip_id: trip.id }), order: [["at", "ASC"]] });
    ok(res, { trip: { id: trip.id, status: trip.status, distance_km: trip.distance_km }, path: pings, alerts });
  } catch (e) { failE(res, e); }
});

// ======================================================================
// WS-H, notification producers  +  WS-F1, SOS capture and lifecycle
// ======================================================================
/**
 * Fire a catalogued ETMS event. Safe by construction: the events ship
 * live:false, so emit() returns { reason:"rule_disabled" } and sends nothing
 * until an operator switches the rule on and supplies templates + provider
 * (M4). Wrapped so a messaging fault never breaks the operational write.
 */
async function fire(req, eventKey, payload) {
  try { const notify = require("../services/notify"); return await notify.emit(req, eventKey, payload || {}); }
  catch (_) { return null; }
}
const empContact = (e) => (e ? { name: e.name, phone: e.phone, email: e.email } : {});
const mapLink = (lat, lng) => (lat != null && lng != null ? `https://maps.google.com/?q=${lat},${lng}` : "");

/** Drop confirmation for a stop (completes the attendance lifecycle, ATT-3). */
router.post("/stops/:id/drop", async (req, res) => {
  const b = req.body || {};
  const stop = await runOp(res, () => ops.dropStop({ tenantId: req.tenantId, stopId: Number(req.params.id), lat: b.lat, lng: b.lng, actor: adminActor(req) }));
  if (stop) ok(res, { stop });
});

/** SOS capture (WS-F1 / SOS-1,2). The one event that fans out to every channel
 *  and ignores opt-out; here we record it and fire it. */
router.post("/sos", async (req, res) => {
  const b = req.body || {};
  const ev = await runOp(res, () => ops.raiseSos({
    tenantId: req.tenantId, tripId: b.trip_id || null, kind: b.raised_by_kind,
    byId: b.raised_by_id, employeeId: b.employee_id, lat: b.lat, lng: b.lng, actor: adminActor(req),
  }));
  if (ev) ok(res, { sos_id: ev.id, sos: ev });
});

router.get("/sos", async (req, res) => {
  try {
    const where = sc(req, {});
    if (req.query.status) where.status = req.query.status;
    const rows = await models.etms_sos_events.findAll({ where, order: [["raised_at", "DESC"]], limit: 200 });
    ok(res, { sos: rows });
  } catch (e) { failE(res, e); }
});

router.post("/sos/:id/ack", async (req, res) => {
  try {
    const ev = await models.etms_sos_events.findOne({ where: sc(req, { id: Number(req.params.id) }) });
    if (!ev) return fail(res, 404, "SOS not found");
    ev.status = "acknowledged";
    ev.ack_at = new Date();
    ev.ack_by = req.admin?.email || null;
    ev.ack_secs = Math.round((Date.now() - new Date(ev.raised_at).getTime()) / 1000);
    ev.updated_at = new Date();
    await ev.save();
    await audit(req, "sos", ev.id, "ack", null, { ack_secs: ev.ack_secs });
    ok(res, { sos: ev });
  } catch (e) { failE(res, e); }
});

router.post("/sos/:id/resolve", async (req, res) => {
  try {
    const ev = await models.etms_sos_events.findOne({ where: sc(req, { id: Number(req.params.id) }) });
    if (!ev) return fail(res, 404, "SOS not found");
    ev.status = (req.body && req.body.false_alarm) ? "false_alarm" : "resolved";
    ev.resolved_at = new Date();
    ev.resolved_by = req.admin?.email || null;
    ev.note = (req.body && req.body.note) || ev.note;
    ev.updated_at = new Date();
    await ev.save();
    await audit(req, "sos", ev.id, "resolve", null, { status: ev.status });
    ok(res, { sos: ev });
  } catch (e) { failE(res, e); }
});

/** Night-window safety board (TRK-9): live night trips with female-onboard and
 *  escort-onboard flags, so the control room can watch the at-risk runs. */
router.get("/sos/night-board", async (req, res) => {
  try {
    const trips = await models.etms_trips.findAll({
      where: sc(req, { is_night: 1, status: { [Op.in]: ["dispatched", "arriving", "on_trip"] } }),
      include: [{ model: models.etms_trip_stops, attributes: ["id", "seq", "is_first", "is_last", "is_female", "boarding_status"] }],
      order: [["id", "DESC"]],
    });
    const board = trips.map((t) => ({
      trip_id: t.id, ride_date: t.ride_date, status: t.status,
      has_escort: !!t.escort_id,
      female_onboard: (t.etms_trip_stops || []).some((s) => s.is_female === 1),
      female_first_or_last: (t.etms_trip_stops || []).some((s) => s.is_female === 1 && (s.is_first === 1 || s.is_last === 1)),
    }));
    ok(res, { night_board: board });
  } catch (e) { failE(res, e); }
});

// ======================================================================
// WS-I: transport billing (client GST invoice + vendor payout + chargeback)
// ======================================================================
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
function monthRange(period) {
  const [y, m] = String(period).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${period}-01`, `${period}-${String(last).padStart(2, "0")}`];
}

/**
 * Month close for a client. Prices completed trips off a rate card
 * (per_trip + per_km, GST default 5% for cab SAC 9964), splits vendor payouts,
 * and attributes cost to cost centres via the stops' employees. Marks trips
 * billed so they are not double-charged. The real GST document lands in
 * corporate_invoices at M4; this computes and returns the invoice.
 */
router.post("/billing/run", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.customer_id || !b.period) return fail(res, 400, "customer_id and period (YYYY-MM) are required");
    // QA-2026-11 E36: a real month, not "2026-13"
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(b.period))) return fail(res, 400, "period must be YYYY-MM, for example 2026-11");
    const rate = b.rate || {};
    const perTrip = Number(rate.per_trip || 0), perKm = Number(rate.per_km || 0);
    const gstPct = rate.gst_pct != null ? Number(rate.gst_pct) : 5;
    const vr = b.vendor_rate || {}; const vTrip = Number(vr.per_trip || 0), vKm = Number(vr.per_km || 0);
    for (const [k, v] of [["rate.per_trip", perTrip], ["rate.per_km", perKm], ["rate.gst_pct", gstPct], ["vendor_rate.per_trip", vTrip], ["vendor_rate.per_km", vKm]]) {
      if (!Number.isFinite(v) || v < 0) return fail(res, 400, `${k} must be a number of zero or more`);
    }
    if (gstPct > 28) return fail(res, 400, "rate.gst_pct cannot be above 28");
    // QA-2026-11 E39: the client must be this tenant's (its GSTIN and state go on the invoice)
    const cust = await assertCustomer(req, b.customer_id);
    const [from, to] = monthRange(b.period);
    // QA-2026-11 P1-16 / E35: only a run that raises the GST document closes the
    // trips. Without create_invoice this is a PREVIEW: computed, nothing written.
    const commit = !!b.create_invoice;

    const computeRun = async (trips) => {
      const tripIds = trips.map((t) => t.id);
      const costOf = (t) => perTrip + perKm * Number(t.distance_km || 0);
      let subtotal = 0; const vendorMap = {};
      for (const t of trips) {
        subtotal += costOf(t);
        if (t.cab_source === "vendor" && t.vendor_id) {
          const v = (vendorMap[t.vendor_id] = vendorMap[t.vendor_id] || { amount: 0, trips: [] });
          v.amount += vTrip + vKm * Number(t.distance_km || 0); v.trips.push(t.id);
        }
      }
      // cost-centre chargeback: split each trip cost across its stops' cost centres
      const stops = tripIds.length ? await models.etms_trip_stops.findAll({ where: sc(req, { trip_id: { [Op.in]: tripIds } }) }) : [];
      const emps = stops.length ? await models.etms_employees.findAll({ where: sc(req, { id: { [Op.in]: [...new Set(stops.map((x) => x.employee_id))] } }) }) : [];
      const ccByEmp = Object.fromEntries(emps.map((e) => [e.id, e.cost_centre_id || 0]));
      const stopsByTrip = {}; for (const x of stops) (stopsByTrip[x.trip_id] = stopsByTrip[x.trip_id] || []).push(x);
      const ccMap = {};
      for (const t of trips) {
        const ss = stopsByTrip[t.id] || []; if (!ss.length) continue;
        const share = costOf(t) / ss.length;
        for (const x of ss) { const cc = ccByEmp[x.employee_id] || 0; ccMap[cc] = (ccMap[cc] || 0) + share; }
      }
      const split = invoiceNo.gstSplit({ taxable: r2(subtotal), pct: gstPct, supplierState: null, placeOfSupply: cust.home_state || null });
      const gst = r2(split.tax_total);
      return { tripIds, subtotal: r2(subtotal), split, gst, total: r2(r2(subtotal) + gst), vendorMap, ccMap };
    };
    const shape = (trips, c, invoice, vendorBills, preview) => ({
      period: b.period, trip_count: trips.length, preview,
      client: { subtotal: c.subtotal, gst_pct: gstPct, gst: c.gst, total: c.total },
      invoice,
      vendor_payouts: Object.entries(c.vendorMap).map(([id, v]) => ({ vendor_id: Number(id), amount: r2(v.amount), trip_count: v.trips.length, ...(vendorBills[id] ? { vendor_bill_id: vendorBills[id].id, bill_no: vendorBills[id].bill_no } : {}) })),
      by_cost_centre: Object.entries(c.ccMap).map(([cc, amt]) => ({ cost_centre_id: Number(cc) || null, amount: r2(amt) })),
      ...(preview ? { note: "Preview only. Run again with create_invoice to raise the GST invoice, record vendor bills and mark the trips billed." } : {}),
    });
    const tripWhere = sc(req, { customer_id: cust.id, status: "completed", ride_date: { [Op.between]: [from, to] } });
    const empty = { period: b.period, trip_count: 0, preview: !commit, client: { subtotal: 0, gst: 0, total: 0 }, vendor_payouts: [], by_cost_centre: [] };

    if (!commit) {
      const trips = await models.etms_trips.findAll({ where: tripWhere });
      if (!trips.length) return ok(res, empty);
      return ok(res, shape(trips, await computeRun(trips), null, {}, true));
    }

    // QA-2026-11 P0-8 + rule 7: invoice, trip status and vendor bills in ONE
    // transaction. The completed trips are row-locked, and the status flip is a
    // conditional UPDATE, so a concurrent or repeated run can never bill a trip twice.
    const tenant = await models.tenants.findByPk(req.tenantId).catch(() => null);
    const result = await sequelize.transaction(async (t) => {
      const trips = await models.etms_trips.findAll({ where: tripWhere, transaction: t, lock: t.LOCK.UPDATE });
      if (!trips.length) return null;
      const c = await computeRun(trips);
      const no = (await invoiceNo.nextInvoiceNo(req.tenantId, new Date(), { transaction: t })).invoice_no;
      const cgst = c.split.intra ? r2(c.split.rows[0].amount) : 0;
      const sgst = c.split.intra ? r2(c.split.rows[1].amount) : 0;
      const igst = c.split.intra ? 0 : r2(c.split.rows[0].amount);
      const inv = await models.corporate_invoices.create({
        tenant_id: req.tenantId, invoice_no: no, client_id: cust.id,
        period_label: b.period, trip_count: trips.length,
        subtotal: c.subtotal, gst: c.gst, total: c.total, status: "issued", doc_type: "tax_invoice", sac: "9964",
        invoice_date: new Date().toISOString().slice(0, 10), place_of_supply: cust.home_state || null,
        supplier_gstin: tenant?.gstin || null, buyer_gstin: cust.gstin || null,
        cgst, sgst, igst, issued_at: new Date(), notes: `ETMS employee transport, ${b.period}`,
      }, { transaction: t });
      await models.corporate_invoice_lines.create({
        tenant_id: req.tenantId, invoice_id: inv.id, description: `Employee transport services, ${b.period} (${trips.length} trips)`,
        sac: "9964", qty: trips.length, unit: "trips", amount: c.subtotal, gst_pct: gstPct, tax: c.gst,
        state: cust.home_state || null, service_type: "employee_transport",
      }, { transaction: t });
      const [n] = await models.etms_trips.update(
        { status: "billed", updated_at: new Date() },
        { where: sc(req, { id: { [Op.in]: c.tripIds }, status: "completed" }), transaction: t }
      );
      if (n !== c.tripIds.length) throw new ReqError(409, "Some trips changed while billing ran. Run the billing again.");
      // QA-2026-11 E38: vendor payouts become payable bills, one per vendor per
      // run (bill_no is unique per invoice + vendor, so a retry never doubles it).
      const vendorBills = {};
      for (const [vid, v] of Object.entries(c.vendorMap)) {
        const billNo = `ETMS-${b.period}-${inv.id}-V${vid}`;
        const vendor = await models.vendors.findOne({ where: sc(req, { id: Number(vid) }), attributes: ["id", "name"], transaction: t });
        const [bill] = await models.corporate_vendor_bills.findOrCreate({
          where: { tenant_id: req.tenantId, vendor_id: Number(vid), bill_no: billNo },
          defaults: {
            tenant_id: req.tenantId, vendor_id: Number(vid), vendor_name: vendor?.name || null, bill_no: billNo,
            period_from: from, period_to: to, trip_count: v.trips.length, amount: r2(v.amount),
            client_invoice_id: inv.id, pay_type: "vendor_hire", status: "draft",
            notes: `ETMS vendor payout ${b.period}, trips ${v.trips.join(",")}`.slice(0, 2000),
            created_by: req.admin?.email || null,
          },
          transaction: t,
        });
        vendorBills[vid] = bill;
      }
      return { trips, c, invoice: { id: inv.id, invoice_no: no, total: c.total }, vendorBills };
    });
    if (!result) return ok(res, { ...empty, preview: false });

    await audit(req, "trip", null, "billing_run", null, { period: b.period, trip_count: result.trips.length, total: result.c.total, invoice_no: result.invoice.invoice_no, vendor_bills: Object.values(result.vendorBills).map((x) => x.id) });
    await fire(req, "etms.monthly_invoice", { vars: { client_name: cust.name, period: b.period, trip_count: result.trips.length, invoice_total: result.c.total, invoice_number: result.invoice.invoice_no } });
    ok(res, shape(result.trips, result.c, result.invoice, result.vendorBills, false));
  } catch (e) { failE(res, e); }
});

/** Rate-independent billed-trip summary for a client + period. */
router.get("/billing/summary", async (req, res) => {
  try {
    if (!req.query.customer_id || !req.query.period) return fail(res, 400, "customer_id and period are required");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.period))) return fail(res, 400, "period must be YYYY-MM");
    await assertCustomer(req, req.query.customer_id);
    const [from, to] = monthRange(req.query.period);
    const trips = await models.etms_trips.findAll({ where: sc(req, { customer_id: Number(req.query.customer_id), status: "billed", ride_date: { [Op.between]: [from, to] } }) });
    const km = trips.reduce((s, t) => s + Number(t.distance_km || 0), 0);
    ok(res, { period: req.query.period, billed_trips: trips.length, total_km: r2(km) });
  } catch (e) { failE(res, e); }
});

module.exports = router;
