"use strict";
/**
 * Enterprise Core API: /admin/v1/core  (mounted after admin auth).
 * The single source of truth: Vehicles, Drivers, Fleets, Customers masters +
 * Pricing & Fares. Every other workspace reads THIS data live: the connectivity
 * panel proves it. Tenant-scoped throughout.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const { models, sequelize } = require("../db");
const { MODULES, BY_KEY, WORKSPACES, modulesForWorkspaces } = require("../modules");
const audit = require("../services/audit");
const store = require("../services/docstore");
const { needTenant, TENANT_REQUIRED_MESSAGE } = require("../services/require-tenant");
const { httpError } = require("../lib/async-errors");
const { callerIsAdmin } = require("../services/access");
const { applyPhones } = require("../phone");
// Two handlers below announce themselves through the Notification Center. This
// require was missing, so `notify.emit` threw a ReferenceError inside an async
// route: which Express 4 cannot catch, so the request HUNG instead of failing:
// adding a vendor or a customer from Enterprise Core simply never returned.
const notify = require("../services/notify");
const { clientPortalUrl } = require("../services/tenant-links");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message, extra = {}) => res.status(code).json({ ok: false, message, ...extra });
// QA-2026-11 CC15 / CC20: sc() used to return the bare where-clause when no
// company was in scope, so platform staff without ?tenant_id read EVERY
// tenant's masters and writes hung on tenant_id NOT NULL. It now refuses.
const sc = (req, where = {}) => {
  if (req.tenantId == null) throw httpError(400, TENANT_REQUIRED_MESSAGE, "TENANT_REQUIRED");
  return { ...where, tenant_id: req.tenantId };
};
// Retail fare tables are the website tenant's live prices (no tenant column yet).
router.use("/pricing", require("../services/access").fareOwnerOnly);
// Every other route reads or writes one company's masters: platform staff must
// name the company (tenant_id) or get 400 TENANT_REQUIRED before anything runs.
router.use((req, res, next) => (req.path.startsWith("/pricing") ? next() : needTenant(req, res, next)));
const daysUntil = (d) => (d == null ? null : Math.ceil((new Date(d).getTime() - Date.now()) / 86400000));
const docTone = (days) => (days == null ? "muted" : days < 0 ? "bad" : days <= 30 ? "warn" : "ok");
const docLabel = (days) => (days == null ? "-" : days < 0 ? "Expired" : `${days}d left`);

// The mobile rule lives in api/src/phone.js: one rule for every module,
// so a number typed in Government looks the same as one typed in Corporate.
const applyPhone = (body, field) => applyPhones(body, field);

// ---------------- overview ----------------
router.get("/overview", async (req, res) => {
  const [vehicles, drivers, fleets, customers, vendors] = await Promise.all([
    models.fleet_vehicles.findAll({ where: sc(req, {}) }),
    models.drivers.findAll({ where: sc(req, {}) }),
    models.fleets.count({ where: sc(req, {}) }),
    models.customers.findAll({ where: sc(req, {}), attributes: ["segment"] }),
    models.vendors.count({ where: sc(req, {}) }),
  ]);

  // workspace connectivity: real counts where we have the data
  const [fleetBookings, corpAccounts, govAccounts] = [
    await models.corporate_trips.count({ where: sc(req, { status: { [Op.in]: ["assigned", "on_trip", "awaiting_slip"] } }) }),
    customers.filter((c) => c.segment === "corporate").length,
    customers.filter((c) => c.segment === "government").length,
  ];
  const tenant = req.tenantId ? await models.tenants.findByPk(req.tenantId) : null;
  const entitled = tenant?.workspaces || ["fleet_ops", "corporate", "gov_contracts", "vehicle_rental"];
  const conn = (key, title, sub, note) => ({ key, title, sub, note, status: entitled.includes(key) ? "live" : "ready" });
  const connectivity = [
    conn("fleet_ops", "Fleet Ops", "Vehicles · Drivers · Fleets → booking allotment", `${fleetBookings} live bookings alloted from this master`),
    conn("vehicle_rental", "Vehicle Rental", "Vehicles · Customers → reservations, agreements & returns", `${vehicles.filter((v) => v.veh_status === "active").length} master vehicles available to lease`),
    conn("corporate", "Corporate", "Customers · Cost centres → contracts & ETMS", `${corpAccounts} corporate accounts`),
    conn("corporate_live", "Corporate (Live)", "Clients · Contracts · Rate cards", `${corpAccounts} clients mirrored from Customer Master`),
    conn("gov_contracts", "Government Contracts", "Vehicles · Drivers · Customers → GeM & logbooks", `${govAccounts} govt accounts · logbook vehicles`),
  ];

  // documents needing attention: across drivers (DL, PSV) + vehicles (RC/Ins/PUC/Permit/Fitness)
  const docs = [];
  for (const d of drivers) {
    if (d.dl_expiry) docs.push({ subject: `${d.name} · DL`, date: d.dl_expiry, days: daysUntil(d.dl_expiry) });
    if (d.psv_expiry) docs.push({ subject: `${d.name} · PSV badge`, date: d.psv_expiry, days: daysUntil(d.psv_expiry) });
  }
  const V = [["rc_expiry", "RC"], ["insurance_expiry", "Insurance"], ["puc_expiry", "PUC"], ["permit_expiry", "Permit"], ["fitness_expiry", "Fitness"]];
  for (const v of vehicles) for (const [f, lbl] of V) if (v[f]) docs.push({ subject: `${v.registration_number} · ${lbl}`, date: v[f], days: daysUntil(v[f]) });
  // QA-2026-11 P3 (T44): one expiry window everywhere, the documents one (30 days)
  const attention = docs.filter((x) => x.days != null && x.days <= store.EXPIRING_WINDOW_DAYS).sort((a, b) => a.days - b.days)
    .map((x) => ({ ...x, tone: docTone(x.days), label: docLabel(x.days) }));

  return ok(res, {
    counts: { vehicles: vehicles.length, drivers: drivers.length, fleets, customers: customers.length, vendors },
    connectivity,
    documents: attention.slice(0, 12),
    documents_total: attention.length,
  });
});

// ---------------- QA-2026-11 P2: master validation ----------------
const DRIVER_STATUSES = ["active", "pending", "on_leave", "blocked", "inactive"];
const VEHICLE_STATUSES = ["active", "maintenance", "retired", "inactive"];
const FLEET_STATUSES = ["active", "retired", "inactive"];
const VENDOR_STATUSES = ["active", "on_hold", "blacklisted", "inactive", "blocked"];
const DATE_LABEL = {
  rc_expiry: "RC expiry", insurance_expiry: "Insurance expiry", puc_expiry: "PUC expiry", permit_expiry: "Permit expiry",
  fitness_expiry: "Fitness expiry", dl_expiry: "DL expiry", psv_expiry: "PSV badge expiry",
};
const NON_NEG = ["rate_per_km", "min_km_day", "driver_allowance", "night_charge"];
/**
 * Check a picked master patch before it reaches the database. Throws a 400 with
 * a specific message; returns { warnings } listing expiry dates already in the
 * past (allowed, so a lapsed paper can be recorded, but flagged).
 */
function checkMaster(data, kind) {
  const warnings = [];
  for (const f of Object.keys(data)) {
    if (!DATE_COLS.has(f) || data[f] == null) continue;
    const v = store.cleanDate(data[f]);
    if (v === undefined) throw httpError(400, `${DATE_LABEL[f] || f} must be a real date (YYYY-MM-DD), not "${String(data[f]).slice(0, 20)}"`);
    data[f] = v;
    if (v && store.expiryState(v).state === "expired") warnings.push({ field: f, message: `${DATE_LABEL[f] || f} ${v} has already passed` });
  }
  if (kind === "driver" && data.driver_status !== undefined && !DRIVER_STATUSES.includes(data.driver_status)) {
    throw httpError(400, `Driver status must be one of: ${DRIVER_STATUSES.join(", ")}`);
  }
  if (kind === "vehicle" && data.veh_status !== undefined && !VEHICLE_STATUSES.includes(data.veh_status)) {
    throw httpError(400, `Vehicle status must be one of: ${VEHICLE_STATUSES.join(", ")}`);
  }
  if (kind === "vendor" && data.vendor_status !== undefined && !VENDOR_STATUSES.includes(data.vendor_status)) {
    throw httpError(400, `Vendor status must be one of: ${VENDOR_STATUSES.join(", ")}`);
  }
  if (data.seats !== undefined && data.seats !== null && data.seats !== "") {
    const n = Number(data.seats);
    if (!Number.isInteger(n) || n <= 0 || n > 100) throw httpError(400, "Seats must be a whole number between 1 and 100");
    data.seats = n;
  } else if (data.seats === "") data.seats = null;
  for (const f of NON_NEG) {
    if (data[f] === undefined || data[f] === null || data[f] === "") { if (data[f] === "") data[f] = null; continue; }
    const n = Number(data[f]);
    if (!Number.isFinite(n) || n < 0) throw httpError(400, `${f.replace(/_/g, " ")} must be a number of 0 or more`);
    data[f] = n;
  }
  return { warnings };
}
/** A driver phone is an identity (OTP login, duty slips): one per company. */
// Compared on the national 10 digits, so "+91 90000 00014", "090000 00014" and
// "9000000014" are one number even on rows saved before the phone rule existed.
const phone10 = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length > 10 ? d.slice(-10) : d.replace(/^0+/, ""); };
async function duplicatePhone(req, phone, exceptId) {
  const n = phone10(phone);
  if (n.length < 10) return null;
  const where = sc(req, { phone_number: { [Op.like]: `%${n.slice(-4)}` } });
  if (exceptId) where.id = { [Op.ne]: exceptId };
  const rows = await models.drivers.findAll({ where, attributes: ["id", "name", "driver_code", "phone_number"], limit: 200 });
  return rows.find((r) => phone10(r.phone_number) === n) || null;
}
const VEH_AUDIT = ["registration_number", "vehicle_class", "brand_model", "ownership", "vendor_id", "seats", "fleet_id", "assigned_driver_id", "veh_status", "rc_expiry", "insurance_expiry", "puc_expiry", "permit_expiry", "fitness_expiry"];
const DRV_AUDIT = ["driver_code", "name", "phone_number", "licence_number", "dl_expiry", "psv_expiry", "vendor_id", "assigned_vehicle_id", "fleet_id", "driver_status", "rate_per_km", "min_km_day", "driver_allowance", "night_charge"];
const istDate = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

async function emitVehicleDeactivated(req, v, reason) {
  const vendor = v.vendor_id ? await models.vendors.findOne({ where: sc(req, { id: v.vendor_id }), attributes: ["name"] }) : null;
  await notify.emit(req, "core.vehicle_deactivated", {
    entity: { type: "vehicle", id: v.id },
    hints: { vendor_id: v.vendor_id || undefined },
    vars: {
      vehicle_number: v.registration_number, vehicle_model: v.brand_model || v.vehicle_class || "",
      vendor_name: vendor?.name || v.vendor || "", owner_name: vendor?.name || v.vendor || "",
      reason: reason || "", deactivated_on: istDate(), deactivated_by: req.admin?.name || "",
    },
  });
}
async function emitDriverDeactivated(req, d, reason) {
  await notify.emit(req, "core.driver_deactivated", {
    entity: { type: "driver", id: d.id },
    hints: { driver_id: d.id, vendor_id: d.vendor_id || undefined },
    vars: {
      driver_name: d.name, driver_phone: d.phone_number || "", reason: reason || "",
      deactivated_on: istDate(), deactivated_by: req.admin?.name || "",
    },
  });
}

// ---------------- vehicles master ----------------
function vehicleRow(v) {
  return {
    id: v.id, registration_number: v.registration_number, vehicle_class: v.vehicle_class, brand_model: v.brand_model,
    ownership: v.ownership, vendor: v.vendor, home_city: v.home_city, fleet_id: v.fleet_id,
    fleet_name: v.fleet?.name, assigned_driver_id: v.assigned_driver_id, driver_name: v.assigned_driver?.name,
    driver_code: v.assigned_driver?.driver_code, veh_status: v.veh_status,
  };
}
/**
 * Where a master row is actually WORKING, as plain counts per workspace:
 * a vehicle on 1 GeM deployment and 26 fleet bookings shows "Gov 1 · Fleet 26".
 * Corporate stays honest: its trips carry no vehicle link (known gap), so
 * only drivers can count corporate engagements.
 */
async function connectionCounts(req) {
  // The database groups the counts (COUNT ... GROUP BY the foreign key), so a
  // vehicle / driver / vendor list never loads the booking, gov and corporate
  // tables into memory. At crore scale this is the difference between a full
  // table scan on every list load and a small indexed aggregate.
  const countBy = async (model, col) => {
    const rows = await model.count({ where: sc(req, {}), col, group: [col] });
    const m = {};
    for (const r of rows) { const k = r[col]; if (k != null) m[k] = Number(r.count) || 0; }
    return m;
  };
  const [vehGov, drvGov, venGov, drvCorp, vehFleet, drvFleet] = await Promise.all([
    countBy(models.gov_vehicle_deployments, "vehicle_id"),
    countBy(models.gov_driver_enrolments, "driver_id"),
    countBy(models.gov_contracts, "vendor_id"),
    countBy(models.corporate_trips, "driver_id"),
    countBy(models.trip_bookings_offline, "assign_vehicle_id"),
    countBy(models.trip_bookings_offline, "assign_driver_id"),
  ]);
  return { vehGov, vehFleet, drvGov, drvFleet, drvCorp, venGov };
}

// Opt-in pagination: no page/limit returns the list as before but with a hard
// safety cap, so a pathological tenant can never pull an unbounded set into
// memory; page/limit paginates. `total` is always returned so a list screen can
// gain a pager without the endpoint changing again.
function pageParams(req, cap = 10000) {
  const paged = req.query.page != null || req.query.limit != null;
  const limit = paged ? Math.min(cap, Math.max(1, Number(req.query.limit) || 100)) : cap;
  const page = paged ? Math.max(1, Number(req.query.page) || 1) : 1;
  return { limit, offset: (page - 1) * limit, page };
}

router.get("/vehicles", async (req, res) => {
  const where = sc(req, {});
  if (req.query.status && req.query.status !== "all") where.veh_status = req.query.status;
  const { limit, offset, page } = pageParams(req);
  // the KPI pass reads only the columns it counts, alongside the page itself
  const [vehicles, total, links, all] = await Promise.all([
    models.fleet_vehicles.findAll({
      where, order: [["registration_number", "ASC"]], limit, offset,
      include: [{ model: models.fleets }, { model: models.drivers, as: "assigned_driver", attributes: ["name", "driver_code"] }],
    }),
    models.fleet_vehicles.count({ where }),
    connectionCounts(req),
    models.fleet_vehicles.findAll({ where: sc(req, {}), raw: true,
      attributes: ["veh_status", "assigned_driver_id", "rc_expiry", "insurance_expiry", "puc_expiry", "permit_expiry", "fitness_expiry"] }),
  ]);
  const docExpiring = all.filter((v) => [v.rc_expiry, v.insurance_expiry, v.puc_expiry, v.permit_expiry, v.fitness_expiry].some((d) => d && daysUntil(d) <= 30)).length;
  return ok(res, {
    vehicles: vehicles.map((v) => ({
      ...vehicleRow(v),
      links: { gov: links.vehGov[v.id] || 0, fleet: links.vehFleet[v.id] || 0 },
    })),
    total, page, limit,
    kpis: {
      total: all.length,
      active: all.filter((v) => v.veh_status === "active").length,
      unassigned: all.filter((v) => v.veh_status === "active" && !v.assigned_driver_id).length,
      docs_expiring: docExpiring,
    },
  });
});

router.get("/vehicles/:id", async (req, res) => {
  const v = await models.fleet_vehicles.findOne({
    where: sc(req, { id: req.params.id }),
    include: [{ model: models.fleets }, { model: models.drivers, as: "assigned_driver" }],
  });
  if (!v) return fail(res, 404, "Vehicle not found");
  const docs = [["RC", v.rc_expiry], ["Insurance", v.insurance_expiry], ["PUC", v.puc_expiry], ["Permit", v.permit_expiry], ["Fitness", v.fitness_expiry]]
    .map(([k, d]) => ({ kind: k, date: d, days: daysUntil(d), tone: docTone(daysUntil(d)), label: docLabel(daysUntil(d)) }));
  const bookings = await models.trip_bookings_offline.count({ where: sc(req, { assign_vehicle_id: v.id }) });
  const latest = await models.trip_bookings_offline.findOne({ where: sc(req, { assign_vehicle_id: v.id }), order: [["id", "DESC"]] });
  const bookingRows = await models.trip_bookings_offline.findAll({
    where: sc(req, { assign_vehicle_id: v.id }), order: [["id", "DESC"]], limit: 8,
  });
  const short = (s) => String(s || "").split(",")[0];
  return ok(res, {
    vehicle: { ...vehicleRow(v), fuel_type: v.fuel_type },
    driver: v.assigned_driver ? { id: v.assigned_driver.id, name: v.assigned_driver.name, driver_code: v.assigned_driver.driver_code, phone: v.assigned_driver.phone_number } : null,
    fleet: v.fleet ? { id: v.fleet.id, code: v.fleet.fleet_code, name: v.fleet.name } : null,
    docs,
    usage: { fleet_ops_bookings: bookings, latest_booking: latest ? latest.order_id || `BK-${latest.id}` : null, is_owned: v.ownership === "owned" },
    allocations: {
      fleet_ops: {
        count: bookings,
        rows: bookingRows.map((b) => ({
          ref: b.order_id || `BK-${b.id}`, id: b.id,
          route: `${short(b.pickup_address)}${b.drop_address ? " → " + short(b.drop_address) : ""}`,
          date: b.booked_date, amount: b.grand_total,
          status: ["", "Unassigned", "Driver assigned", "Completed", "Cancelled"][Number(b.status)] || "-",
        })),
      },
      // corporate_trips stores vehicle_label / vehicle_class as free text, with
      // no FK to fleet_vehicles: so corporate usage genuinely cannot be joined
      // to this row yet. Saying so beats showing a confident zero.
      corporate: { linkable: false, note: "Corporate trips record a vehicle class, not a specific vehicle" },
    },
  });
});

const VEH_FIELDS = ["registration_number", "vehicle_class", "brand_model", "ownership", "vendor", "vendor_id", "seats", "home_city", "fleet_id", "assigned_driver_id", "veh_status", "fuel_type", "rc_expiry", "insurance_expiry", "puc_expiry", "permit_expiry", "fitness_expiry", "vehicle_type_id"];
const DATE_COLS = new Set(["rc_expiry", "insurance_expiry", "puc_expiry", "permit_expiry", "fitness_expiry", "dl_expiry", "psv_expiry"]);
function pickFields(body, fields) {
  const data = {};
  for (const f of fields) {
    if (body[f] === undefined) continue;
    let val = body[f];
    if (DATE_COLS.has(f) && (val === "" || val === "Invalid date")) val = null;
    if ((f === "fleet_id" || f === "assigned_driver_id" || f === "vehicle_type_id") && (val === "" || val == null)) val = f === "vehicle_type_id" ? val : null;
    data[f] = val;
  }
  return data;
}

// A registration IS the vehicle: GJ18-BT-9767 and GJ18BT9767 are one cab, and
// letting both into the master split one Bolero's money across two ids until
// migrate-vehicle-dedupe merged them back. The unique index on
// (tenant_id, registration_norm) is the actual guarantee; this lookup exists so
// the operator gets the plate and the row that already holds it instead of a
// duplicate-key error, and so an edit cannot rename one cab onto another.
const regNorm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
async function duplicateReg(req, reg, exceptId) {
  const norm = regNorm(reg);
  if (!norm) return null;
  const all = await models.fleet_vehicles.findAll({ where: sc(req, {}), attributes: ["id", "registration_number"] });
  return all.find((v) => regNorm(v.registration_number) === norm && String(v.id) !== String(exceptId)) || null;
}

router.post("/vehicles", async (req, res) => {
  const b = req.body || {};
  if (!b.registration_number) return fail(res, 400, "registration_number is required");
  const clash = await duplicateReg(req, b.registration_number);
  if (clash) return fail(res, 409, `${clash.registration_number} is already in the master (vehicle #${clash.id}): same registration, different spacing`);
  const data = pickFields(b, VEH_FIELDS.filter((f) => f !== "vehicle_type_id"));
  const { warnings } = checkMaster(data, "vehicle");
  const vt = b.vehicle_type_id || (await defaultVehicleType(req, b.vehicle_class));
  const v = await models.fleet_vehicles.create({ tenant_id: req.tenantId, vehicle_type_id: vt, veh_status: "active", availability: "available", status: 1, ...data, vehicle_type_id: vt });
  await audit.log(req, { action: "core.vehicle_created", entity_type: "vehicle", entity_id: v.id, after: audit.snap(v, VEH_AUDIT) });
  return ok(res, { vehicle: vehicleRow(v), warnings });
});
router.patch("/vehicles/:id", async (req, res) => {
  const v = await models.fleet_vehicles.findOne({ where: sc(req, { id: req.params.id }) });
  if (!v) return fail(res, 404, "Vehicle not found");
  const b = req.body || {};
  if (b.registration_number !== undefined) {
    const clash = await duplicateReg(req, b.registration_number, v.id);
    if (clash) return fail(res, 409, `${clash.registration_number} is already in the master (vehicle #${clash.id}): same registration, different spacing`);
  }
  const data = pickFields(b, VEH_FIELDS);
  const { warnings } = checkMaster(data, "vehicle");
  const before = audit.snap(v, VEH_AUDIT);
  await v.update({ ...data, updated_at: new Date() });
  await audit.log(req, { action: "core.vehicle_updated", entity_type: "vehicle", entity_id: v.id, ...audit.diff(before, audit.snap(v, VEH_AUDIT)) });
  if (before.veh_status === "active" && data.veh_status && data.veh_status !== "active") await emitVehicleDeactivated(req, v, b.reason || `Status set to ${data.veh_status}`);
  return ok(res, { vehicle: vehicleRow(v), warnings });
});
/** QA-2026-11: switch a vehicle off (kept for history), unlink its driver, tell ops. */
router.post("/vehicles/:id/deactivate", async (req, res) => {
  const v = await models.fleet_vehicles.findOne({ where: sc(req, { id: req.params.id }) });
  if (!v) return fail(res, 404, "Vehicle not found");
  if (v.veh_status === "inactive") return fail(res, 400, `${v.registration_number} is already inactive`);
  const before = audit.snap(v, VEH_AUDIT);
  if (v.assigned_driver_id) await models.drivers.update({ assigned_vehicle_id: null, vehicle_label: null }, { where: sc(req, { id: v.assigned_driver_id, assigned_vehicle_id: v.id }) });
  await v.update({ veh_status: "inactive", assigned_driver_id: null, updated_at: new Date() });
  const reason = String(req.body?.reason || "").slice(0, 200);
  await audit.log(req, { action: "core.vehicle_deactivated", entity_type: "vehicle", entity_id: v.id, before, after: { ...audit.snap(v, VEH_AUDIT), reason } });
  await emitVehicleDeactivated(req, v, reason);
  return ok(res, { vehicle: vehicleRow(v) });
});
async function defaultVehicleType(req, cls) {
  // a class that IS a master category binds to it directly: that's the whole
  // point of picking from the master; the alias map only covers the historic
  // spellings the fleet was typed with before the picker existed
  if (cls) {
    const exact = await models.vehicle_types.findOne({ where: { name: String(cls).trim() } });
    if (exact) return exact.id;
  }
  const map = { Hatchback: "Hatch Back", HATCHBACK: "Hatch Back", Innova: "SUV", MUV: "SUV", Bolero: "SUV", "P.SEDAN": "Sedan" };
  const name = map[cls] || "Sedan";
  const t = await models.vehicle_types.findOne({ where: { name } });
  return t?.id || 1;
}

/**
 * Vehicle categories: the master, not a hardcoded array.
 *
 * `vehicle_types` is the fare master (Hatch Back / Sedan / SUV), but the fleet
 * has been carrying free-text classes the master never had: MUV, Bolero,
 * P.SEDAN. Dropping those from the picker would make existing cabs
 * unselectable, so the list is the master PLUS whatever the fleet already uses,
 * with `in_master` saying which is which. Adding a category writes to the fare
 * master, so a new class can be priced the day it exists.
 */
router.get("/vehicle-classes", async (req, res) => {
  const [types, used] = await Promise.all([
    models.vehicle_types.findAll({ where: { status: 1 }, order: [["id", "ASC"]] }),
    models.fleet_vehicles.findAll({ where: sc(req, {}), attributes: ["vehicle_class"], group: ["vehicle_class"] }),
  ]);
  const seen = new Set();
  const classes = [];
  for (const t of types) {
    if (!t.name || seen.has(t.name.toLowerCase())) continue;
    seen.add(t.name.toLowerCase());
    classes.push({ name: t.name, seats: t.seat_capacity || null, vehicle_type_id: t.id, in_master: true });
  }
  for (const u of used) {
    const n = (u.vehicle_class || "").trim();
    if (!n || seen.has(n.toLowerCase())) continue;
    seen.add(n.toLowerCase());
    classes.push({ name: n, seats: null, vehicle_type_id: null, in_master: false });
  }
  return ok(res, { classes });
});

router.post("/vehicle-classes", async (req, res) => {
  const name = String(req.body?.name || "").trim();
  if (!name) return fail(res, 400, "Category name is required");
  const dupe = await models.vehicle_types.findOne({ where: { name } });
  if (dupe) return fail(res, 409, `${name} is already a vehicle category`);
  const t = await models.vehicle_types.create({
    name,
    seat_capacity: req.body?.seats ? String(req.body.seats) : null,
    status: 1,
  });
  return ok(res, { vehicle_class: { name: t.name, seats: t.seat_capacity, vehicle_type_id: t.id, in_master: true } });
});

// ---------------- drivers master ----------------
function driverRow(d) {
  return {
    id: d.id, driver_code: d.driver_code, name: d.name, phone_number: d.phone_number, licence_number: d.licence_number,
    dl_expiry: d.dl_expiry, dl_days: daysUntil(d.dl_expiry), dl_tone: docTone(daysUntil(d.dl_expiry)), dl_label: docLabel(daysUntil(d.dl_expiry)),
    vendor: d.vendor, home_city: d.home_city, home_state: d.home_state, driver_status: d.driver_status,
    assigned_vehicle_id: d.assigned_vehicle_id, vehicle_label: d.vehicle_label,
    // what this driver is paid per running km, when he is the one being paid
    rate_per_km: d.rate_per_km, min_km_day: d.min_km_day,
    driver_allowance: d.driver_allowance, night_charge: d.night_charge,
    vendor_id: d.vendor_id,
  };
}
router.get("/drivers", async (req, res) => {
  const where = sc(req, {});
  if (req.query.status && req.query.status !== "all") where.driver_status = req.query.status;
  const { limit, offset, page } = pageParams(req);
  const [drivers, total, links, all] = await Promise.all([
    models.drivers.findAll({ where, order: [["driver_code", "ASC"]], limit, offset }),
    models.drivers.count({ where }),
    connectionCounts(req),
    models.drivers.findAll({ where: sc(req, {}), raw: true, attributes: ["driver_status", "assigned_vehicle_id", "dl_expiry"] }),
  ]);
  return ok(res, {
    drivers: drivers.map((d) => ({
      ...driverRow(d),
      links: { gov: links.drvGov[d.id] || 0, fleet: links.drvFleet[d.id] || 0, corp: links.drvCorp[d.id] || 0 },
    })),
    total, page, limit,
    kpis: {
      total: all.length,
      active: all.filter((d) => d.driver_status === "active").length,
      unassigned: all.filter((d) => d.driver_status === "active" && !d.assigned_vehicle_id).length,
      attention: all.filter((d) => d.driver_status === "blocked" || (d.dl_expiry && daysUntil(d.dl_expiry) <= 30)).length,
    },
  });
});
router.get("/drivers/:id", async (req, res) => {
  const d = await models.drivers.findOne({
    where: sc(req, { id: req.params.id }),
    include: [{ model: models.fleet_vehicles, as: "assigned_vehicle" }, { model: models.fleets }],
  });
  if (!d) return fail(res, 404, "Driver not found");
  const docs = [["Driving Licence", d.dl_expiry], ["PSV Badge", d.psv_expiry]]
    .map(([k, dt]) => ({ kind: k, date: dt, days: daysUntil(dt), tone: docTone(daysUntil(dt)), label: docLabel(daysUntil(dt)) }));
  const allocations = await driverAllocations(req, d.id);
  return ok(res, {
    driver: { ...driverRow(d), psv_badge: d.psv_badge, psv_expiry: d.psv_expiry },
    vehicle: d.assigned_vehicle ? { id: d.assigned_vehicle.id, registration_number: d.assigned_vehicle.registration_number, vehicle_class: d.assigned_vehicle.vehicle_class, brand_model: d.assigned_vehicle.brand_model } : null,
    fleet: d.fleet ? { id: d.fleet.id, code: d.fleet.fleet_code, name: d.fleet.name } : null,
    docs,
    allocations,
  });
});

/**
 * Every booking this driver has been allotted, across every workspace.
 *
 * This is what makes the Driver Master the master rather than a contact list:
 * Fleet Ops, Corporate and Government each allot the SAME driver row, so the
 * question "what is this person on?" has one answer, gathered here.
 *
 * The previous version counted corporate_trips and labelled them "Fleet Ops":
 * one number under the wrong heading, which is worse than no number.
 */
async function driverAllocations(req, driverId) {
  const FLEET_LIVE = [1, 2];   // 1 unassigned, 2 driver assigned, 3 completed, 4 cancelled
  const CORP_LIVE = ["assigned", "on_trip"];

  const [fleetRows, corpRows, govRows] = await Promise.all([
    models.trip_bookings_offline.findAll({
      where: sc(req, { assign_driver_id: driverId }), order: [["id", "DESC"]], limit: 8,
    }),
    models.corporate_trips.findAll({
      where: sc(req, { driver_id: driverId }), order: [["id", "DESC"]], limit: 8,
    }),
    models.gov_driver_enrolments.findAll({
      where: sc(req, { driver_id: driverId }), order: [["id", "DESC"]], limit: 8,
    }).catch(() => []),
  ]);
  const [fleetCount, corpCount, govCount] = await Promise.all([
    models.trip_bookings_offline.count({ where: sc(req, { assign_driver_id: driverId }) }),
    models.corporate_trips.count({ where: sc(req, { driver_id: driverId }) }),
    models.gov_driver_enrolments.count({ where: sc(req, { driver_id: driverId }) }).catch(() => 0),
  ]);

  const short = (s) => String(s || "").split(",")[0];
  return {
    fleet_ops: {
      count: fleetCount,
      live: fleetRows.filter((b) => FLEET_LIVE.includes(Number(b.status))).length,
      rows: fleetRows.map((b) => ({
        ref: b.order_id || `BK-${b.id}`, id: b.id,
        route: `${short(b.pickup_address)}${b.drop_address ? " → " + short(b.drop_address) : ""}`,
        date: b.booked_date, amount: b.grand_total,
        status: ["", "Unassigned", "Driver assigned", "Completed", "Cancelled"][Number(b.status)] || "-",
      })),
    },
    corporate: {
      count: corpCount,
      live: corpRows.filter((t) => CORP_LIVE.includes(t.status)).length,
      rows: corpRows.map((t) => ({
        ref: t.trip_code, id: t.id, guest: t.guest_name,
        route: `${short(t.pickup_address)}${t.drop_address ? " → " + short(t.drop_address) : ""}`,
        date: t.trip_date, status: t.status,
      })),
    },
    government: {
      count: govCount,
      rows: govRows.map((e) => ({ id: e.id, contract_id: e.contract_id, vendor_id: e.vendor_id, from: e.enrolled_from || null })),
    },
    total: fleetCount + corpCount,
  };
}
const DRV_FIELDS = ["driver_code", "name", "phone_number", "licence_number", "dl_expiry", "psv_badge", "psv_expiry", "vendor", "vendor_id", "home_city", "home_state", "assigned_vehicle_id", "fleet_id", "driver_status", "vehicle_label", "rate_per_km", "min_km_day", "driver_allowance", "night_charge"];
router.post("/drivers", async (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.phone_number) return fail(res, 400, "name and phone_number are required");
  const perr = applyPhone(b, "phone_number");
  if (perr) return fail(res, 400, perr);
  const data = pickFields(b, DRV_FIELDS);
  const { warnings } = checkMaster(data, "driver");
  const clash = await duplicatePhone(req, b.phone_number);
  if (clash) return fail(res, 409, `${b.phone_number} already belongs to ${clash.name} (${clash.driver_code || "driver #" + clash.id}). One phone, one driver: it is their sign-in.`, { existing_driver_id: clash.id });
  // A new driver's home state defaults to the company's own state (blank when unset).
  const company = req.tenantId ? await models.tenants.findByPk(req.tenantId, { attributes: ["state"] }) : null;
  const d = await models.drivers.create({ tenant_id: req.tenantId, home_state: company?.state || null, vendor: "In-house", driver_status: "active", availability: "available", status: 1, ...data });
  await audit.log(req, { action: "core.driver_created", entity_type: "driver", entity_id: d.id, after: audit.snap(d, DRV_AUDIT) });
  const veh = d.assigned_vehicle_id ? await models.fleet_vehicles.findOne({ where: sc(req, { id: d.assigned_vehicle_id }), attributes: ["registration_number"] }) : null;
  const ven = d.vendor_id ? await models.vendors.findOne({ where: sc(req, { id: d.vendor_id }), attributes: ["name"] }) : null;
  await notify.emit(req, "core.driver_onboarded", {
    entity: { type: "driver", id: d.id },
    hints: { driver_id: d.id, vendor_id: d.vendor_id || undefined },
    vars: {
      driver_name: d.name, driver_phone: d.phone_number || "", driver_code: d.driver_code || "",
      licence_number: d.licence_number || "", vendor_name: ven?.name || d.vendor || "",
      vehicle_number: veh?.registration_number || "", joined_on: istDate(), app_link: "",
    },
  });
  return ok(res, { driver: driverRow(d), warnings });
});
router.patch("/drivers/:id", async (req, res) => {
  const d = await models.drivers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!d) return fail(res, 404, "Driver not found");
  const perr = applyPhone(req.body || {}, "phone_number");
  if (perr) return fail(res, 400, perr);
  const data = pickFields(req.body || {}, DRV_FIELDS);
  const { warnings } = checkMaster(data, "driver");
  if (data.phone_number && phone10(data.phone_number) !== phone10(d.phone_number)) {
    const clash = await duplicatePhone(req, data.phone_number, d.id);
    if (clash) return fail(res, 409, `${data.phone_number} already belongs to ${clash.name} (${clash.driver_code || "driver #" + clash.id}). One phone, one driver: it is their sign-in.`, { existing_driver_id: clash.id });
  }
  const before = audit.snap(d, DRV_AUDIT);
  await d.update({ ...data, updated_at: new Date() });
  await audit.log(req, { action: "core.driver_updated", entity_type: "driver", entity_id: d.id, ...audit.diff(before, audit.snap(d, DRV_AUDIT)) });
  if (before.driver_status === "active" && data.driver_status && data.driver_status !== "active") await emitDriverDeactivated(req, d, req.body?.reason || `Status set to ${data.driver_status}`);
  return ok(res, { driver: driverRow(d), warnings });
});
/** QA-2026-11: switch a driver off (kept for history), free their vehicle, tell them and ops. */
router.post("/drivers/:id/deactivate", async (req, res) => {
  const d = await models.drivers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!d) return fail(res, 404, "Driver not found");
  if (d.driver_status === "inactive") return fail(res, 400, `${d.name} is already inactive`);
  const before = audit.snap(d, DRV_AUDIT);
  if (d.assigned_vehicle_id) await models.fleet_vehicles.update({ assigned_driver_id: null }, { where: sc(req, { id: d.assigned_vehicle_id, assigned_driver_id: d.id }) });
  await d.update({ driver_status: "inactive", assigned_vehicle_id: null, vehicle_label: null, updated_at: new Date() });
  const reason = String(req.body?.reason || "").slice(0, 200);
  await audit.log(req, { action: "core.driver_deactivated", entity_type: "driver", entity_id: d.id, before, after: { ...audit.snap(d, DRV_AUDIT), reason } });
  await emitDriverDeactivated(req, d, reason);
  return ok(res, { driver: driverRow(d) });
});

// ---------------- fleets master ----------------
router.get("/fleets", async (req, res) => {
  const where = sc(req, {});
  if (req.query.status && req.query.status !== "all") where.status = req.query.status;
  const [fleets, vehicles, links] = await Promise.all([
    models.fleets.findAll({ where, order: [["fleet_code", "ASC"]] }),
    models.fleet_vehicles.findAll({ where: sc(req, {}) }),
    connectionCounts(req),
  ]);
  const rows = fleets.map((f) => {
    const vs = vehicles.filter((v) => v.fleet_id === f.id);
    return { id: f.id, fleet_code: f.fleet_code, name: f.name, city: f.city, manager: f.manager, ownership: f.ownership, status: f.status,
      vehicles: vs.length, owned: vs.filter((v) => v.ownership === "owned").length, vendor: vs.filter((v) => v.ownership === "vendor").length,
      links: {
        gov: vs.reduce((s, v) => s + (links.vehGov[v.id] || 0), 0),
        fleet: vs.reduce((s, v) => s + (links.vehFleet[v.id] || 0), 0),
      } };
  });
  const all = await models.fleets.findAll({ where: sc(req, {}) });
  return ok(res, {
    fleets: rows,
    kpis: { total: all.length, in_house: all.filter((f) => f.ownership === "in_house").length, vendor: all.filter((f) => f.ownership === "vendor").length, vehicles: vehicles.length },
  });
});
router.get("/fleets/:id", async (req, res) => {
  const f = await models.fleets.findOne({ where: sc(req, { id: req.params.id }) });
  if (!f) return fail(res, 404, "Fleet not found");
  const vehicles = await models.fleet_vehicles.findAll({
    where: sc(req, { fleet_id: f.id }), order: [["registration_number", "ASC"]],
    include: [{ model: models.drivers, as: "assigned_driver", attributes: ["name"] }],
  });
  return ok(res, {
    fleet: { id: f.id, fleet_code: f.fleet_code, name: f.name, city: f.city, manager: f.manager, ownership: f.ownership, status: f.status,
      vehicles: vehicles.length, owned: vehicles.filter((v) => v.ownership === "owned").length, vendor: vehicles.filter((v) => v.ownership === "vendor").length },
    vehicles: vehicles.map((v) => ({ id: v.id, registration_number: v.registration_number, vehicle_class: v.vehicle_class, brand_model: v.brand_model, driver_name: v.assigned_driver?.name })),
    usage: { active_vehicles: vehicles.filter((v) => v.veh_status === "active").length },
  });
});
router.post("/fleets", async (req, res) => {
  const b = req.body || {};
  if (!b.name) return fail(res, 400, "name is required");
  const count = await models.fleets.count({ where: sc(req, {}) });
  if (b.ownership && !["in_house", "vendor"].includes(b.ownership)) return fail(res, 400, "Ownership must be in_house or vendor");
  const f = await models.fleets.create({ tenant_id: req.tenantId, fleet_code: b.fleet_code || `FL-${String(count + 1).padStart(2, "0")}`, name: b.name, city: b.city || null, manager: b.manager || null, ownership: b.ownership || "in_house", status: "active" });
  await audit.log(req, { action: "core.fleet_created", entity_type: "fleet", entity_id: f.id, after: audit.snap(f, ["fleet_code", "name", "city", "manager", "ownership", "status"]) });
  return ok(res, { fleet: f });
});

// ---------------- vendors master ----------------
// The supply-side master. `monthly_payout` / `pending_due` are DERIVED here, never stored.
// QA-2026-11 P2 (T36): a vendor's bank account and IFSC are shown in full to an
// admin only; everyone else with vendor access sees ****1234.
const maskTail = (x) => (x == null || x === "" ? x : `****${String(x).slice(-4)}`);
const isMasked = (x) => typeof x === "string" && x.startsWith("****");
function vendorRow(v, derived = {}, reveal = false) {
  return {
    id: v.id, vendor_code: v.vendor_code, name: v.name, phone: v.phone, email: v.email,
    city: v.city, state: v.state, vendor_type: v.vendor_type, gstin: v.gstin, pan: v.pan,
    language: v.language, pay_day: v.pay_day, vendor_status: v.vendor_status, status: v.status,
    bank_name: v.bank_name, bank_account: reveal ? v.bank_account : maskTail(v.bank_account),
    bank_ifsc: reveal ? v.bank_ifsc : maskTail(v.bank_ifsc), bank_masked: !reveal && !!(v.bank_account || v.bank_ifsc),
    address: v.address, notes: v.notes,
    // what we pay him per running kilometre: the payout engine reads these
    rate_per_km: v.rate_per_km, min_km_day: v.min_km_day,
    driver_allowance: v.driver_allowance, night_charge: v.night_charge,
    // what he normally runs, and whether he drives it himself
    default_vehicle_id: v.default_vehicle_id, default_driver_id: v.default_driver_id,
    is_driver: !!v.is_driver, driver_id: v.driver_id,
    ...derived,
  };
}

// Vehicles + drivers supplied by each vendor, and what we owe them: all computed.
async function vendorDerived(req) {
  const [vehicles, drivers, recons] = await Promise.all([
    models.fleet_vehicles.findAll({ where: sc(req, {}), raw: true, attributes: ["vendor_id", "veh_status"] }),
    models.drivers.findAll({ where: sc(req, {}), raw: true, attributes: ["vendor_id", "driver_status"] }),
    models.vendor_recons.findAll({ where: sc(req, {}) }).catch(() => []),
  ]);
  // index once by vendor_id so each lookup is O(1); with ~10k vendors and
  // ~10k vehicles a filter-per-vendor would be ~100M comparisons per page
  const by = (rows) => {
    const m = new Map();
    for (const r of rows) {
      if (r.vendor_id == null) continue;
      const k = Number(r.vendor_id);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  };
  const vhBy = by(vehicles), drBy = by(drivers), rcBy = by(recons);
  return (id) => {
    const vh = vhBy.get(Number(id)) || [];
    const dr = drBy.get(Number(id)) || [];
    const rc = rcBy.get(Number(id)) || [];
    // what we still owe = billed minus paid, on rows that have not settled
    const open = rc.filter((r) => r.status !== "matched");
    const pending = open.reduce((a, r) => a + Math.max(0, (Number(r.due) || 0) - (Number(r.paid) || 0)), 0);
    return {
      vehicles: vh.length,
      vehicles_active: vh.filter((v) => v.veh_status === "active").length,
      drivers: dr.length,
      drivers_active: dr.filter((d) => d.driver_status === "active").length,
      pending_due: pending,
      open_recons: open.length,
      paid_total: rc.reduce((a, r) => a + (Number(r.paid) || 0), 0),
    };
  };
}

router.get("/vendors", async (req, res) => {
  // Picker search: ?q= (name, phone, city, code) and/or ?ids=1,2 returns at most
  // 20 plain rows and skips the KPI pass. The master holds ~9,300 vendors since
  // the partner-app import; a picker must never pull all of them (6 MB).
  if (req.query.q != null || req.query.ids != null) {
    const { Op } = require("sequelize");
    const q = String(req.query.q || "").trim().replace(/[%_]/g, "");
    const ids = String(req.query.ids || "").split(",").map(Number).filter((n) => n > 0).slice(0, 50);
    if (q.length < 2 && !ids.length) return ok(res, { vendors: [] });
    const like = { [Op.like]: `%${q}%` };
    const where = sc(req, ids.length && q.length < 2
      ? { id: ids }
      : { [Op.or]: [{ name: like }, { phone: like }, { city: like }, { vendor_code: like }, ...(ids.length ? [{ id: ids }] : [])] });
    const rows = await models.vendors.findAll({ where, order: [["name", "ASC"]], limit: 20 });
    const reveal = await callerIsAdmin(req);
    return ok(res, { vendors: rows.map((v) => vendorRow(v, {}, reveal)) });
  }
  const where = sc(req, {});
  if (req.query.status && req.query.status !== "all") where.vendor_status = req.query.status;
  const { limit, offset, page } = pageParams(req);
  const total = await models.vendors.count({ where });
  const [rows, all, derive, links, reveal] = await Promise.all([
    models.vendors.findAll({ where, order: [["name", "ASC"]], limit, offset }),
    models.vendors.findAll({ where: sc(req, {}), attributes: ["id", "vendor_status"] }),
    vendorDerived(req),
    connectionCounts(req),
    callerIsAdmin(req),
  ]);
  return ok(res, {
    vendors: rows.map((v) => ({
      ...vendorRow(v, derive(v.id), reveal),
      links: { gov: links.venGov[v.id] || 0 },
    })),
    total, page, limit,
    kpis: {
      total: all.length,
      active: all.filter((v) => v.vendor_status === "active").length,
      on_hold: all.filter((v) => v.vendor_status === "on_hold").length,
      supplying: all.filter((v) => { const d = derive(v.id); return d.vehicles > 0 || d.drivers > 0; }).length,
    },
  });
});

router.get("/vendors/:id", async (req, res) => {
  const v = await models.vendors.findOne({ where: sc(req, { id: req.params.id }) });
  if (!v) return fail(res, 404, "Vendor not found");
  const derive = await vendorDerived(req);
  const [vehicles, drivers] = await Promise.all([
    models.fleet_vehicles.findAll({ where: sc(req, { vendor_id: v.id }), order: [["registration_number", "ASC"]] }),
    models.drivers.findAll({ where: sc(req, { vendor_id: v.id }), order: [["name", "ASC"]] }),
  ]);
  // ---- the vendor-side money, drawn from what the bank actually did ----
  // Payouts match by vendor link, by his drivers, by his bank account, or by
  // letters-only name containment (the bank concatenates names). The ledger is
  // his lines from the accountant's pay sheet. Nothing here is typed twice.
  const { Op } = require("sequelize");
  const flat = (s) => String(s || "").toUpperCase().replace(/[^A-Z]/g, "");
  const driverIds = drivers.map((d) => d.id);
  const regs = new Set(vehicles.map((x) => String(x.registration_number).toUpperCase().replace(/[^A-Z0-9]/g, "")));
  const [allPayouts, lines] = await Promise.all([
    models.bank_payouts.findAll({
      where: sc(req, {
        [Op.or]: [
          { vendor_id: v.id },
          ...(driverIds.length ? [{ driver_id: { [Op.in]: driverIds } }] : []),
          ...(v.bank_account ? [{ bene_account: String(v.bank_account) }] : []),
        ],
      }),
      // newest first: the desk asks "what did we pay him LAST", not first
      order: [["pay_date", "DESC"]],
    }),
    models.gov_payment_lines.findAll({
      where: sc(req, driverIds.length
        ? { [Op.or]: [{ driver_id: { [Op.in]: driverIds } }, { vehicle_no: { [Op.ne]: null } }] }
        : { vehicle_no: { [Op.ne]: null } }),
      order: [["id", "ASC"]],
    }),
  ]);
  const fv = flat(v.name);
  const payouts = allPayouts.length ? allPayouts : [];
  const nameHits = fv.length >= 10 ? await models.bank_payouts.findAll({
    where: sc(req, {}), order: [["pay_date", "DESC"]],
  }).then((rows) => rows.filter((p) => {
    const fb = flat(p.bene_name);
    return fb.length >= 10 && (fb.includes(fv) || fv.includes(fb));
  })) : [];
  const seen = new Set(payouts.map((p) => p.id));
  for (const p of nameHits) if (!seen.has(p.id)) { payouts.push(p); seen.add(p.id); }
  payouts.sort((a, b) => String(b.pay_date || "").localeCompare(String(a.pay_date || "")));
  const myLines = lines.filter((l) =>
    (l.driver_id && driverIds.includes(l.driver_id)) ||
    (l.vehicle_no && regs.has(String(l.vehicle_no).toUpperCase().replace(/[^A-Z0-9]/g, ""))));
  const paidTotal = payouts.filter((p) => p.status === "Success").reduce((s, p) => s + Number(p.amount || 0), 0);

  /**
   * His agreements, wherever they were filed.
   *
   * The signed vendor agreement is uploaded against the CONTRACT it belongs to
   *: correctly, it is part of that contract's pack: but that made it
   * invisible from the vendor, which is where the desk goes looking when it
   * needs to check what was agreed. These are the same files, surfaced here by
   * the slot naming him or one of his cabs. Nothing is copied or moved.
   */
  const agreementDocs = await models.documents.findAll({
    where: sc(req, { owner_type: "gov_contract" }),
    order: [["created_at", "DESC"]],
  }).then((rows) => rows.filter((doc) => {
    const hay = `${doc.slot || ""} ${doc.original_name || ""}`.toUpperCase();
    if (!hay.includes("AGREEMENT")) return false;
    const plainHay = hay.replace(/[^A-Z0-9]/g, "");
    if (fv.length >= 8 && plainHay.includes(fv)) return true;
    return [...regs].some((r) => r && plainHay.includes(r));
  })).catch(() => []);

  // The default cab/driver as LABELS, so the forms that pre-fill from a vendor
  // don't each have to go and look the registration up again.
  const defVeh = vehicles.find((x) => x.id === v.default_vehicle_id)
    || (v.default_vehicle_id ? await models.fleet_vehicles.findOne({ where: sc(req, { id: v.default_vehicle_id }) }) : null);
  const defDrv = drivers.find((x) => x.id === v.default_driver_id)
    || (v.default_driver_id ? await models.drivers.findOne({ where: sc(req, { id: v.default_driver_id }) }) : null);

  const reveal = await callerIsAdmin(req);
  return ok(res, {
    vendor: vendorRow(v, derive(v.id), reveal),
    default_vehicle: defVeh ? { id: defVeh.id, registration_number: defVeh.registration_number, vehicle_class: defVeh.vehicle_class, brand_model: defVeh.brand_model } : null,
    default_driver: defDrv ? { id: defDrv.id, name: defDrv.name, phone_number: defDrv.phone_number } : null,
    agreements: agreementDocs.map((doc) => ({
      id: doc.id, slot: doc.slot, name: doc.original_name,
      contract_id: doc.owner_id, uploaded_by: doc.uploaded_by, created_at: doc.created_at,
    })),
    vehicles: vehicles.map((x) => ({ id: x.id, registration_number: x.registration_number, vehicle_class: x.vehicle_class, brand_model: x.brand_model, veh_status: x.veh_status })),
    drivers: drivers.map((x) => ({ id: x.id, name: x.name, driver_code: x.driver_code, phone_number: x.phone_number, driver_status: x.driver_status })),
    bank: { bank_name: v.bank_name, bank_account: reveal ? v.bank_account : maskTail(v.bank_account), bank_ifsc: reveal ? v.bank_ifsc : maskTail(v.bank_ifsc), masked: !reveal },
    payments: payouts.map((p) => ({
      id: p.id, pay_date: p.pay_date, amount: Number(p.amount || 0), mode: p.pay_mode,
      utr: p.utr, status: p.status, bene_name: p.bene_name,
    })),
    paid_total: paidTotal,
    ledger: myLines.map((l) => ({
      id: l.id, contract_ref: l.contract_ref, invoice_no: l.invoice_no,
      agreement_amount: Number(l.agreement_amount || 0), driver_payment: Number(l.driver_payment || 0),
      tds_pay: Number(l.tds_pay || 0), payment_received_on: l.payment_received_on,
      verified: !!l.payout_id,
    })),
  });
});

// The last four are the supply-side rate card: what we pay this vendor per
// running km. Without them every payout is a number somebody remembered.
const VEND_AUDIT = ["vendor_code", "name", "phone", "email", "gstin", "pan", "vendor_status", "bank_name", "rate_per_km", "min_km_day", "driver_allowance", "night_charge", "pay_day"];
const VEND_FIELDS = ["vendor_code", "name", "phone", "email", "city", "state", "address", "vendor_type", "gstin", "pan", "language", "pay_day", "bank_name", "bank_account", "bank_ifsc", "notes", "vendor_status", "default_vehicle_id", "default_driver_id", "is_driver", "driver_id", "rate_per_km", "min_km_day", "driver_allowance", "night_charge"];
router.post("/vendors", async (req, res) => {
  const b = req.body || {};
  if (!b.name) return fail(res, 400, "name is required");
  const perr = applyPhone(b, "phone");
  if (perr) return fail(res, 400, perr);
  const count = await models.vendors.count({ where: sc(req, {}) });
  const data = pickFields(b, VEND_FIELDS);
  checkMaster(data, "vendor");
  const v = await models.vendors.create({
    tenant_id: req.tenantId, vendor_status: "active", status: 1,
    ...data,
    vendor_code: b.vendor_code || `VND-${String(count + 1).padStart(3, "0")}`,
  });
  await audit.log(req, { action: "core.vendor_created", entity_type: "vendor", entity_id: v.id, after: { ...audit.snap(v, VEND_AUDIT), bank_account: maskTail(v.bank_account) } });
  await notify.emit(req, "core.vendor_onboarded", {
    entity: { type: "vendor", id: v.id },
    hints: { vendor_id: v.id },
    vars: {
      vendor_name: v.name, vendor_code: v.vendor_code, city: v.city || "",
      pay_day: v.pay_day || "-", portal_link: "", // vendors have no portal sign-in: never send the staff console
    },
  });
  return ok(res, { vendor: vendorRow(v, {}, await callerIsAdmin(req)) });
});

router.patch("/vendors/:id", async (req, res) => {
  const v = await models.vendors.findOne({ where: sc(req, { id: req.params.id }) });
  if (!v) return fail(res, 404, "Vendor not found");
  const perr = applyPhone(req.body || {}, "phone");
  if (perr) return fail(res, 400, perr);
  const data = pickFields(req.body || {}, VEND_FIELDS);
  // a masked value coming back from the edit form means "unchanged", never "****1234"
  for (const f of ["bank_account", "bank_ifsc"]) {
    if (isMasked(data[f])) delete data[f];
    else if (data[f] !== undefined && String(data[f] || "") === String(v[f] || "")) delete data[f]; // unchanged
  }
  if ((data.bank_account !== undefined || data.bank_ifsc !== undefined) && !(await callerIsAdmin(req))) {
    return fail(res, 403, "Only an admin can change a vendor's bank details.");
  }
  checkMaster(data, "vendor");
  const before = { ...audit.snap(v, VEND_AUDIT), bank_account: maskTail(v.bank_account) };
  await v.update({ ...data, updated_at: new Date() });
  await audit.log(req, { action: "core.vendor_updated", entity_type: "vendor", entity_id: v.id, ...audit.diff(before, { ...audit.snap(v, VEND_AUDIT), bank_account: maskTail(v.bank_account) }) });
  // the free-text `vendor` label on drivers/vehicles is a mirror of the master name:
  // keep it in step so legacy screens that read the label don't drift from the master.
  if (req.body?.name) {
    await models.drivers.update({ vendor: v.name }, { where: sc(req, { vendor_id: v.id }) });
    await models.fleet_vehicles.update({ vendor: v.name }, { where: sc(req, { vendor_id: v.id }) });
  }
  return ok(res, { vendor: vendorRow(v, {}, await callerIsAdmin(req)) });
});

// ---------------- customers master ----------------
// Corporate + Government + Retail in ONE master, separated by `segment`.
function customerRow(c) {
  return {
    id: c.id, account_code: c.account_code, name: c.name, gstin: c.gstin, pan: c.pan,
    contract_ref: c.contract_ref, cost_centres: c.cost_centres || [], segment: c.segment,
    phone: c.phone, email: c.email, city: c.city, sub_dept: c.sub_dept,
    entity_type: c.entity_type, home_state: c.home_state, contract_status: c.contract_status,
    credit_days: c.credit_days, billing_cycle: c.billing_cycle, has_rate_card: c.has_rate_card,
    status: c.status,
  };
}

router.get("/customers", async (req, res) => {
  const where = sc(req, {});
  if (req.query.segment && req.query.segment !== "all") where.segment = req.query.segment;
  const { limit, offset, page } = pageParams(req);
  const total = await models.customers.count({ where });
  const rows = await models.customers.findAll({ where, order: [["segment", "ASC"], ["name", "ASC"]], limit, offset });
  const all = await models.customers.findAll({ where: sc(req, {}) });
  return ok(res, {
    customers: rows.map(customerRow),
    total, page, limit,
    kpis: {
      total: all.length,
      corporate: all.filter((c) => c.segment === "corporate").length,
      government: all.filter((c) => c.segment === "government").length,
      retail: all.filter((c) => c.segment === "retail").length,
      active: all.filter((c) => c.status === 1).length,
    },
  });
});

// Detail: master row + its contacts + what each workspace has built on top of it.
router.get("/customers/:id", async (req, res) => {
  const c = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Customer not found");
  const [contacts, trips, invoices, guests] = await Promise.all([
    models.customer_contacts.findAll({ where: sc(req, { customer_id: c.id }), order: [["is_primary", "DESC"], ["name", "ASC"]] }),
    models.corporate_trips.count({ where: sc(req, { client_id: c.id }) }),
    models.corporate_invoices.count({ where: sc(req, { client_id: c.id }) }),
    models.corporate_guests.count({ where: sc(req, { client_id: c.id }) }),
  ]);
  return ok(res, {
    customer: customerRow(c),
    contacts: contacts.map((x) => ({ id: x.id, name: x.name, designation: x.designation, phone: x.phone, email: x.email, role: x.role, is_primary: x.is_primary })),
    usage: { trips, invoices, guests },
  });
});

const CUST_AUDIT = ["account_code", "name", "segment", "gstin", "pan", "phone", "email", "credit_days", "billing_cycle", "contract_status", "status"];
const CUST_FIELDS = ["name", "gstin", "pan", "address", "segment", "account_code", "contract_ref", "phone", "email", "city", "sub_dept", "entity_type", "home_state", "billing_cycle", "credit_days", "contract_status", "cost_centres"];
router.post("/customers", async (req, res) => {
  const b = req.body || {};
  if (!b.name) return fail(res, 400, "name is required");
  const perr = applyPhone(b, "phone");
  if (perr) return fail(res, 400, perr);
  const seg = b.segment || "corporate";
  // A retail rider is identified by phone: refuse a second master row for the same person.
  if (seg === "retail" && b.phone) {
    const dupe = await models.customers.findOne({ where: sc(req, { segment: "retail", phone: b.phone }) });
    if (dupe) return fail(res, 409, `${dupe.name} already exists in the master with this phone`);
  }
  if (!["corporate", "government", "retail"].includes(seg)) return fail(res, 400, "Segment must be corporate, government or retail");
  if (b.credit_days !== undefined && b.credit_days !== null && b.credit_days !== "" && (!Number.isInteger(Number(b.credit_days)) || Number(b.credit_days) < 0 || Number(b.credit_days) > 365)) {
    return fail(res, 400, "Credit days must be a whole number from 0 to 365");
  }
  const c = await models.customers.create({ tenant_id: req.tenantId, status: 1, ...pickFields(b, CUST_FIELDS), segment: seg });
  await audit.log(req, { action: "core.customer_created", entity_type: "customer", entity_id: c.id, after: audit.snap(c, CUST_AUDIT) });
  // A new customer in the master is a welcome to them and a heads-up to whoever
  // owns the account. Both come from one event.
  await notify.emit(req, "core.customer_created", {
    entity: { type: "customer", id: c.id },
    hints: { customer_id: c.id },
    vars: {
      customer_name: c.name, segment: c.segment, gstin: c.gstin || "-",
      credit_days: c.credit_days ?? 0, account_manager: req.admin?.name || "",
      // Corporate and government customers sign in to the client portal; retail
      // customers have no portal. Never the staff console.
      portal_link: c.segment === "corporate" || c.segment === "government" ? await clientPortalUrl(req.tenantId) : "",
    },
  });
  return ok(res, { customer: customerRow(c) });
});

router.patch("/customers/:id", async (req, res) => {
  const c = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Customer not found");
  const b = req.body || {};
  const perr = applyPhone(b, "phone");
  if (perr) return fail(res, 400, perr);
  const data = pickFields(b, CUST_FIELDS);
  if (data.segment !== undefined && !["corporate", "government", "retail"].includes(data.segment)) return fail(res, 400, "Segment must be corporate, government or retail");
  if (b.status !== undefined) data.status = b.status === "Active" || b.status === 1 ? 1 : 0;
  const before = audit.snap(c, CUST_AUDIT);
  await c.update({ ...data, updated_at: new Date() });
  await audit.log(req, { action: "core.customer_updated", entity_type: "customer", entity_id: c.id, ...audit.diff(before, audit.snap(c, CUST_AUDIT)) });
  return ok(res, { customer: customerRow(c) });
});

/**
 * Delete a customer row: for DUPLICATES only, and only when nothing points
 * at it. A customer with even one trip, invoice, guest, contract, rate card
 * or portal login is history, not clutter: merge/repoint first, then delete.
 * Master admin only.
 */
router.delete("/customers/:id", async (req, res) => {
  // QA-2026-11: the admin check reads the role from the database, not the token
  if (!(await callerIsAdmin(req)))
    return fail(res, 403, "Only the master admin can delete a customer");
  const c = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Customer not found");
  const refs = {
    trips: await models.corporate_trips.count({ where: sc(req, { client_id: c.id }) }),
    invoices: await models.corporate_invoices.count({ where: sc(req, { client_id: c.id }) }),
    guests: await models.corporate_guests.count({ where: sc(req, { client_id: c.id }) }),
    rate_card_cells: await models.corporate_rate_cards.count({ where: sc(req, { client_id: c.id }) }),
    gov_contracts: await models.gov_contracts.count({ where: sc(req, { customer_id: c.id }) }),
    portal_logins: await models.client_users.count({ where: sc(req, { customer_id: c.id }) }),
    quotations: await models.crm_quotations.count({ where: sc(req, { client_id: c.id }) }),
  };
  const used = Object.entries(refs).filter(([, n]) => n > 0);
  if (used.length)
    return fail(res, 400, `Still referenced: ${used.map(([k, n]) => `${n} ${k.replace(/_/g, " ")}`).join(", ")}. Repoint those first.`);
  await models.customer_contacts.destroy({ where: sc(req, { customer_id: c.id }) });
  await c.destroy();
  await audit.log(req, { action: "core.customer_deleted", entity_type: "customer", entity_id: c.id, before: audit.snap(c, CUST_AUDIT) });
  return ok(res, { deleted: c.name });
});

/**
 * Merge customer :id INTO target_id: the duplicate-row cure.
 *
 * The Zoho import and the seed both created "the same" company more than once
 * (Patel, Neddle). Everything that points at the duplicate is repointed at the
 * survivor: trips, invoices, guests, quotations, contracts, portal logins,
 * contacts: the Zoho identity moves across if the survivor lacks one, and
 * the duplicate is deleted. The survivor's rate card always wins: a contract
 * lives on ONE row, so the duplicate's cells (if any) are dropped, not mixed.
 */
router.post("/customers/:id/merge-into", async (req, res) => {
  if (!(await callerIsAdmin(req)))
    return fail(res, 403, "Only the master admin can merge customers");
  const source = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  const target = await models.customers.findOne({ where: sc(req, { id: req.body?.target_id }) });
  if (!source || !target) return fail(res, 404, "Customer not found");
  if (source.id === target.id) return fail(res, 400, "A customer cannot be merged into itself");

  const moved = {};
  const repoint = async (model, field) => {
    const [n] = await model.update({ [field]: target.id }, { where: sc(req, { [field]: source.id }) });
    return n;
  };
  moved.trips = await repoint(models.corporate_trips, "client_id");
  moved.invoices = await repoint(models.corporate_invoices, "client_id");
  moved.guests = await repoint(models.corporate_guests, "client_id");
  moved.quotations = await repoint(models.crm_quotations, "client_id");
  moved.gov_contracts = await repoint(models.gov_contracts, "customer_id");
  moved.portal_logins = await repoint(models.client_users, "customer_id");
  moved.contacts = await repoint(models.customer_contacts, "customer_id");
  // the survivor's contracted card wins: the duplicate's cells are dropped
  moved.rate_card_cells_dropped = target.has_rate_card
    ? await models.corporate_rate_cards.destroy({ where: sc(req, { client_id: source.id }) })
    : await repoint(models.corporate_rate_cards, "client_id");

  const patch = { updated_at: new Date() };
  const isZoho = (v) => String(v || "").startsWith("zoho:");
  if (isZoho(source.account_code) && !isZoho(target.account_code)) patch.account_code = source.account_code;
  if (!target.gstin && source.gstin) patch.gstin = source.gstin;
  if (!target.pan && source.pan) patch.pan = source.pan;
  if (!target.has_rate_card && source.has_rate_card) {
    patch.has_rate_card = 1;
    patch.rate_card_states = source.rate_card_states;
  }
  await target.update(patch);
  await source.destroy();
  await audit.log(req, { action: "core.customer_merged", entity_type: "customer", entity_id: target.id, before: audit.snap(source, CUST_AUDIT), after: { into: target.id, moved } });
  return ok(res, { merged: source.name, into: { id: target.id, name: target.name }, moved });
});

// contacts: the travel desk / GeM nodal officer / billing contact
router.post("/customers/:id/contacts", async (req, res) => {
  const c = await models.customers.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Customer not found");
  const b = req.body || {};
  if (!b.name) return fail(res, 400, "name is required");
  const row = await models.customer_contacts.create({
    tenant_id: req.tenantId, customer_id: c.id, name: b.name, designation: b.designation || null,
    phone: b.phone || null, email: b.email || null, role: b.role || "travel_desk",
    is_primary: b.is_primary ? 1 : 0, status: 1,
  });
  await audit.log(req, { action: "core.customer_contact_added", entity_type: "customer", entity_id: c.id, after: audit.snap(row, ["id", "name", "designation", "phone", "email", "role", "is_primary"]) });
  return ok(res, { contact: row });
});

router.delete("/customers/:id/contacts/:contactId", async (req, res) => {
  const row = await models.customer_contacts.findOne({ where: sc(req, { id: req.params.contactId, customer_id: req.params.id }) });
  if (!row) return fail(res, 404, "Contact not found");
  await row.destroy();
  await audit.log(req, { action: "core.customer_contact_removed", entity_type: "customer", entity_id: row.customer_id, before: audit.snap(row, ["id", "name", "designation", "phone", "email", "role"]) });
  return ok(res, { removed: true });
});

// ---------------- pricing & fares (consumed by Fleet Ops) ----------------
router.get("/pricing", async (req, res) => {
  const [cities, fixed] = await Promise.all([
    models.website_outstation_trip_fare_cities.findAll({ where: sc(req), order: [["from_city", "ASC"], ["KM", "ASC"]], limit: 200 }),
    models.website_outstation_trip_fare_fixed_cities.findAll({ where: sc(req), order: [["city_name", "ASC"]], limit: 200 }),
  ]);
  const fareLogic = {
    name: "Local Fare Logic",
    trip_type: "Local",
    formula: "Total = ( base_fare + Σ slab_per_km × km ) + GST",
    source_tables: [
      { table: "website_local_trip_fare", note: "per-vehicle base fare, per-KM, GST, advance %" },
      { table: "website_local_trip_fare_ranges", note: "distance slabs: from/to KM → per-KM" },
    ],
    steps: [
      { n: 1, title: "Base fare", code: "base_fare (per vehicle_type_id)", note: "e.g. Hatch Back ₹90, Sedan ₹100, SUV ₹120" },
      { n: 2, title: "Match distance slab", code: "from_km_range ≤ km ≤ to_km_range", note: "looked up in website_local_trip_fare_ranges" },
      { n: 3, title: "Distance charge", code: "per_km (of matched slab) × km", note: "display_per_km is what the site shows the rider" },
      { n: 4, title: "Subtotal", code: "base_fare + distance_charge", note: "" },
      { n: 5, title: "Add GST", code: "subtotal × gst% (= 5.0%)", note: "gst column, stored as text" },
      { n: 6, title: "Advance at booking", code: "total × advance_booking% (= 20%)", note: "collected upfront; balance on trip end" },
    ],
    example: "Hatch Back · 12 km → ₹90 base + (₹20 × 12) = ₹330 + 5% GST = ₹346.50 · advance ₹69.30",
    consumed_by: ["Fleet Ops", "Corporate", "Vehicle Rental"],
  };
  // the local fare table itself: base fare, slabs, GST and advance % per vehicle class.
  // Editable here so the Tariff Master is the master; Fleet Ops /rates is a consumer view.
  const [fares, ranges, types] = await Promise.all([
    models.website_local_trip_fare.findAll({ where: sc(req), order: [["vehicle_type_id", "ASC"]] }),
    models.website_local_trip_fare_ranges.findAll({ order: [["website_local_trip_fare_id", "ASC"], ["from_km_range", "ASC"]] }),
    models.vehicle_types.findAll(),
  ]);
  const typeName = Object.fromEntries(types.map((t) => [t.id, t.name]));
  return ok(res, {
    fareLogic,
    outstationCities: cities.map((c) => ({ id: c.id, from_city: c.from_city, to_city: c.to_city, km: c.KM, status: c.status })),
    fixedCities: fixed.map((c) => ({ id: c.id, city_name: c.city_name, status: c.status })),
    localFares: fares.map((f) => ({
      id: f.id, vehicle_type_id: f.vehicle_type_id, vehicle_type: typeName[f.vehicle_type_id] || `Type ${f.vehicle_type_id}`,
      base_fare: f.base_fare, gst: f.gst, advance_booking: f.advance_booking, status: f.status,
      ranges: ranges.filter((r) => r.website_local_trip_fare_id === f.id)
        .map((r) => ({ id: r.id, from_km_range: r.from_km_range, to_km_range: r.to_km_range, per_km: r.per_km, fare_per_km: r.fare_per_km, status: r.status })),
    })),
    // vehicle-class tariff: what fixed-city quotes price from, and where
    // route-override / rental cards get their GST and advance %.
    vehicleTypes: types.map((t) => ({
      id: t.id, name: t.name, fare_per_km: t.fare_per_km, local_base_fare: t.local_base_fare,
      gst: t.gst, advance_booking: t.advance_booking, seat_capacity: t.seat_capacity,
      info: t.info, display_price_factor: t.display_price_factor, status: t.status,
    })),
    // classes the fleet actually operates that have NO list fare yet: the website
    // cannot quote these. Surfaced rather than back-filled with invented numbers.
    unpricedTypes: types
      .filter((t) => !fares.some((f) => f.vehicle_type_id === t.id))
      .map((t) => ({ id: t.id, name: t.name })),
  });
});

// create a list fare for a vehicle class that has none
router.post("/pricing/fares", async (req, res) => {
  const b = req.body || {};
  if (!b.vehicle_type_id) return fail(res, 400, "vehicle_type_id is required");
  const dupe = await models.website_local_trip_fare.findOne({ where: sc(req, { vehicle_type_id: b.vehicle_type_id }) });
  if (dupe) return fail(res, 409, "That vehicle class already has a list fare");
  const f = await models.website_local_trip_fare.create({
    tenant_id: req.tenantId, vehicle_type_id: b.vehicle_type_id,
    base_fare: Number(b.base_fare) || 0, gst: b.gst ?? 5, advance_booking: b.advance_booking ?? 20, status: 1,
  });
  await models.website_local_trip_fare_ranges.create({
    website_local_trip_fare_id: f.id,
    from_km_range: 0, to_km_range: Number(b.to_km_range) || 80,
    per_km: Number(b.per_km) || 0, fare_per_km: Number(b.per_km) || 0, status: 1,
  });
  return ok(res, { fare: { id: f.id, vehicle_type_id: f.vehicle_type_id } });
});

// ---- Tariff Master writes (A6). Every workspace prices from these rows. ----
router.patch("/pricing/fares/:id", async (req, res) => {
  const f = await models.website_local_trip_fare.findOne({ where: sc(req, { id: req.params.id }) });
  if (!f) return fail(res, 404, "Fare row not found");
  const b = req.body || {};
  const data = {};
  for (const k of ["base_fare", "gst", "advance_booking", "status"]) if (b[k] !== undefined) data[k] = b[k];
  await f.update({ ...data, updated_at: new Date() });
  return ok(res, { fare: { id: f.id, base_fare: f.base_fare, gst: f.gst, advance_booking: f.advance_booking, status: f.status } });
});

/**
 * Vehicle-class tariff: the FIXED-CITY lever.
 *
 * Fixed-city quotes price as `km × vehicle_types.fare_per_km + local_base_fare`,
 * so until this route existed that whole tier was uneditable from the console:
 * every other fare moved when you changed a rate, and Ahmedabad / Gandhinagar /
 * Vadodara / Surat quietly didn't. Route-override and rental cards also read
 * their gst and advance % from here.
 */
router.patch("/pricing/vehicle_types/:id", async (req, res) => {
  const t = await models.vehicle_types.findByPk(req.params.id);
  if (!t) return fail(res, 404, "Vehicle class not found");
  const b = req.body || {};
  const NUMERIC = ["fare_per_km", "local_base_fare", "gst", "advance_booking", "display_price_factor", "base_km_per_day"];
  const data = {};
  for (const k of NUMERIC) {
    if (b[k] === undefined) continue;
    const v = Number(b[k]);
    if (!Number.isFinite(v) || v < 0) return fail(res, 400, `${k} must be a number ≥ 0`);
    data[k] = v;
  }
  for (const k of ["name", "info", "seat_capacity", "status"]) if (b[k] !== undefined) data[k] = b[k];
  if (!Object.keys(data).length) return fail(res, 400, "Nothing to update");
  await t.update({ ...data, updated_at: new Date() });
  return ok(res, {
    vehicle_type: {
      id: t.id, name: t.name, fare_per_km: t.fare_per_km, local_base_fare: t.local_base_fare,
      gst: t.gst, advance_booking: t.advance_booking, seat_capacity: t.seat_capacity,
      display_price_factor: t.display_price_factor, status: t.status,
    },
  });
});

router.patch("/pricing/ranges/:id", async (req, res) => {
  const r = await models.website_local_trip_fare_ranges.findByPk(req.params.id);
  if (!r) return fail(res, 404, "Slab not found");
  const b = req.body || {};
  const data = {};
  for (const k of ["from_km_range", "to_km_range", "per_km", "fare_per_km", "status"]) if (b[k] !== undefined) data[k] = b[k];
  await r.update({ ...data, updated_at: new Date() });
  return ok(res, { range: r });
});

router.post("/pricing/outstation", async (req, res) => {
  const b = req.body || {};
  if (!b.from_city || !b.to_city) return fail(res, 400, "from_city and to_city are required");
  const row = await models.website_outstation_trip_fare_cities.create({
    tenant_id: req.tenantId, from_city: b.from_city, to_city: b.to_city, KM: Number(b.km) || 0, status: 1,
  });
  return ok(res, { city: { id: row.id, from_city: row.from_city, to_city: row.to_city, km: row.KM, status: row.status } });
});

router.patch("/pricing/outstation/:id", async (req, res) => {
  const row = await models.website_outstation_trip_fare_cities.findOne({ where: sc(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "City pair not found");
  const b = req.body || {};
  const data = {};
  if (b.km !== undefined) data.KM = Number(b.km) || 0;
  if (b.status !== undefined) data.status = b.status ? 1 : 0;
  await row.update({ ...data, updated_at: new Date() });
  return ok(res, { city: { id: row.id, from_city: row.from_city, to_city: row.to_city, km: row.KM, status: row.status } });
});

router.post("/pricing/fixed", async (req, res) => {
  const b = req.body || {};
  if (!b.city_name) return fail(res, 400, "city_name is required");
  const dupe = await models.website_outstation_trip_fare_fixed_cities.findOne({ where: sc(req, { city_name: b.city_name }) });
  if (dupe) return fail(res, 409, `${b.city_name} is already a fixed city`);
  const row = await models.website_outstation_trip_fare_fixed_cities.create({ tenant_id: req.tenantId, city_name: b.city_name, status: 1 });
  return ok(res, { city: { id: row.id, city_name: row.city_name, status: row.status } });
});

router.patch("/pricing/fixed/:id", async (req, res) => {
  const row = await models.website_outstation_trip_fare_fixed_cities.findOne({ where: sc(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Fixed city not found");
  if (req.body?.status !== undefined) await row.update({ status: req.body.status ? 1 : 0, updated_at: new Date() });
  return ok(res, { city: { id: row.id, city_name: row.city_name, status: row.status } });
});

// two-way driver ↔ vehicle assignment (keeps both masters in sync: "one master, every module")
router.post("/assign", async (req, res) => {
  const { vehicle_id, driver_id } = req.body || {};
  const v = await models.fleet_vehicles.findOne({ where: sc(req, { id: vehicle_id }) });
  if (!v) return fail(res, 404, "Vehicle not found");
  // QA-2026-11: the driver must exist in this company before either side is touched
  if (driver_id && !(await models.drivers.findOne({ where: sc(req, { id: driver_id }), attributes: ["id"] }))) return fail(res, 404, "Driver not found");
  // clear the vehicle's previous driver
  if (v.assigned_driver_id) {
    const old = await models.drivers.findOne({ where: sc(req, { id: v.assigned_driver_id }) });
    if (old) await old.update({ assigned_vehicle_id: null, vehicle_label: null });
  }
  if (driver_id) {
    // clear whoever else held this vehicle, then link the new driver both ways
    await models.drivers.update({ assigned_vehicle_id: null, vehicle_label: null }, { where: sc(req, { assigned_vehicle_id: v.id }) });
    const nd = await models.drivers.findOne({ where: sc(req, { id: driver_id }) });
    if (nd) await nd.update({ assigned_vehicle_id: v.id, vehicle_label: `${v.registration_number} · ${v.brand_model || v.vehicle_class}` });
  }
  const prevDriver = v.assigned_driver_id || null;
  await v.update({ assigned_driver_id: driver_id || null });
  await audit.log(req, { action: "core.vehicle_assigned", entity_type: "vehicle", entity_id: v.id, before: { assigned_driver_id: prevDriver }, after: { assigned_driver_id: driver_id || null } });
  return ok(res, { vehicle_id: v.id, driver_id: driver_id || null });
});

router.patch("/fleets/:id", async (req, res) => {
  const f = await models.fleets.findOne({ where: sc(req, { id: req.params.id }) });
  if (!f) return fail(res, 404, "Fleet not found");
  const b = req.body || {};
  const data = {};
  for (const k of ["name", "city", "manager", "ownership", "status"]) if (b[k] !== undefined) data[k] = b[k];
  if (data.status !== undefined && !FLEET_STATUSES.includes(data.status)) return fail(res, 400, `Fleet status must be one of: ${FLEET_STATUSES.join(", ")}`);
  if (data.ownership !== undefined && !["in_house", "vendor"].includes(data.ownership)) return fail(res, 400, "Ownership must be in_house or vendor");
  const before = audit.snap(f, ["name", "city", "manager", "ownership", "status"]);
  await f.update({ ...data, updated_at: new Date() });
  await audit.log(req, { action: "core.fleet_updated", entity_type: "fleet", entity_id: f.id, ...audit.diff(before, audit.snap(f, ["name", "city", "manager", "ownership", "status"])) });
  return ok(res, { fleet: f });
});

// ---------------- generic platform modules (Finance / Operations / Platform) ----------------
// Each returns the ModulePage view-model {title, sub, consumed, kpis, bars, tables, note, actions}.
// Cells: C(text, sub) = plain · P(text, tone) = status pill · W(ws) = workspace pill.
// Compliance (core_comp) is computed LIVE from the masters so it reflects the real DB.
const C = (t, s) => ({ t: t == null ? "-" : String(t), s: s ? String(s) : "" });
const P = (t, tone) => ({ pill: String(t), tone });
const W = (ws) => ({ ws });

function previewModules() {
  // QA-2026-11 P2: sample layouts only. These modules have no data source in the
  // product yet; GET /modules/:key serves them with mock:true and the screen shows
  // a "Preview: sample layout, not your data" banner with the actions disabled.
  return {
    core_inv: {
      title: "Inventory", sub: "Tyres, batteries, spares, GPS devices, FASTags & accessories",
      consumed: ["Fleet Ops", "Vehicle Rental"],
      kpis: [{ t: "SKUs", v: "42", s: "6 categories" }, { t: "Low stock", v: "4", s: "below minimum" }, { t: "Issues MTD", v: "23", s: "to job cards" }, { t: "Stock value", v: "₹6.8L", s: "weighted avg" }],
      tables: [{ title: "Stock levels", sub: "Issue & consumption tie to maintenance jobs and rental accessories", cols: ["Item", "Category", "On hand", "Min", "Last issue", "Status"], rows: [
        [C("MRF ZLX 185/65 R15"), C("Tyres"), C("6"), C("8"), C("JOB-309 · 2 nos"), P("Low stock", "bad")],
        [C("Amaron 65Ah battery"), C("Battery"), C("4"), C("2"), C("JOB-302 · 1 no"), P("OK", "ok")],
        [C("GPS tracker AIS-140"), C("Devices"), C("9"), C("5"), C("GJ18IJ7788 fit-out"), P("OK", "ok")],
        [C("FASTag: ICICI"), C("Devices"), C("3"), C("5"), C("RES-2415 replacement"), P("Low stock", "bad")],
        [C("Engine oil 5W-30 (L)"), C("Lubricants"), C("38"), C("20"), C("JOB-310 · 4L"), P("OK", "ok")],
        [C("Child seat"), C("Rental accessories"), C("5"), C("3"), C("RES-2412 · 1 no"), P("OK", "ok")]] }],
      note: null, actions: ["Stock audit"],
    },
    core_proc: {
      title: "Procurement", sub: "PR → RFQ → PO → GRN → vendor bill, with an approval matrix",
      consumed: ["All workspaces"],
      kpis: [{ t: "Open PRs", v: "4", s: "2 urgent" }, { t: "RFQs out", v: "2", s: "3 quotes in" }, { t: "Open POs", v: "3", s: "₹2.4L" }, { t: "GRN pending", v: "1", s: "PO-118" }],
      tables: [{ title: "Purchase orders", sub: "2-level approval above ₹50,000", cols: ["PO", "Vendor", "Items", "Value", "Approval", "Status"], rows: [
        [C("PO-118", "14 Jul"), C("MRF Tyres, Ahmedabad"), C("12 × ZLX 185/65"), C("₹84,000"), P("Approved · L2", "ok"), P("GRN pending", "warn")],
        [C("PO-117", "12 Jul"), C("Bosch Service"), C("Service kits × 8"), C("₹38,400"), P("Approved · L1", "ok"), P("Delivered", "ok")],
        [C("PO-116", "10 Jul"), C("TrackMate GPS"), C("AIS-140 units × 10"), C("₹96,000"), P("Pending · L2", "warn"), P("Awaiting approval", "warn")],
        [C("PR-88", "15 Jul"), C("-", "request from Rental"), C("Child seats × 4, phone mounts × 6"), C("₹21,000"), P("Draft", "mut"), P("RFQ next", "mut")]] }],
      note: null, actions: ["New purchase request"],
    },
    core_flow: {
      title: "Workflow Engine", sub: "Maker-checker, approvals, escalations & SLA: shared by every module",
      consumed: ["All workspaces"],
      kpis: [{ t: "Pending approvals", v: "9", s: "across modules" }, { t: "Rules live", v: "14", s: "maker-checker" }, { t: "Escalations today", v: "1", s: "fuel · FE-1031" }, { t: "SLA breaches", v: "0", s: "last 7 days" }],
      tables: [{ title: "Approval rules", cols: ["Workflow", "Applies to", "Chain", "SLA", "Status"], rows: [
        [C("Fuel entry approval"), C("Fuel Management"), C("Supervisor → Ops → Accounts"), C("24h"), P("Active", "ok")],
        [C("Rental damage charge"), C("Vehicle Rental"), C("Ops → Finance"), C("12h"), P("Active", "ok")],
        [C("PO approval > ₹50k"), C("Procurement"), C("L1 → L2 (Director)"), C("48h"), P("Active", "ok")],
        [C("Deposit refund"), C("Payments"), C("Finance (maker-checker)"), C("24h"), P("Active", "ok")],
        [C("Gov bill submission"), C("Government"), C("Desk → Manager"), C("24h"), P("Active", "ok")]] }],
      note: null, actions: ["New rule"],
    },
    core_bi: {
      title: "Analytics & BI", sub: "Cross-workspace KPIs, utilization and profitability",
      consumed: ["All workspaces"],
      kpis: [{ t: "Fleet utilization", v: "78%", s: "rolling 30d" }, { t: "Revenue MTD", v: "₹48.6L", s: "+11% MoM" }, { t: "Rental ADR", v: "₹2,340", s: "avg daily rate" }, { t: "Idle vehicles", v: "2", s: "candidates for rental pool" }],
      bars: [
        { title: "Revenue by workspace · MTD", items: [{ label: "Corporate", amt: "₹21.4L", w: "100%", color: "#7c3aed" }, { label: "Fleet Ops", amt: "₹18.2L", w: "85%", color: "#0d9488" }, { label: "Government", amt: "₹6.8L", w: "32%", color: "#1e3a8a" }, { label: "Vehicle Rental", amt: "₹2.2L", w: "10%", color: "#ea580c" }] },
        { title: "Utilization by class", items: [{ label: "Sedan", amt: "84%", w: "84%", color: "#0d9488" }, { label: "Innova", amt: "81%", w: "81%", color: "#0d9488" }, { label: "SUV", amt: "76%", w: "76%", color: "#0d9488" }, { label: "Hatchback", amt: "62%", w: "62%", color: "#d97706" }] }],
      tables: [], note: { t: "Power BI ready", s: "Star-schema export refreshes hourly: vehicle, customer and branch dimensions" }, actions: ["Open dashboard builder"],
    },
    core_ai: {
      title: "AI & Automation Hub", sub: "Shared AI services every workspace can call",
      consumed: ["All workspaces"],
      kpis: [{ t: "Models live", v: "8", s: "2 in beta" }, { t: "OCR accuracy", v: "97.2%", s: "RC · DL · invoices" }, { t: "Fraud flags open", v: "3", s: "fuel module" }, { t: "Forecast confidence", v: "88%", s: "demand model" }],
      tables: [{ title: "AI services", cols: ["Service", "Feeds", "Latest signal", "Status"], rows: [
        [C("Fuel fraud detection"), C("Fuel Management"), C("FE-1031 amount mismatch · 3 open flags"), P("Live", "ok")],
        [C("Predictive maintenance"), C("Maintenance"), C("GJ01KL2233 brake wear 81% → JOB-311"), P("Live", "ok")],
        [C("Dynamic pricing"), C("Pricing Engine"), C("Rental weekend +12% suggested · accepted"), P("Live", "ok")],
        [C("Demand forecast"), C("Analytics"), C("Aug self-drive demand +14%"), P("Live", "ok")],
        [C("Damage detection (photos)"), C("Vehicle Rental"), C("Return photo scan: 1 new scratch found"), P("Beta", "warn")],
        [C("Customer risk score"), C("CRM"), C("2 renters flagged for deposit uplift"), P("Live", "ok")]] }],
      note: null, actions: ["Model registry"],
    },
  };
}

// ---------------- QA-2026-11 P2: Enterprise Core module pages, from real data ----------------
// Each live builder returns the same view-model as the preview literals, with
// live:true and actions as { label, to } links to the screen that does the work.
// Numbers are computed per request for the caller's company. Nothing is a literal.
const inr = (n) => { const v = Math.round(Number(n) || 0); return (v < 0 ? "-₹" : "₹") + Math.abs(v).toLocaleString("en-IN"); };
const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const monthStartIst = () => `${istToday().slice(0, 8)}01`;
const shortDate = (d) => {
  if (!d) return "-";
  const x = new Date(String(d).length === 10 ? `${d}T00:00:00+05:30` : d);
  return isNaN(x) ? String(d) : x.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
};
const pct = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "-");
const L = (label, to) => ({ label, to });
const qv = async (sql, replacements) => { const [rows] = await sequelize.query(sql, { replacements }); return rows; };
const num = (v) => Number(v) || 0;
const barsOf = (items, color = "#0d9488") => {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.v)));
  return items.map((i) => ({ label: i.label, amt: i.amt, w: `${Math.max(2, Math.round((Math.abs(i.v) / max) * 100))}%`, color: i.color || color }));
};
const SEG_WS = { corporate: "corporate", government: "gov", rental: "rental", retail: "fleet" };
const STATUS_TONE = { paid: "ok", unpaid: "warn", partially_paid: "info", overdue: "bad", draft: "mut", cancelled: "mut", proforma: "mut" };

async function accModule(req) {
  const tid = req.tenantId, ms = monthStartIst();
  const [[mtd], [bal], journals, accounts, unposted] = await Promise.all([
    qv(`SELECT SUM(CASE WHEN l.account_code LIKE '4%' THEN l.credit - l.debit ELSE 0 END) rev,
               SUM(CASE WHEN l.account_code LIKE '5%' THEN l.debit - l.credit ELSE 0 END) exp
          FROM fin_journal_lines l JOIN fin_journals j ON j.id = l.journal_id
         WHERE l.tenant_id = ? AND j.date >= ?`, [tid, ms]),
    qv(`SELECT SUM(CASE WHEN account_code = '1200' THEN debit - credit ELSE 0 END) ar,
               SUM(CASE WHEN account_code = '2200' THEN credit - debit ELSE 0 END) gst,
               SUM(debit) dr, SUM(credit) cr
          FROM fin_journal_lines WHERE tenant_id = ?`, [tid]),
    models.fin_journals.findAll({ where: { tenant_id: tid }, order: [["date", "DESC"], ["id", "DESC"]], limit: 6 }),
    qv(`SELECT l.account_code code, a.name, a.type, SUM(l.debit) dr, SUM(l.credit) cr
          FROM fin_journal_lines l LEFT JOIN fin_accounts a ON a.tenant_id = l.tenant_id AND a.code = l.account_code
         WHERE l.tenant_id = ? GROUP BY l.account_code, a.name, a.type
         ORDER BY ABS(SUM(l.debit) - SUM(l.credit)) DESC LIMIT 6`, [tid]),
    models.fin_journals.count({ where: { tenant_id: tid, locked: 0 } }),
  ]);
  const rev = num(mtd?.rev), exp = num(mtd?.exp);
  return {
    title: "Accounting & General Ledger", sub: "The company journal: every posting from invoices, receipts, expenses, payouts and wallets",
    consumed: ["Fleet Ops", "Corporate", "Government", "Vehicle Rental"], live: true,
    kpis: [
      { t: "Revenue MTD", v: inr(rev), s: "income accounts, this month" },
      { t: "Expenses MTD", v: inr(exp), s: "expense accounts, this month" },
      { t: "Net MTD", v: inr(rev - exp), s: rev > 0 ? pct(rev - exp, rev) + " margin" : "no revenue posted yet" },
      { t: "Receivable", v: inr(bal?.ar), s: "account 1200" },
      { t: "GST output", v: inr(bal?.gst), s: "account 2200 balance" },
      { t: "Ledger ties", v: Math.abs(num(bal?.dr) - num(bal?.cr)) < 1 ? "Balanced" : "Out by " + inr(num(bal?.dr) - num(bal?.cr)), s: `${unposted} unlocked journals` },
    ],
    tables: [
      { title: "Latest journal entries", sub: "Posted automatically from the source documents", cols: ["Journal", "Source", "Narration", "Amount", "Status"],
        empty: "No journal entries yet.",
        rows: journals.map((j) => [C(j.jrn_no || `JE-${j.id}`, shortDate(j.date)), C(j.source_type || "-"), C(String(j.narration || "").slice(0, 90)), C(inr(j.total)), P(j.locked ? "Locked" : "Posted", j.locked ? "mut" : "ok")]) },
      { title: "Largest balances", sub: "From the trial balance, all periods", cols: ["Account", "Type", "Debit", "Credit"],
        empty: "No balances yet.",
        rows: accounts.map((a) => [C(a.name || a.code, a.code), C(a.type || "-"), C(inr(a.dr)), C(inr(a.cr))]) },
    ],
    note: null,
    actions: [L("Open journal", "/finance/journal"), L("Trial balance", "/finance/trial-balance"), L("P&L", "/finance/pnl")],
  };
}

async function billingModule(req) {
  const { registerRows } = require("./invoices");
  const reg = await registerRows(req, "all", { limit: 3000 });
  const ms = monthStartIst();
  const live = reg.rows.filter((r) => !["draft", "cancelled"].includes(r.status));
  const mtd = live.filter((r) => String(r.date || "") >= ms);
  const open = live.filter((r) => ["unpaid", "partially_paid", "overdue"].includes(r.status));
  const credit = await models.corporate_invoices.count({ where: sc(req, { doc_type: "credit_note", status: { [Op.ne]: "cancelled" } }) });
  const by = reg.summary.by_segment || {};
  return {
    title: "Billing & Invoices", sub: "Every invoice register in one view: corporate, government, rental and retail",
    consumed: ["Fleet Ops", "Corporate", "Government", "Vehicle Rental"], live: true,
    kpis: [
      { t: "Invoices MTD", v: String(mtd.length), s: `${inr(mtd.reduce((x, r) => x + num(r.total), 0))} billed` },
      { t: "Open", v: inr(open.reduce((x, r) => x + Math.max(0, num(r.total) - num(r.received)), 0)), s: `${open.length} documents` },
      { t: "Overdue", v: String(live.filter((r) => r.status === "overdue").length), s: "past due date" },
      { t: "Credit notes", v: String(credit), s: "issued" },
    ],
    bars: [{ title: "Billed by register (all time)", items: barsOf(
      [["corporate", "Corporate", "#7c3aed"], ["government", "Government", "#1e3a8a"], ["rental", "Rental", "#ea580c"], ["retail", "Retail", "#0d9488"]]
        .map(([k, label, color]) => ({ label, v: num(by[k]?.total), amt: inr(by[k]?.total), color }))) }],
    tables: [{ title: "Latest invoices", sub: "Newest first, across every register", cols: ["Invoice", "Register", "Client", "GST", "Total", "Status"],
      empty: "No invoices yet.",
      rows: reg.rows.slice(0, 8).map((r) => [C(r.number, shortDate(r.date)), W(SEG_WS[r.segment] || "core"), C(r.client), C(r.gst == null ? "-" : inr(r.gst)), C(inr(r.total)), P(r.status.replace(/_/g, " "), STATUS_TONE[r.status] || "mut")]) }],
    note: null,
    actions: [L("Open invoices", "/invoices"), L("Every register", "/invoices?segment=all"), L("New invoice", "/invoices/new")],
  };
}

async function payModule(req) {
  const tid = req.tenantId, ms = monthStartIst();
  const [[rc], [st], [po], [ex], receipts, settlements, payouts] = await Promise.all([
    qv("SELECT COUNT(*) n, SUM(amount) amt FROM corporate_receipts WHERE tenant_id = ? AND kind = 'receipt' AND received_at >= ?", [tid, ms]),
    qv("SELECT COUNT(*) n, SUM(amount) amt FROM trip_bookings_offline_payment_settlement WHERE tenant_id = ? AND created_at >= ?", [tid, `${ms} 00:00:00`]),
    qv("SELECT COUNT(*) n, SUM(amount) amt FROM corporate_trip_payments WHERE tenant_id = ? AND direction <> 'in' AND paid_at >= ?", [tid, `${ms} 00:00:00`]),
    qv("SELECT COUNT(*) n, SUM(amount) amt FROM fin_expense_payments WHERE tenant_id = ? AND paid_at >= ?", [tid, ms]),
    models.corporate_receipts.findAll({ where: { tenant_id: tid }, order: [["received_at", "DESC"], ["id", "DESC"]], limit: 6, include: [{ model: models.customers, attributes: ["name"] }] }).catch(() => []),
    models.trip_bookings_offline_payment_settlement.findAll({ where: { tenant_id: tid }, order: [["id", "DESC"]], limit: 4, raw: true }),
    models.corporate_trip_payments.findAll({ where: { tenant_id: tid, direction: { [Op.ne]: "in" } }, order: [["id", "DESC"]], limit: 6, raw: true }),
  ]);
  const inRows = [
    ...receipts.map((r) => ({ at: r.received_at, row: [C(`RC-${r.id}`, shortDate(r.received_at)), C(r.mode || "-", r.reference || ""), C(r.customer?.name || "-", r.kind), C(inr(num(r.amount) + num(r.tds_amount))), W("corporate")] })),
    ...settlements.map((x) => ({ at: x.created_at, row: [C(`ST-${x.id}`, shortDate(x.created_at)), C(x.payment_mode || "-"), C(`Booking #${x.trip_bookings_offline_id}`), C(inr(x.amount)), W("fleet")] })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 8).map((x) => x.row);
  return {
    title: "Payments", sub: "Money in from clients and riders, money out to drivers, vendors and suppliers",
    consumed: ["Fleet Ops", "Corporate", "Government", "Vehicle Rental"], live: true,
    kpis: [
      { t: "Client receipts MTD", v: inr(rc?.amt), s: `${num(rc?.n)} receipts` },
      { t: "Retail settlements MTD", v: inr(st?.amt), s: `${num(st?.n)} settlements` },
      { t: "Driver / vendor payouts MTD", v: inr(po?.amt), s: `${num(po?.n)} payouts` },
      { t: "Supplier bills paid MTD", v: inr(ex?.amt), s: `${num(ex?.n)} payments` },
    ],
    tables: [
      { title: "Latest money in", cols: ["Receipt", "Mode", "From", "Amount", "Workspace"], empty: "No receipts yet.", rows: inRows },
      { title: "Latest payouts", cols: ["Payout", "Mode", "Trip", "Amount", "Reference"], empty: "No payouts yet.",
        rows: payouts.map((p) => [C(`PO-${p.id}`, shortDate(p.paid_at)), C(p.mode || "-"), C(`Trip #${p.corporate_trip_id}`), C(inr(p.amount)), C(p.reference || "-")]) },
    ],
    note: null,
    actions: [L("Receivables", "/finance/receivables"), L("Banking", "/finance/banking"), L("Settlements", "/settlements")],
  };
}

async function expModule(req) {
  const tid = req.tenantId, ms = monthStartIst();
  const [rows, accounts, recent] = await Promise.all([
    models.fin_expenses.findAll({ where: { tenant_id: tid, recurring: 0, status: { [Op.ne]: "cancelled" } }, raw: true,
      attributes: ["id", "bill_date", "category", "total", "gst_amount", "itc_eligible", "tds_amount", "amount_paid", "status"] }),
    models.fin_accounts.findAll({ where: { tenant_id: tid, type: "expense" }, attributes: ["code", "name"], raw: true }),
    models.fin_expenses.findAll({ where: { tenant_id: tid, recurring: 0 }, order: [["bill_date", "DESC"], ["id", "DESC"]], limit: 8, raw: true }),
  ]);
  const name = Object.fromEntries(accounts.map((a) => [a.code, a.name]));
  const mtd = rows.filter((r) => String(r.bill_date || "") >= ms);
  const mtdTotal = mtd.reduce((x, r) => x + num(r.total), 0);
  const due = (r) => Math.max(0, num(r.total) - num(r.tds_amount) - num(r.amount_paid));
  const unpaid = rows.filter((r) => r.status !== "paid" && due(r) > 0.01);
  const byCat = {};
  for (const r of mtd) byCat[r.category] = (byCat[r.category] || 0) + num(r.total);
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 6);
  return {
    title: "Expense Management", sub: "Supplier bills and running costs, posted to the ledger as they are entered",
    consumed: ["Fleet Ops", "Corporate", "Government", "Vehicle Rental"], live: true,
    kpis: [
      { t: "Expenses MTD", v: inr(mtdTotal), s: `${mtd.length} bills` },
      { t: "Unpaid", v: inr(unpaid.reduce((x, r) => x + due(r), 0)), s: `${unpaid.length} bills` },
      { t: "Largest head MTD", v: cats[0] ? pct(cats[0][1], mtdTotal) : "-", s: cats[0] ? name[cats[0][0]] || cats[0][0] : "no bills this month" },
      { t: "GST input MTD", v: inr(mtd.filter((r) => r.itc_eligible).reduce((x, r) => x + num(r.gst_amount), 0)), s: "ITC eligible" },
    ],
    bars: cats.length ? [{ title: "This month by expense head", items: barsOf(cats.map(([k, v]) => ({ label: name[k] || k, v, amt: inr(v) }))) }] : [],
    tables: [{ title: "Latest bills", cols: ["Bill", "Supplier", "Head", "Amount", "Paid", "Status"], empty: "No bills recorded yet.",
      rows: recent.map((r) => [C(r.bill_no || `EXP-${r.id}`, shortDate(r.bill_date)), C(r.vendor_name || "-"), C(name[r.category] || r.category), C(inr(r.total)), C(inr(r.amount_paid)), P(String(r.status || "open").replace(/_/g, " "), r.status === "paid" ? "ok" : r.status === "cancelled" ? "mut" : "warn")]) }],
    note: null,
    actions: [L("Open expenses", "/finance/expenses"), L("New expense", "/finance/expenses")],
  };
}

async function fuelModule(req) {
  const tid = req.tenantId, ms = monthStartIst();
  const [rows, recent] = await Promise.all([
    models.rental_fuel_txns.findAll({ where: { tenant_id: tid, created_at: { [Op.gte]: `${ms} 00:00:00` } }, raw: true }),
    models.rental_fuel_txns.findAll({ where: { tenant_id: tid }, order: [["id", "DESC"]], limit: 8, raw: true }),
  ]);
  const vids = [...new Set(recent.map((r) => r.vehicle_id).filter(Boolean))];
  const vehicles = vids.length ? await models.fleet_vehicles.findAll({ where: sc(req, { id: vids }), attributes: ["id", "registration_number"], raw: true }) : [];
  const reg = Object.fromEntries(vehicles.map((v) => [v.id, v.registration_number]));
  const prices = rows.map((r) => num(r.price_per_litre)).filter((x) => x > 0);
  return {
    title: "Fuel Management", sub: "Fuel recorded at rental handover and return: levels, refuel charges and stations",
    consumed: ["Vehicle Rental"], live: true,
    kpis: [
      { t: "Fuel entries MTD", v: String(rows.length), s: "handover and return readings" },
      { t: "Fuel charged MTD", v: inr(rows.reduce((x, r) => x + num(r.adjustment_amt), 0)), s: "refuel adjustments" },
      { t: "Litres short MTD", v: `${Math.round(rows.reduce((x, r) => x + Math.max(0, num(r.difference_l)), 0) * 10) / 10} L`, s: "returned below handover level" },
      { t: "Avg price", v: prices.length ? `₹${(prices.reduce((a, b) => a + b, 0) / prices.length).toFixed(2)}/L` : "-", s: "this month" },
    ],
    tables: [{ title: "Latest fuel entries", cols: ["Entry", "Vehicle", "Reading", "Difference", "Charged", "Station"], empty: "No fuel entries yet: they are recorded at rental handover and return.",
      rows: recent.map((r) => [C(`FT-${r.id}`, shortDate(r.created_at)), C(reg[r.vehicle_id] || (r.vehicle_id ? `#${r.vehicle_id}` : "-")), C(r.kind || "-", `${r.start_fuel ?? "-"} to ${r.end_fuel ?? "-"}`), C(r.difference_l == null ? "-" : `${r.difference_l} L`), C(inr(r.adjustment_amt)), C(r.station || "-")]) }],
    note: { t: "Scope", s: "Fuel cards, owned-fleet fill-ups and mileage fraud checks are not recorded yet; this page shows rental fuel only." },
    actions: [L("Rental returns", "/w/vehicle_rental/reservations")],
  };
}

async function maintModule(req) {
  const tid = req.tenantId, today = istToday();
  const in14 = new Date(Date.now() + 5.5 * 3600000 + 14 * 86400000).toISOString().slice(0, 10);
  const rows = await models.rental_maintenance.findAll({ where: { tenant_id: tid }, order: [["id", "DESC"]], limit: 2000, raw: true });
  const done = (r) => /done|complete|closed/i.test(String(r.maint_status || ""));
  const open = rows.filter((r) => !done(r));
  const ms = monthStartIst();
  const closedMtd = rows.filter((r) => done(r) && String(r.completed_at || "") >= ms);
  const vids = [...new Set(rows.slice(0, 8).map((r) => r.vehicle_id).filter(Boolean))];
  const vehicles = vids.length ? await models.fleet_vehicles.findAll({ where: sc(req, { id: vids }), attributes: ["id", "registration_number"], raw: true }) : [];
  const reg = Object.fromEntries(vehicles.map((v) => [v.id, v.registration_number]));
  return {
    title: "Maintenance", sub: "Service and repair jobs on master vehicles (recorded from Vehicle Rental)",
    consumed: ["Vehicle Rental"], live: true,
    kpis: [
      { t: "Open jobs", v: String(open.length), s: "not yet completed" },
      { t: "Due in 14 days", v: String(open.filter((r) => r.due_date && r.due_date >= today && r.due_date <= in14).length), s: "by due date" },
      { t: "Overdue", v: String(open.filter((r) => r.due_date && r.due_date < today).length), s: "past due date" },
      { t: "Avg cost / job MTD", v: closedMtd.length ? inr(closedMtd.reduce((x, r) => x + num(r.cost), 0) / closedMtd.length) : "-", s: `${closedMtd.length} closed this month` },
    ],
    tables: [{ title: "Latest jobs", cols: ["Job", "Vehicle", "Trigger", "Workshop", "Cost", "Status"], empty: "No maintenance jobs recorded yet.",
      rows: rows.slice(0, 8).map((r) => [C(`JOB-${r.id}`, r.due_date ? `due ${shortDate(r.due_date)}` : ""), C(reg[r.vehicle_id] || `#${r.vehicle_id}`), C(r.trigger_type || "-"), C(r.workshop || "-"), C(inr(r.cost)), P(r.maint_status || "open", done(r) ? "ok" : "warn")]) }],
    note: null,
    actions: [L("Vehicle Master", "/core/vehicles")],
  };
}

async function crmModule(req) {
  const tid = req.tenantId;
  const [leads, quotes] = await Promise.all([
    models.crm_leads.findAll({ where: { tenant_id: tid }, raw: true, attributes: ["id", "code", "company", "contact_name", "status", "expected_monthly_value", "owner", "follow_up_date", "updated_at"] }),
    models.crm_quotations.findAll({ where: { tenant_id: tid }, raw: true, attributes: ["id", "status", "total"] }),
  ]);
  const st = (l) => String(l.status || "new").toLowerCase();
  const won = leads.filter((l) => st(l) === "won").length, lost = leads.filter((l) => st(l) === "lost").length;
  const open = leads.filter((l) => !["won", "lost"].includes(st(l)));
  const by = {};
  for (const l of leads) by[st(l)] = (by[st(l)] || 0) + 1;
  const recent = [...leads].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).slice(0, 6);
  return {
    title: "CRM", sub: "Corporate leads and quotations from the Corporate workspace",
    consumed: ["Corporate"], live: true,
    kpis: [
      { t: "Open leads", v: String(open.length), s: `${leads.length} in total` },
      { t: "Pipeline value", v: inr(open.reduce((x, l) => x + num(l.expected_monthly_value), 0)), s: "expected per month" },
      { t: "Quotations", v: String(quotes.length), s: `${quotes.filter((q) => String(q.status).toLowerCase() === "accepted").length} accepted` },
      { t: "Win rate", v: won + lost ? pct(won, won + lost) : "-", s: `${won} won, ${lost} lost` },
    ],
    bars: Object.keys(by).length ? [{ title: "Leads by stage", items: barsOf(Object.entries(by).map(([k, v]) => ({ label: k, v, amt: String(v) })), "#7c3aed") }] : [],
    tables: [{ title: "Recently touched leads", cols: ["Lead", "Contact", "Owner", "Value / month", "Stage"], empty: "No leads yet.",
      rows: recent.map((l) => [C(l.company || "-", l.code || ""), C(l.contact_name || "-"), C(l.owner || "-"), C(inr(l.expected_monthly_value)), P(st(l), st(l) === "won" ? "ok" : st(l) === "lost" ? "mut" : "info")]) }],
    note: null,
    actions: [L("Leads pipeline", "/corporate/leads"), L("Quotations", "/corporate/quotations")],
  };
}

const OWNER_LABEL = {
  core_driver: "Driver", core_vehicle: "Vehicle", core_vendor: "Vendor", corporate_client: "Client", corporate_trip: "Corporate trip",
  vendor_bill: "Vendor bill", gov_contract: "Gov contract", gov_tender: "Tender", gov_bill: "Gov bill",
  gov_driver_enrolment: "Gov driver", gov_vehicle_deployment: "Gov vehicle", gov_logbook_entry: "Logbook",
};
async function docsModule(req) {
  const tid = req.tenantId;
  const today = istToday();
  const horizon = new Date(Date.now() + 5.5 * 3600000 + (store.EXPIRING_WINDOW_DAYS - 1) * 86400000).toISOString().slice(0, 10);
  const [[c], recent] = await Promise.all([
    qv(`SELECT COUNT(*) total,
               SUM(expires_on < ?) expired,
               SUM(expires_on >= ? AND expires_on <= ?) expiring,
               SUM(status = 'pending') pending,
               SUM(status = 'verified') verified,
               SUM(status = 'rejected') rejected
          FROM documents WHERE tenant_id = ?`, [today, today, horizon, tid]),
    models.documents.findAll({ where: { tenant_id: tid }, order: [["id", "DESC"]], limit: 8, raw: true }),
  ]);
  const total = num(c?.total);
  return {
    title: "Documents", sub: "Every uploaded document: driver, vehicle, vendor, client, contract and bill packs",
    consumed: ["All workspaces"], live: true,
    kpis: [
      { t: "Documents", v: total.toLocaleString("en-IN"), s: "all owners" },
      { t: "Expired", v: String(num(c?.expired)), s: "past their expiry date" },
      { t: `Expiring in ${store.EXPIRING_WINDOW_DAYS} days`, v: String(num(c?.expiring)), s: "renew soon" },
      { t: "Awaiting review", v: String(num(c?.pending)), s: `${num(c?.verified)} verified, ${num(c?.rejected)} rejected` },
    ],
    tables: [{ title: "Latest uploads", cols: ["Document", "Owner", "Version", "Expiry", "Status"], empty: "No documents uploaded yet.",
      rows: recent.map((d) => {
        const e = store.expiryState(d.expires_on);
        return [C(d.slot || d.original_name || `DOC-${d.id}`, d.original_name || ""), C(OWNER_LABEL[d.owner_type] || d.owner_type, `#${d.owner_id}`), C(d.version || "v1"),
          P(d.expires_on ? e.label || shortDate(d.expires_on) : "No expiry", e.state === "expired" ? "bad" : e.state === "expiring" ? "warn" : "mut"),
          P(d.status || "pending", d.status === "verified" ? "ok" : d.status === "rejected" ? "bad" : "warn")];
      }) }],
    note: { t: "Not yet available", s: "OCR reading and e-signature are not part of the product yet; documents are uploaded, dated and verified by hand." },
    actions: [L("Driver Master", "/core/drivers"), L("Vehicle Master", "/core/vehicles"), L("Compliance", "/core/m/core_comp")],
  };
}

async function notifModule(req) {
  const tid = req.tenantId;
  const [rows, recent] = await Promise.all([
    qv(`SELECT channel, status, COUNT(*) n FROM notif_outbox WHERE tenant_id = ? AND created_at >= ? GROUP BY channel, status`, [tid, `${istToday()} 00:00:00`]),
    models.notif_outbox.findAll({ where: { tenant_id: tid }, order: [["id", "DESC"]], limit: 6, raw: true, attributes: ["id", "event_key", "channel", "recipient_role", "status", "created_at"] }),
  ]);
  const total = rows.reduce((x, r) => x + num(r.n), 0);
  const sent = rows.filter((r) => ["sent", "delivered", "read"].includes(r.status)).reduce((x, r) => x + num(r.n), 0);
  const held = rows.filter((r) => r.status === "held").reduce((x, r) => x + num(r.n), 0);
  const ch = {};
  for (const r of rows) ch[r.channel] = (ch[r.channel] || 0) + num(r.n);
  return {
    title: "Notification Center", sub: "Messages raised today across WhatsApp, SMS, email and push",
    consumed: ["All workspaces"], live: true,
    kpis: [
      { t: "Raised today", v: String(total), s: `${sent} sent` },
      { t: "Held", v: String(held), s: "waiting for release" },
      ...Object.entries(ch).slice(0, 2).map(([k, v]) => ({ t: k, v: pct(v, total), s: `${v} today` })),
    ],
    tables: [{ title: "Latest messages", cols: ["Event", "Channel", "To", "Status"], empty: "No messages yet.",
      rows: recent.map((r) => [C(r.event_key, shortDate(r.created_at)), C(r.channel), C(r.recipient_role || "-"), P(r.status, ["sent", "delivered", "read"].includes(r.status) ? "ok" : r.status === "failed" ? "bad" : "warn")]) }],
    note: null,
    actions: [L("Open Notification Center", "/core/notifications")],
  };
}

async function reportsModule(req) {
  const tid = req.tenantId;
  const [contracts, docs] = await Promise.all([
    models.gov_contracts.count({ where: { tenant_id: tid } }),
    models.corporate_invoices.count({ where: { tenant_id: tid } }),
  ]);
  const lib = [
    ["Trial balance", "Accounting", "On screen + print", "/finance/trial-balance"],
    ["Profit & loss", "Accounting", "On screen + print", "/finance/pnl"],
    ["Balance sheet", "Accounting", "On screen + print", "/finance/balance-sheet"],
    ["Day book", "Accounting", "On screen", "/finance/daybook"],
    ["GSTR-1 working (B2B, B2CS, CDNR, HSN)", "GST", "CSV", "/finance/gst"],
    ["GSTR-3B working + RCM register", "GST", "On screen", "/finance/gst"],
    ["Settlement Book export", "Banking", "CSV", "/finance/settlement"],
    ["Receivables ageing", "Payments", "On screen", "/finance/receivables"],
    ["Government contract reports", "Government", "PDF + share link", "/gov/reports"],
  ];
  return {
    title: "Reports", sub: "The reports the product produces today, and where to open them",
    consumed: ["All workspaces"], live: true,
    kpis: [
      { t: "Reports available", v: String(lib.length), s: "accounting, GST, banking, government" },
      { t: "Government contracts", v: String(contracts), s: "reportable in Government reports" },
      { t: "Invoice documents", v: String(docs), s: "feeding GST workings" },
    ],
    tables: [{ title: "Report library", sub: "Every row is a real screen; there is no custom report builder or scheduled e-mail yet", cols: ["Report", "Area", "Format", "Where"],
      rows: lib.map(([n, m, f, to]) => [C(n), C(m), C(f), C(to)]) }],
    note: null,
    actions: [L("Trial balance", "/finance/trial-balance"), L("GST returns", "/finance/gst"), L("Government reports", "/gov/reports")],
  };
}

async function apiModule(req) {
  const tid = req.tenantId;
  const keys = await models.tenant_site_keys.findAll({ where: { tenant_id: tid }, order: [["id", "DESC"]], raw: true });
  const active = keys.filter((k) => k.active);
  const last = keys.map((k) => k.last_used_at).filter(Boolean).sort().pop();
  const short = (k) => (k ? `${String(k).slice(0, 10)}...` : "-");
  return {
    title: "API Center", sub: "Website booking keys issued to this company (managed by Zenia in the Control Center)",
    consumed: ["Fleet Ops"], live: true,
    kpis: [
      { t: "Active site keys", v: String(active.length), s: `${keys.length} issued` },
      { t: "Calls recorded", v: keys.reduce((x, k) => x + num(k.uses), 0).toLocaleString("en-IN"), s: "all keys, all time" },
      { t: "Last used", v: last ? shortDate(last) : "-", s: "any key" },
    ],
    tables: [{ title: "Site keys", cols: ["Label", "Key", "Allowed origins", "Calls", "Last used", "Status"], empty: "No site keys issued yet. Ask Zenia support for a website booking key.",
      rows: keys.map((k) => [C(k.label || `Key ${k.id}`), C(short(k.public_key)), C(String(k.allowed_origins || "any").slice(0, 60)), C(num(k.uses).toLocaleString("en-IN")), C(k.last_used_at ? shortDate(k.last_used_at) : "-"), P(k.active ? "Active" : "Revoked", k.active ? "ok" : "mut")]) }],
    note: { t: "Not yet available", s: "Partner API tokens and outbound webhooks are not part of the product yet." },
    actions: [],
  };
}

const AUDIT_ENTITIES = ["vehicle", "driver", "vendor", "customer", "fleet", "document", "admin_user", "role", "corporate_invoice", "corporate_receipt", "fin_expense", "driver_wallet", "fin_journal", "bank_txn", "sb_txn", "money_ledger", "corporate_trip", "settings"];
async function auditModule(req) {
  const f = {
    actor: req.query.actor || "", entity_type: req.query.entity_type || "", entity_id: req.query.entity_id || "",
    action: req.query.action || "", from: req.query.from || "", to: req.query.to || "",
  };
  const [list, st] = await Promise.all([audit.list(req.tenantId, { ...f, limit: Number(req.query.limit) || 100, offset: Number(req.query.offset) || 0 }), audit.stats(req.tenantId)]);
  const change = (r) => {
    const a = r.after && typeof r.after === "object" ? r.after : {}, b = r.before && typeof r.before === "object" ? r.before : {};
    const same = (k) => k in a && k in b && JSON.stringify(a[k]) === JSON.stringify(b[k]);
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(k)).slice(0, 4);
    if (!keys.length) return "-";
    return keys.map((k) => {
      const show = (v) => (v == null ? "-" : typeof v === "object" ? JSON.stringify(v).slice(0, 30) : String(v).slice(0, 30));
      return k in b && k in a ? `${k}: ${show(b[k])} -> ${show(a[k])}` : `${k}: ${show(k in a ? a[k] : b[k])}`;
    }).join("; ").slice(0, 200);
  };
  const time = (d) => new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
  return {
    title: "Audit Logs", sub: "Every money, access and master change: who, what, when, from where, and the before and after values",
    consumed: ["All workspaces"], live: true,
    kpis: [
      { t: "Events today", v: String(st.today), s: `${st.actors_today} people` },
      { t: "Last 7 days", v: String(st.week), s: "events" },
      { t: "Record types", v: String(st.entity_types), s: "with changes logged" },
      { t: "All events", v: st.total.toLocaleString("en-IN"), s: "append-only" },
    ],
    filters: { ...f, entity_types: AUDIT_ENTITIES },
    total: list.total,
    tables: [{ title: "Events", sub: `${list.total.toLocaleString("en-IN")} matching, newest first`, cols: ["Time", "User", "Action", "Record", "Change"], empty: "No events match these filters.",
      rows: list.rows.map((r) => [C(time(r.created_at), r.ip || ""), C(r.actor_name || "-", r.actor_role || ""), C(r.action), C(r.entity_type || "-", r.entity_id ? `#${r.entity_id}` : ""), C(change(r))]) }],
    note: null,
    actions: [],
  };
}

// Compliance: LIVE from masters (same expiry data every workspace sees).
async function complianceModule(req) {
  const W_DAYS = store.EXPIRING_WINDOW_DAYS;
  const [drivers, vehicles, tenant] = await Promise.all([
    models.drivers.findAll({ where: sc(req, {}), raw: true, attributes: ["id", "name", "driver_status", "dl_expiry", "psv_expiry"] }),
    models.fleet_vehicles.findAll({ where: sc(req, {}), raw: true, attributes: ["id", "registration_number", "veh_status", "rc_expiry", "insurance_expiry", "puc_expiry", "permit_expiry", "fitness_expiry"] }),
    models.tenants.findByPk(req.tenantId, { attributes: ["id", "doc_counters"] }),
  ]);
  const exp = [];
  const DV = [["dl_expiry", "DL"], ["psv_expiry", "PSV badge"]];
  const VV = [["rc_expiry", "RC"], ["insurance_expiry", "Insurance"], ["puc_expiry", "PUC"], ["permit_expiry", "Permit"], ["fitness_expiry", "Fitness"]];
  for (const d of drivers) for (const [f, l] of DV) if (d[f]) exp.push({ label: `${d.name} · ${l}`, date: d[f], days: daysUntil(d[f]) });
  for (const v of vehicles) for (const [f, l] of VV) if (v[f]) exp.push({ label: `${v.registration_number} · ${l}`, date: v[f], days: daysUntil(v[f]) });
  const near = exp.filter((x) => x.days != null && x.days <= W_DAYS).sort((a, b) => a.days - b.days);
  // compliant = active and none of its dates has lapsed (a missing date is not counted as lapsed)
  const activeV = vehicles.filter((v) => v.veh_status === "active");
  const okV = activeV.filter((v) => VV.every(([f]) => !v[f] || daysUntil(v[f]) >= 0));
  const activeD = drivers.filter((d) => d.driver_status === "active");
  const okD = activeD.filter((d) => DV.every(([f]) => !d[f] || daysUntil(d[f]) >= 0));
  // statutory calendar from the GST filing marks Finance > GST writes (gstr1:YYYY-MM)
  const filed = tenant?.doc_counters || {};
  const now = new Date(Date.now() + 5.5 * 3600000);
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const period = prev.toISOString().slice(0, 7);
  const periodLabel = prev.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
  const dueOn = (day) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day)).toISOString().slice(0, 10);
  const today = istToday();
  const gstr1Filed = filed[`gstr1:${period}`];
  const lastFiled = Object.keys(filed).filter((k) => k.startsWith("gstr1:")).sort().pop();
  const cal = [
    [C("GSTR-1"), C(periodLabel), C(shortDate(dueOn(11))), gstr1Filed ? P(`Filed ${shortDate(gstr1Filed)}`, "ok") : P(today > dueOn(11) ? "Not marked filed" : "Due", today > dueOn(11) ? "bad" : "warn")],
    [C("GSTR-3B"), C(periodLabel), C(shortDate(dueOn(20))), P("Not tracked in Zenia", "mut")],
    [C("TDS deposit (194C)"), C(periodLabel), C(shortDate(dueOn(7))), P("Not tracked in Zenia", "mut")],
  ];
  const fmt = (d) => new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  return {
    title: "Compliance", sub: "Vehicle and driver papers live from the masters, plus the GST filing calendar",
    consumed: ["All workspaces"], live: true,
    kpis: [
      { t: `Expiring in ${W_DAYS} days`, v: String(near.filter((x) => x.days >= 0).length), s: "live from masters" },
      { t: "Overdue", v: String(near.filter((x) => x.days < 0).length), s: "immediate action" },
      { t: "Vehicle compliance", v: pct(okV.length, activeV.length), s: `${okV.length} of ${activeV.length} active vehicles with no lapsed paper` },
      { t: "Driver compliance", v: pct(okD.length, activeD.length), s: `${okD.length} of ${activeD.length} active drivers with no lapsed licence` },
      { t: "GSTR-1 last marked filed", v: lastFiled ? lastFiled.slice(6) : "-", s: lastFiled ? `on ${shortDate(filed[lastFiled])}` : "use Finance > GST to mark a period filed" },
    ],
    tables: [
      { title: "Expiring documents", sub: "Reads the same expiry data every workspace sees", cols: ["Document", "Expiry", "Days left"], empty: "Nothing expired or expiring.",
        rows: near.slice(0, 12).map((x) => [C(x.label), C(fmt(x.date)), P(x.days < 0 ? `${-x.days}d overdue` : `${x.days}d`, docTone(x.days))]) },
      { title: "Statutory calendar", sub: "GSTR-1 status comes from Finance > GST period locking", cols: ["Item", "Period", "Due", "Status"], rows: cal },
    ],
    note: null,
    actions: [L("Documents", "/core/m/core_docs"), L("GST returns", "/finance/gst")],
  };
}

const LIVE_MODULES = {
  core_acc: accModule, core_billing: billingModule, core_pay: payModule, core_exp: expModule,
  fuel: fuelModule, core_maint: maintModule, core_crm: crmModule, core_docs: docsModule,
  core_notif: notifModule, core_reports: reportsModule, core_api: apiModule, core_audit: auditModule,
  core_comp: complianceModule,
};

router.get("/modules/:key", async (req, res) => {
  const key = req.params.key;
  if (LIVE_MODULES[key]) return ok(res, { module: await LIVE_MODULES[key](req) });
  const m = previewModules()[key];
  if (!m) return fail(res, 404, "Unknown module");
  // QA-2026-11 P2: no data source yet, so say so instead of presenting sample numbers as live
  return ok(res, { module: { ...m, mock: true, live: false, preview_note: "Preview: sample layout, not your data. This module is not available yet." } });
});

// ---------------- Subscription & Billing (the tenant's own view) ----------------
/**
 * What THIS tenant is on, using, and owes.
 *
 * Every number is computed by services/subscription.js from the plan catalogue
 * and live meters. Nothing here is a literal: the previous version hardcoded the
 * module prices, the GSTIN and three fictional invoices, so the page looked
 * right and told the customer nothing true.
 */
router.get("/subscription", async (req, res) => {
  const S = require("../services/subscription");
  const { tenant, sub, plan, entitlementRows } = await S.loadContext(req.tenantId);
  if (!plan) return fail(res, 404, "No plan resolved for this tenant");

  // Meter from the masters on read: the fleet table is the truth about how many
  // cabs exist, and a tenant opening this page expects today's number.
  await S.syncMetersFromMasters(req.tenantId);
  const period = S.periodOf();
  const meters = await S.readMeters(req.tenantId, period);
  const rates = S.effectiveRates(plan, sub);
  const resolved = S.resolveEntitlements(plan, sub, entitlementRows);

  const addons = entitlementRows
    .filter((r) => Number(r.enabled) === 1 && r.price_monthly > 0)
    .map((r) => ({ module_key: r.module_key, label: BY_KEY[r.module_key]?.label || r.module_key, price_monthly: r.price_monthly }));
  const preview = S.computeInvoice({ plan, rates, meters, addons });

  // Usage against plan limits: drives the meters and the "approaching limit" nudge.
  const usage = S.METRICS.map((m) => {
    const lim = resolved.limits?.[m.limit_key];
    const val = meters[m.key].billing_value;
    const unlimited = lim === -1 || lim === undefined || lim === null;
    const pct = unlimited ? null : Math.min(100, Math.round((val / Math.max(1, lim)) * 100));
    return {
      key: m.key, label: m.label, unit: m.unit, value: val,
      peak: meters[m.key].peak, current: meters[m.key].current,
      limit: unlimited ? null : lim, unlimited, pct,
      near: pct != null && pct >= 85, over: !unlimited && val > lim, billable: m.billable,
    };
  });

  const [invoices, plans] = await Promise.all([
    models.platform_invoices.findAll({ where: { tenant_id: req.tenantId }, order: [["period", "DESC"]], limit: 12 }),
    models.plans.findAll({ where: { status: "active" }, order: [["display_order", "ASC"]] }),
  ]);

  const wsCards = Object.entries(WORKSPACES).map(([key, label]) => ({
    key, label,
    on: resolved.workspaces.includes(key),
    modules: modulesForWorkspaces([key]).length,
    // Whether the PLAN would grant it: drives "included in Business" upsell copy.
    in_plan: (plan.enabled_workspaces || []).includes(key),
  }));

  return ok(res, {
    period,
    plan: {
      key: plan.plan_key, name: plan.name, description: plan.description, color: plan.color,
      billing_mode: plan.billing_mode, is_custom: !!plan.is_custom,
    },
    subscription: {
      status: sub?.status || "active", payment_status: sub?.payment_status || "pending",
      billing_cycle: rates.billing_cycle, renewal_date: sub?.renewal_date || null,
      started_at: sub?.started_at || null, gstin: sub?.gstin || null,
      billing_name: sub?.billing_name || tenant?.name || null,
      trial_ends_at: sub?.trial_ends_at || null,
      negotiated: !!(sub && (sub.price_per_cab != null || sub.base_price != null || sub.discount_percent > 0)),
    },
    rates, usage, addons, preview,
    lines: preview.lines.map((l) => ({ ...l, amount_label: S.inr(l.amount) })),
    totals: {
      subtotal: S.inr(preview.subtotal), discount: S.inr(preview.discount_amount),
      discount_percent: preview.discount_percent, taxable: S.inr(preview.taxable_amount),
      gst: S.inr(preview.gst_amount), gst_percent: preview.gst_percent, total: S.inr(preview.total),
    },
    wsCards,
    entitled_modules: resolved.modules.length,
    features: resolved.features,
    // The upgrade path: plans that unlock more than the current one.
    upgrades: plans
      .filter((p) => p.display_order > plan.display_order && !p.is_custom)
      .map((p) => ({
        key: p.plan_key, name: p.name, description: p.description, color: p.color,
        base_price: p.base_price, price_per_cab: p.price_per_cab, included_cabs: p.included_cabs,
        price_per_trip_pack: p.price_per_trip_pack, trip_pack_size: p.trip_pack_size,
        billing_mode: p.billing_mode, limits: p.limits, features: p.features,
        adds_workspaces: (p.enabled_workspaces || []).filter((w) => !resolved.workspaces.includes(w))
          .map((w) => ({ key: w, label: WORKSPACES[w] || w })),
      })),
    invoices: invoices.map((i) => ({
      id: i.id, invoice_no: i.invoice_no, period: i.period, amount: S.inr(i.total),
      status: i.status, tone: i.status === "paid" ? "ok" : i.status === "void" ? "muted" : "warn",
      issued_at: i.issued_at, due_at: i.due_at,
    })),
  });
});

// ---------------- Subscription changes: a REQUEST to ZeniaFleets, not a switch ----------------
/**
 * A tenant cannot grant itself a paid workspace, module or more cabs. These
 * three endpoints used to flip entitlements directly, which let any tenant
 * admin unlock everything for free. They now record an upgrade request in
 * ZeniaFleets' sales pipeline (platform_leads, stage "proposal"), and return
 * 202. ZeniaFleets confirms the price and switches it on from the Control
 * Center (/platform/tenants/:id/workspaces and /modules). The GET is unchanged.
 */
const UPGRADE_MSG = "Your request has been sent to ZeniaFleets. We will confirm the price and switch it on.";

// At most UPGRADE_LIMIT requests per tenant per hour, so one tenant cannot
// flood ZeniaFleets' pipeline. Kept in memory, like the other limiters here.
const UPGRADE_LIMIT = 5;
const UPGRADE_WINDOW = 3600e3;
const upgradeHits = new Map(); // tenant_id -> [timestamps]
function upgradeAllowed(tenantId) {
  const now = Date.now();
  const recent = (upgradeHits.get(tenantId) || []).filter((t) => now - t < UPGRADE_WINDOW);
  if (recent.length >= UPGRADE_LIMIT) { upgradeHits.set(tenantId, recent); return false; }
  recent.push(now);
  upgradeHits.set(tenantId, recent);
  if (upgradeHits.size > 10000) upgradeHits.delete(upgradeHits.keys().next().value);
  return true;
}

async function requestUpgrade(req, res, what) {
  const tenant = await models.tenants.findByPk(req.tenantId);
  if (!tenant) return fail(res, 404, "Tenant not found");
  if (!upgradeAllowed(tenant.id)) {
    return fail(res, 429, "You have sent 5 upgrade requests in the last hour. ZeniaFleets will reply to those first. Try again in an hour if you need something more.");
  }
  const by = req.admin?.email || req.admin?.name || "tenant admin";
  const note = `Upgrade request from ${tenant.name} (#${tenant.id}) by ${by}: ${what}`;
  const OPEN = ["new", "contacted", "demo", "trial", "proposal"];
  let lead = await models.platform_leads.findOne({ where: { tenant_id: tenant.id, stage: OPEN }, order: [["id", "DESC"]] });
  if (lead) {
    await models.platform_lead_activities.create({ lead_id: lead.id, kind: "note", summary: note, by, at: new Date() });
    await lead.update({ last_activity_at: new Date(), next_action_at: lead.next_action_at || new Date(), next_action: lead.next_action || "Reply to the upgrade request", updated_at: new Date() });
  } else {
    lead = await models.platform_leads.create({
      company: tenant.name, contact_name: req.admin?.name || null, email: req.admin?.email || null,
      tenant_id: tenant.id, stage: "proposal", source: "other", segment: "other",
      workspaces: Array.isArray(tenant.workspaces) ? tenant.workspaces : [],
      notes: note, next_action_at: new Date(), next_action: "Reply to the upgrade request",
      stage_changed_at: new Date(), created_by: by, last_activity_at: new Date(),
      created_at: new Date(), updated_at: new Date(),
    });
    await models.platform_lead_activities.create({ lead_id: lead.id, kind: "stage", summary: `Lead added in Proposal. ${note}`, meta: { from: null, to: "proposal" }, by, at: new Date() });
  }
  return res.status(202).json({ ok: true, requested: true, message: UPGRADE_MSG, request_id: lead.id });
}

router.patch("/subscription/workspaces", async (req, res) => {
  try {
    const { key, on } = req.body || {};
    if (!WORKSPACES[key]) return fail(res, 400, "Unknown workspace");
    return await requestUpgrade(req, res, `${on ? "switch on" : "switch off"} the ${WORKSPACES[key]} workspace`);
  } catch (e) { return fail(res, 500, "Could not send your request. Please try again."); }
});

router.patch("/subscription/modules", async (req, res) => {
  try {
    const { module_key, on } = req.body || {};
    if (!module_key || !BY_KEY[module_key]) return fail(res, 400, "Unknown module_key");
    return await requestUpgrade(req, res, `${on ? "switch on" : "switch off"} the ${BY_KEY[module_key].label} module (${module_key})`);
  } catch (e) { return fail(res, 500, "Could not send your request. Please try again."); }
});

router.patch("/subscription/cabs", async (req, res) => {
  try {
    const add = Number(req.body?.add ?? 5);
    if (!Number.isFinite(add) || add === 0) return fail(res, 400, "add must be a non-zero number");
    const tenant = await models.tenants.findByPk(req.tenantId);
    return await requestUpgrade(req, res, `${add > 0 ? "add" : "remove"} ${Math.abs(add)} cab(s) (limit today ${tenant?.cabs_limit ?? "unknown"}, in use ${tenant?.cabs_used ?? 0})`);
  } catch (e) { return fail(res, 500, "Could not send your request. Please try again."); }
});

// ---------------- Roles & Access (real, enforced) ----------------
// The matrix here is the one the API checks on every request: editing a cell
// changes what that role's users can reach on their very next call.

// Holding the Roles & Access grant is enough to look at users and roles;
// changing them is an admin action, otherwise anyone with that grant could hand
// themselves full access. (callerIsAdmin is required at the top of the file.)

router.use(["/users", "/roles"], async (req, res, next) => {
  if (req.method === "GET") return next();
  try {
    if (await callerIsAdmin(req)) return next();
    return fail(res, 403, "Only an admin can change users and roles.");
  } catch (e) { return next(e); }
});

router.get("/roles", async (req, res) => {
  const [roles, grants, ents, users] = await Promise.all([
    models.roles.findAll({ where: sc(req, { status: 1 }), order: [["id", "ASC"]] }),
    models.role_grants.findAll({ where: sc(req, {}) }),
    models.entitlements.findAll({ where: sc(req, { enabled: 1 }) }),
    models.admin_users.findAll({ where: sc(req, { status: 1 }) }),
  ]);
  const tenant = req.tenantId ? await models.tenants.findByPk(req.tenantId) : null;
  const bought = ents.length
    ? new Set(ents.map((e) => e.module_key))
    : new Set(modulesForWorkspaces(tenant?.workspaces || []));

  // only offer modules the tenant actually bought: granting an unbought module
  // would be a promise the entitlement check will refuse anyway
  const modules = MODULES.filter((m) => bought.has(m.key))
    .map((m) => ({ key: m.key, label: m.label, workspace: m.workspace, group: m.group || null }));

  return ok(res, {
    modules,
    workspaces: WORKSPACES,
    roles: roles.map((r) => {
      const mine = new Set(grants.filter((g) => g.role_id === r.id).map((g) => g.module_key));
      return {
        id: r.id, key: r.key, label: r.label, sub: r.sub, is_admin: !!r.is_admin,
        users: users.filter((u) => u.role_key === r.key).length,
        grants: r.is_admin ? modules.map((m) => m.key) : [...mine],
      };
    }),
  });
});

// ---------------- Console users: who signs in, holding which role ----------------
// A user's permissions ARE their role's row in the matrix: assigning the role
// is the grant. Passwords are set here and handed over by the operator:
// Zenia never generates one (it would have to travel back through this screen).
const bcryptLib = require("bcryptjs");

router.get("/users", async (req, res) => {
  const [users, roles] = await Promise.all([
    models.admin_users.findAll({ where: sc(req, {}), order: [["id", "ASC"]] }),
    models.roles.findAll({ where: sc(req, { status: 1 }) }),
  ]);
  const roleByKey = Object.fromEntries(roles.map((r) => [r.key, r]));
  return ok(res, {
    users: users.map((u) => ({
      id: u.id, name: u.name, email: u.email, phone: u.phone,
      role_key: u.role_key, role_label: roleByKey[u.role_key]?.label || u.role_key || "- no role -",
      is_admin_role: !!roleByKey[u.role_key]?.is_admin,
      active: !!u.status,
      me: u.id === req.admin.id,
    })),
    roles: roles.map((r) => ({ key: r.key, label: r.label, is_admin: !!r.is_admin })),
  });
});

router.post("/users", async (req, res) => {
  const uerr = applyPhones(req.body || {}, "phone");
  if (uerr) return fail(res, 400, uerr);
  const { name, email, phone, password, role_key } = req.body || {};
  if (!String(name || "").trim()) return fail(res, 400, "The user needs a name.");
  const mail = String(email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return fail(res, 400, "Enter a real email: it is the login id.");
  if (String(password || "").length < 8) return fail(res, 400, "The initial password needs at least 8 characters: you set it and hand it over.");
  const role = await models.roles.findOne({ where: sc(req, { key: String(role_key || ""), status: 1 }) });
  if (!role) return fail(res, 400, "Pick the role: the role's matrix row is this user's permissions.");
  const dupe = await models.admin_users.findOne({ where: { email: mail } });
  if (dupe) return fail(res, 400, `${mail} already has an account.`);
  const u = await models.admin_users.create({
    tenant_id: req.tenantId,
    name: String(name).trim().slice(0, 120),
    email: mail,
    phone: String(phone || "").trim().slice(0, 32) || null,
    password_hash: bcryptLib.hashSync(String(password), 10),
    role: role.is_admin ? "org_admin" : "ops_manager",
    role_key: role.key,
    status: 1,
  });
  await audit.log(req, { action: "access.user_created", entity_type: "admin_user", entity_id: u.id, after: audit.snap(u, ["name", "email", "phone", "role", "role_key", "status"]) });
  return ok(res, { user: { id: u.id, name: u.name, email: u.email, role_key: u.role_key } });
});

router.patch("/users/:id", async (req, res) => {
  const u = await models.admin_users.findOne({ where: sc(req, { id: req.params.id }) });
  if (!u) return fail(res, 404, "User not found");
  const b = req.body || {};
  const patch = {};

  if ("name" in b && String(b.name).trim().length >= 2) patch.name = String(b.name).trim().slice(0, 120);
  if ("phone" in b) patch.phone = String(b.phone || "").trim().slice(0, 32) || null;

  if ("role_key" in b) {
    const role = await models.roles.findOne({ where: sc(req, { key: String(b.role_key || ""), status: 1 }) });
    if (!role) return fail(res, 400, "Unknown role");
    // Nobody changes their own role, up or down: promotion would be a privilege
    // grab, demotion could lock the tenant out. Another admin does it.
    if (u.id === req.admin.id && role.key !== u.role_key) {
      return fail(res, 400, "You cannot change your own role. Ask another admin to do it.");
    }
    patch.role_key = role.key;
    patch.role = role.is_admin ? "org_admin" : "ops_manager";
  }

  if ("active" in b) {
    if (u.id === req.admin.id && !b.active) return fail(res, 400, "You cannot deactivate your own account.");
    if (!b.active) {
      // never let the tenant deactivate its LAST active admin-role user
      const adminRoles = await models.roles.findAll({ where: sc(req, { is_admin: 1, status: 1 }) });
      const adminKeys = adminRoles.map((r) => r.key);
      if (adminKeys.includes(u.role_key)) {
        const others = await models.admin_users.count({
          where: sc(req, { status: 1, role_key: adminKeys, id: { [require("sequelize").Op.ne]: u.id } }),
        });
        if (!others) return fail(res, 400, "This is the last active admin: deactivating it would lock the tenant out.");
      }
    }
    patch.status = b.active ? 1 : 0;
  }

  if (b.new_password) {
    // your own password changes from My profile, which asks for the current one
    if (u.id === req.admin.id) return fail(res, 400, "Change your own password from My profile, which asks for your current one.");
    if (String(b.new_password).length < 8) return fail(res, 400, "New password needs at least 8 characters.");
    patch.password_hash = bcryptLib.hashSync(String(b.new_password), 10);
  }

  if (!Object.keys(patch).length) return fail(res, 400, "Nothing to change.");
  const UA = ["name", "phone", "role", "role_key", "status"];
  const before = audit.snap(u, UA);
  await u.update({ ...patch, updated_at: new Date() });
  await audit.log(req, {
    action: patch.password_hash ? "access.user_password_reset" : "access.user_updated", entity_type: "admin_user", entity_id: u.id,
    ...audit.diff(before, audit.snap(u, UA)),
  });
  return ok(res, { user: { id: u.id, name: u.name, email: u.email, role_key: u.role_key, active: !!u.status } });
});

// Hard-delete a console user. Deactivate keeps the row (and its history) but
// blocks sign-in; delete is for removing an account outright. Same two guards
// as deactivate: you can't delete yourself, and you can't remove the tenant's
// last active admin (that would lock everyone out).
router.delete("/users/:id", async (req, res) => {
  const u = await models.admin_users.findOne({ where: sc(req, { id: req.params.id }) });
  if (!u) return fail(res, 404, "User not found");
  if (u.id === req.admin.id) return fail(res, 400, "You cannot delete your own account.");
  if (u.status === 1) {
    const adminRoles = await models.roles.findAll({ where: sc(req, { is_admin: 1, status: 1 }) });
    const adminKeys = adminRoles.map((r) => r.key);
    if (adminKeys.includes(u.role_key)) {
      const others = await models.admin_users.count({
        where: sc(req, { status: 1, role_key: adminKeys, id: { [require("sequelize").Op.ne]: u.id } }),
      });
      if (!others) return fail(res, 400, "This is the last active admin: delete it and the tenant is locked out.");
    }
  }
  const gone = { id: u.id, name: u.name, email: u.email };
  await u.destroy();
  await audit.log(req, { action: "access.user_deleted", entity_type: "admin_user", entity_id: gone.id, before: { ...gone, role_key: u.role_key } });
  return ok(res, { deleted: gone });
});

router.post("/roles", async (req, res) => {
  const label = String(req.body?.label || "").trim();
  if (label.length < 3) return fail(res, 400, "Give the role a name: at least 3 characters.");
  const key = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  if (!key) return fail(res, 400, "The name needs at least one letter or digit.");
  const dupe = await models.roles.findOne({ where: sc(req, { key }) });
  if (dupe && dupe.status) return fail(res, 400, `A role with that name already exists (${dupe.label}).`);
  if (dupe) { // a previously removed role with the same key comes back clean
    await dupe.update({ label: label.slice(0, 60), sub: String(req.body?.sub || "").trim().slice(0, 120) || null, status: 1 });
    await audit.log(req, { action: "access.role_restored", entity_type: "role", entity_id: dupe.key, after: { key, label: dupe.label } });
    return ok(res, { role: { id: dupe.id, key, label: dupe.label, sub: dupe.sub, is_admin: false, users: 0, grants: [] } });
  }
  const r = await models.roles.create({
    tenant_id: req.tenantId,
    key, label: label.slice(0, 60),
    sub: String(req.body?.sub || "").trim().slice(0, 120) || null,
    is_admin: 0, status: 1,
  });
  await audit.log(req, { action: "access.role_created", entity_type: "role", entity_id: r.key, after: { key: r.key, label: r.label } });
  return ok(res, { role: { id: r.id, key: r.key, label: r.label, sub: r.sub, is_admin: false, users: 0, grants: [] } });
});

router.delete("/roles/:key", async (req, res) => {
  const role = await models.roles.findOne({ where: sc(req, { key: req.params.key, status: 1 }) });
  if (!role) return fail(res, 404, "Role not found");
  if (role.is_admin) return fail(res, 400, "The admin role cannot be removed: it is the way back in.");
  const used = await models.admin_users.count({ where: sc(req, { role_key: role.key, status: 1 }) });
  if (used) return fail(res, 400, `${used} user(s) hold this role: move them to another role first.`);
  await role.update({ status: 0 });
  await models.role_grants.destroy({ where: sc(req, { role_id: role.id }) });
  await audit.log(req, { action: "access.role_removed", entity_type: "role", entity_id: role.key, before: { key: role.key, label: role.label } });
  return ok(res, { removed: role.key });
});

router.patch("/roles/:key/grants", async (req, res) => {
  const role = await models.roles.findOne({ where: sc(req, { key: req.params.key }) });
  if (!role) return fail(res, 404, "Role not found");
  if (role.is_admin) return fail(res, 400, `${role.label} always has full access: it is the way back in if a grant edit goes wrong`);
  const { module_key, on } = req.body || {};
  if (!module_key || !BY_KEY[module_key]) return fail(res, 400, "Unknown module_key");

  if (on) {
    await models.role_grants.findOrCreate({
      where: { tenant_id: req.tenantId, role_id: role.id, module_key },
      defaults: { tenant_id: req.tenantId, role_id: role.id, module_key },
    });
  } else {
    await models.role_grants.destroy({ where: sc(req, { role_id: role.id, module_key }) });
  }
  const n = await models.role_grants.count({ where: sc(req, { role_id: role.id }) });
  await audit.log(req, { action: on ? "access.grant_added" : "access.grant_removed", entity_type: "role", entity_id: role.key, after: { module_key, on: !!on, grants: n } });
  return ok(res, { role: role.key, module_key, on: !!on, grants: n });
});

module.exports = router;
