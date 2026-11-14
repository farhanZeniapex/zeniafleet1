"use strict";
/**
 * Government Contracts API: /admin/v1/gov  (mounted after admin auth).
 * GeM tender-to-payment console: tenders → contracts → fleet/vendors →
 * digital logbook → billing → reconciliation → bank guarantees.
 *
 * Everything derivable is DERIVED here, not stored:
 *   · vehicle compliance  ← the 4 statutory expiry dates
 *   · driver Active/Blocked ← the 4 mandatory doc flags
 *   · BG Active/Expiring/Expired/Released ← expiry_date vs today
 *   · bill submit gate ← the 4 supporting-pack flags
 *   · reconciliation ← contracts + bills (no duplicate ledger)
 * Tenant-scoped throughout.
 */
const router = require("express").Router();
const { Op, fn, col } = require("sequelize");
const { models, sequelize } = require("../db");
const { requireTenant } = require("../services/require-tenant");
const { isWebsiteTenant } = require("../services/website-tenant");
const { balanceOf, displayStatus, noteNetFor } = require("../services/invoice-engine");
const { httpError } = require("../lib/async-errors");
// QA-2026-11: one cycle convention shared with the contract reports and the repair script
const { cycleWindow, normaliseMonthLabel, windowForLabel } = require("../services/gov-contract-reports").cycleHelpers;
// QA-2026-11b: the duplicate rules the read-only audit uses (src/audit/gov-dup-lib.js), so a
// create or an edit and the audit agree on what "the same record" means
const { alnum, phone10, canonName } = require("../audit/gov-dup-lib");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
const sc = (req, where = {}) => (req.tenantId == null ? where : { ...where, tenant_id: req.tenantId });

const num = (v) => Number(v || 0);
const daysUntil = (d) => (d == null ? null : Math.ceil((new Date(d).getTime() - Date.now()) / 86400000));

// QA-2026-11: strict readers for request bodies. Number("abc") is NaN and
// Number("") is 0, so a typed "abc" used to land as 0 % TDS, a NaN in a DECIMAL
// column or a silent zero. These return null for a blank field, NaN for text
// that is not a number, and throw a 400 for a date that is not a real date.
const blank = (v) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
const numIn = (v) => {
  if (blank(v)) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  const s = String(v).trim().replace(/,/g, "");
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
};
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isIsoDate = (v) => {
  const s = String(v == null ? "" : v).trim();
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
/** null for a blank field, else a real YYYY-MM-DD or a 400 naming the field */
function dateIn(v, label) {
  if (blank(v)) return null;
  const s = String(v).trim();
  if (!isIsoDate(s)) throw httpError(400, `${label}: enter a real date as YYYY-MM-DD.`);
  return s;
}
/** a money field that must be zero or more; null when blank */
function moneyIn(v, label, { positive = false } = {}) {
  const n = numIn(v);
  if (n == null) return null;
  if (Number.isNaN(n)) throw httpError(400, `${label} must be a number.`);
  if (positive ? !(n > 0) : n < 0) throw httpError(400, `${label} ${positive ? "must be more than zero" : "cannot be negative"}.`);
  return Math.round(n * 100) / 100;
}
// the operator works in India: "today" is the IST calendar day, not the UTC one
const todayIST = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

// QA-2026-11: the whitelists every write shares (POST and PATCH alike)
const CONTRACT_STATUSES = ["Running", "Expiring", "Pending Approval", "Completed", "Expired", "Ended"];
const EMD_STATUSES = ["paid", "refunded", "forfeited"];
const TENDER_STAGES = ["Found", "Under Preparation", "Submitted", "Won", "Lost", "Dropped"];
const INVOICE_STATUSES = ["raised", "part", "received", "pending", "cancelled"];
const PAYOUT_TYPES = ["salary_advance", "salary", "pf", "core", "penalty"];
const TERM_KINDS = ["penalty", "sla", "deliverable", "term", "checklist"];
const TERM_BASES = ["per_day", "per_trip", "percent", "fixed", "none"];
const TERM_STATUSES = ["active", "done", "waived"];
const isTrue = (v) => v === true || v === 1 || v === "1" || v === "true";
// QA-2026-11b: a contract that is still being served. One list for the dashboard, the fleet
// lists and the overlap checks, so "on duty" means the same thing on every screen.
const LIVE_CONTRACT = ["Running", "Expiring"];
// an invoice that still counts as money: a cancelled one is void on every screen and report
const liveInv = (i) => i.status !== "cancelled";

// ============================================================================
// MASTER HYDRATION (Phase B)
// Government owns only Layer 2 (deployments / enrolments). Identity and
// statutory dates come from the masters, so Compliance and the Government
// screens can no longer disagree about the same vehicle.
// ============================================================================

/** Deployments joined to the Vehicle Master, plus trips derived from the logbook. */
async function govVehicles(req, where = {}) {
  // only the masters and log rows of the cabs actually deployed: the fleet
  // master holds every vehicle the tenant has (~10k after the legacy import)
  const deps = await models.gov_vehicle_deployments.findAll({ where: sc(req, where), order: [["id", "ASC"]] });
  const vIds = [...new Set(deps.map((d) => d.vehicle_id).filter(Boolean))];
  const [masters, logs] = deps.length ? await Promise.all([
    vIds.length ? models.fleet_vehicles.findAll({ where: sc(req, { id: vIds }) }) : [],
    models.gov_logbook_entries.findAll({ where: sc(req, { deployment_id: deps.map((d) => d.id) }), attributes: ["deployment_id"] }),
  ]) : [[], []];
  const M = byId(masters);
  const tripsBy = new Map();
  for (const l of logs) tripsBy.set(l.deployment_id, (tripsBy.get(l.deployment_id) || 0) + 1);
  return deps.map((d) => {
    const m = M[d.vehicle_id] || {};
    return {
      id: d.id,
      vehicle_id: d.vehicle_id,
      contract_id: d.contract_id,
      km_limit: d.km_limit,
      // the driver's own logbook link: one URL per deployed cab
      log_token: d.log_token || null,
      // ---- from the MASTER: one copy, one answer ----
      registration_number: m.registration_number || "-",
      brand_model: m.brand_model || null,
      vehicle_class: m.vehicle_class || null,
      seats: d.seats_override ?? m.seats ?? null,
      ownership: m.ownership === "owned" ? "own" : "vendor",
      vendor_id: m.vendor_id ?? null,
      insurance_expiry: m.insurance_expiry || null,
      permit_expiry: m.permit_expiry || null,
      fitness_expiry: m.fitness_expiry || null,
      puc_expiry: m.puc_expiry || null,
      veh_status: m.veh_status || null,
      availability: m.availability || null,
      home_city: m.home_city || null,
      // ---- derived ----
      trips_count: tripsBy.get(d.id) || 0,
    };
  });
}

/** Enrolments joined to the Driver Master. Doc pack spans both layers. */
async function govDrivers(req, where = {}) {
  // only the enrolled drivers' master rows, not the whole driver master
  const enrols = await models.gov_driver_enrolments.findAll({ where: sc(req, where), order: [["id", "ASC"]] });
  const dIds = [...new Set(enrols.map((e) => e.driver_id).filter(Boolean))];
  const masters = dIds.length ? await models.drivers.findAll({ where: sc(req, { id: dIds }) }) : [];
  const M = byId(masters);
  return enrols.map((e) => {
    const m = M[e.driver_id] || {};
    return {
      id: e.id,
      driver_id: e.driver_id,
      contract_id: e.contract_id,
      vendor_id: e.vendor_id,
      // the gov views look up their vehicle by this key; it is the deployment
      vehicle_id: e.deployment_id,
      // ---- from the MASTER ----
      name: m.name || "-",
      phone: m.phone_number || null,
      driver_code: m.driver_code || null,
      licence_expiry: m.dl_expiry || null,
      rating: m.rating ?? null,
      master_status: m.driver_status || null,
      // ---- document pack: PAN is master-level, the other three are contract-level ----
      doc_pan: m.doc_pan ? 1 : 0,
      doc_agreement: e.doc_agreement,
      doc_police_verification: e.doc_police_verification,
      doc_affidavit: e.doc_affidavit,
    };
  });
}

/** Government departments ARE customers with segment=government. */
async function govDepartments(req) {
  const [rows, contacts] = await Promise.all([
    models.customers.findAll({ where: sc(req, { segment: "government" }), order: [["name", "ASC"]] }),
    models.customer_contacts.findAll({ where: sc(req, { role: "officer" }) }),
  ]);
  return rows.map((c) => {
    const o = contacts.find((x) => x.customer_id === c.id);
    return {
      id: c.id, name: c.name, sub_dept: c.sub_dept, city: c.city, gstin: c.gstin,
      officer_name: o ? o.name : null, officer_desig: o ? o.designation : null,
      officer_phone: o ? o.phone : null, status: c.status,
    };
  });
}

/** Vendors come from the Vendor Master; payouts/dues are derived from bills. */
/**
 * The vendors the government screens work with.
 *
 * The vendor master also holds ~9,300 cab owners imported from the old partner
 * app (legacy_id_map, 27 Oct 2026). Loading all of them, with every vehicle and
 * reconciliation row, on each contract screen is what made Contract Management
 * take seconds and ship megabytes. The government screens need only the vendors
 * that work government contracts plus the ones entered on this platform; anyone
 * else is one search away (GET /gov/lookup).
 */
async function govVendorIds(req) {
  const t = req.tenantId == null ? "" : " AND tenant_id = :tid";
  const [linked] = await sequelize.query(
    `SELECT vendor_id AS id FROM gov_contracts WHERE vendor_id IS NOT NULL${t}
     UNION SELECT vendor_id FROM gov_contract_vendors WHERE vendor_id IS NOT NULL${t}
     UNION SELECT vendor_id FROM gov_driver_enrolments WHERE vendor_id IS NOT NULL${t}`,
    { replacements: { tid: req.tenantId } });
  // vendors entered here rather than imported (tenants without an import have no map table)
  const [native] = await sequelize.query(
    `SELECT v.id FROM vendors v
       LEFT JOIN legacy_id_map m ON m.entity = 'vendor' AND m.new_id = v.id
      WHERE m.new_id IS NULL${req.tenantId == null ? "" : " AND v.tenant_id = :tid"}`,
    { replacements: { tid: req.tenantId } }).catch(() => sequelize.query(
    `SELECT id FROM vendors${req.tenantId == null ? "" : " WHERE tenant_id = :tid"}`,
    { replacements: { tid: req.tenantId } }));
  return [...new Set([...linked, ...native].map((r) => Number(r.id)).filter(Boolean))];
}

/** Vendors come from the Vendor Master; payouts/dues are derived from bills. `ids` narrows to those vendors. */
async function govVendors(req, { ids } = {}) {
  const vIds = ids || await govVendorIds(req);
  if (!vIds.length) return [];
  const rows = await models.vendors.findAll({ where: sc(req, { id: vIds }), order: [["name", "ASC"]] });
  const cabIds = [...new Set(rows.map((v) => v.default_vehicle_id).filter(Boolean))];
  const [recons, fleet] = await Promise.all([
    models.vendor_recons.findAll({ where: sc(req, { vendor_id: vIds }) }),
    cabIds.length ? models.fleet_vehicles.findAll({ where: sc(req, { id: cabIds }), attributes: ["id", "registration_number", "vehicle_class"] }) : [],
  ]);
  const regOf = Object.fromEntries(fleet.map((f) => [f.id, f.registration_number]));
  const reconsBy = new Map();
  for (const r of recons) { if (!reconsBy.has(r.vendor_id)) reconsBy.set(r.vendor_id, []); reconsBy.get(r.vendor_id).push(r); }
  return rows.map((v) => {
    const mine = reconsBy.get(v.id) || [];
    const open = mine.filter((r) => r.status !== "matched");
    return {
      id: v.id, name: v.name, phone: v.phone, city: v.city,
      vendor_type: v.vendor_type, language: v.language,
      pay_day: v.pay_day ? `${v.pay_day} of month` : "-",
      vendor_status: v.vendor_status,
      // an owner-operator is one person wearing both hats: the sheet calls him
      // "vendor cum driver" and the screen should say so too
      is_driver: !!v.is_driver,
      default_vehicle_id: v.default_vehicle_id,
      default_vehicle: v.default_vehicle_id ? regOf[v.default_vehicle_id] || null : null,
      default_driver_id: v.default_driver_id,
      monthly_payout: mine.reduce((s, r) => s + num(r.paid), 0),
      pending_due: open.reduce((s, r) => s + Math.max(0, num(r.due) - num(r.paid)), 0),
    };
  });
}

/** Statutory doc state for a vehicle, computed from the MASTER's 4 expiry dates. */
function vehicleCompliance(v) {
  const docs = [
    { key: "Insurance", date: v.insurance_expiry },
    { key: "Permit", date: v.permit_expiry },
    { key: "Fitness", date: v.fitness_expiry },
    { key: "PUC", date: v.puc_expiry },
  ].map((d) => ({ ...d, days: daysUntil(d.date) }));
  const expired = docs.filter((d) => d.days != null && d.days < 0);
  const soon = docs.filter((d) => d.days != null && d.days >= 0 && d.days <= 30);
  return {
    docs,
    expired: expired.map((d) => d.key),
    expiring: soon.map((d) => d.key),
    // a vehicle with an expired statutory doc is non-compliant for government duty
    state: expired.length ? "bad" : soon.length ? "warn" : "ok",
    note: expired.length
      ? `${expired.map((d) => d.key).join(", ")} expired`
      : soon.length
        ? `${soon.map((d) => d.key).join(", ")} expiring`
        : "Docs current",
  };
}

/**
 * Operational status the design's vehicle tabs filter on.
 *
 * Compliance first (an expired statutory doc grounds the vehicle whatever
 * dispatch thinks), then the MASTER's own state. Before Phase B this read
 * `trips_count % 3`, which was arithmetic dressed up as a status: with a real
 * derived trip count it would have answered "On Trip" for every vehicle.
 */
function vehicleStatus(v, comp) {
  if (comp.state === "bad") return "Under Maintenance";
  if (v.veh_status === "maintenance") return "Under Maintenance";
  if (comp.state === "warn") return "Expiring Documents";
  return v.availability === "on_trip" ? "On Trip" : "Available";
}

function driverDocs(d) {
  const items = [
    { key: "PAN", on: !!d.doc_pan },
    { key: "Agreement", on: !!d.doc_agreement },
    { key: "Police verification", on: !!d.doc_police_verification },
    { key: "Affidavit", on: !!d.doc_affidavit },
  ];
  const missing = items.filter((i) => !i.on).map((i) => i.key);
  return { items, missing, complete: missing.length === 0 };
}

/**
 * QA-2026-11 T9.11: gov_contracts has no contract_value column, so every BG
 * read 0 % of contract. The value is derived: monthly rate x 12 x tenure years
 * (tenure from term_years, else from the start and end dates). 0 = not computable.
 */
function contractValue(c) {
  if (!c) return 0;
  const rate = num(c.monthly_rate);
  let years = num(c.term_years);
  if (!years && c.start_date && c.end_date) {
    years = Math.max(0, (new Date(c.end_date) - new Date(c.start_date)) / (365.25 * 86400000));
  }
  return rate && years ? Math.round(rate * 12 * years * 100) / 100 : 0;
}
const pctOfContract = (amount, c) => {
  const cv = contractValue(c);
  return cv ? Math.min(999.99, Math.round((num(amount) / cv) * 10000) / 100) : 0;
};

function bgStatus(b) {
  if (b.released_on) return "Released";
  const days = daysUntil(b.expiry_date);
  if (days == null) return "Active";
  if (days < 0) return "Expired";
  if (days <= 90) return "Expiring";
  return "Active";
}

const BILL_PACK = [
  ["pack_logbook", "Signed logbook"],
  ["pack_pf", "PF challan"],
  ["pack_salary", "Salary bank statement"],
  ["pack_gst_invoice", "GST invoice"],
];
function billPack(b) {
  const items = BILL_PACK.map(([k, label]) => ({ key: k, label, on: !!b[k] }));
  const missing = items.filter((i) => !i.on).map((i) => i.label);
  return { items, missing, complete: missing.length === 0 };
}

// helper: load the lookup maps most views need
async function refs(req) {
  const [departments, vendors, contracts] = await Promise.all([
    govDepartments(req),
    govVendors(req),
    models.gov_contracts.findAll({ where: sc(req, {}), order: [["id", "ASC"]] }),
  ]);
  return { departments, vendors, contracts };
}
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));
const deptLabel = (d) => (d ? [d.name, d.sub_dept].filter(Boolean).join(" · ") : "-");

// ---------------- dashboard ----------------
router.get("/overview", async (req, res) => {
  const { Op } = require("sequelize");
  // QA-2026-11b: money out and the monthly flow are read from the live money (gov_invoices and
  // gov_payouts). They used to come from the archived payment sheet, so the dashboard had a
  // second "invested" figure that ignored every payout recorded since the sheet was imported.
  const tw = req.tenantId == null ? "" : " AND tenant_id = :tid";
  const rq = (sql) => sequelize.query(sql, { replacements: { tid: req.tenantId } }).then(([rows]) => rows);
  const [contracts, vehicles, drivers, bills, bgs, vendors, pendingZoho, paidAgg, flowIn, flowOut] = await Promise.all([
    models.gov_contracts.findAll({ where: sc(req, {}) }),
    govVehicles(req),
    govDrivers(req),
    models.gov_bills.findAll({ where: sc(req, {}) }),
    models.gov_bank_guarantees.findAll({ where: sc(req, {}) }),
    govVendors(req),
    models.zoho_invoices.findAll({
      where: sc(req, { segment: "government", balance: { [Op.gt]: 0 } }),
      order: [["date", "ASC"]],
      attributes: ["id", "invoice_number", "customer_name", "date", "total", "balance", "contract_no"],
    }),
    rq(`SELECT ROUND(IFNULL(SUM(amount), 0), 2) AS paid FROM gov_payouts WHERE 1=1${tw}`),
    rq(`SELECT DATE_FORMAT(received_on, '%Y-%m') AS m, ROUND(SUM(received), 2) AS v FROM gov_invoices WHERE received_on IS NOT NULL AND status <> 'cancelled'${tw} GROUP BY m`),
    rq(`SELECT DATE_FORMAT(paid_on, '%Y-%m') AS m, ROUND(SUM(amount), 2) AS v FROM gov_payouts WHERE paid_on IS NOT NULL${tw} GROUP BY m`),
  ]);
  const deps = byId(await govDepartments(req));

  const running = contracts.filter((c) => c.status === "Running");
  const liveTotals = [...(await contractTotals(req, contracts.map((c) => c.id))).values()];
  const billed = liveTotals.reduce((s, t) => s + t.billed, 0);
  const received = liveTotals.reduce((s, t) => s + t.received, 0);
  // what departments still owe: gross less the TDS they withhold less cash in,
  // the same per-contract figure the register shows (TDS is never "unpaid")
  const outstanding = liveTotals.reduce((s, t) => s + t.outstanding, 0);
  const openInvoices = liveTotals.reduce((s, t) => s + t.pending, 0);
  // QA-2026-11b: count CABS and PEOPLE, not rows. A deployment is one cab on one contract and
  // an enrolment is one driver on one contract, so a cab that served three contracts was
  // counted three times, and every cab of every ended contract counted as "on duty".
  const liveIds = new Set(contracts.filter((c) => LIVE_CONTRACT.includes(c.status)).map((c) => c.id));
  const oneEach = (rows, key) => [...new Map(rows.map((r) => [r[key], r])).values()];
  const cabs = oneEach(vehicles, "vehicle_id");
  const cabsOnDuty = oneEach(vehicles.filter((v) => liveIds.has(v.contract_id)), "vehicle_id");
  const people = oneEach(drivers, "driver_id");
  const activeDrivers = oneEach(drivers.filter((d) => driverDocs(d).complete), "driver_id");
  const comps = cabs.map((v) => ({ v, c: vehicleCompliance(v) }));
  const ownCount = cabs.filter((v) => v.ownership === "own").length;
  const paidOut = num(paidAgg[0] && paidAgg[0].paid);

  const kpis = [
    { label: "Running contracts", val: String(running.length), sub: "tap to open contract register", accent: "#1d4ed8", to: "/gov/contracts" },
    { label: "Live drivers on contract", val: String(activeDrivers.length), sub: `of ${people.length} on roll · tap for drivers`, accent: "#7c3aed", to: "/gov/drivers" },
    { label: "Vehicles on duty", val: String(cabsOnDuty.length), sub: `on running contracts · ${cabs.length} cabs on file`, accent: "#0891b2", to: "/gov/vehicles" },
    { label: "Billed to date", val: billed, money: true, sub: `${inrShort(received)} received`, accent: "#15803d", to: "/gov/reports" },
    { label: "Outstanding", val: outstanding, money: true, sub: `${openInvoices} invoices not fully received · TDS excluded`, accent: "#b45309", to: "/gov/reports" },
    { label: "Own vehicles", val: String(ownCount), sub: cabs.filter((v) => v.ownership === "own").map((v) => v.registration_number).join(" · ") || "-", accent: "#0e7490", to: "/gov/vehicles" },
    { label: "Vendor vehicles", val: String(cabs.length - ownCount), sub: `from ${new Set(cabs.filter((v) => v.ownership !== "own").map((v) => v.vendor_id)).size} vendors on hire`, accent: "#7c3aed", to: "/gov/vehicles" },
    // the count alone: the tile CLICKS THROUGH to the vehicle list; dumping
    // 39 registration numbers into a KPI tile made every tile a wall of text
    { label: "Docs needing action", val: String(comps.filter((x) => x.c.state !== "ok").length), sub: comps.some((x) => x.c.state !== "ok") ? "tap to open the vehicles" : "all current", accent: "#b45309", to: "/gov/vehicles" },
    { label: "Vendor dues", val: vendors.reduce((s, v) => s + num(v.pending_due), 0), money: true, sub: `${vendors.filter((v) => num(v.pending_due) > 0).length} vendors pending`, accent: "#dc2626", to: "/gov/vendors" },
  ];

  // ---- the money trail: ONE source, the live money (Cycles & money on each contract) ----
  // QA-2026-11b: "Pending to receive" (the Zoho mirror) sat next to "Outstanding" (the live
  // invoices) as two answers to one question. The live figure is the tile; the Zoho balance
  // now travels with its own list (zohoPending) and is labelled as the mirror it is.
  const pendingTotal = pendingZoho.reduce((s, z) => s + num(z.balance), 0);
  kpis.push(
    { label: "Paid to vendors", val: paidOut, money: true, sub: `margin so far ${inrShort(received - paidOut)} · received less paid out`, accent: "#7c3aed", to: "/gov/reports" },
  );

  // monthly received vs paid out, last 12 months, by the date the money moved
  const months = [];
  {
    const now = new Date(Date.now() + 330 * 60000);
    for (let i = 11; i >= 0; i--) {
      const m = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      months.push(`${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, "0")}`);
    }
  }
  const inBy = Object.fromEntries(flowIn.map((r) => [r.m, num(r.v)]));
  const outBy = Object.fromEntries(flowOut.map((r) => [r.m, num(r.v)]));
  const moneyFlow = months.map((m) => ({
    month: m,
    label: new Date(m + "-01T00:00:00").toLocaleString("en-IN", { month: "short" }),
    received: Math.round(inBy[m] || 0),
    invested: Math.round(outBy[m] || 0),
  }));

  const pendingInvoices = pendingZoho.slice(0, 8).map((z) => ({
    id: z.id, invoice_number: z.invoice_number, customer_name: z.customer_name,
    date: z.date, balance: num(z.balance), contract_no: z.contract_no,
    daysOld: z.date ? Math.max(0, Math.floor((Date.now() - new Date(z.date)) / 86400000)) : null,
  }));

  // alerts: every one computed from a real row
  const alerts = [];
  for (const b of bgs) {
    const st = bgStatus(b);
    const days = daysUntil(b.expiry_date);
    if (st === "Expiring") alerts.push({ tone: "bad", to: "/gov/bg", text: `BG ${b.bg_no} expires in ${days} days: request extension or release.` });
    if (st === "Expired") alerts.push({ tone: "bad", to: "/gov/bg", text: `BG ${b.bg_no} has EXPIRED: contract security lapsed.` });
  }
  for (const { v, c } of comps) {
    if (c.state === "bad") alerts.push({ tone: "bad", to: "/gov/vehicles", text: `${v.registration_number} ${c.note}: vehicle non-compliant for duty.` });
  }
  for (const c of running) {
    const days = daysUntil(c.end_date);
    if (days != null && days <= 60) alerts.push({ tone: "warn", to: "/gov/contracts", text: `${deptLabel(deps[c.customer_id])} contract ends in ${days} days: eligible for 25% extension.` });
  }
  for (const b of bills) {
    const pack = billPack(b);
    if (!pack.complete && b.status === "Created") { // QA-2026-11b: a new bill is "Created"; "Draft" never existed, so this alert never fired
      alerts.push({ tone: "warn", to: "/gov/billing", text: `Bill ${b.bill_no} blocked: ${pack.missing.join(", ")} missing${b.pack_note ? ` (${b.pack_note})` : ""}.` });
    }
  }
  const dues = vendors.filter((v) => num(v.pending_due) > 0);
  if (dues.length) {
    alerts.push({ tone: "warn", to: "/gov/vendors", text: `Vendor dues ${inrShort(dues.reduce((s, v) => s + num(v.pending_due), 0))} pending: ${dues.map((v) => `${v.name} ${inrShort(num(v.pending_due))}`).join(" · ")}.` });
  }

  // bills grouped by status
  // QA-2026-11b: the statuses a bill really moves through (gov_bills), plus any other value on
  // file. The old list (Draft, Ready, Under Process) matched nothing but Submitted and Paid,
  // so Created, Query raised and Solved bills were missing from the dashboard.
  const BILL_STATUSES = ["Created", "Submitted", "Query raised", "Solved", "Paid"];
  const statusOrder = [...BILL_STATUSES, ...[...new Set(bills.map((b) => b.status))].filter((x) => x && !BILL_STATUSES.includes(x)).sort()];
  const byStatus = statusOrder.map((s) => {
    const rows = bills.filter((b) => b.status === s);
    return { status: s, count: rows.length, value: rows.reduce((t, b) => t + num(b.amount), 0) };
  }).filter((r) => r.count);

  // what the running contracts are worth per month, at their monthly rate
  // QA-2026-11b: real month names (it used to print Apr 26 to Jul 26 whatever the date)
  const monthlyRun = running.reduce((s, c) => s + num(c.monthly_rate), 0);
  const barItems = [];
  {
    const now = new Date(Date.now() + 330 * 60000);
    for (let i = 3; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const name = `${d.toLocaleString("en-IN", { month: "short", timeZone: "UTC" })} ${String(d.getUTCFullYear()).slice(2)}`;
      if (i > 0) { barItems.push({ name, v: monthlyRun }); continue; }
      const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
      barItems.push({ name: `${name} (to date)`, v: Math.round((monthlyRun * now.getUTCDate()) / daysInMonth) });
    }
  }
  const bars = { title: "Monthly rate of running contracts", items: barItems };

  return ok(res, { kpis, alerts, byStatus, bars, billed, received, moneyFlow, pendingInvoices, paidOut, zohoPending: { total: pendingTotal, count: pendingZoho.length } });

});

function inrShort(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 100000) return "₹" + (v / 100000).toFixed(2).replace(/\.00$/, "") + "L";
  return "₹" + Math.round(v).toLocaleString("en-IN");
}

// ---------------- tenders ----------------
router.get("/tenders", async (req, res) => {
  const where = sc(req, {});
  if (req.query.stage) where.stage = req.query.stage;
  const rows = await models.gov_tenders.findAll({ where, order: [["id", "ASC"]] });
  const open = rows.filter((r) => ["Found", "Under Preparation", "Submitted"].includes(r.stage));
  const won = rows.filter((r) => r.stage === "Won");
  const decided = rows.filter((r) => ["Won", "Lost"].includes(r.stage));
  const tenders = rows.map((t) => {
    const docs = [
      { key: "doc_tender", label: "Tender document (GeM PDF)", on: !!t.doc_tender },
      { key: "doc_rate_approval", label: "Rate approval from director", on: !!t.doc_rate_approval },
      { key: "doc_emd_receipt", label: "EMD payment receipt", on: !!t.doc_emd_receipt },
      { key: "doc_technical_bid", label: "Technical bid documents", on: !!t.doc_technical_bid },
    ];
    return { ...t.toJSON(), docs, docsDone: docs.filter((d) => d.on).length, dueDays: daysUntil(t.due_date) };
  });
  return ok(res, {
    tenders,
    kpis: [
      { label: "Open bids", val: String(open.length), sub: `${open.filter((r) => { const d = daysUntil(r.due_date); return d != null && d <= 7 && d >= 0; }).length} due this week`, accent: "#1d4ed8" },
      { label: "Pipeline value", val: open.reduce((s, r) => s + num(r.est_value_yearly), 0), money: true, sub: `across ${open.length} live bids`, accent: "#0891b2" },
      { label: "Won this FY", val: String(won.length), sub: `${inrShort(won.reduce((s, r) => s + num(r.est_value_yearly), 0))} / yr converted`, accent: "#15803d" },
      { label: "Win rate", val: decided.length ? `${Math.round((won.length / decided.length) * 100)}%` : "-", sub: `${won.length} won of ${decided.length} decided`, accent: "#7c3aed" },
    ],
  });
});

router.post("/tenders", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const b = req.body || {};
  if (blank(b.bid_id)) return fail(res, 400, "Bid ID is required");
  // QA-2026-11b: one bid, one row. The same number with other spacing, dashes or case is the same bid.
  const bidKey = alnum(b.bid_id);
  const twin = (await models.gov_tenders.findAll({ where: sc(req, {}), attributes: ["id", "bid_id", "stage"], raw: true })).find((t) => alnum(t.bid_id) === bidKey);
  if (twin) return fail(res, 409, `Bid ${twin.bid_id} is already in the pipeline (tender #${twin.id}, stage ${twin.stage}). Open it instead of logging it again.`);
  const docs = ["doc_tender", "doc_rate_approval", "doc_emd_receipt", "doc_technical_bid"];
  const n = docs.filter((k) => b[k]).length;
  // QA-2026-11: typed amounts and dates are checked before they reach the DB
  const estValue = moneyIn(b.est_value_yearly, "Estimated value");
  const emdAmount = moneyIn(b.emd_amount, "EMD");
  const dueDate = dateIn(b.due_date, "Due date");
  const row = await models.gov_tenders.create({
    tenant_id: req.tenantId,
    bid_id: String(b.bid_id).trim().slice(0, 60),
    department_name: b.department_name || "New Department",
    requirement: b.requirement || null,
    est_value_yearly: estValue || null,
    due_date: dueDate,
    emd_amount: emdAmount || null,
    // design rule: a complete 4-doc pack promotes the bid past "Found"
    stage: n === 4 ? "Under Preparation" : "Found",
    ...Object.fromEntries(docs.map((k) => [k, b[k] ? 1 : 0])),
  });
  return ok(res, { tender: row, message: n === 4 ? "Bid logged: doc pack complete, moved to Under Preparation" : `Bid logged at Found stage: ${4 - n} documents pending` });
});

router.patch("/tenders/:id", async (req, res) => {
  if (!requireTenant(req, res)) return; // QA-2026-11: same guard as every other write
  const row = await models.gov_tenders.findOne({ where: sc(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Tender not found");
  const b = req.body || {};
  const patch = {};
  // QA-2026-11: whitelisted stage, checked numbers and dates, and the link to
  // the contract a Won bid became (validated against this tenant's register)
  if ("stage" in b) {
    if (!TENDER_STAGES.includes(b.stage)) return fail(res, 400, `Stage must be one of: ${TENDER_STAGES.join(", ")}.`);
    patch.stage = b.stage;
  }
  if ("due_date" in b) patch.due_date = dateIn(b.due_date, "Due date");
  if ("est_value_yearly" in b) patch.est_value_yearly = moneyIn(b.est_value_yearly, "Estimated value");
  if ("emd_amount" in b) patch.emd_amount = moneyIn(b.emd_amount, "EMD");
  if ("requirement" in b) patch.requirement = blank(b.requirement) ? null : String(b.requirement).trim().slice(0, 160);
  for (const k of ["doc_tender", "doc_rate_approval", "doc_emd_receipt", "doc_technical_bid"]) if (k in b) patch[k] = b[k] ? 1 : 0;
  if ("converted_contract_id" in b) {
    if (blank(b.converted_contract_id)) patch.converted_contract_id = null;
    else {
      const stage = patch.stage || row.stage;
      if (stage !== "Won") return fail(res, 400, "Only a Won bid converts to a contract: set the stage to Won.");
      const c = await models.gov_contracts.findOne({ where: sc(req, { id: Number(b.converted_contract_id) || 0 }) });
      if (!c) return fail(res, 404, "That contract is not on your register.");
      patch.converted_contract_id = c.id;
    }
  }
  if (!Object.keys(patch).length) return fail(res, 400, "Nothing to change.");
  await row.update({ ...patch, updated_at: new Date() });
  return ok(res, { tender: row });
});

// QA-2026-11 T9.4: a Won bid becomes its contract in one step. The contract is
// created from the bid (department, yearly value as the monthly rate, EMD) plus
// the GEMC number the award carries, and the bid points at it from then on.
router.post("/tenders/:id/convert", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const t = await models.gov_tenders.findOne({ where: sc(req, { id: req.params.id }) });
  if (!t) return fail(res, 404, "Tender not found");
  if (["Lost", "Dropped"].includes(t.stage)) return fail(res, 400, `A ${t.stage} bid cannot become a contract.`);
  if (t.converted_contract_id) {
    const done = await models.gov_contracts.findOne({ where: sc(req, { id: t.converted_contract_id }) });
    if (done) return fail(res, 400, `This bid is already contract ${done.gemc_no}.`);
  }
  const b = req.body || {};
  const est = num(t.est_value_yearly);
  const body = {
    ...b,
    customer_id: b.customer_id || t.customer_id || null,
    department_name: b.department_name || t.department_name,
    vehicle_spec: b.vehicle_spec || t.requirement || null,
    monthly_rate: blank(b.monthly_rate) ? (est ? Math.round((est / 12) * 100) / 100 : 0) : b.monthly_rate,
    status: b.status || "Running",
  };
  const out = await sequelize.transaction(async (tx) => {
    const c = await createContract(req, body, { transaction: tx });
    if (!blank(t.emd_amount)) await c.update({ emd_amount: t.emd_amount }, { transaction: tx });
    await t.update({ stage: "Won", converted_contract_id: c.id, updated_at: new Date() }, { transaction: tx });
    return c;
  });
  return ok(res, { contract: out, tender: t, message: `Bid ${t.bid_id} is now contract ${out.gemc_no}.` });
});

// ---------------- contracts ----------------
/**
 * Each contract's money, live from its invoice lines (gov_invoices).
 *
 * gov_contracts.billed_amount / received_amount were written once by the Zoho
 * import and never moved again, so the register drifted from the money spine
 * (₹4.50 Cr "billed" against ₹4.96 Cr actually invoiced on 27 Oct 2026).
 * These figures are summed from the invoices on every read instead:
 *   billed      = Σ invoice gross
 *   received    = Σ cash received
 *   outstanding = Σ what the department still owes (gross - its TDS - received)
 *   collected % = share of billing already settled (cash + TDS)
 */
async function contractTotals(req, ids) {
  const out = new Map();
  if (!ids.length) return out;
  const [rows] = await sequelize.query(
    `SELECT contract_id,
            SUM(gross) AS billed, SUM(received) AS received,
            SUM(GREATEST(0, gross - IFNULL(it_tds,0) - IFNULL(gst_tds,0) - IFNULL(other_ded,0) - IFNULL(received,0))) AS outstanding,
            SUM(CASE WHEN status <> 'received' THEN 1 ELSE 0 END) AS pending
       FROM gov_invoices
      WHERE contract_id IN (:ids) AND status <> 'cancelled'${req.tenantId == null ? "" : " AND tenant_id = :tid"}
      GROUP BY contract_id`,
    { replacements: { ids, tid: req.tenantId } });
  for (const r of rows) {
    const billed = num(r.billed), outstanding = num(r.outstanding);
    out.set(Number(r.contract_id), {
      billed, received: num(r.received), outstanding, pending: Number(r.pending) || 0,
      collectedPct: billed ? Math.round(((billed - outstanding) / billed) * 100) : 0,
    });
  }
  return out;
}
const withTotals = (c, t) => ({
  billed_amount: t ? t.billed : 0, received_amount: t ? t.received : 0,
  outstanding: t ? t.outstanding : 0, collectedPct: t ? t.collectedPct : 0, pending_invoices: t ? t.pending : 0,
});

/** Cabs already deployed on government contracts, for the line and stint pickers. */
async function govPickVehicles(req) {
  const [rows] = await sequelize.query(
    `SELECT DISTINCT v.id, v.registration_number AS reg, v.vehicle_class AS cls
       FROM gov_vehicle_deployments d JOIN fleet_vehicles v ON v.id = d.vehicle_id
      ${req.tenantId == null ? "" : "WHERE d.tenant_id = :tid"} ORDER BY v.registration_number`,
    { replacements: { tid: req.tenantId } });
  return rows;
}
/** Drivers enrolled on government contracts, for the line picker. */
async function govPickDrivers(req) {
  const [rows] = await sequelize.query(
    `SELECT DISTINCT d.id, d.name FROM gov_driver_enrolments e JOIN drivers d ON d.id = e.driver_id
      ${req.tenantId == null ? "" : "WHERE e.tenant_id = :tid"} ORDER BY d.name`,
    { replacements: { tid: req.tenantId } });
  return rows;
}

/**
 * Type-ahead over the whole masters: GET /gov/lookup?kind=vendor|vehicle|driver&q=...
 * The pickers show the government set; this finds anyone else (an imported cab
 * owner taking over a route, a replacement cab) without shipping 9,000 rows.
 */
router.get("/lookup", async (req, res) => {
  const q = String(req.query.q || "").trim();
  const kind = String(req.query.kind || "");
  if (q.length < 2) return ok(res, { results: [] });
  const like = { [Op.like]: `%${q.replace(/[%_]/g, "")}%` };
  if (kind === "vendor") {
    const rows = await models.vendors.findAll({
      where: sc(req, { [Op.or]: [{ name: like }, { phone: like }] }),
      attributes: ["id", "name", "phone", "city", "is_driver", "default_vehicle_id"], order: [["name", "ASC"]], limit: 20,
    });
    const cabs = await models.fleet_vehicles.findAll({ where: sc(req, { id: rows.map((r) => r.default_vehicle_id).filter(Boolean) }), attributes: ["id", "registration_number"] });
    const regOf = Object.fromEntries(cabs.map((c) => [c.id, c.registration_number]));
    return ok(res, { results: rows.map((v) => ({ id: v.id, name: v.name, sub: [v.phone, v.city].filter(Boolean).join(" · "), default_vehicle: regOf[v.default_vehicle_id] || null, is_driver: !!v.is_driver })) });
  }
  if (kind === "vehicle") {
    // "GJ01AB1234", "gj 01 ab 1234" and "GJ-01-AB-1234" are the same cab
    const plain = q.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const squashed = sequelize.where(
      fn("REPLACE", fn("REPLACE", fn("UPPER", col("registration_number")), " ", ""), "-", ""),
      { [Op.like]: `%${plain}%` });
    const rows = await models.fleet_vehicles.findAll({
      where: sc(req, { [Op.or]: [{ registration_number: like }, ...(plain.length >= 2 ? [squashed] : [])] }),
      attributes: ["id", "registration_number", "vehicle_class"], order: [["registration_number", "ASC"]], limit: 20,
    });
    return ok(res, { results: rows.map((v) => ({ id: v.id, reg: v.registration_number, cls: v.vehicle_class })) });
  }
  if (kind === "driver") {
    const rows = await models.drivers.findAll({
      where: sc(req, { [Op.or]: [{ name: like }, { phone_number: like }] }),
      attributes: ["id", "name", "phone_number"], order: [["name", "ASC"]], limit: 20,
    });
    return ok(res, { results: rows.map((d) => ({ id: d.id, name: d.name, sub: d.phone_number || "" })) });
  }
  return fail(res, 400, "kind must be vendor, vehicle or driver");
});

/**
 * QA-2026-11b: GET /gov/lookup/duplicates?kind=vendor|driver|department&name=&phone=&pan=&gstin=&licence=
 * The create forms on the government screens ask this before saving to a master, so the desk
 * is shown the record that already exists instead of adding a second one. `blocking` matches
 * share an identity (phone, PAN, GSTIN, licence); `similar` matches share only the name.
 * Each is one indexed or single-pass query: safe on a master of 10,000 rows.
 */
router.get("/lookup/duplicates", async (req, res) => {
  const kind = String(req.query.kind || "");
  const name = String(req.query.name || "").trim();
  const nameKey = alnum(name);
  const squash = (c) => fn("REPLACE", fn("REPLACE", fn("REPLACE", fn("UPPER", col(c)), " ", ""), ".", ""), "-", "");
  const blocking = [], similar = [];
  const seen = new Set();
  const add = (list, row, why, label, sub) => { if (seen.has(row.id)) return; seen.add(row.id); list.push({ id: row.id, name: label, sub: sub || "", why }); };
  if (kind === "vendor") {
    const p = phone10(req.query.phone), pan = alnum(req.query.pan), gst = alnum(req.query.gstin);
    const attrs = ["id", "name", "phone", "city", "pan", "gstin"];
    if (p) for (const v of await models.vendors.findAll({ where: sc(req, { phone: { [Op.like]: `%${p.slice(-4)}` } }), attributes: attrs, limit: 300, raw: true })) {
      if (phone10(v.phone) === p) add(blocking, v, "same phone number", v.name, [v.phone, v.city].filter(Boolean).join(" · "));
    }
    if (pan.length >= 10) for (const v of await models.vendors.findAll({ where: sc(req, { [Op.and]: [sequelize.where(fn("UPPER", col("pan")), pan)] }), attributes: attrs, limit: 20, raw: true })) add(blocking, v, "same PAN", v.name, [v.phone, v.city].filter(Boolean).join(" · "));
    if (gst.length >= 15) for (const v of await models.vendors.findAll({ where: sc(req, { [Op.and]: [sequelize.where(fn("UPPER", col("gstin")), gst)] }), attributes: attrs, limit: 20, raw: true })) add(blocking, v, "same GSTIN", v.name, [v.phone, v.city].filter(Boolean).join(" · "));
    if (nameKey.length >= 3) for (const v of await models.vendors.findAll({ where: sc(req, { [Op.and]: [sequelize.where(squash("name"), nameKey)] }), attributes: attrs, limit: 20, raw: true })) {
      if (alnum(v.name) === nameKey) add(similar, v, "same name", v.name, [v.phone, v.city].filter(Boolean).join(" · "));
    }
  } else if (kind === "driver") {
    const p = phone10(req.query.phone), lic = alnum(req.query.licence);
    const attrs = ["id", "name", "phone_number", "licence_number", "driver_code"];
    if (p) for (const d of await models.drivers.findAll({ where: sc(req, { phone_number: { [Op.like]: `%${p.slice(-4)}` } }), attributes: attrs, limit: 300, raw: true })) {
      if (phone10(d.phone_number) === p) add(blocking, d, "same phone number", d.name, d.phone_number || "");
    }
    if (lic.length >= 5) for (const d of await models.drivers.findAll({ where: sc(req, { [Op.and]: [sequelize.where(squash("licence_number"), lic)] }), attributes: attrs, limit: 20, raw: true })) add(blocking, d, "same licence number", d.name, d.licence_number || "");
    if (nameKey.length >= 3) for (const d of await models.drivers.findAll({ where: sc(req, { [Op.and]: [sequelize.where(squash("name"), nameKey)] }), attributes: attrs, limit: 20, raw: true })) {
      if (alnum(d.name) === nameKey) add(similar, d, "same name", d.name, d.phone_number || "");
    }
  } else if (kind === "department") {
    if (nameKey.length >= 3) {
      const depts = await models.customers.findAll({ where: sc(req, { segment: "government" }), attributes: ["id", "name", "sub_dept", "city"], raw: true });
      for (const d of depts) {
        if (alnum(d.name) === nameKey) add(blocking, d, "same name", d.name, [d.sub_dept, d.city].filter(Boolean).join(" · "));
        else if (canonName(d.name) && canonName(d.name) === canonName(name)) add(similar, d, "nearly the same name", d.name, [d.sub_dept, d.city].filter(Boolean).join(" · "));
      }
    }
  } else return fail(res, 400, "kind must be vendor, driver or department");
  return ok(res, { blocking, similar });
});

router.get("/contracts", async (req, res) => {
  const where = sc(req, {});
  if (req.query.tab && req.query.tab !== "All") where.status = req.query.tab;
  const [rows, { departments, vendors }] = await Promise.all([
    models.gov_contracts.findAll({ where, order: [["id", "ASC"]] }),
    refs(req),
  ]);
  const D = byId(departments), V = byId(vendors);
  const all = await models.gov_contracts.findAll({ where: sc(req, {}), attributes: ["status"] });
  // QA-2026-11 T1.16: tabs follow the statuses actually on the register, so
  // Ended / Expired / Expiring contracts are reachable without "All". Running
  // stays first (the default tab) even when it is empty.
  const present = new Set(all.map((c) => c.status));
  const order = [...CONTRACT_STATUSES, ...[...present].filter((s) => !CONTRACT_STATUSES.includes(s)).sort()];
  const tabs = [...order.filter((t) => t === "Running" || present.has(t)), "All"].map((t) => ({
    label: t, count: t === "All" ? all.length : all.filter((c) => c.status === t).length,
  }));
  const totals = await contractTotals(req, rows.map((c) => c.id));
  const contracts = rows.map((c) => ({
    ...c.toJSON(),
    department: deptLabel(D[c.customer_id]),
    vendor: V[c.vendor_id] ? V[c.vendor_id].name : "-",
    endsInDays: daysUntil(c.end_date),
    ...withTotals(c, totals.get(c.id)),
  }));
  return ok(res, {
    contracts, tabs,
    // for the New-contract form's pickers
    departmentOptions: departments.map((d) => ({ id: d.id, label: deptLabel(d) })),
    vendorOptions: vendors.map((v) => ({ id: v.id, name: v.name })),
  });
});

/**
 * Register a contract by hand: the full particulars in one go. The GeM PDF
 * import stays the richer path; this exists for the contract that arrives
 * before its paperwork does.
 */
/** a billing day: null when blank, else a whole number 1 to 28 (it must exist in every month) */
function cycleDayIn(v) {
  const n = numIn(v);
  if (n == null) return null;
  if (!Number.isInteger(n) || n < 1 || n > 28) throw httpError(400, "Billing day must be a whole number from 1 to 28.");
  return n;
}

// QA-2026-11: one contract builder for POST /contracts and the tender convert,
// so both apply the same checks. Throws httpError on bad input.
async function createContract(req, b, { transaction } = {}) {
  const gemc = String(b.gemc_no || "").trim();
  if (!gemc) throw httpError(400, "The contract needs its GEMC / work-order number.");
  // QA-2026-11b: the same number typed with other spacing, dashes or case is the same contract
  const gemcKey = alnum(gemc);
  const dupe = (await models.gov_contracts.findAll({ where: sc(req, {}), attributes: ["id", "gemc_no", "status"], transaction, raw: true }))
    .find((c) => alnum(c.gemc_no) === gemcKey);
  if (dupe) throw httpError(409, `${dupe.gemc_no} is already on the register (contract #${dupe.id}, ${dupe.status}). Open that contract instead of adding it again.`);
  const startDate = dateIn(b.start_date, "Start date");
  const endDate = dateIn(b.end_date, "End date");
  if (startDate && endDate && endDate < startDate) throw httpError(400, "The tenure cannot end before it starts.");
  if (!blank(b.status) && !CONTRACT_STATUSES.includes(b.status)) {
    throw httpError(400, `Status must be one of: ${CONTRACT_STATUSES.join(", ")}.`);
  }
  const monthlyRate = moneyIn(b.monthly_rate, "Monthly rate");
  const km = numIn(b.km_included);
  if (km != null && !(Number.isInteger(km) && km >= 0)) throw httpError(400, "KM included must be a whole number of zero or more.");
  const cycleDay = cycleDayIn(b.cycle_day);

  // department: an existing government customer, or a new one by name
  let customerId = null;
  if (b.customer_id) {
    const d = await models.customers.findOne({ where: sc(req, { id: b.customer_id }), transaction });
    if (!d) throw httpError(404, "Department not found");
    customerId = d.id;
  } else if (String(b.department_name || "").trim()) {
    const name = String(b.department_name).trim().slice(0, 160);
    // QA-2026-11b: a department is found by its name however it is typed ("Canara Bank" and
    // "CANARA BANK." are one office), so typing it again cannot add a second row. A name that
    // differs only by an abbreviation (Dy. / Deputy, Ltd / Limited) is refused with the
    // existing department named, unless the desk confirms it is a different office.
    const depts = await models.customers.findAll({ where: sc(req, { segment: "government" }), attributes: ["id", "name"], transaction, raw: true });
    const same = depts.find((d) => alnum(d.name) === alnum(name));
    if (same) customerId = same.id;
    else {
      const near = depts.find((d) => canonName(d.name) && canonName(d.name) === canonName(name));
      if (near && !isTrue(b.allow_similar_department)) {
        throw httpError(409, `A department with nearly the same name is already on file: ${near.name} (#${near.id}). Pick it from the list, or tick "add as a separate department" if this really is a different office.`);
      }
      const d = await models.customers.create({ tenant_id: req.tenantId, name, segment: "government" }, { transaction });
      customerId = d.id;
    }
  }

  let vendorId = null;
  if (b.vendor_id) {
    const v = await models.vendors.findOne({ where: sc(req, { id: b.vendor_id }), transaction });
    if (!v) throw httpError(404, "Vendor not found in the master");
    vendorId = v.id;
  }

  return models.gov_contracts.create({
    tenant_id: req.tenantId,
    gemc_no: gemc.slice(0, 60),
    customer_id: customerId,
    vendor_id: vendorId,
    city: (b.city || "").trim() || null,
    vehicle_spec: (b.vehicle_spec || "").trim() || null,
    km_included: km || null,
    monthly_rate: monthlyRate || 0,
    billing_cycle: (b.billing_cycle || "").trim() || null,
    cycle_day: cycleDay,
    start_date: startDate,
    end_date: endDate,
    status: blank(b.status) ? "Running" : b.status,
  }, { transaction });
}

router.post("/contracts", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const c = await createContract(req, req.body || {});
  return ok(res, { contract: c });
});

router.get("/contracts/:id", async (req, res) => {
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Contract not found");
  const [dept, vendor, vehicles, bills, bgs, zoho, payLines] = await Promise.all([
    c.customer_id ? govDepartments(req).then((r) => r.find((x) => x.id === c.customer_id) || null) : null,
    c.vendor_id ? govVendors(req, { ids: [c.vendor_id] }).then((r) => r[0] || null) : null,
    govVehicles(req, { contract_id: c.id }),
    models.gov_bills.findAll({ where: sc(req, { contract_id: c.id }), order: [["id", "DESC"]] }),
    models.gov_bank_guarantees.findAll({ where: sc(req, { contract_id: c.id }) }),
    // every Zoho invoice raised under this contract number: the accountant's
    // book, shown as-is, joined purely on the GEMC number
    models.zoho_invoices.findAll({
      where: sc(req, { contract_no: c.gemc_no }),
      order: [["date", "DESC"]],
      // sub_total is the BASIC: the buyer's 2%+2% TDS is computed on it,
      // never on the GST-inclusive total
      attributes: ["id", "invoice_number", "date", "status", "sub_total", "tax_total",
        "total", "balance", "period_start", "period_end", "vehicle_no", "customer_name"],
    }),
    models.gov_payment_lines.findAll({
      where: sc(req, { contract_id: c.id }), order: [["id", "ASC"]],
    }),
  ]);
  // invoices raised from the Invoices workspace against this contract
  const raised = await models.corporate_invoices.findAll({
    where: sc(req, { gov_contract_id: c.id }), order: [["invoice_date", "DESC"], ["id", "DESC"]],
    attributes: ["id", "invoice_no", "doc_type", "invoice_date", "due_date", "period_label", "total", "amount_paid", "status"],
  });
  const raisedNet = await noteNetFor(req.tenantId, raised.map((r) => r.id));
  // QA-2026-11 T6.15: the money and exposure blocks read the money spine
  // (gov_invoices / gov_payouts), the same rows as the Cycles & money card and
  // the Exposure report, so the top of the page can no longer say 0 while the
  // card below says otherwise. The flat sheet (gov_payment_lines) stays the
  // read-only archive behind the tender ledger table further down.
  const spine = await spineMoney(req, c.id);
  const money = spine.money;
  const exposure = spine.exposure;

  /**
   * The agreed amount is a term of the SIGNED AGREEMENT, not a number to be
   * retyped on every line. The agreement is filed on the contract with the cab
   * in its slot, so each line can point at the document that governs it -
   * matched on the registration only. The filenames repeat across vendors
   * ("Nileshbhai…agreement.pdf" is filed against four different cabs), so a
   * name match would attribute the wrong agreement.
   */
  const contractDocs = await models.documents.findAll({
    where: sc(req, { owner_type: "gov_contract", owner_id: c.id }),
  }).catch(() => []);
  const plainReg = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

  // Margin belongs to the INVOICE, not to each transfer under it: one invoice
  // is commonly paid out in three or four instalments to the vendor.
  const groupMargin = new Map();
  const groupPayouts = new Map();
  for (const l of payLines) {
    const key = l.line_group ?? `solo-${l.id}`;
    groupMargin.set(key, (groupMargin.get(key) || 0)
      + num(l.invoice_amount) - num(l.driver_payment) - num(l.toll) - num(l.outstation_charges));
    if (num(l.driver_payment)) groupPayouts.set(key, (groupPayouts.get(key) || 0) + 1);
  }
  const agreementDocs = contractDocs.filter((d) => `${d.slot || ""} ${d.original_name || ""}`.toUpperCase().includes("AGREEMENT"));
  const agreementFor = (vehicleNo) => {
    const reg = plainReg(vehicleNo);
    if (reg.length < 6) return null;
    const hit = agreementDocs.find((d) => plainReg(d.slot).includes(reg));
    return hit ? { id: hit.id, slot: hit.slot, name: hit.original_name } : null;
  };

  // Vendors change over a contract's life: one runs a cab for a few months,
  // then another takes over. Group the sheet's lines by who was actually paid
  // and when, so the contract shows its vendor SUCCESSION, not one name.
  const vendorMap = new Map();
  for (const l of payLines) {
    if (!l.driver_name && !l.driver_id) continue;
    const key = l.driver_id ? `d${l.driver_id}` : String(l.driver_name).toUpperCase().replace(/[^A-Z]/g, "");
    if (!key) continue;
    const v = vendorMap.get(key) || {
      driver_id: l.driver_id || null, name: l.driver_name, vehicles: new Set(),
      first: null, last: null, lines: 0, agreed: 0, paid: 0, tds: 0, extras: 0, verified: 0,
    };
    if (l.driver_name && (!v.name || l.driver_name.length > v.name.length)) v.name = l.driver_name;
    if (l.vehicle_no) v.vehicles.add(l.vehicle_no.toUpperCase());
    const d = l.invoice_date || l.payment_received_on;
    if (d) {
      if (!v.first || d < v.first) v.first = d;
      if (!v.last || d > v.last) v.last = d;
    }
    v.lines += 1;
    v.agreed += num(l.agreement_amount);
    v.paid += num(l.driver_payment);
    v.tds += num(l.tds_pay);
    v.extras += num(l.toll) + num(l.outstation_charges);
    if (l.payout_id) v.verified += 1;
    vendorMap.set(key, v);
  }
  const vendorLedger = [...vendorMap.values()]
    .map((v) => ({ ...v, vehicles: [...v.vehicles] }))
    .sort((a, b) => String(a.first || "9999").localeCompare(String(b.first || "9999")));

  // Declared stints ("from this date to this date he is with us"): money is
  // computed from the lines inside the window, never stored on the stint.
  const stints = await models.gov_contract_vendors.findAll({
    where: sc(req, { contract_id: c.id }), order: [["from_date", "ASC"]],
  });
  const flatName = (s) => String(s || "").toUpperCase().replace(/[^A-Z]/g, "");
  // split rows carry no date of their own: they book under the invoice
  // they split, so they inherit its date for every window question
  const groupDate = new Map();
  for (const l of payLines) {
    const d = l.invoice_date || l.payment_received_on;
    if (d && l.line_group && !l.is_continuation) groupDate.set(l.line_group, d);
  }
  const dateOf = (l) => l.invoice_date || l.payment_received_on || groupDate.get(l.line_group) || null;
  const stintRows = stints.map((s) => {
    const fn = flatName(s.name);
    let paid = 0, tds = 0, linesIn = 0;
    for (const l of payLines) {
      const d = dateOf(l);
      if (!d || d < s.from_date || (s.to_date && d > s.to_date)) continue;
      const ln = flatName(l.driver_name);
      const nameHit = fn && ln && (fn.includes(ln) || ln.includes(fn)
        || String(s.name).toUpperCase().split(/[^A-Z]+/).filter((t) => t.length >= 3)
          .some((t) => String(l.driver_name || "").toUpperCase().includes(t)));
      const vehHit = s.vehicle_no && l.vehicle_no
        && flatName(s.vehicle_no) === flatName(l.vehicle_no);
      if (!nameHit && !vehHit) continue;
      paid += num(l.driver_payment);
      tds += num(l.tds_pay);
      linesIn += 1;
    }
    return { ...s.toJSON(), paid, tds, lines: linesIn };
  });
  // the required checklist; the files themselves come from /admin/v1/docs
  const docSlots = [
    "GeM contract copy (signed)", "Work order / LOA from department", "BG / FDR copy", "Vendor agreement",
    "Vehicle documents (RC, insurance, permit)", "Driver documents (DL, PV, affidavit)",
    "Rate card / price schedule", "Amendment / extension letters",
  ];
  return ok(res, {
    contract: {
      ...c.toJSON(),
      department: deptLabel(dept),
      officer: dept ? `${dept.officer_name || "-"} · ${dept.officer_desig || ""}`.trim() : "-",
      gstin: dept ? dept.gstin : null,
      vendor: vendor ? vendor.name : "-",
      ...withTotals(c, (await contractTotals(req, [c.id])).get(c.id)),
      endsInDays: daysUntil(c.end_date),
      // QA-2026-11: derived (rate x 12 x tenure); the BG form reads it for its % hint
      contract_value: contractValue(c),
    },
    vehicles: [...new Map(vehicles.map((v) => [v.vehicle_id, v])).values()].map((v) => ({ ...v, compliance: vehicleCompliance(v) })),
    // same shape as GET /bills: `pack` is always the item ARRAY, never the wrapper
    bills: bills.map((b) => {
      const pack = billPack(b);
      return { ...b.toJSON(), pack: pack.items, packMissing: pack.missing, packComplete: pack.complete };
    }),
    bgs: bgs.map((b) => {
      const doc = b.bg_doc_id ? contractDocs.find((d) => d.id === b.bg_doc_id) : null;
      return {
        ...b.toJSON(),
        // QA-2026-11 T9.11: derived on read too, so rows lodged before the fix read right
        pct_of_contract: pctOfContract(b.amount, c) || num(b.pct_of_contract),
        computedStatus: bgStatus(b),
        expiryDays: daysUntil(b.expiry_date),
        claimDays: daysUntil(b.claim_last_date),
        copy: doc ? { id: doc.id, name: doc.original_name, slot: doc.slot } : null,
      };
    }),
    // the BG/FDR copies already filed on this contract: offered when lodging,
    // so the record points at the paper instead of duplicating it
    securityDocs: contractDocs
      .filter((d) => /BANK GUARANTEE|BG|FDR/.test(`${d.slot || ""} ${d.original_name || ""}`.toUpperCase()))
      .map((d) => ({ id: d.id, name: d.original_name, slot: d.slot })),
    zoho: zoho.map((z) => ({ ...z.toJSON(), total: num(z.total), balance: num(z.balance), sub_total: num(z.sub_total), tax_total: num(z.tax_total) })),
    raised: raised.map((r) => ({
      id: r.id, invoice_no: r.invoice_no, doc_type: r.doc_type, invoice_date: r.invoice_date, period_label: r.period_label,
      total: num(r.total), balance: balanceOf(r, raisedNet.get(r.id)), status: displayStatus(r, undefined, raisedNet.get(r.id)),
    })),
    payments: payLines.map((l) => {
      const j = l.toJSON();
      // the agreement that governs this line's agreed amount, and whether the
      // two actually agree: a line quietly paying a different rate is exactly
      // what the operator wants to see
      const agr = agreementFor(j.vehicle_no);
      const stint = stintRows.find((s) => s.vehicle_no && plainReg(s.vehicle_no) === plainReg(j.vehicle_no));
      const agreedPerAgreement = stint && stint.agreed_amount != null ? num(stint.agreed_amount) : null;
      return {
        ...j,
        agreement_doc: agr,
        agreed_per_agreement: agreedPerAgreement,
        agreed_matches: agreedPerAgreement == null || j.agreement_amount == null
          ? null
          : Math.abs(num(j.agreement_amount) - agreedPerAgreement) < 1,
        /**
         * Our invoice against everything that went out under it.
         *
         * A split row carries a payout but NO invoice of its own: it books
         * under the invoice above. Subtracting it on its own row produced a
         * negative "margin" for a line that never had a price, so the figure
         * belongs to the invoice row and covers the whole group.
         */
        margin: j.is_continuation ? null : groupMargin.get(j.line_group ?? `solo-${j.id}`) ?? null,
        margin_covers: j.is_continuation ? null : (groupPayouts.get(j.line_group ?? `solo-${j.id}`) || 1),
      };
    }),
    money,
    exposure,
    vendorLedger,
    vendorStints: [...new Map(stintRows.map((s) => [`${s.name}|${s.vehicle_no}|${s.from_date}`, s])).values()].map((s) => ({
      ...s,
      agreement_doc: s.agreement_doc_id
        ? (agreementDocs.find((d) => d.id === s.agreement_doc_id) && {
            id: s.agreement_doc_id,
            slot: agreementDocs.find((d) => d.id === s.agreement_doc_id).slot,
          }) || null
        : agreementFor(s.vehicle_no),
    })),
    // his default cab travels with the option, so picking the vendor fills the
    // registration in instead of leaving the operator to retype it every line
    vendorOptions: (await govVendors(req, { ids: [...new Set([...(await govVendorIds(req)), ...stints.map((s) => s.vendor_id).filter(Boolean)])] }))
      .map((v) => ({ id: v.id, name: v.name, default_vehicle: v.default_vehicle || null, is_driver: !!v.is_driver })),
    // The pickers offer the cabs and drivers already working government
    // contracts; any other cab or driver in the MASTERS is found by typing
    // (GET /gov/lookup), so a new line can still name anyone we have.
    vehicleOptions: await govPickVehicles(req),
    driverOptions: await govPickDrivers(req),
    docSlots,
  });
});

// ---- vendor stints: "from this date to this date, he is with us" ----------
router.post("/contracts/:id/vendors", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Contract not found");
  const { vendor_id, name, vehicle_no, from_date, to_date, note, agreed_amount } = req.body || {};
  if (!from_date) return fail(res, 400, "The stint needs its start date.");
  let label = (name || "").trim();
  let vid = null;
  if (vendor_id) {
    const v = await models.vendors.findOne({ where: sc(req, { id: vendor_id }) });
    if (!v) return fail(res, 404, "Vendor not found in the master");
    vid = v.id;
    if (!label) label = v.name;
  }
  if (!label) return fail(res, 400, "Name the vendor: pick one from the master or type the name.");
  if (to_date && String(to_date) < String(from_date)) return fail(res, 400, "The stint cannot end before it starts.");
  // Do not add the same stint twice (same vendor name, cab and start date on
  // one contract): return the existing one instead of a duplicate row.
  // QA-2026-11b: compared the way the audit compares them (case, spaces and dashes ignored),
  // so "GJ01 AB 1234" does not get a second stint beside "GJ01AB1234"
  const stintKey = (x) => `${alnum(x.name)}|${alnum(x.vehicle_no)}|${String(x.from_date).slice(0, 10)}`;
  const dupStint = (await models.gov_contract_vendors.findAll({ where: sc(req, { contract_id: c.id }) }))
    .find((x) => stintKey(x) === stintKey({ name: label, vehicle_no, from_date }));
  if (dupStint) return ok(res, { stint: dupStint, already: true });
  const row = await models.gov_contract_vendors.create({
    tenant_id: req.tenantId, contract_id: c.id,
    vendor_id: vid, name: label,
    vehicle_no: (vehicle_no || "").trim() || null,
    from_date, to_date: to_date || null,
    note: (note || "").trim() || null,
    // the agreed monthly figure is a term of the signed agreement: recorded
    // once on the stint the agreement covers, not retyped on every payout line
    agreed_amount: agreed_amount === "" || agreed_amount == null ? null : agreed_amount,
    agreement_doc_id: await (async () => {
      const reg = String(vehicle_no || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (reg.length < 6) return null;
      const docs = await models.documents.findAll({ where: sc(req, { owner_type: "gov_contract", owner_id: c.id }) }).catch(() => []);
      const hit = docs.find((d) => `${d.slot || ""} ${d.original_name || ""}`.toUpperCase().includes("AGREEMENT")
        && String(d.slot || "").toUpperCase().replace(/[^A-Z0-9]/g, "").includes(reg));
      return hit ? hit.id : null;
    })(),
  });
  return ok(res, { stint: row });
});

router.delete("/contracts/:id/vendors/:stintId", async (req, res) => {
  const row = await models.gov_contract_vendors.findOne({
    where: sc(req, { id: req.params.stintId, contract_id: req.params.id }),
  });
  if (!row) return fail(res, 404, "Stint not found");
  await row.destroy();
  return ok(res, { removed: true });
});

// ---- payment lines: one form adds or edits any amount on the ledger --------
/**
 * The editable money fields. tds_pay (the total withheld from the vendor) is
 * DERIVED from its parts when any part is given, so the sheet-imported total
 * and the in-app split entries stay comparable in every sum.
 */
const LINE_FIELDS = [
  "invoice_no", "invoice_date", "invoice_amount", "tds_deduction",
  "payment_received", "payment_received_on",
  "driver_name", "vehicle_no", "agreement_amount", "driver_payment",
  "tds_pay", "tds_gst", "tds_it", "penalty", "toll", "outstation_charges",
  "pay_kind",
  // when the vendor was paid, and which cycle that payment covers: the two
  // facts the sheet never carried, so a payout had an amount but no date and
  // no month it belonged to
  "driver_paid_on", "pay_period_from", "pay_period_to", "pay_month",
];
const PAY_KINDS = new Set(["full", "part", "advance"]);

function lineValues(body) {
  const vals = {};
  for (const f of LINE_FIELDS) {
    if (!(f in (body || {}))) continue;
    const v = body[f];
    vals[f] = v === "" || v == null ? null : v;
  }
  if ("pay_kind" in vals && vals.pay_kind && !PAY_KINDS.has(vals.pay_kind)) delete vals.pay_kind;
  // a direct total wins; otherwise the parts make the total
  if (!("tds_pay" in vals) && ("tds_gst" in vals || "tds_it" in vals)) {
    vals.tds_pay = (Number(vals.tds_gst) || 0) + (Number(vals.tds_it) || 0);
  }
  return vals;
}

async function relink(req, vals) {
  // keep the master links honest when the names change
  const out = {};
  if ("driver_name" in vals) {
    out.driver_id = null;
    if (vals.driver_name) {
      const flatn = (s) => String(s || "").toUpperCase().replace(/[^A-Z]/g, "");
      // narrow in SQL by the name's words first: the master holds ~7,000 drivers
      const words = String(vals.driver_name).toUpperCase().split(/[^A-Z]+/).filter((w) => w.length >= 3).slice(0, 4);
      const all = words.length
        ? await models.drivers.findAll({ where: sc(req, { [Op.or]: words.map((w) => ({ name: { [Op.like]: `%${w}%` } })) }) })
        : [];
      const hit = all.filter((d) => {
        const a = flatn(vals.driver_name), b = flatn(d.name);
        return a.length >= 6 && b.length >= 6 && (a.includes(b) || b.includes(a));
      });
      if (hit.length === 1) out.driver_id = hit[0].id;
    }
  }
  if ("vehicle_no" in vals) {
    out.vehicle_id = null;
    if (vals.vehicle_no) {
      const v = await models.fleet_vehicles.findOne(
        { where: sc(req, { registration_number: String(vals.vehicle_no).toUpperCase().replace(/\s/g, "") }) });
      if (v) out.vehicle_id = v.id;
    }
  }
  if ("invoice_no" in vals) {
    out.zoho_invoice_id = null;
    if (vals.invoice_no) {
      const z = await models.zoho_invoices.findOne({ where: sc(req, { invoice_number: vals.invoice_no }) });
      if (z) out.zoho_invoice_id = z.id;
    }
  }
  return out;
}

router.post("/contracts/:id/payments", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Contract not found");
  const vals = lineValues(req.body);
  const splitOf = req.body?.split_of ? Number(req.body.split_of) : null;
  let group = null, isSplit = false;
  if (splitOf) {
    const parent = await models.gov_payment_lines.findOne({ where: sc(req, { id: splitOf, contract_id: c.id }) });
    if (!parent) return fail(res, 404, "The invoice line this split belongs to was not found");
    group = parent.line_group;
    isSplit = true;
  } else {
    const last = await models.gov_payment_lines.findOne({ order: [["line_group", "DESC"]], where: sc(req, {}) });
    group = ((last && last.line_group) || 0) + 1;
  }
  if (!isSplit && !vals.invoice_no && !vals.payment_received && !vals.driver_payment) {
    return fail(res, 400, "Enter at least an invoice, a received amount or a vendor payment.");
  }
  const links = await relink(req, vals);
  const row = await models.gov_payment_lines.create({
    tenant_id: req.tenantId,
    contract_ref: c.gemc_no,
    contract_id: c.id,
    section_label: "added in Zenia",
    ...vals, ...links,
    line_group: group,
    is_continuation: isSplit,
    source_file: "manual",
    match_notes: { manual: { created: new Date().toISOString() } },
  });
  return ok(res, { line: row });
});

router.patch("/contracts/:id/payments/:lineId", async (req, res) => {
  if (!requireTenant(req, res)) return; // QA-2026-11 T8.6
  const row = await models.gov_payment_lines.findOne({
    where: sc(req, { id: req.params.lineId, contract_id: req.params.id }),
  });
  if (!row) return fail(res, 404, "Payment line not found");
  const vals = lineValues(req.body);
  if (!Object.keys(vals).length) return fail(res, 400, "Nothing to change.");
  const links = await relink(req, vals);
  await row.update({
    ...vals, ...links,
    match_notes: { ...(row.match_notes || {}), manual: { edited: new Date().toISOString() } },
  });
  return ok(res, { line: row });
});

router.delete("/contracts/:id/payments/:lineId", async (req, res) => {
  const row = await models.gov_payment_lines.findOne({
    where: sc(req, { id: req.params.lineId, contract_id: req.params.id }),
  });
  if (!row) return fail(res, 404, "Payment line not found");
  if (row.source_file !== "manual") {
    return fail(res, 400, "This line came from the accountant's sheet: correct it there (or edit it), don't delete the record.");
  }
  await row.destroy();
  return ok(res, { removed: true });
});

// ================= MONEY SPINE: Contract -> Cycle -> Invoice -> Payouts =================
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

// cycleWindow (the billing cycle that CONTAINS a date, labelled by the month it
// ENDS in) now lives in services/gov-contract-reports.js as cycleHelpers, so the
// repair script and the reports derive windows exactly like the invoice desk.

/**
 * QA-2026-11 P1-6: the money spine of one contract, read once and summed one way.
 *
 * Every invoice on a cycle counts (a cycle can carry a second invoice, a
 * supplementary bill or a migrated split), and "invested, not yet collected"
 * is decided per PAYOUT from the invoice it is drawn against, exactly like
 * GET /reports/exposure: a payout counts while its invoice is missing or has
 * nothing received. So the card, the contract page and the report agree.
 */
async function loadSpine(req, contractId) {
  const [cycles, invoices, payouts] = await Promise.all([
    models.gov_cycles.findAll({ where: sc(req, { contract_id: contractId }), order: [["period_from", "ASC"], ["id", "ASC"]], raw: true }),
    models.gov_invoices.findAll({ where: sc(req, { contract_id: contractId }), order: [["invoice_date", "ASC"], ["id", "ASC"]], raw: true }),
    models.gov_payouts.findAll({ where: sc(req, { contract_id: contractId }), order: [["paid_on", "ASC"], ["id", "ASC"]], raw: true }),
  ]);
  const invById = new Map(invoices.map((i) => [i.id, i]));
  // QA-2026-11b: a cancelled invoice counts for nothing, exactly like the register and the
  // dashboard (contractTotals). It stays listed on its cycle so the desk can see it.
  const isOpenPayout = (p) => { const i = p.invoice_id != null ? invById.get(p.invoice_id) : null; return !i || !liveInv(i) || !num(i.received); };
  const invByCycle = {}; invoices.forEach((i) => { (invByCycle[i.cycle_id] = invByCycle[i.cycle_id] || []).push(i); });
  const payByCycle = {}; payouts.forEach((p) => { (payByCycle[p.cycle_id] = payByCycle[p.cycle_id] || []).push(p); });
  const rows = cycles
    // a migrated cycle with nothing on it (left behind by a merge) carries no money and no story
    .filter((cy) => cy.source !== "migrated" || (invByCycle[cy.id] || []).length || (payByCycle[cy.id] || []).length)
    .map((cy) => {
      const invs = invByCycle[cy.id] || [];
      const pays = payByCycle[cy.id] || [];
      const sum = (arr, f) => r2(arr.reduce((s, x) => s + f(x), 0));
      const paid = sum(pays, (p) => num(p.amount));
      const live = invs.filter(liveInv);
      const received = sum(live, (i) => num(i.received));
      const invoiceStatus = !invs.length ? null
        : live.length && live.every((i) => i.status === "received") ? "received"
        : live.some((i) => num(i.received) > 0) ? "part"
        : (live[0] || invs[0]).status;
      return {
        ...cy,
        // kept for older screens: the first invoice of the cycle
        invoice: invs[0] || null,
        // QA-2026-11: every invoice on the cycle, and their sums
        invoices: invs,
        invoice_count: invs.length,
        invoice_status: invoiceStatus,
        gross: sum(live, (i) => num(i.gross)),
        tds_in: sum(live, (i) => num(i.it_tds) + num(i.gst_tds)),
        net: sum(live, (i) => num(i.net)),
        received,
        payouts: pays,
        paid,
        margin: r2(received - paid),
        invested_open: sum(pays.filter(isOpenPayout), (p) => num(p.amount)),
      };
    });
  const liveInvoices = invoices.filter(liveInv);
  const totals = {
    billed: r2(liveInvoices.reduce((s, i) => s + num(i.gross), 0)),
    received: r2(liveInvoices.reduce((s, i) => s + num(i.received), 0)),
    tds_in: r2(liveInvoices.reduce((s, i) => s + num(i.it_tds) + num(i.gst_tds), 0)),
    paid: r2(payouts.reduce((s, p) => s + num(p.amount), 0)),
    tds_out: r2(payouts.reduce((s, p) => s + num(p.tds_amount), 0)),
  };
  totals.margin = r2(totals.received - totals.paid);
  // cash we are carrying: paid out on invoices the government has not yet paid
  totals.invested_open = r2(payouts.filter(isOpenPayout).reduce((s, p) => s + num(p.amount), 0));
  totals.cycles_with_several_invoices = rows.filter((r) => r.invoice_count > 1).length;
  return { cycles, invoices, payouts, invById, isOpenPayout, rows, totals };
}

/** The contract page's money + exposure blocks, from the spine (same shape as before). */
async function spineMoney(req, contractId) {
  const sp = await loadSpine(req, contractId);
  const money = {
    invoiced: sp.totals.billed, tds_client: sp.totals.tds_in, received: sp.totals.received,
    driver_paid: sp.totals.paid, tds_driver: sp.totals.tds_out,
    penalties: r2(sp.payouts.filter((p) => p.pay_type === "penalty").reduce((s, p) => s + num(p.amount), 0)),
    extras: 0,
    receipts_verified: sp.invoices.filter((i) => liveInv(i) && num(i.received) > 0 && i.received_on).length,
    payouts_verified: sp.payouts.filter((p) => p.utr).length,
    source: "money spine",
  };
  const cyById = new Map(sp.cycles.map((cy) => [cy.id, cy]));
  const labelOf = (cy) => (cy ? cy.month_label || (cy.period_from ? `${cy.period_from} to ${cy.period_to || ""}` : `Cycle ${cy.id}`) : "Not dated");
  const dateOf = (cy) => (cy ? cy.period_to || (windowForLabel(cy.month_label, null) || {}).period_to || null : null);
  const cyclesOut = sp.rows
    .filter((r) => r.paid || r.received)
    .map((r) => {
      const dates = r.payouts.map((p) => p.paid_on).filter(Boolean).sort();
      return {
        cycle: labelOf(r), cycle_id: r.id, paid_out: r.paid, received: r.received,
        invested: r.invested_open, held: r2(Math.max(0, r.received - r.paid)), lines: r.payouts.length,
        first_paid_on: dates[0] || null, last_paid_on: dates[dates.length - 1] || null, _d: dateOf(r),
      };
    })
    .sort((a, b) => String(b._d || "").localeCompare(String(a._d || "")))
    .map(({ _d, ...x }) => x);
  const exposure = {
    cycles: cyclesOut,
    invested: sp.totals.invested_open,
    held: r2(cyclesOut.reduce((s, e) => s + e.held, 0)),
    unbacked: sp.payouts.filter(sp.isOpenPayout).map((p) => {
      const inv = p.invoice_id != null ? sp.invById.get(p.invoice_id) : null;
      return {
        id: p.id, driver_name: p.party_name, vehicle_no: null,
        driver_payment: num(p.amount), driver_paid_on: p.paid_on,
        pay_month: labelOf(cyById.get(p.cycle_id)), invoice_no: inv ? inv.invoice_no || `#${inv.id}` : null,
      };
    }),
    source: "money spine",
  };
  return { money, exposure };
}

// The reconciled money story for a contract: each cycle, its invoices (money IN),
// its payout tranches (money OUT), and the margin that falls straight out. This
// reads the structured spine, not the flat sheet.
router.get("/contracts/:id/money", async (req, res) => {
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Contract not found");
  const sp = await loadSpine(req, c.id);
  return ok(res, { contract: { id: c.id, gemc_no: c.gemc_no }, totals: sp.totals, cycles: sp.rows });
});

// Record a payout tranche against an invoice. We withhold 1% TDS from the driver.
// QA-2026-11 P1-8 / T3.3-T3.13: TDS % is a number from 0 to 100 (1 when left
// out), pay_type is whitelisted, driver and vendor must exist in this tenant's
// masters, and the payouts on an invoice may not pass its gross without an
// explicit allow_over_gross (the answer then carries a warning). The check and
// the insert run under a lock on the invoice row, so two desks cannot both slip
// under the cap.
router.post("/invoices/:id/payouts", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const b = req.body || {};
  const amountIn = numIn(b.amount);
  const amount = amountIn == null || Number.isNaN(amountIn) ? 0 : r2(amountIn);
  if (!(amount > 0)) return fail(res, 400, "Enter the payout amount");
  const pctIn = numIn(b.tds_pct);
  const tdsPct = pctIn == null ? 1 : pctIn;
  if (Number.isNaN(tdsPct) || tdsPct < 0 || tdsPct > 100) return fail(res, 400, "TDS % must be a number from 0 to 100.");
  const payType = blank(b.pay_type) ? "core" : b.pay_type;
  if (!PAYOUT_TYPES.includes(payType)) return fail(res, 400, `Payout type must be one of: ${PAYOUT_TYPES.join(", ").replace(/_/g, " ")}.`);
  let driverId = null, vendorId = null;
  if (!blank(b.driver_id)) {
    const d = await models.drivers.findOne({ where: sc(req, { id: Number(b.driver_id) || 0 }), attributes: ["id"] });
    if (!d) return fail(res, 404, "That driver is not in your driver master.");
    driverId = d.id;
  }
  if (!blank(b.vendor_id)) {
    const v = await models.vendors.findOne({ where: sc(req, { id: Number(b.vendor_id) || 0 }), attributes: ["id"] });
    if (!v) return fail(res, 404, "That vendor is not in your vendor master.");
    vendorId = v.id;
  }
  const paidOn = dateIn(b.paid_on, "Paid on") || todayIST();
  const tds = r2(amount * tdsPct / 100);
  const out = await sequelize.transaction(async (t) => {
    const inv = await models.gov_invoices.findOne({ where: sc(req, { id: req.params.id }), transaction: t, lock: t.LOCK.UPDATE });
    if (!inv) throw httpError(404, "Invoice not found");
    const already = num(await models.gov_payouts.sum("amount", { where: sc(req, { invoice_id: inv.id }), transaction: t }));
    const gross = num(inv.gross);
    const after = r2(already + amount);
    let warning = null;
    if (gross > 0 && after > gross + 0.005) {
      if (!isTrue(b.allow_over_gross)) {
        throw httpError(400, `Payouts on this invoice would reach ${after.toFixed(2)}, more than its gross of ${gross.toFixed(2)}. Tick "allow more than the invoice" if that is right.`);
      }
      warning = `Payouts on this invoice now total ${after.toFixed(2)}, more than its gross of ${gross.toFixed(2)}.`;
    } else if (!(gross > 0)) {
      warning = "This invoice has no gross amount yet, so the payout could not be checked against it.";
    }
    // QA-2026-11b: the same payment typed twice. Same invoice, amount and date to the same
    // party, or the same UTR with the same amount anywhere, is refused with the first one
    // named. A real second transfer of the same amount goes through with allow_duplicate.
    if (!isTrue(b.allow_duplicate)) {
      const partyKey = alnum(b.party_name);
      const sameDay = await models.gov_payouts.findAll({ where: sc(req, { invoice_id: inv.id, amount, paid_on: paidOn }), transaction: t, raw: true });
      const twin = sameDay.find((p) => (driverId && p.driver_id === driverId) || (vendorId && p.vendor_id === vendorId) || alnum(p.party_name) === partyKey);
      if (twin) {
        throw httpError(409, `A payout of ${amount.toFixed(2)} to ${twin.party_name || "this party"} on ${paidOn} is already recorded on this invoice (payout #${twin.id}). Tick "separate payment of the same amount" if this is a second transfer.`);
      }
      const utrKey = alnum(b.utr);
      if (utrKey.length >= 4) {
        const sameUtr = (await models.gov_payouts.findAll({ where: sc(req, { amount, utr: { [Op.ne]: null } }), attributes: ["id", "utr", "contract_id", "party_name", "paid_on"], transaction: t, raw: true }))
          .find((p) => alnum(p.utr) === utrKey);
        if (sameUtr) {
          throw httpError(409, `UTR ${sameUtr.utr} with the same amount is already recorded (payout #${sameUtr.id}, ${sameUtr.party_name || "no name"}, ${sameUtr.paid_on || "no date"}). Tick "separate payment of the same amount" if the bank reference really repeats.`);
        }
      }
    }
    const row = await models.gov_payouts.create({
      tenant_id: req.tenantId, contract_id: inv.contract_id, cycle_id: inv.cycle_id, invoice_id: inv.id,
      driver_id: driverId, vendor_id: vendorId, party_name: blank(b.party_name) ? null : String(b.party_name).trim().slice(0, 160),
      pay_type: payType, amount, tds_pct: tdsPct, tds_amount: tds, net_paid: r2(amount - tds),
      paid_on: paidOn, utr: blank(b.utr) ? null : String(b.utr).trim().slice(0, 60), note: blank(b.note) ? null : String(b.note).slice(0, 255),
      source: "manual", source_ref: null,
    }, { transaction: t });
    return { row, warning };
  });
  return ok(res, { payout: out.row, ...(out.warning ? { warning: out.warning } : {}) });
});

/**
 * QA-2026-11b: is this invoice number already on the contract? Compared with case, spaces and
 * dashes ignored ("INV-2526/014" and "inv2526014" are one number). Returns the row that holds it.
 */
async function invoiceNoTaken(req, contractId, invoiceNo, exceptId, transaction) {
  const key = alnum(invoiceNo);
  if (!key) return null;
  const rows = await models.gov_invoices.findAll({
    where: sc(req, { contract_id: contractId, invoice_no: { [Op.ne]: null } }), attributes: ["id", "invoice_no", "invoice_date"], transaction, raw: true,
  });
  return rows.find((r) => r.id !== exceptId && alnum(r.invoice_no) === key) || null;
}

// Record the invoice receipt (money landed) or edit invoice fields.
// QA-2026-11 T4.4-T4.8: received is 0..gross (more needs allow_over_receipt),
// amounts cannot be negative, status is whitelisted, dates are real dates, and
// net = gross - IT-TDS - GST-TDS - other deductions is recomputed whenever any
// of those move. Read, check and write under a row lock.
router.patch("/invoices/:id", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const b = req.body || {};
  const out = await sequelize.transaction(async (t) => {
    const inv = await models.gov_invoices.findOne({ where: sc(req, { id: req.params.id }), transaction: t, lock: t.LOCK.UPDATE });
    if (!inv) throw httpError(404, "Invoice not found");
    const patch = {};
    if ("invoice_no" in b) {
      patch.invoice_no = blank(b.invoice_no) ? null : String(b.invoice_no).trim().slice(0, 60);
      if (patch.invoice_no) {
        const dupe = await invoiceNoTaken(req, inv.contract_id, patch.invoice_no, inv.id, t);
        if (dupe) throw httpError(409, `Invoice ${dupe.invoice_no} is already booked on this contract (invoice #${dupe.id}, dated ${dupe.invoice_date || "no date"}).`);
      }
    }
    if ("invoice_date" in b) patch.invoice_date = dateIn(b.invoice_date, "Invoice date");
    if ("received_on" in b) patch.received_on = dateIn(b.received_on, "Received on");
    if ("note" in b) patch.note = blank(b.note) ? null : String(b.note).slice(0, 255);
    if ("zoho_invoice_id" in b) patch.zoho_invoice_id = blank(b.zoho_invoice_id) ? null : String(b.zoho_invoice_id).slice(0, 40);
    if ("status" in b) {
      if (!INVOICE_STATUSES.includes(b.status)) throw httpError(400, `Status must be one of: ${INVOICE_STATUSES.join(", ")}.`);
      patch.status = b.status;
    }
    if ("gross" in b) {
      const g = moneyIn(b.gross, "Gross", { positive: true });
      if (g == null) throw httpError(400, "Gross cannot be empty: enter the invoice amount.");
      patch.gross = g;
    }
    for (const [k, label] of [["it_tds", "IT-TDS"], ["gst_tds", "GST-TDS"], ["other_ded", "Other deduction"]]) {
      if (k in b) patch[k] = moneyIn(b[k], label) || 0;
    }
    if ("received" in b) patch.received = moneyIn(b.received, "Received") || 0;
    const v = (k) => num(k in patch ? patch[k] : inv[k]);
    const gross = v("gross");
    if (["gross", "it_tds", "gst_tds", "other_ded"].some((k) => k in patch)) {
      if (gross > 0 && v("it_tds") + v("gst_tds") + v("other_ded") > gross + 0.005) {
        throw httpError(400, "The deductions add up to more than the invoice gross.");
      }
      patch.net = r2(gross - v("it_tds") - v("gst_tds") - v("other_ded"));
    }
    if ("received" in patch && gross > 0 && patch.received > gross + 0.005 && !isTrue(b.allow_over_receipt)) {
      throw httpError(400, `Received ${patch.received.toFixed(2)} is more than the invoice gross of ${gross.toFixed(2)}. Tick "over-receipt" if the department really paid more.`);
    }
    if (!Object.keys(patch).length) throw httpError(400, "Nothing to change.");
    // QA-2026-11b: a cancelled invoice counts for nothing on any screen, so it cannot carry
    // money received: clear the receipt first, then cancel
    if (patch.status === "cancelled" && v("received") > 0) {
      throw httpError(400, `This invoice has ${v("received").toFixed(2)} received on it. Set Received to 0 first, then cancel it.`);
    }
    const moneyMoved = ["received", "gross", "it_tds", "gst_tds", "other_ded"].some((k) => k in patch);
    if (moneyMoved && !("status" in b) && !["cancelled", "pending"].includes(inv.status)) {
      const expected = r2(gross - v("it_tds") - v("gst_tds") - v("other_ded"));
      const rec = v("received");
      patch.status = rec >= expected - 1 && rec > 0 ? "received" : rec > 0 ? "part" : "raised";
    }
    await inv.update(patch, { transaction: t });
    return inv;
  });
  return ok(res, { invoice: out });
});

// Delete a manually-added payout (migrated ones stay - fix them at the source).
router.delete("/payouts/:id", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const p = await models.gov_payouts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!p) return fail(res, 404, "Payout not found");
  if (p.source !== "manual") return fail(res, 400, "This payout came from the imported sheet - correct it at the source.");
  await p.destroy();
  return ok(res, { removed: true });
});

// Raise a new invoice for a month (finds or creates the cycle). Buyer TDS
// defaults to 2% IT + 2% GST unless overridden.
// QA-2026-11 P0-6 / P1-8 / T2.6-T2.12: gross must be a number above zero and
// is checked BEFORE any cycle exists; a typed month is normalised to the cycle
// convention ("Nov 2026" -> "November 2026"); a second invoice on a cycle that
// already has one needs allow_second; an invoice number is unique per contract;
// and the cycle + invoice are written in one transaction, so a failure leaves
// no orphan cycle behind.
router.post("/contracts/:id/invoice", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Contract not found");
  const b = req.body || {};
  const grossIn = numIn(b.gross);
  const gross = grossIn == null || Number.isNaN(grossIn) ? 0 : r2(grossIn);
  if (!(gross > 0)) return fail(res, 400, "Enter the invoice gross: a number more than zero.");
  const invoiceDate = dateIn(b.invoice_date, "Invoice date") || todayIST();
  let pf = dateIn(b.period_from, "Period from");
  let pt = dateIn(b.period_to, "Period to");
  if (pf && pt && pt < pf) return fail(res, 400, "The period cannot end before it starts.");
  const itIn = moneyIn(b.it_tds, "IT-TDS");
  const gstIn = moneyIn(b.gst_tds, "GST-TDS");
  const itTds = itIn != null ? itIn : r2(gross * 0.02);
  const gstTds = gstIn != null ? gstIn : r2(gross * 0.02);
  if (itTds + gstTds > gross + 0.005) return fail(res, 400, "The buyer TDS adds up to more than the invoice gross.");
  const invoiceNo = blank(b.invoice_no) ? null : String(b.invoice_no).trim().slice(0, 60);

  // the cycle label: typed (normalised) or derived from the billing day, else
  // the calendar month of the invoice date. Never free text.
  let label, win = null;
  if (!blank(b.month_label)) {
    label = normaliseMonthLabel(b.month_label);
    if (!label) return fail(res, 400, "Month should read like November 2026 (or Nov 2026).");
    win = windowForLabel(label, c.cycle_day);
  } else {
    // a billing day of 1 is the calendar month, the fallback when none is set
    win = cycleWindow(c.cycle_day || 1, invoiceDate);
    label = win ? win.month_label : null;
  }
  pf = pf || (win && win.period_from) || null;
  pt = pt || (win && win.period_to) || null;

  const out = await sequelize.transaction(async (t) => {
    // one desk at a time per contract: the cycle lookup and create cannot race
    await models.gov_contracts.findOne({ where: { id: c.id }, transaction: t, lock: t.LOCK.UPDATE });
    if (invoiceNo) {
      const dupe = await invoiceNoTaken(req, c.id, invoiceNo, null, t);
      if (dupe) throw httpError(409, `Invoice ${dupe.invoice_no} is already booked on this contract (invoice #${dupe.id}, dated ${dupe.invoice_date || "no date"}).`);
    }
    let cycle = label ? await models.gov_cycles.findOne({ where: sc(req, { contract_id: c.id, month_label: label }), order: [["id", "ASC"]], transaction: t }) : null;
    if (cycle) {
      const existing = await models.gov_invoices.findOne({
        where: sc(req, { cycle_id: cycle.id, status: { [Op.ne]: "cancelled" } }), order: [["id", "ASC"]], transaction: t,
      });
      if (existing && !isTrue(b.allow_second)) {
        throw httpError(400, `${label} already has invoice ${existing.invoice_no || "#" + existing.id}. Tick "second invoice for this month" to add another to the same cycle.`);
      }
    } else {
      cycle = await models.gov_cycles.create({
        tenant_id: req.tenantId, contract_id: c.id, month_label: label,
        period_from: pf, period_to: pt,
        cycle_day: c.cycle_day || null, status: "invoiced", source: "manual",
      }, { transaction: t });
    }
    const inv = await models.gov_invoices.create({
      tenant_id: req.tenantId, contract_id: c.id, cycle_id: cycle.id,
      invoice_no: invoiceNo, invoice_date: invoiceDate,
      gross, it_tds: itTds, gst_tds: gstTds, net: r2(gross - itTds - gstTds), status: "raised", source: "manual",
    }, { transaction: t });
    return { inv, cycle };
  });
  return ok(res, { invoice: out.inv, cycle: out.cycle });
});

// Preview the billing cycle for a date, from the contract's cycle_day. Drives the
// raise-invoice label and lets the desk see "October 2026 (16 Sep - 15 Oct)".
router.get("/contracts/:id/cycle-preview", async (req, res) => {
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Contract not found");
  if (!c.cycle_day) return ok(res, { needs_cycle_day: true, billing_cycle: c.billing_cycle || null });
  // QA-2026-11 T2.2 / T1.8: a date that is not a date is a 400, and the answer
  // reports the billing day actually used (a stored 31 is read as 28)
  const date = blank(req.query.date) ? null : dateIn(req.query.date, "date");
  const used = Math.min(28, Math.max(1, Math.trunc(Number(c.cycle_day)) || 1));
  const win = cycleWindow(used, date || todayIST());
  return ok(res, { cycle_day: used, ...(used !== Number(c.cycle_day) ? { stored_cycle_day: c.cycle_day } : {}), ...win });
});

// Attendance for a cycle, derived from the digital logbook: present (duty) days
// per deployment/driver over the cycle window. Feeds salary. Compute-on-read -
// empty until the logbook is in use.
router.get("/cycles/:id/attendance", async (req, res) => {
  const cy = await models.gov_cycles.findOne({ where: sc(req, { id: req.params.id }) });
  if (!cy) return fail(res, 404, "Cycle not found");
  if (!cy.period_from || !cy.period_to) return ok(res, { rows: [], total_days: 0, note: "This cycle has no date window yet - set the contract billing day." });
  const totalDays = Math.round((new Date(cy.period_to) - new Date(cy.period_from)) / 86400000) + 1;
  const dutyLabels = new Set((await models.gov_day_options.findAll({ where: sc(req, { counts_as_duty: 1 }), raw: true })).map((o) => o.label));
  const [deployments, entries] = await Promise.all([
    models.gov_vehicle_deployments.findAll({ where: sc(req, { contract_id: cy.contract_id }), raw: true }),
    models.gov_logbook_entries.findAll({
      where: { ...sc(req, { contract_id: cy.contract_id }), log_date: { [Op.between]: [cy.period_from, cy.period_to] } }, raw: true,
    }),
  ]);
  const byDep = {};
  for (const e of entries) {
    const k = e.deployment_id || 0;
    byDep[k] = byDep[k] || { present: 0, logged: 0 };
    byDep[k].logged++;
    if (!e.day_status || dutyLabels.has(e.day_status)) byDep[k].present++;
  }
  const rows = deployments.map((d) => ({
    deployment_id: d.id, driver_id: d.driver_id, vehicle_id: d.vehicle_id,
    present_days: byDep[d.id]?.present || 0, logged_days: byDep[d.id]?.logged || 0, total_days: totalDays,
  }));
  return ok(res, { cycle: { id: cy.id, month_label: cy.month_label, period_from: cy.period_from, period_to: cy.period_to }, total_days: totalDays, rows });
});

// ================= CONTRACT TERMS, EMD & PENALTIES (the contract file) =================

// Tenure + EMD live on the contract; the clauses are rows.
router.get("/contracts/:id/terms", async (req, res) => {
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Contract not found");
  const terms = await models.gov_contract_terms.findAll({
    where: sc(req, { contract_id: c.id }), order: [["kind", "ASC"], ["sort_order", "ASC"], ["id", "ASC"]], raw: true,
  });
  return ok(res, {
    tenure: {
      term_years: c.term_years, start_date: c.start_date, end_date: c.end_date,
      emd_amount: c.emd_amount, emd_mode: c.emd_mode, emd_paid_on: c.emd_paid_on,
      emd_refunded_on: c.emd_refunded_on, emd_status: c.emd_status,
      cycle_day: c.cycle_day, billing_cycle: c.billing_cycle,
      cycle_preview: c.cycle_day ? cycleWindow(c.cycle_day, todayIST()) : null,
    },
    terms,
  });
});

// Update tenure / EMD on the contract.
router.patch("/contracts/:id", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Contract not found");
  const b = req.body || {};
  const patch = {};
  // QA-2026-11 T1.8 / T1.12-T1.14: the same whitelists as POST, a billing day of
  // 1 to 28, real dates, amounts of zero or more, and a numeric tenure
  ["emd_mode", "billing_cycle"].forEach((k) => { if (k in b) patch[k] = blank(b[k]) ? null : String(b[k]).trim().slice(0, 24); });
  if ("name" in b) patch.name = blank(b.name) ? null : String(b.name).trim().slice(0, 160);
  if ("status" in b) {
    if (!CONTRACT_STATUSES.includes(b.status)) return fail(res, 400, `Status must be one of: ${CONTRACT_STATUSES.join(", ")}.`);
    patch.status = b.status;
  }
  if ("emd_status" in b) {
    if (!blank(b.emd_status) && !EMD_STATUSES.includes(b.emd_status)) return fail(res, 400, `EMD status must be one of: ${EMD_STATUSES.join(", ")}.`);
    patch.emd_status = blank(b.emd_status) ? null : b.emd_status;
  }
  if ("emd_paid_on" in b) patch.emd_paid_on = dateIn(b.emd_paid_on, "EMD paid on");
  if ("emd_refunded_on" in b) patch.emd_refunded_on = dateIn(b.emd_refunded_on, "EMD refunded on");
  if ("emd_amount" in b) patch.emd_amount = moneyIn(b.emd_amount, "EMD amount");
  if ("monthly_rate" in b) patch.monthly_rate = moneyIn(b.monthly_rate, "Monthly rate") || 0;
  if ("term_years" in b) {
    const ty = numIn(b.term_years);
    if (ty != null && (Number.isNaN(ty) || ty <= 0 || ty > 99)) return fail(res, 400, "Tenure must be a number of years, more than 0 and up to 99.");
    patch.term_years = ty == null ? null : Math.round(ty * 10) / 10;
  }
  if ("cycle_day" in b) patch.cycle_day = cycleDayIn(b.cycle_day);
  if (!Object.keys(patch).length) return fail(res, 400, "Nothing to change.");
  await c.update(patch);
  return ok(res, { contract: c });
});

// Add a clause (penalty / sla / deliverable / term / checklist).
router.post("/contracts/:id/terms", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Contract not found");
  const b = req.body || {};
  if (blank(b.title)) return fail(res, 400, "Give the clause a title");
  // QA-2026-11 T5.2 / T5.5: kind and basis are whitelisted (a missing kind is a
  // penalty, as before) and the value is range-checked by its basis
  if (!blank(b.kind) && !TERM_KINDS.includes(b.kind)) return fail(res, 400, `Clause kind must be one of: ${TERM_KINDS.join(", ")}.`);
  const kind = blank(b.kind) ? "penalty" : b.kind;
  // an unknown basis stays lenient (stored as no basis), like before
  const basis = TERM_BASES.includes(b.basis) ? b.basis : null;
  const value = termValue(basis, b.value);
  const sortIn = numIn(b.sort_order);
  const row = await models.gov_contract_terms.create({
    tenant_id: req.tenantId, contract_id: c.id, kind, title: String(b.title).trim().slice(0, 160),
    detail: b.detail ? String(b.detail).slice(0, 600) : null,
    basis, value,
    status: "active", sort_order: sortIn == null || Number.isNaN(sortIn) ? null : Math.trunc(sortIn),
  });
  return ok(res, { term: row });
});

/** a clause value read by its basis: percent 0..100, amounts >= 0, nothing when the basis is none */
function termValue(basis, raw) {
  if (basis === "none" || basis == null) {
    const n = numIn(raw);
    // a number with no basis to read it by is meaningless: it is not stored
    if (basis === "none" || n == null || Number.isNaN(n)) return null;
    return n;
  }
  const n = numIn(raw);
  if (n == null) return null;
  if (Number.isNaN(n)) throw httpError(400, "The clause value must be a number.");
  if (basis === "percent" && (n < 0 || n > 100)) throw httpError(400, "A percent clause takes a value from 0 to 100.");
  if (n < 0) throw httpError(400, "The clause amount cannot be negative.");
  return Math.round(n * 100) / 100;
}

// Edit / waive / delete a clause.
router.patch("/terms/:id", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const row = await models.gov_contract_terms.findOne({ where: sc(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Clause not found");
  const b = req.body || {};
  const patch = {};
  // QA-2026-11 T5.8 / T5.9: the POST whitelists apply to edits too, a title
  // cannot be emptied, and the value is re-checked against the (new) basis
  if ("kind" in b) {
    if (!TERM_KINDS.includes(b.kind)) return fail(res, 400, `Clause kind must be one of: ${TERM_KINDS.join(", ")}.`);
    patch.kind = b.kind;
  }
  if ("status" in b) {
    if (!TERM_STATUSES.includes(b.status)) return fail(res, 400, `Clause status must be one of: ${TERM_STATUSES.join(", ")}.`);
    patch.status = b.status;
  }
  if ("basis" in b) {
    if (!blank(b.basis) && !TERM_BASES.includes(b.basis)) return fail(res, 400, `Basis must be one of: ${TERM_BASES.join(", ").replace(/_/g, " ")}.`);
    patch.basis = blank(b.basis) ? null : b.basis;
  }
  if ("title" in b) {
    if (blank(b.title)) return fail(res, 400, "A clause needs its title.");
    patch.title = String(b.title).trim().slice(0, 160);
  }
  if ("detail" in b) patch.detail = blank(b.detail) ? null : String(b.detail).slice(0, 600);
  const basis = "basis" in patch ? patch.basis : row.basis;
  if ("value" in b) patch.value = termValue(basis, b.value);
  else if ("basis" in patch && row.value != null) patch.value = termValue(basis, row.value);
  await row.update(patch);
  return ok(res, { term: row });
});
router.delete("/terms/:id", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const row = await models.gov_contract_terms.findOne({ where: sc(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Clause not found");
  await row.destroy();
  return ok(res, { removed: true });
});

// ================= REPORTS (collections / payouts / contract P&L / exposure) =================
// A text cell that opens with =, +, -, @, a tab or a carriage return would be
// read as a formula (or a DDE call) by Excel and Sheets. Party names, UTRs,
// invoice numbers and cycle labels are typed or imported, so such a cell is
// prefixed with a single quote, which spreadsheets show as plain text. Numbers
// stay numbers: a negative amount is never a string here, so it is untouched.
const FORMULA_START = /^[=+\-@\t\r]/;
function csvCell(v) {
  if (v == null) return "";
  let s = String(v);
  if (typeof v === "string" && FORMULA_START.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(headers, rows) {
  return [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n");
}
function deliver(req, res, filename, headers, rows, totals, extra) {
  if (String(req.query.format) === "csv") {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.send(toCsv(headers, rows));
  }
  return ok(res, { headers, rows, totals: totals || null, ...(extra || {}) });
}
async function govContractMap(req) {
  const cs = await models.gov_contracts.findAll({ where: sc(req, {}), raw: true, attributes: ["id", "gemc_no", "customer_id", "city"] });
  const depts = await govDepartments(req);
  const dmap = Object.fromEntries(depts.map((d) => [d.id, d.name]));
  return Object.fromEntries(cs.map((c) => [c.id, { gemc: c.gemc_no, dept: dmap[c.customer_id] || "", city: c.city || "" }]));
}
function dateWhere(req, field) {
  if (!req.query.from && !req.query.to) return {};
  const w = {};
  if (req.query.from) w[Op.gte] = req.query.from;
  if (req.query.to) w[Op.lte] = req.query.to;
  return { [field]: w };
}

// Collections: every invoice - gross, TDS withheld by the buyer, received, pending.
router.get("/reports/collections", async (req, res) => {
  const where = { ...sc(req, {}), ...dateWhere(req, "invoice_date") };
  if (req.query.contract) where.contract_id = Number(req.query.contract);
  const invs = await models.gov_invoices.findAll({ where, order: [["invoice_date", "ASC"], ["id", "ASC"]], raw: true });
  const cmap = await govContractMap(req);
  const headers = ["Invoice", "Contract", "Department", "Invoice date", "Gross", "IT-TDS", "GST-TDS", "Net", "Received", "Received on", "Pending", "Status"];
  const rows = invs.map((i) => {
    const c = cmap[i.contract_id] || {};
    // QA-2026-11 T6.14: other deductions are settled, not owed, exactly like the
    // register and recon Outstanding (contractTotals), so the two figures agree
    const pending = liveInv(i) ? r2(Math.max(0, num(i.gross) - num(i.it_tds) - num(i.gst_tds) - num(i.other_ded) - num(i.received))) : 0;
    return [i.invoice_no || "", c.gemc || "", c.dept || "", i.invoice_date || "", num(i.gross), num(i.it_tds), num(i.gst_tds), num(i.net), num(i.received), i.received_on || "", pending, i.status || ""];
  });
  // QA-2026-11b: a cancelled invoice is listed (with its status) but adds nothing to the totals,
  // so Collections, the register, the dashboard and Cycles & money give one figure
  const liveRows = invs.filter(liveInv);
  const totals = {
    gross: r2(liveRows.reduce((s, i) => s + num(i.gross), 0)), received: r2(liveRows.reduce((s, i) => s + num(i.received), 0)),
    pending: r2(rows.reduce((s, r) => s + (r[11] === "cancelled" ? 0 : Number(r[10] || 0)), 0)), count: rows.length, cancelled: invs.length - liveRows.length,
  };
  return deliver(req, res, "gov-collections.csv", headers, rows, totals);
});

// Payouts: every tranche paid to a driver/vendor, its type, date and our 1% TDS.
router.get("/reports/payouts", async (req, res) => {
  const where = { ...sc(req, {}), ...dateWhere(req, "paid_on") };
  if (req.query.contract) where.contract_id = Number(req.query.contract);
  if (req.query.pay_type) where.pay_type = req.query.pay_type;
  const pays = await models.gov_payouts.findAll({ where, order: [["paid_on", "ASC"], ["id", "ASC"]], raw: true });
  const cmap = await govContractMap(req);
  const headers = ["Contract", "Department", "Driver / vendor", "Type", "Paid on", "Amount", "TDS %", "TDS", "Net paid", "UTR"];
  const rows = pays.map((p) => {
    const c = cmap[p.contract_id] || {};
    return [c.gemc || "", c.dept || "", p.party_name || "", String(p.pay_type || "").replace(/_/g, " "), p.paid_on || "", num(p.amount), num(p.tds_pct), num(p.tds_amount), num(p.net_paid), p.utr || ""];
  });
  const totals = { amount: r2(pays.reduce((s, p) => s + num(p.amount), 0)), tds: r2(pays.reduce((s, p) => s + num(p.tds_amount), 0)), count: rows.length };
  // QA-2026-11 T6.8: a date filter cannot place a payout with no paid-on date,
  // so say how many were left out instead of dropping them silently
  let extra = null;
  if (req.query.from || req.query.to) {
    const uw = { ...sc(req, {}), paid_on: null };
    if (req.query.contract) uw.contract_id = Number(req.query.contract);
    if (req.query.pay_type) uw.pay_type = req.query.pay_type;
    const undated = await models.gov_payouts.count({ where: uw });
    extra = { undated_excluded: undated };
    totals.undated_excluded = undated;
  }
  return deliver(req, res, "gov-payouts.csv", headers, rows, totals, extra);
});

// Contract P&L: per contract, billed vs received vs paid, TDS both sides, margin.
router.get("/reports/pnl", async (req, res) => {
  const seq = models.gov_invoices.sequelize;
  const t = req.tenantId;
  const [inv] = await seq.query("SELECT contract_id, ROUND(SUM(gross),2) billed, ROUND(SUM(received),2) received, ROUND(SUM(COALESCE(it_tds,0)+COALESCE(gst_tds,0)),2) tds_in FROM gov_invoices WHERE tenant_id=:t AND status <> 'cancelled' GROUP BY contract_id", { replacements: { t } });
  const [pay] = await seq.query("SELECT contract_id, ROUND(SUM(amount),2) paid, ROUND(SUM(COALESCE(tds_amount,0)),2) tds_out FROM gov_payouts WHERE tenant_id=:t GROUP BY contract_id", { replacements: { t } });
  const payBy = Object.fromEntries(pay.map((p) => [p.contract_id, p]));
  const cmap = await govContractMap(req);
  const headers = ["Contract", "Department", "Billed", "Received", "TDS in", "Paid out", "TDS out", "Margin"];
  // QA-2026-11 T6.11: one row per contract that has invoices OR payouts, so a
  // contract that has only paid out (no invoice yet) still shows its cash
  const invBy = Object.fromEntries(inv.map((i) => [i.contract_id, i]));
  const ids = [...new Set([...inv.map((i) => i.contract_id), ...pay.map((p) => p.contract_id)])];
  const rows = ids.map((id) => {
    const c = cmap[id] || {}; const i = invBy[id] || {}; const p = payBy[id] || {};
    return [c.gemc || "", c.dept || "", num(i.billed), num(i.received), num(i.tds_in), num(p.paid), num(p.tds_out), r2(num(i.received) - num(p.paid))];
  }).sort((a, b) => b[2] - a[2]);
  const totals = { billed: r2(rows.reduce((s, r) => s + Number(r[2]), 0)), received: r2(rows.reduce((s, r) => s + Number(r[3]), 0)), paid: r2(rows.reduce((s, r) => s + Number(r[5]), 0)), margin: r2(rows.reduce((s, r) => s + Number(r[7]), 0)), count: rows.length };
  return deliver(req, res, "gov-contract-pnl.csv", headers, rows, totals);
});

// Investment exposure: cash paid to drivers on invoices the government has not paid.
router.get("/reports/exposure", async (req, res) => {
  const seq = models.gov_payouts.sequelize;
  const [rowsRaw] = await seq.query(
    `SELECT p.contract_id, ROUND(SUM(p.amount),2) invested, COUNT(*) tranches
     FROM gov_payouts p LEFT JOIN gov_invoices i ON i.id = p.invoice_id
     WHERE p.tenant_id = :t AND (i.id IS NULL OR i.status = 'cancelled' OR COALESCE(i.received,0) = 0)
     GROUP BY p.contract_id ORDER BY invested DESC`, { replacements: { t: req.tenantId } });
  const cmap = await govContractMap(req);
  const headers = ["Contract", "Department", "Invested (not yet collected)", "Tranches"];
  const rows = rowsRaw.map((r) => { const c = cmap[r.contract_id] || {}; return [c.gemc || "", c.dept || "", num(r.invested), Number(r.tranches)]; });
  const totals = { invested: r2(rows.reduce((s, r) => s + Number(r[2]), 0)), count: rows.length };
  return deliver(req, res, "gov-exposure.csv", headers, rows, totals);
});

// QA-2026-11b: balances by department. This is the live table that used to sit on the page
// titled "Payment sheet (archive)", where it did not belong: it is a report over the live
// invoices, so it is a Reports tab. Same figures as the register and the dashboard.
router.get("/reports/departments", async (req, res) => {
  const [contracts, departments, bills] = await Promise.all([
    models.gov_contracts.findAll({ where: sc(req, {}), raw: true }),
    govDepartments(req),
    models.gov_bills.findAll({ where: sc(req, {}), raw: true }),
  ]);
  const D = byId(departments);
  const totals = await contractTotals(req, contracts.map((c) => c.id));
  const groups = new Map();
  for (const c of contracts) {
    const key = c.customer_id && D[c.customer_id] ? c.customer_id : 0;
    if (!groups.has(key)) groups.set(key, { name: key ? deptLabel(D[key]) : "No department on the contract", contracts: 0, billed: 0, received: 0, outstanding: 0, oldest: 0 });
    const g = groups.get(key), t = totals.get(c.id);
    g.contracts += 1;
    g.billed += t ? t.billed : 0; g.received += t ? t.received : 0; g.outstanding += t ? t.outstanding : 0;
    for (const b of bills) {
      if (b.contract_id !== c.id || b.status === "Paid" || !b.period_to) continue;
      g.oldest = Math.max(g.oldest, Math.max(0, -daysUntil(b.period_to)));
    }
  }
  const headers = ["Department", "Contracts", "Billed", "Received", "Outstanding", "Collected %", "Oldest unpaid bill (days)"];
  const rows = [...groups.values()].filter((g) => g.contracts).sort((a, b) => b.outstanding - a.outstanding)
    .map((g) => [g.name, g.contracts, r2(g.billed), r2(g.received), r2(g.outstanding), g.billed ? Math.round(((g.billed - g.outstanding) / g.billed) * 100) : 0, g.oldest || ""]);
  const tot = { billed: r2(rows.reduce((s, r) => s + r[2], 0)), received: r2(rows.reduce((s, r) => s + r[3], 0)), outstanding: r2(rows.reduce((s, r) => s + r[4], 0)), count: rows.length };
  return deliver(req, res, "gov-departments.csv", headers, rows, tot);
});

// ================= CONTRACT REPORTS (one contract, any period) + vendor share links =================
// The report maths lives in services/gov-contract-reports.js so the public
// share page (/duty/share/:token) reads the exact same vendor statement. The
// contract is found with sc(req) like every other gov route; the service then
// reads only that contract's rows inside that contract's own tenant.
const contractReports = require("../services/gov-contract-reports");
const crypto = require("crypto");
const SHARE_DAYS_DEFAULT = 30;
const SHARE_DAYS_MAX = 90;
const reportFail = (res, e) => {
  if (e && e.status) return fail(res, e.status, e.message);
  console.error("[gov] contract report failed:", e && e.message);
  return fail(res, 500, "The report could not be built. Please try again.");
};

// the pickers: vendors paid on this contract (with a phone when a master knows it) and payment types
router.get("/contracts/:id/reports", async (req, res) => {
  try {
    const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
    if (!c) return fail(res, 404, "Contract not found");
    return ok(res, { types: contractReports.TYPES, ...(await contractReports.options(c)) });
  } catch (e) { return reportFail(res, e); }
});

// one report: ?from=&to= (both optional), plus vendor / pay_type / days where they apply; ?format=csv downloads
router.get("/contracts/:id/reports/:type", async (req, res) => {
  try {
    const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
    if (!c) return fail(res, 404, "Contract not found");
    const rep = await contractReports.build(c, req.params.type, req.query);
    const filename = contractReports.csvFilename(c, req.params.type, req.query);
    if (String(req.query.format) === "csv") {
      const csv = contractReports.csvOf(rep);
      return deliver(req, res, filename, csv.headers, csv.rows);
    }
    const { headers, rows, totals, ...extra } = rep;
    return deliver(req, res, filename, headers, rows, totals, extra);
  } catch (e) { return reportFail(res, e); }
});

const shareStatus = (s) => (s.revoked_at ? "stopped" : new Date(s.expires_at) <= new Date() ? "expired" : "active");
const shareView = (s) => {
  const status = shareStatus(s);
  return {
    id: s.id, kind: s.kind, vendor_name: s.vendor_name, from_date: s.from_date, to_date: s.to_date,
    expires_at: s.expires_at, created_at: s.created_at, created_by: s.created_by,
    revoked_at: s.revoked_at, view_count: s.view_count, last_viewed_at: s.last_viewed_at, status,
    // the link itself only while it still opens
    url_path: status === "active" ? `/s/${s.token}` : null,
  };
};

// links already sent for this contract: every active one, and the last 90 days of stopped or expired ones
router.get("/contracts/:id/shares", async (req, res) => {
  try {
    const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
    if (!c) return fail(res, 404, "Contract not found");
    const since = new Date(Date.now() - 90 * 86400000);
    const rows = await models.gov_report_shares.findAll({
      where: {
        tenant_id: c.tenant_id, contract_id: c.id,
        ...(req.query.vendor ? { vendor_name: String(req.query.vendor).trim().replace(/\s+/g, " ") } : {}),
        [Op.or]: [{ revoked_at: null, expires_at: { [Op.gt]: new Date() } }, { created_at: { [Op.gte]: since } }],
      },
      order: [["created_at", "DESC"], ["id", "DESC"]],
      limit: 100,
    });
    return ok(res, { shares: rows.map(shareView) });
  } catch (e) { return reportFail(res, e); }
});

// make a read-only link to one vendor's statement: { vendor, from, to, days }
router.post("/contracts/:id/shares", async (req, res) => {
  try {
    if (!requireTenant(req, res)) return;
    const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
    if (!c) return fail(res, 404, "Contract not found");
    const b = req.body || {};
    const vendor = await contractReports.vendorKnown(c, b.vendor);
    if (!vendor) return fail(res, 400, "Pick a vendor who is paid on this contract.");
    // the same date checks the report uses, so a link can never hold a period the screen would refuse
    const p = contractReports._internals.parsePeriod({ from: b.from || "", to: b.to || "" });
    let days = b.days == null || b.days === "" ? SHARE_DAYS_DEFAULT : Math.round(Number(b.days));
    if (!Number.isFinite(days) || days < 1) days = SHARE_DAYS_DEFAULT;
    days = Math.min(SHARE_DAYS_MAX, days);
    const token = crypto.randomBytes(16).toString("hex");
    const row = await models.gov_report_shares.create({
      tenant_id: c.tenant_id, contract_id: c.id, kind: "vendor-statement", vendor_name: vendor,
      from_date: p.from, to_date: p.to, token,
      expires_at: new Date(Date.now() + days * 86400000),
      created_by: String((req.admin && (req.admin.name || req.admin.email)) || "").slice(0, 160) || null,
    });
    return ok(res, { token, url_path: `/s/${token}`, expires_at: row.expires_at, share: shareView(row) });
  } catch (e) { return reportFail(res, e); }
});

// stop a link: it answers "stopped by the office" from now on
router.delete("/contracts/:id/shares/:shareId", async (req, res) => {
  try {
    const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
    if (!c) return fail(res, 404, "Contract not found");
    const row = await models.gov_report_shares.findOne({ where: { id: req.params.shareId, tenant_id: c.tenant_id, contract_id: c.id } });
    if (!row) return fail(res, 404, "That link was not found on this contract.");
    if (!row.revoked_at) await row.update({ revoked_at: new Date() });
    return ok(res, { share: shareView(row) });
  } catch (e) { return reportFail(res, e); }
});

// ---------------- departments (clients) ----------------
router.get("/departments", async (req, res) => {
  const [departments, contracts] = await Promise.all([
    govDepartments(req),
    models.gov_contracts.findAll({ where: sc(req, {}) }),
  ]);
  const totals = await contractTotals(req, contracts.map((c) => c.id));
  const rows = departments.map((d) => {
    const mine = contracts.filter((c) => c.customer_id === d.id);
    const live = mine.filter((c) => c.status === "Running");
    return {
      ...d,
      contracts: mine.length,
      runningContracts: live.length,
      yearlyValue: live.reduce((s, c) => s + num(c.monthly_rate) * 12, 0),
      outstanding: mine.reduce((s, c) => s + (totals.get(c.id)?.outstanding || 0), 0),
    };
  });
  return ok(res, { departments: rows });
});

// ---------------- vendors ----------------
router.get("/vendors", async (req, res) => {
  const [vendors, vehicles, contracts, departments] = await Promise.all([
    govVendors(req),
    govVehicles(req),
    models.gov_contracts.findAll({ where: sc(req, {}) }),
    govDepartments(req),
  ]);
  const D = byId(departments);
  // QA-2026-11b: cabs, not deployments (a cab on two contracts is one cab supplied)
  const cabs = [...new Map(vehicles.map((x) => [x.vehicle_id, x])).values()];
  const rows = vendors.map((v) => {
    const fleet = cabs.filter((x) => x.vendor_id === v.id);
    const cons = contracts.filter((c) => c.vendor_id === v.id);
    const due = num(v.pending_due);
    return {
      ...v,
      fleetCount: fleet.length,
      clients: [...new Set(cons.map((c) => (D[c.customer_id] ? D[c.customer_id].name : null)).filter(Boolean))].join(" · ") || "-",
      payStatus: due === 0 ? "Paid" : due >= num(v.monthly_payout) ? "Due" : "Partly Paid",
    };
  });
  const filtered = req.query.dues === "1" ? rows.filter((r) => num(r.pending_due) > 0) : rows;
  return ok(res, {
    vendors: filtered,
    kpis: [
      { label: "Active vendors", val: String(vendors.length), sub: `${cabs.length} vehicles supplied`, accent: "#1d4ed8" },
      { label: "Monthly payout", val: vendors.reduce((s, v) => s + num(v.monthly_payout), 0), money: true, sub: "to vendors & drivers", accent: "#0891b2" },
      { label: "Vendor dues", val: vendors.reduce((s, v) => s + num(v.pending_due), 0), money: true, sub: `${rows.filter((r) => num(r.pending_due) > 0).length} vendors pending`, accent: "#b45309" },
      { label: "Own vs hired", val: `${cabs.filter((v) => v.ownership === "own").length} / ${cabs.filter((v) => v.ownership !== "own").length}`, sub: "own vehicles vs on hire", accent: "#7c3aed" },
    ],
  });
});

// ---------------- drivers ----------------
router.get("/drivers", async (req, res) => {
  const [drivers, vendors, vehicles, contracts, departments] = await Promise.all([
    govDrivers(req),
    govVendors(req),
    govVehicles(req),
    models.gov_contracts.findAll({ where: sc(req, {}) }),
    govDepartments(req),
  ]);
  const V = byId(vendors), VE = byId(vehicles), C = byId(contracts), D = byId(departments);
  // QA-2026-11b: one card per DRIVER. The list is built from enrolments (a driver on a
  // contract), so a driver enrolled on two contracts, or twice on one, was shown twice and
  // counted twice. The card is his current enrolment (a running contract first, else his
  // latest); the others are counted on the card.
  const liveIds = new Set(contracts.filter((c) => LIVE_CONTRACT.includes(c.status)).map((c) => c.id));
  const byDriver = new Map();
  for (const d of drivers) { if (!byDriver.has(d.driver_id)) byDriver.set(d.driver_id, []); byDriver.get(d.driver_id).push(d); }
  const people = [...byDriver.values()].map((list) => {
    const cur = list.slice().sort((a, b) => (liveIds.has(b.contract_id) ? 1 : 0) - (liveIds.has(a.contract_id) ? 1 : 0) || b.id - a.id)[0];
    return { ...cur, enrolments: list.length, otherContracts: list.filter((x) => x.id !== cur.id).map((x) => (C[x.contract_id] ? `${C[x.contract_id].gemc_no} (${C[x.contract_id].status})` : null)).filter(Boolean) };
  });
  let rows = people.map((d) => {
    const docs = driverDocs(d);
    const veh = VE[d.vehicle_id];
    const con = C[d.contract_id] || (veh ? C[veh.contract_id] : null);
    return {
      ...d,
      vendor: V[d.vendor_id] ? V[d.vendor_id].name : "-",
      vehicle: veh ? veh.registration_number : "Unassigned",
      client: con && D[con.customer_id] ? D[con.customer_id].name : "-",
      contractNo: con ? con.gemc_no : null,
      docs: docs.items,
      docsMissing: docs.missing,
      // the real gate: an incomplete mandatory pack blocks the driver
      computedStatus: docs.complete ? "Active" : "Blocked",
      licenceDays: daysUntil(d.licence_expiry),
    };
  });
  const q = (req.query.q || "").toLowerCase();
  if (q) rows = rows.filter((r) => `${r.name} ${r.phone} ${r.vendor} ${r.vehicle} ${r.client}`.toLowerCase().includes(q));
  if (req.query.blocked === "0") rows = rows.filter((r) => r.computedStatus !== "Blocked");
  const all = people.map((d) => driverDocs(d).complete);
  const licSoon = people.filter((d) => { const x = daysUntil(d.licence_expiry); return x != null && x <= 90; });
  return ok(res, {
    drivers: rows,
    total: people.length,
    contractOptions: contracts.filter((c) => LIVE_CONTRACT.includes(c.status) || c.status === "Pending Approval").map((c) => ({ id: c.id, gemc_no: c.gemc_no, label: `${c.gemc_no}${D[c.customer_id] ? " · " + D[c.customer_id].name : ""}` })),
    kpis: [
      { label: "Drivers on roll", val: String(people.length), sub: `across ${new Set(people.map((d) => d.vendor_id).filter(Boolean)).size} vendors`, accent: "#1d4ed8" },
      { label: "Active for duty", val: String(all.filter(Boolean).length), sub: "document packs complete", accent: "#15803d" },
      { label: "Blocked", val: String(all.filter((x) => !x).length), sub: "mandatory document missing", accent: "#dc2626" },
      { label: "Licence expiring ≤ 90 days", val: String(licSoon.length), sub: licSoon.map((d) => d.name).join(" · ") || "none", accent: "#b45309" },
    ],
  });
});

// A driver edit writes to whichever LAYER owns the field: the enrolment for
// contract-specific documents, the Driver Master for identity and PAN. There is
// no third copy to keep in step any more.
router.patch("/drivers/:id", async (req, res) => {
  const e = await models.gov_driver_enrolments.findOne({ where: sc(req, { id: req.params.id }) });
  if (!e) return fail(res, 404, "Driver enrolment not found");
  const b = req.body || {};

  const enrolFields = ["doc_agreement", "doc_police_verification", "doc_affidavit", "deployment_id", "vendor_id", "contract_id"];
  const patch = {};
  for (const k of enrolFields) if (k in b) patch[k] = b[k];
  // QA-2026-11b: moving an enrolment may not land the driver on a contract twice
  if ("contract_id" in patch && !blank(patch.contract_id) && Number(patch.contract_id) !== Number(e.contract_id)) {
    const clash = await enrolmentClash(req, e.driver_id, Number(patch.contract_id), e.id, isTrue(b.allow_second_contract));
    if (clash) return fail(res, clash.code, clash.message);
  }
  if (Object.keys(patch).length) await e.update({ ...patch, updated_at: new Date() });

  // master-level fields go to the Driver Master, where every workspace sees them
  const master = await models.drivers.findOne({ where: sc(req, { id: e.driver_id }) });
  if (master) {
    const mPatch = {};
    if ("doc_pan" in b) mPatch.doc_pan = b.doc_pan ? 1 : 0;
    if ("licence_expiry" in b) mPatch.dl_expiry = b.licence_expiry || null;
    if (Object.keys(mPatch).length) await master.update({ ...mPatch, updated_at: new Date() });
  }

  const hydrated = (await govDrivers(req, { id: e.id }))[0];
  return ok(res, { driver: { ...hydrated, docs: driverDocs(hydrated).items } });
});

/**
 * QA-2026-11b: may this driver be enrolled on this contract? Refused when he is already
 * enrolled there (409, the enrolment named), and when he is on another live contract unless
 * the desk allows it. Returns { code, message } or null.
 */
async function enrolmentClash(req, driverId, contractId, exceptId, allowSecond) {
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: contractId }), attributes: ["id", "gemc_no"] });
  if (!c) return { code: 404, message: "Contract not found" };
  const mine = (await models.gov_driver_enrolments.findAll({ where: sc(req, { driver_id: driverId }), raw: true })).filter((x) => x.id !== exceptId);
  const same = mine.find((x) => x.contract_id === c.id);
  if (same) return { code: 409, message: `This driver is already enrolled on ${c.gemc_no} (enrolment #${same.id}). Open that enrolment instead of adding another.` };
  if (!allowSecond) {
    const otherIds = [...new Set(mine.map((x) => x.contract_id).filter(Boolean))];
    const live = otherIds.length ? await models.gov_contracts.findAll({ where: sc(req, { id: otherIds, status: LIVE_CONTRACT }), attributes: ["id", "gemc_no"], raw: true }) : [];
    if (live.length) return { code: 409, message: `This driver is already on a running contract: ${live.map((x) => x.gemc_no).join(", ")}. Tick "also on another contract" if he really serves both.` };
  }
  return null;
}

// QA-2026-11b: enrol a driver from the Driver Master on a contract. Until now only the data
// import could do this, so a driver added on this screen never appeared in the list.
// Body: { driver_id | phone_number, contract_id, vendor_id?, deployment_id?, allow_second_contract? }
router.post("/drivers", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const b = req.body || {};
  let d = null;
  if (!blank(b.driver_id)) d = await models.drivers.findOne({ where: sc(req, { id: Number(b.driver_id) || 0 }) });
  else if (phone10(b.phone_number)) {
    const n = phone10(b.phone_number);
    d = (await models.drivers.findAll({ where: sc(req, { phone_number: { [Op.like]: `%${n.slice(-4)}` } }), limit: 200 })).find((x) => phone10(x.phone_number) === n) || null;
  }
  if (!d) return fail(res, 404, "That driver is not in your Driver Master: add him there first.");
  if (blank(b.contract_id)) return fail(res, 400, "Pick the contract to enrol the driver on.");
  const clash = await enrolmentClash(req, d.id, Number(b.contract_id) || 0, null, isTrue(b.allow_second_contract));
  if (clash) return fail(res, clash.code, clash.message);
  let vendorId = d.vendor_id || null, deploymentId = null;
  if (!blank(b.vendor_id)) {
    const v = await models.vendors.findOne({ where: sc(req, { id: Number(b.vendor_id) || 0 }), attributes: ["id"] });
    if (!v) return fail(res, 404, "Vendor not found in the master");
    vendorId = v.id;
  }
  if (!blank(b.deployment_id)) {
    const dep = await models.gov_vehicle_deployments.findOne({ where: sc(req, { id: Number(b.deployment_id) || 0, contract_id: Number(b.contract_id) }) });
    if (!dep) return fail(res, 404, "That vehicle is not deployed on this contract.");
    deploymentId = dep.id;
  }
  const row = await models.gov_driver_enrolments.create({
    tenant_id: req.tenantId, driver_id: d.id, contract_id: Number(b.contract_id), vendor_id: vendorId, deployment_id: deploymentId,
    enrolled_on: dateIn(b.enrolled_on, "Enrolled on") || todayIST(),
  });
  return ok(res, { enrolment: row, message: `${d.name} is enrolled on the contract.` });
});

// QA-2026-11b: put a cab from the Vehicle Master on a contract (a deployment). Until now only
// the data import could do this. One cab is on a contract once; a cab already on another
// running contract with overlapping dates is refused unless the desk allows it.
// Body: { vehicle_id | registration_number, contract_id, km_limit?, deployed_from?, deployed_to?, driver_id?, allow_overlap? }
router.post("/vehicles", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const b = req.body || {};
  let v = null;
  if (!blank(b.vehicle_id)) v = await models.fleet_vehicles.findOne({ where: sc(req, { id: Number(b.vehicle_id) || 0 }) });
  else if (alnum(b.registration_number).length >= 4) {
    const plain = alnum(b.registration_number);
    v = await models.fleet_vehicles.findOne({
      where: sc(req, { [Op.and]: [sequelize.where(fn("REPLACE", fn("REPLACE", fn("UPPER", col("registration_number")), " ", ""), "-", ""), plain)] }),
    });
  }
  if (!v) return fail(res, 404, "That vehicle is not in your Vehicle Master: add it there first.");
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: Number(b.contract_id) || 0 }) });
  if (!c) return fail(res, 404, "Contract not found");
  const from = dateIn(b.deployed_from, "Deployed from"), to = dateIn(b.deployed_to, "Deployed to");
  if (from && to && to < from) return fail(res, 400, "The deployment cannot end before it starts.");
  const km = numIn(b.km_limit);
  if (km != null && !(Number.isInteger(km) && km >= 0)) return fail(res, 400, "KM limit must be a whole number of zero or more.");
  const mine = await models.gov_vehicle_deployments.findAll({ where: sc(req, { vehicle_id: v.id }), raw: true });
  const same = mine.find((d) => d.contract_id === c.id);
  if (same) return fail(res, 409, `${v.registration_number} is already deployed on ${c.gemc_no} (deployment #${same.id}). Open it instead of deploying the cab again.`);
  if (!isTrue(b.allow_overlap)) {
    const others = mine.filter((d) => d.contract_id);
    const live = others.length ? byId(await models.gov_contracts.findAll({ where: sc(req, { id: others.map((d) => d.contract_id), status: LIVE_CONTRACT }), attributes: ["id", "gemc_no"], raw: true })) : {};
    const overlap = (d) => (d.deployed_from || "1900-01-01") <= (to || "9999-12-31") && (from || "1900-01-01") <= (d.deployed_to || "9999-12-31");
    const clash = others.find((d) => live[d.contract_id] && overlap(d));
    if (clash) {
      return fail(res, 409, `${v.registration_number} is already on running contract ${live[clash.contract_id].gemc_no} (deployment #${clash.id}, ${clash.deployed_from || "no start date"} to ${clash.deployed_to || "open"}). End that deployment first, or tick "also on another contract" if the cab really serves both.`);
    }
  }
  let driverId = null;
  if (!blank(b.driver_id)) {
    const d = await models.drivers.findOne({ where: sc(req, { id: Number(b.driver_id) || 0 }), attributes: ["id"] });
    if (!d) return fail(res, 404, "That driver is not in your driver master.");
    driverId = d.id;
  }
  const row = await models.gov_vehicle_deployments.create({
    tenant_id: req.tenantId, vehicle_id: v.id, contract_id: c.id, km_limit: km == null ? (c.km_included || null) : km,
    driver_id: driverId, deployed_from: from || todayIST(), deployed_to: to,
    // the driver's own logbook link, the same shape the import gives every deployed cab
    log_token: "LG" + crypto.randomBytes(8).toString("hex").toUpperCase().slice(0, 12),
  });
  return ok(res, { deployment: row, message: `${v.registration_number} is deployed on ${c.gemc_no}.` });
});

// ---------------- vehicles ----------------
router.get("/vehicles", async (req, res) => {
  const [vehicles, vendors, contracts, departments, drivers] = await Promise.all([
    govVehicles(req),
    govVendors(req),
    models.gov_contracts.findAll({ where: sc(req, {}) }),
    govDepartments(req),
    govDrivers(req),
  ]);
  const V = byId(vendors), C = byId(contracts), D = byId(departments);
  // QA-2026-11b: one card per CAB. The list is built from deployments (a cab on a contract),
  // so a cab that served three contracts was shown three times and counted three times. The
  // card is the cab's current deployment (a running contract first, else its latest); its
  // other contracts are named on the card.
  const liveIds = new Set(contracts.filter((c) => LIVE_CONTRACT.includes(c.status)).map((c) => c.id));
  const byCab = new Map();
  for (const v of vehicles) { if (!byCab.has(v.vehicle_id)) byCab.set(v.vehicle_id, []); byCab.get(v.vehicle_id).push(v); }
  const cabs = [...byCab.values()].map((list) => {
    const cur = list.slice().sort((a, b) => (liveIds.has(b.contract_id) ? 1 : 0) - (liveIds.has(a.contract_id) ? 1 : 0) || b.id - a.id)[0];
    return {
      ...cur, deployments: list.length, onLiveContract: liveIds.has(cur.contract_id),
      trips_count: list.reduce((s, x) => s + (x.trips_count || 0), 0),
      otherContracts: list.filter((x) => x.id !== cur.id).map((x) => (C[x.contract_id] ? `${C[x.contract_id].gemc_no} (${C[x.contract_id].status})` : null)).filter(Boolean),
    };
  });
  let rows = cabs.map((v) => {
    const comp = vehicleCompliance(v);
    const con = C[v.contract_id];
    const drv = drivers.find((d) => d.vehicle_id === v.id);
    return {
      ...v,
      compliance: comp,
      computedStatus: vehicleStatus(v, comp),
      vendor: V[v.vendor_id] ? V[v.vendor_id].name : "-",
      client: con && D[con.customer_id] ? D[con.customer_id].name : "-",
      city: con ? con.city : null,
      contractNo: con ? con.gemc_no : null,
      driver: drv ? drv.name : "Unassigned",
    };
  });
  const counts = Object.fromEntries(["Available", "On Trip", "Under Maintenance", "Expiring Documents"]
    .map((s) => [s, rows.filter((r) => r.computedStatus === s).length]));
  if (req.query.status && req.query.status !== "All Vehicles") rows = rows.filter((r) => r.computedStatus === req.query.status);
  if (req.query.city && req.query.city !== "All") rows = rows.filter((r) => r.city === req.query.city);
  const q = (req.query.q || "").toLowerCase();
  if (q) rows = rows.filter((r) => `${r.registration_number} ${r.brand_model} ${r.vendor} ${r.client}`.toLowerCase().includes(q));
  const cities = [...new Set(cabs.map((v) => (C[v.contract_id] ? C[v.contract_id].city : null)).filter(Boolean))];
  return ok(res, {
    vehicles: rows,
    total: cabs.length,
    cities,
    // for the "deploy on a contract" picker: the contracts still being served
    contractOptions: contracts.filter((c) => LIVE_CONTRACT.includes(c.status) || c.status === "Pending Approval").map((c) => ({ id: c.id, gemc_no: c.gemc_no, label: `${c.gemc_no}${D[c.customer_id] ? " · " + D[c.customer_id].name : ""}` })),
    kpis: [
      { label: "Total cabs", val: String(cabs.length), sub: `${cabs.filter((v) => v.onLiveContract).length} on running contracts`, accent: "#1d4ed8", status: "All Vehicles" },
      { label: "Available", val: String(counts["Available"]), sub: "ready to assign", accent: "#15803d", status: "Available" },
      { label: "On trip", val: String(counts["On Trip"]), sub: "currently active", accent: "#0891b2", status: "On Trip" },
      { label: "Under maintenance", val: String(counts["Under Maintenance"]), sub: "non-compliant / service bay", accent: "#dc2626", status: "Under Maintenance" },
      { label: "Docs expiring", val: String(counts["Expiring Documents"]), sub: "within 30 days", accent: "#b45309", status: "Expiring Documents" },
    ],
  });
});

// ---------------- digital logbook ----------------
router.get("/logbook", async (req, res) => {
  const [vehicles, entries, contracts, departments, drivers] = await Promise.all([
    govVehicles(req),
    models.gov_logbook_entries.findAll({ where: sc(req, {}) }),
    models.gov_contracts.findAll({ where: sc(req, {}) }),
    govDepartments(req),
    govDrivers(req),
  ]);

  // Signature and photo counts come from the uploaded files, NOT from the
  // boolean columns. The columns are a mirror maintained by the upload route,
  // and any row predating that (seed data, or a flag ticked by hand back when
  // the API allowed it) would otherwise report an evidence pack that does not
  // exist: which is precisely what a GeM bill gets rejected for.
  const logDocs = entries.length
    ? await models.documents.findAll({
        where: sc(req, { owner_type: "gov_logbook_entry", owner_id: entries.map((e) => e.id) }),
        attributes: ["owner_id", "slot"],
      })
    : [];
  const slotsByEntry = new Map();
  for (const d of logDocs) {
    if (!slotsByEntry.has(d.owner_id)) slotsByEntry.set(d.owner_id, new Set());
    slotsByEntry.get(d.owner_id).add(d.slot);
  }
  const has = (entryId, slot) => !!slotsByEntry.get(entryId)?.has(slot);

  const C = byId(contracts), D = byId(departments);
  let pendSign = 0, missPhoto = 0, kmTotal = 0, limitTotal = 0;
  const rows = vehicles.map((v) => {
    const mine = entries.filter((e) => e.deployment_id === v.id);
    const used = mine.reduce((s, e) => s + e.total_km, 0);
    const unsigned = mine.filter((e) => !has(e.id, "Officer signed sheet")).length;
    const noPhoto = mine.filter((e) => !has(e.id, "Start KM photo") || !has(e.id, "End KM photo")).length;
    const con = C[v.contract_id];
    const drv = drivers.find((d) => d.vehicle_id === v.id);
    pendSign += unsigned; missPhoto += noPhoto; kmTotal += used; limitTotal += v.km_limit || 0;
    return {
      vehicle_id: v.id, registration_number: v.registration_number,
      driver: drv ? drv.name : "Unassigned",
      client: con && D[con.customer_id] ? D[con.customer_id].name : "-",
      cycle: con ? con.billing_cycle : "-",
      used, limit: v.km_limit || 0, remaining: Math.max(0, (v.km_limit || 0) - used),
      usedPct: v.km_limit ? Math.round((used / v.km_limit) * 100) : 0,
      days: mine.length, unsigned, noPhoto,
      signState: unsigned ? "Sign pending" : "Signed ✓",
    };
  });
  return ok(res, {
    vehicles: rows,
    kpis: [
      { label: "Vehicles in logbook", val: String(vehicles.length), sub: "all on live contracts", accent: "#1d4ed8" },
      { label: "Days logged", val: String(entries.length), sub: `${rows.length} vehicles this cycle`, accent: "#15803d" },
      { label: "Pending officer signatures", val: String(pendSign), sub: "across fleet · this cycle", accent: "#b45309" },
      { label: "Missing KM photos", val: String(missPhoto), sub: "end-KM photo not uploaded", accent: "#dc2626" },
      { label: "Monthly KM used", val: kmTotal.toLocaleString("en-IN"), sub: `of ${limitTotal.toLocaleString("en-IN")} km included`, accent: "#0891b2" },
    ],
  });
});

/**
 * The day-status and purpose lists the logbook offers.
 *
 * Seeded with what the printed sheet uses, and open: the operator can add
 * their own word, which then exists for everyone instead of being typed into
 * a remarks box where nothing can group it.
 */
router.get("/logbook/options", async (req, res) => {
  const rows = await models.gov_day_options.findAll({
    where: sc(req, { status: 1 }), order: [["kind", "ASC"], ["sort_order", "ASC"], ["id", "ASC"]],
  });
  return ok(res, {
    statuses: rows.filter((r) => r.kind === "status").map((r) => ({ id: r.id, label: r.label, counts_as_duty: !!r.counts_as_duty, is_seed: !!r.is_seed })),
    purposes: rows.filter((r) => r.kind === "purpose").map((r) => ({ id: r.id, label: r.label, is_seed: !!r.is_seed })),
  });
});

router.post("/logbook/options", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const kind = req.body?.kind === "purpose" ? "purpose" : "status";
  const label = String(req.body?.label || "").trim();
  if (!label) return fail(res, 400, "Name the option: that is the whole point of adding one.");
  const dupe = await models.gov_day_options.findOne({ where: sc(req, { kind, label }) });
  if (dupe) return fail(res, 409, `"${label}" is already on the ${kind} list`);
  const row = await models.gov_day_options.create({
    tenant_id: req.tenantId, kind, label,
    counts_as_duty: kind === "purpose" ? true : !!req.body?.counts_as_duty,
    sort_order: 500, is_seed: false, status: 1,
  });
  return ok(res, { option: { id: row.id, label: row.label, counts_as_duty: !!row.counts_as_duty, kind } });
});

router.delete("/logbook/options/:id", async (req, res) => {
  const row = await models.gov_day_options.findOne({ where: sc(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Option not found");
  // seeded options are what the printed sheet uses: hiding one would make an
  // existing month unreadable, so only the operator's own additions go
  if (row.is_seed) return fail(res, 400, "That option comes with the sheet and cannot be removed: add your own instead.");
  await row.update({ status: 0, updated_at: new Date() });
  return ok(res, { removed: true });
});

router.get("/logbook/:vehicleId", async (req, res) => {
  const v = (await govVehicles(req)).find((x) => String(x.id) === String(req.params.vehicleId));
  if (!v) return fail(res, 404, "Vehicle not found");
  const [entries, con, drv] = await Promise.all([
    models.gov_logbook_entries.findAll({ where: sc(req, { deployment_id: v.id }), order: [["log_date", "ASC"]] }),
    v.contract_id ? models.gov_contracts.findByPk(v.contract_id) : null,
    govDrivers(req).then((r) => r.find((x) => x.vehicle_id === v.id) || null),
  ]);
  const dept = con && con.customer_id ? (await govDepartments(req)).find((x) => x.id === con.customer_id) || null : null;

  // The evidence behind each day's flags. One query for the whole month rather
  // than one per row: a 30-day logbook would otherwise issue 30 round-trips.
  const docs = entries.length
    ? await models.documents.findAll({
        where: sc(req, { owner_type: "gov_logbook_entry", owner_id: entries.map((e) => e.id) }),
        order: [["id", "DESC"]],
      })
    : [];
  const docsByEntry = {};
  for (const d of docs) (docsByEntry[d.owner_id] ||= []).push(d);

  const hasDoc = (entryId, slot) => (docsByEntry[entryId] || []).some((d) => d.slot === slot);
  const used = entries.reduce((s, e) => s + e.total_km, 0);
  // counted from files, for the same reason as the fleet list above
  const signed = entries.filter((e) => hasDoc(e.id, "Officer signed sheet")).length;
  const photos = entries.reduce(
    (s, e) => s + (hasDoc(e.id, "Start KM photo") ? 1 : 0) + (hasDoc(e.id, "End KM photo") ? 1 : 0), 0
  );
  return ok(res, {
    vehicle: { ...v, compliance: vehicleCompliance(v) },
    contract: con ? { gemc_no: con.gemc_no, billing_cycle: con.billing_cycle, department: deptLabel(dept) } : null,
    officer: dept ? `${dept.officer_name || "-"} · ${dept.officer_desig || ""}`.trim() : "-",
    driver: drv ? drv.name : "Unassigned",
    entries: entries.map((e) => {
      const mine = docsByEntry[e.id] || [];
      const bySlot = (name) => mine.find((d) => d.slot === name) || null;
      const shape = (d) => (d ? { id: d.id, name: d.original_name, ext: (d.ext || "").toUpperCase(), uploaded_by: d.uploaded_by, uploaded_at: d.created_at } : null);
      const start = bySlot("Start KM photo");
      const end = bySlot("End KM photo");
      const sign = bySlot("Officer signed sheet");
      return {
        ...e.toJSON(),
        // the stored booleans are overridden by what is actually filed, so the
        // row cannot claim a photo the bucket does not have
        photo_start: start ? 1 : 0,
        photo_end: end ? 1 : 0,
        officer_signed: sign ? 1 : 0,
        docs: { start: shape(start), end: shape(end), sign: shape(sign) },
        docCount: mine.length,
      };
    }),
    docSlots: ["Start KM photo", "End KM photo", "Officer signed sheet"],
    summary: {
      used, limit: v.km_limit || 0, remaining: Math.max(0, (v.km_limit || 0) - used),
      usedPct: v.km_limit ? Math.round((used / v.km_limit) * 100) : 0,
      signed, days: entries.length, unsigned: entries.length - signed,
      photos, photosExpected: entries.length * 2, photosMissing: entries.length * 2 - photos,
      // the monthly logbook can only go to the department once every day is signed
      ready: signed === entries.length && photos === entries.length * 2,
    },
  });
});


/* ============ DIGITAL LOGBOOK: the paper sheet, kept honestly ============ */

// QA-2026-11 T9.16: logbook input checks shared by the office POST and PATCH
// (the public driver logbook in routes/logbook.js applies the same rules)
function kmIn(v, label) {
  const n = numIn(v);
  if (n == null) return null;
  if (Number.isNaN(n) || n < 0) throw httpError(400, `${label} must be a number of zero or more.`);
  if (!Number.isInteger(n)) throw httpError(400, `${label} is a whole odometer reading.`);
  return n;
}
const SEED_DAY_STATUSES = ["Duty", "On Leave", "Rest", "Vehicle at HQ", "No use", "Under maintenance"];
/** a day status from the tenant's options list (case-insensitive), "Duty" when blank */
async function dayStatusIn(tenantId, v) {
  if (blank(v)) return "Duty";
  const rows = await models.gov_day_options.findAll({ where: { tenant_id: tenantId, kind: "status", status: 1 }, attributes: ["label"], raw: true });
  const labels = rows.length ? rows.map((r) => r.label) : SEED_DAY_STATUSES;
  const hit = labels.find((l) => l.toLowerCase() === String(v).trim().toLowerCase());
  if (!hit) throw httpError(400, `Day status must be one of: ${labels.join(", ")}. Add new ones under Logbook options.`);
  return hit;
}

/** Add a day to a vehicle's logbook from the office. */
router.post("/logbook/:vehicleId/entries", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const dep = await models.gov_vehicle_deployments.findOne({ where: sc(req, { id: req.params.vehicleId }) });
  if (!dep) return fail(res, 404, "Vehicle deployment not found");
  const b = req.body || {};
  if (!b.log_date) return fail(res, 400, "A logbook day needs its date.");
  const logDate = dateIn(b.log_date, "Logbook date");
  const dupe = await models.gov_logbook_entries.findOne({ where: sc(req, { deployment_id: dep.id, log_date: logDate }) });
  if (dupe) return fail(res, 409, "That day is already in this vehicle's logbook: open it to edit.");
  // QA-2026-11 T9.16: odometer readings are numbers of zero or more, and the day
  // status is one of the tenant's own options (Logbook > options)
  const start = kmIn(b.start_km, "Opening KM");
  const end = kmIn(b.end_km, "Closing KM");
  if (start != null && end != null && end < start) return fail(res, 400, "The closing reading is lower than the opening one.");
  const dayStatus = await dayStatusIn(dep.tenant_id, b.day_status);
  const row = await models.gov_logbook_entries.create({
    tenant_id: req.tenantId,
    deployment_id: dep.id,
    contract_id: dep.contract_id || null,
    log_date: logDate,
    start_time: b.start_time || null, end_time: b.end_time || null,
    start_km: start, end_km: end,
    total_km: start != null && end != null ? Math.max(0, end - start) : 0,
    hours: b.hours || null,
    from_place: b.from_place || null, to_place: b.to_place || null,
    purpose: b.purpose || null, day_status: dayStatus,
    used_by: b.used_by || null, remarks: b.remarks || null,
    entered_by: "office", entered_at: new Date(),
  });
  return ok(res, { entry: row });
});

router.delete("/logbook/entries/:id", async (req, res) => {
  const e = await models.gov_logbook_entries.findOne({ where: sc(req, { id: req.params.id }) });
  if (!e) return fail(res, 404, "Logbook entry not found");
  await models.gov_logbook_media.destroy({ where: sc(req, { entry_id: e.id }) }).catch(() => {});
  await e.destroy();
  return ok(res, { removed: true });
});

/**
 * The company block at the top of the printed logbook: the operator's own
 * legal name, registered address and billing phone from its company record,
 * blank where a field is not filled in.
 *
 * Pulpit (the website tenant) keeps exactly the block it has always printed.
 * Its company record carries its tax-invoice identity (legal name, Sargasan
 * Cross Road address, billing phone), which differs from what its paper
 * logbook shows, so reading those fields would change Pulpit's sheet. The old
 * code read tenant.address and tenant.phone, which are not columns, so every
 * company printed Pulpit's address and phones.
 */
function logbookCompany(tenant, tenantId) {
  if (isWebsiteTenant(tenantId)) {
    return {
      name: tenant?.name || "Pulpit Mobility Private Limited",
      address: "305 CAPITOL ICON, Opp - Ashka Hospital, Osia Building, Sargasan, Gandhinagar",
      phone: "9099881885, 7984961353",
    };
  }
  const clean = (v) => String(v == null ? "" : v).trim();
  const t = tenant || {};
  const statePin = [clean(t.state), clean(t.pincode)].filter(Boolean).join(" ");
  return {
    name: clean(t.legal_name) || clean(t.name),
    // the print view splits this on ", " into one line per part
    address: [clean(t.address_line1), clean(t.address_line2), clean(t.city), statePin].filter(Boolean).join(", "),
    phone: clean(t.billing_phone) || clean(t.support_phone),
  };
}

/**
 * The month, in the shape of the printed sheet.
 *
 * Every day of the month is returned, logged or not: a blank row on the paper
 * sheet is itself information, and the office needs to see which days are
 * missing before it prints. Totals are computed here so the print view and the
 * screen can never disagree about a month's KM.
 */
router.get("/logbook/:vehicleId/sheet", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const v = (await govVehicles(req)).find((x) => String(x.id) === String(req.params.vehicleId));
  if (!v) return fail(res, 404, "Vehicle not found");
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || "")) ? String(req.query.month) : new Date().toISOString().slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const first = `${month}-01`;
  const last = `${month}-${String(daysInMonth).padStart(2, "0")}`;

  const [entries, con, drv, tenant] = await Promise.all([
    models.gov_logbook_entries.findAll({
      where: sc(req, { deployment_id: v.id, log_date: { [Op.between]: [first, last] } }),
      order: [["log_date", "ASC"]],
    }),
    v.contract_id ? models.gov_contracts.findByPk(v.contract_id) : null,
    govDrivers(req).then((r) => r.find((x) => x.vehicle_id === v.id) || null),
    models.tenants.findByPk(req.tenantId).catch(() => null),
  ]);
  const dept = con && con.customer_id ? (await govDepartments(req)).find((x) => x.id === con.customer_id) || null : null;
  const byDate = Object.fromEntries(entries.map((e) => [String(e.log_date), e]));

  const rows = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${month}-${String(d).padStart(2, "0")}`;
    const e = byDate[date];
    rows.push(e ? {
      log_date: date, logged: true, id: e.id,
      start_time: e.start_time, end_time: e.end_time, hours: e.hours,
      start_km: e.start_km, end_km: e.end_km, total_km: e.total_km,
      from_place: e.from_place, to_place: e.to_place, purpose: e.purpose,
      day_status: e.day_status, used_by: e.used_by,
      user_signed: !!e.user_signed, driver_signed: !!e.driver_signed,
      entered_by: e.entered_by, remarks: e.remarks,
    } : { log_date: date, logged: false });
  }
  const totalKm = entries.reduce((s, e) => s + (e.total_km || 0), 0);
  // "Total Hrs." on the sheet: summed from each day's own hours where the
  // driver recorded times; a day without times contributes nothing rather
  // than an invented eight hours
  const totalMinutes = entries.reduce((s, e) => {
    if (!e.start_time || !e.end_time) return s;
    const mins = (t) => { const [hh, mm] = String(t).split(":").map(Number); return (hh || 0) * 60 + (mm || 0); };
    const diff = mins(e.end_time) - mins(e.start_time);
    return s + (diff > 0 ? diff : 0);
  }, 0);

  return ok(res, {
    month,
    company: logbookCompany(tenant, req.tenantId),
    vehicle: { registration_number: v.registration_number, vehicle_class: v.vehicle_class, brand_model: v.brand_model },
    location: dept ? deptLabel(dept) : (v.home_city || ""),
    contract: con ? { gemc_no: con.gemc_no, billing_cycle: con.billing_cycle } : null,
    driver: drv ? drv.name : "Unassigned",
    rows,
    totals: {
      km: totalKm,
      days_logged: entries.length,
      days_in_month: daysInMonth,
      days_missing: daysInMonth - entries.length,
      hours: Math.floor(totalMinutes / 60),
      minutes: totalMinutes % 60,
    },
  });
});

router.patch("/logbook/entries/:id", async (req, res) => {
  const e = await models.gov_logbook_entries.findOne({ where: sc(req, { id: req.params.id }) });
  if (!e) return fail(res, 404, "Logbook entry not found");
  const patch = {};
  // photo_start / photo_end / officer_signed are DELIBERATELY not settable here.
  // They used to be plain booleans anyone could tick, which meant the screen
  // could report "All ✓" for a vehicle with no odometer photo and no officer
  // signature anywhere: and a GeM bill is submitted on the strength of exactly
  // that claim. They are now written only by /admin/v1/docs, when a real file
  // lands in the matching slot.
  for (const k of [
    "start_km", "end_km", "start_time", "end_time", "hours",
    // the printed sheet's own columns: editable because the office corrects
    // what a driver typed on a phone, which is the whole reason for the screen
    "from_place", "to_place", "purpose", "day_status", "used_by", "remarks",
  ]) {
    if (k in (req.body || {})) patch[k] = req.body[k] === "" ? null : req.body[k];
  }
  for (const k of ["officer_signed", "photo_start", "photo_end"]) {
    if (k in (req.body || {})) {
      return fail(res, 400, `“${k}” is set by uploading the document, not by hand: use the logbook’s Documents panel.`);
    }
  }
  // QA-2026-11 T9.16: the same checks as a new day: numeric readings of zero or
  // more, closing not below opening (against the stored value when only one
  // side changes), and a known day status
  if ("start_km" in patch) patch.start_km = kmIn(patch.start_km, "Opening KM");
  if ("end_km" in patch) patch.end_km = kmIn(patch.end_km, "Closing KM");
  // an unchanged status is kept even if its option was retired since, so an
  // old day can still be corrected
  if ("day_status" in patch && patch.day_status !== e.day_status) patch.day_status = await dayStatusIn(e.tenant_id, patch.day_status);
  if ("start_km" in patch || "end_km" in patch) {
    const s = "start_km" in patch ? patch.start_km : e.start_km;
    const en = "end_km" in patch ? patch.end_km : e.end_km;
    if (s != null && en != null && Number(en) < Number(s)) return fail(res, 400, "The closing reading is lower than the opening one.");
    patch.total_km = s != null && en != null ? Math.max(0, Number(en) - Number(s)) : 0;
  }
  await e.update({ ...patch, updated_at: new Date() });
  return ok(res, { entry: e });
});

// ---------------- billing ----------------
router.get("/bills", async (req, res) => {
  const [bills, contracts, departments] = await Promise.all([
    models.gov_bills.findAll({ where: sc(req, {}), order: [["id", "ASC"]] }),
    models.gov_contracts.findAll({ where: sc(req, {}) }),
    govDepartments(req),
  ]);
  const C = byId(contracts), D = byId(departments);
  const rows = bills.map((b) => {
    const pack = billPack(b);
    const con = C[b.contract_id];
    return {
      ...b.toJSON(),
      department: con && D[con.customer_id] ? deptLabel(D[con.customer_id]) : "-",
      gemc_no: con ? con.gemc_no : null,
      pack: pack.items, packMissing: pack.missing, packComplete: pack.complete,
      canSubmit: pack.complete && b.status === "Created",
      paymentReceived: b.status === "Paid",
      bankVerified: !!b.bank_txn_id,
      gstAmount: Math.round(num(b.amount) * (num(b.gst_pct) / 100)),
    };
  });
  const withDept = rows.filter((r) => ["Submitted", "Query raised", "Solved"].includes(r.status));
  return ok(res, {
    bills: rows,
    contracts: contracts.map((c) => ({ id: c.id, gemc_no: c.gemc_no, monthly_rate: num(c.monthly_rate) })),
    kpis: [
      // QA-2026-11b: these tiles count BILL PACKS (paperwork). The money lives on the invoices,
      // so the labels no longer read like a second "billed" and "received".
      { label: "Bills on file", val: String(rows.length), sub: "submission packs, all periods", accent: "#1d4ed8" },
      { label: "With the department", val: withDept.reduce((s, r) => s + num(r.amount), 0), money: true, sub: `${withDept.length} submitted / in query`, accent: "#0891b2" },
      { label: "Queries open", val: String(rows.filter((r) => r.status === "Query raised").length), sub: "waiting on our answer", accent: "#b45309" },
      { label: "Bills marked paid", val: rows.filter((r) => r.status === "Paid").reduce((s, r) => s + (num(r.paid_amount) || num(r.amount)), 0), money: true, sub: `${rows.filter((r) => r.status === "Paid" && r.utr).length} with UTR · record the receipt on the invoice too`, accent: "#15803d" },
    ],
  });
});

// "Jul 2026" from an ISO date: the default billing-month label
const monthLabel = (iso) => {
  if (!iso) return null;
  const d = new Date(iso + "T00:00:00");
  return Number.isNaN(d.getTime()) ? null
    : d.toLocaleString("en-IN", { month: "short", year: "numeric" });
};

router.post("/bills", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const { contract_id, bill_no, period_from, period_to, billing_month, amount, gst_pct, zoho_invoice_id } = req.body || {};
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: contract_id }) });
  if (!c) return fail(res, 404, "Contract not found");
  if (!bill_no) return fail(res, 400, "The bill needs its number.");
  if (!period_from || !period_to) return fail(res, 400, "Every bill carries its exact billing period: cycles run 20-to-20, 26-to-26, not calendar months.");
  if (String(period_to) < String(period_from)) return fail(res, 400, "The period cannot end before it starts.");
  dateIn(period_from, "Period from"); dateIn(period_to, "Period to");
  // QA-2026-11 T9.7: num("") and num(undefined) are 0, so `num(gst_pct) ?? 5`
  // never reached the 5. A blank GST % now means the standard 5 %.
  const gstIn = numIn(gst_pct);
  if (gstIn != null && (Number.isNaN(gstIn) || gstIn < 0 || gstIn > 28)) return fail(res, 400, "GST % must be a number from 0 to 28.");
  const amountIn = moneyIn(amount, "Bill amount");
  // QA-2026-11b: one bill number, one bill; and one bill per contract and period unless the
  // desk says it is a second (supplementary) bill for that period
  const billKey = alnum(bill_no);
  const onFile = await models.gov_bills.findAll({ where: sc(req, {}), attributes: ["id", "bill_no", "contract_id", "period_from", "period_to", "status"], raw: true });
  const sameNo = onFile.find((x) => alnum(x.bill_no) === billKey);
  if (sameNo) return fail(res, 409, `Bill ${sameNo.bill_no} is already on file (bill #${sameNo.id}, ${sameNo.status}). Open it instead of creating it again.`);
  const samePeriod = onFile.find((x) => x.contract_id === c.id && String(x.period_from) === String(period_from) && String(x.period_to) === String(period_to));
  if (samePeriod && !isTrue((req.body || {}).allow_second)) {
    return fail(res, 409, `${c.gemc_no} already has bill ${samePeriod.bill_no} for ${period_from} to ${period_to} (bill #${samePeriod.id}). Tick "second bill for this period" if this is a supplementary bill.`);
  }
  let zid = null;
  if (zoho_invoice_id) {
    const z = await models.zoho_invoices.findOne({ where: sc(req, { id: zoho_invoice_id }) });
    if (!z) return fail(res, 404, "That Zoho invoice was not found");
    zid = z.id;
  }
  const b = await models.gov_bills.create({
    tenant_id: req.tenantId,
    contract_id: c.id, bill_no: String(bill_no).trim().slice(0, 48),
    zoho_invoice_id: zid,
    period_from, period_to,
    billing_month: (billing_month || "").trim() || monthLabel(period_to),
    amount: amountIn || 0,
    gst_pct: gstIn == null ? 5 : gstIn,
    status: "Created",
  });
  return ok(res, { bill: { ...b.toJSON(), pack: billPack(b).items } });
});

/**
 * The bill's life, with the rules the desk actually follows:
 *   Created --submit--> Submitted        (only with the full supporting pack)
 *   Submitted --query--> Query raised    (record what the department asked)
 *   Query raised --solve--> Solved
 *   Submitted | Solved --paid--> Paid    (only with the UTR: no UTR, no Paid)
 */
const BILL_MOVES = {
  Submitted: { from: ["Created"], gate: "pack" },
  "Query raised": { from: ["Submitted", "Solved"], needs: ["query_note"] },
  Solved: { from: ["Query raised"] },
  Paid: { from: ["Submitted", "Solved"], needs: ["utr"] },
};

router.patch("/bills/:id", async (req, res) => {
  if (!requireTenant(req, res)) return; // QA-2026-11 T8.6
  const b = await models.gov_bills.findOne({ where: sc(req, { id: req.params.id }) });
  if (!b) return fail(res, 404, "Bill not found");
  const body = req.body || {};
  for (const [k] of BILL_PACK) if (k in body) await b.update({ [k]: body[k] ? 1 : 0 });
  if ("pack_note" in body) await b.update({ pack_note: body.pack_note || null });

  if (body.set_status) {
    const move = BILL_MOVES[body.set_status];
    if (!move) return fail(res, 400, `Unknown status "${body.set_status}"`);
    if (!move.from.includes(b.status)) {
      return fail(res, 400, `A ${b.status} bill cannot move to ${body.set_status}: the path is Created → Submitted → (Query raised → Solved) → Paid.`);
    }
    if (move.gate === "pack") {
      const pack = billPack(b);
      if (!pack.complete) {
        return fail(res, 400, `Supporting pack incomplete: ${pack.missing.join(", ")} missing. The vendor's signed logbook and the rest gate submission.`);
      }
    }
    for (const need of move.needs || []) {
      if (!String(body[need] || "").trim()) {
        return fail(res, 400, need === "utr"
          ? "Paid is only Paid with the UTR: enter the UTR number from the credit."
          : "Record what the department asked before marking the query.");
      }
    }
    const today = todayIST(); // QA-2026-11: the IST day
    const patch = { status: body.set_status };
    if (body.set_status === "Submitted") patch.submitted_on = body.submitted_on || today;
    if (body.set_status === "Query raised") {
      patch.query_note = String(body.query_note).trim().slice(0, 240);
      patch.query_raised_on = body.query_raised_on || today;
    }
    if (body.set_status === "Solved") patch.solved_on = body.solved_on || today;
    if (body.set_status === "Paid") {
      patch.utr = String(body.utr).trim().slice(0, 40);
      // QA-2026-11: same ?? trap as gst_pct; a blank paid amount means the bill amount
      const paidIn = moneyIn(body.paid_amount, "Paid amount");
      patch.paid_amount = paidIn == null ? num(b.amount) : paidIn;
      patch.paid_on = dateIn(body.paid_on, "Paid on") || today;
      // the proof leg: if the statement holds exactly one credit with this UTR
      // (or one credit of this amount on that date), link it
      const { Op } = require("sequelize");
      const hits = await models.bank_txns.findAll({
        where: sc(req, {
          crdr: "CR",
          [Op.or]: [
            { utr: patch.utr },
            { narration: { [Op.like]: `%${patch.utr}%` } },
            { amount: patch.paid_amount, value_date: patch.paid_on },
          ],
        }),
        limit: 2,
      });
      if (hits.length === 1) patch.bank_txn_id = hits[0].id;
    }
    await b.update({ ...patch, updated_at: new Date() });
    // a paid bill lands on the contract's received total: recon stays derived
    // QA-2026-11: an atomic increment, not a read-then-write of the total
    if (body.set_status === "Paid" && b.contract_id) {
      await models.gov_contracts.increment("received_amount", {
        by: num(b.paid_amount) || num(b.amount), where: sc(req, { id: b.contract_id }),
      });
    }
  }
  return ok(res, { bill: { ...b.toJSON(), pack: billPack(b).items } });
});

// ---------------- reconciliation (derived) ----------------
router.get("/recon", async (req, res) => {
  const [contracts, departments, bills] = await Promise.all([
    models.gov_contracts.findAll({ where: sc(req, {}) }),
    govDepartments(req),
    models.gov_bills.findAll({ where: sc(req, {}) }),
  ]);
  const D = byId(departments);
  // live from the invoice lines, like the register and the overview
  const totals = await contractTotals(req, contracts.map((c) => c.id));
  const groups = {};
  for (const c of contracts) {
    const key = c.customer_id || 0;
    if (!groups[key]) groups[key] = { department: deptLabel(D[key]), department_id: key, billed: 0, received: 0, outstanding: 0, contracts: 0, bills: 0, oldestDays: 0 };
    const g = groups[key];
    const t = totals.get(c.id);
    g.billed += t ? t.billed : 0;
    g.received += t ? t.received : 0;
    g.outstanding += t ? t.outstanding : 0;
    g.contracts += 1;
    const mine = bills.filter((b) => b.contract_id === c.id);
    g.bills += mine.length;
    for (const b of mine) {
      if (b.status === "Paid") continue;
      const age = b.period_to ? Math.max(0, -daysUntil(b.period_to)) : 0;
      if (age > g.oldestDays) g.oldestDays = age;
    }
  }
  const ageing = (d) => (d <= 30 ? "0-30 days" : d <= 60 ? "31-60 days" : d <= 90 ? "61-90 days" : "90+ days");
  const rows = Object.values(groups).map((g) => ({
    ...g,
    // still owed by the department: TDS it withheld is settled, not unpaid
    balance: g.outstanding,
    collectedPct: g.billed ? Math.round(((g.billed - g.outstanding) / g.billed) * 100) : 0,
    ageing: ageing(g.oldestDays),
    status: g.outstanding <= 0.5 ? "Matched" : g.oldestDays > 60 ? "Overdue" : g.oldestDays > 30 ? "Submitted" : "Pending",
  })).sort((a, b) => b.balance - a.balance);
  const billed = rows.reduce((s, r) => s + r.billed, 0);
  const received = rows.reduce((s, r) => s + r.received, 0);
  const overdue = rows.filter((r) => r.status === "Overdue").reduce((s, r) => s + r.balance, 0);
  // QA-2026-11b: the archived payment sheet itself, by contract, so the page titled
  // "Payment sheet (archive)" shows the archive. `recon` and `kpis` (live figures by
  // department) stay in the answer for older callers; the screen shows them under Reports.
  const [sheet] = await sequelize.query(
    `SELECT l.contract_id, c.gemc_no, COUNT(*) AS n_lines, COUNT(DISTINCT IFNULL(l.source_sheet, '')) AS tabs,
            ROUND(SUM(IFNULL(l.invoice_amount, 0)), 2) AS invoiced, ROUND(SUM(IFNULL(l.payment_received, 0)), 2) AS received,
            ROUND(SUM(IFNULL(l.driver_payment, 0)), 2) AS paid, SUM(l.source_file = 'manual') AS typed_here
       FROM gov_payment_lines l LEFT JOIN gov_contracts c ON c.id = l.contract_id
      WHERE 1=1${req.tenantId == null ? "" : " AND l.tenant_id = :tid"}
      GROUP BY l.contract_id, c.gemc_no ORDER BY invoiced DESC`, { replacements: { tid: req.tenantId } });
  const cMap = byId(contracts);
  const archive = sheet.map((r) => ({
    contract_id: r.contract_id, gemc_no: r.gemc_no || "(no contract)", department: r.contract_id && cMap[r.contract_id] ? deptLabel(D[cMap[r.contract_id].customer_id]) : "-",
    lines: Number(r.n_lines), tabs: Number(r.tabs), invoiced: num(r.invoiced), received: num(r.received), paid: num(r.paid), typed_here: Number(r.typed_here) || 0,
  }));
  const archiveKpis = [
    { label: "Sheet lines", val: String(archive.reduce((s, r) => s + r.lines, 0)), sub: `${archive.length} contracts in the old sheet`, accent: "#64748b" },
    { label: "Invoiced in the sheet", val: archive.reduce((s, r) => s + r.invoiced, 0), money: true, sub: "frozen copy, not a live total", accent: "#64748b" },
    { label: "Received in the sheet", val: archive.reduce((s, r) => s + r.received, 0), money: true, sub: "frozen copy, not a live total", accent: "#64748b" },
    { label: "Paid out in the sheet", val: archive.reduce((s, r) => s + r.paid, 0), money: true, sub: `${archive.filter((r) => r.tabs > 1).length} contract(s) were in two tabs of the sheet`, accent: "#64748b" },
  ];
  return ok(res, {
    recon: rows,
    archive, archiveKpis,
    kpis: [
      { label: "Billed to date", val: billed, money: true, sub: "all contracts", accent: "#1d4ed8" },
      { label: "Received", val: received, money: true, sub: billed ? `${Math.round((received / billed) * 100)}% collected` : "-", accent: "#15803d" },
      { label: "Outstanding", val: rows.reduce((s, r) => s + r.balance, 0), money: true, sub: `across ${rows.length} departments · TDS excluded`, accent: "#b45309" },
      { label: "Overdue 60+", val: overdue, money: true, sub: rows.filter((r) => r.status === "Overdue").map((r) => r.department).join(" · ") || "none", accent: "#dc2626" },
    ],
  });
});

// ---------------- bank guarantees ----------------

/**
 * PERFORMANCE SECURITY: lodged from the contract it secures.
 *
 * The register was read-only, so nothing was ever recorded in it: five BG/FDR
 * copies sat in contract document packs while the register showed zero and
 * tracked no expiry at all. Security is created here, against its contract,
 * because that is the only place the operator knows the amount, the tenure and
 * what it was given for.
 */
const BG_FIELDS = [
  "bg_no", "bank", "branch", "bg_type", "amount", "pct_of_contract",
  "issued_date", "expiry_date", "claim_last_date", "released_on",
  "fdr_no", "interest_rate", "bg_for", "bg_doc_id", "notes",
];
function bgValues(body) {
  const v = {};
  for (const f of BG_FIELDS) {
    if (!(f in (body || {}))) continue;
    const x = body[f];
    v[f] = x === "" || x == null ? null : x;
  }
  return v;
}

/**
 * QA-2026-11b: is this BG or FDR number already lodged? Compared with case, spaces and
 * dashes ignored, across the whole register. Returns the sentence to show, or null.
 */
async function bgNumberTaken(req, v, exceptId) {
  const keys = [v.bg_no, v.fdr_no].map(alnum).filter((k) => k.length >= 2);
  if (!keys.length) return null;
  const rows = await models.gov_bank_guarantees.findAll({ where: sc(req, {}), attributes: ["id", "bg_no", "fdr_no", "contract_id", "bank"], raw: true });
  const twin = rows.find((r) => r.id !== exceptId && [r.bg_no, r.fdr_no].map(alnum).some((k) => k && keys.includes(k)));
  if (!twin) return null;
  const con = twin.contract_id ? await models.gov_contracts.findOne({ where: sc(req, { id: twin.contract_id }), attributes: ["gemc_no"] }) : null;
  return `${twin.bg_no || twin.fdr_no} is already in the register (record #${twin.id}${con ? ", contract " + con.gemc_no : ""}${twin.bank ? ", " + twin.bank : ""}). Open that record instead of lodging it again.`;
}

router.post("/contracts/:id/bg", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
  if (!c) return fail(res, 404, "Contract not found");
  const v = bgValues(req.body);
  if (!v.bg_no && !v.fdr_no) return fail(res, 400, "A BG needs its number: or the FDR receipt number if it is an FDR.");
  if (!v.amount) return fail(res, 400, "Record the amount locked up: the register exists to track that money.");
  if (v.expiry_date && v.issued_date && String(v.expiry_date) < String(v.issued_date)) {
    return fail(res, 400, "The security cannot expire before it was issued.");
  }
  // QA-2026-11b: one guarantee, one row
  const bgTwin = await bgNumberTaken(req, v, null);
  if (bgTwin) return fail(res, 409, bgTwin);
  // percentage of contract is DERIVED, never typed: it is the check the
  // department itself applies (usually 3%). Where the contract carries no
  // value the percentage is meaningless, and the column cannot be null, so it
  // records 0 and the screens read that as "not computable" rather than "0%".
  const pct = pctOfContract(v.amount, c);
  try {
    const row = await models.gov_bank_guarantees.create({
      tenant_id: req.tenantId,
      contract_id: c.id,
      bg_type: v.bg_type || (v.fdr_no ? "FDR" : "BG"),
      ...v,
      pct_of_contract: pct,
    });
    return ok(res, { bg: { ...row.toJSON(), computedStatus: bgStatus(row), expiryDays: daysUntil(row.expiry_date) } });
  } catch (e) {
    // a DB constraint must come back as an answer, not as a hung request
    return fail(res, 400, e?.errors?.[0]?.message || e.message || "Could not lodge the security");
  }
});

router.patch("/contracts/:id/bg/:bgId", async (req, res) => {
  const row = await models.gov_bank_guarantees.findOne({
    where: sc(req, { id: req.params.bgId, contract_id: req.params.id }),
  });
  if (!row) return fail(res, 404, "Security record not found on this contract");
  const v = bgValues(req.body);
  if ("bg_no" in v || "fdr_no" in v) {
    const bgTwin = await bgNumberTaken(req, v, row.id);
    if (bgTwin) return fail(res, 409, bgTwin);
  }
  if ("amount" in v) {
    const c = await models.gov_contracts.findOne({ where: sc(req, { id: req.params.id }) });
    v.pct_of_contract = pctOfContract(v.amount, c);
  }
  try {
    await row.update({ ...v, updated_at: new Date() });
  } catch (e) {
    return fail(res, 400, e?.errors?.[0]?.message || e.message || "Could not update the security");
  }
  return ok(res, { bg: { ...row.toJSON(), computedStatus: bgStatus(row), expiryDays: daysUntil(row.expiry_date) } });
});

router.delete("/contracts/:id/bg/:bgId", async (req, res) => {
  const row = await models.gov_bank_guarantees.findOne({
    where: sc(req, { id: req.params.bgId, contract_id: req.params.id }),
  });
  if (!row) return fail(res, 404, "Security record not found on this contract");
  await row.destroy();
  return ok(res, { removed: true });
});

router.get("/bg", async (req, res) => {
  const [bgs, contracts, departments] = await Promise.all([
    models.gov_bank_guarantees.findAll({ where: sc(req, {}), order: [["id", "ASC"]] }),
    models.gov_contracts.findAll({ where: sc(req, {}) }),
    govDepartments(req),
  ]);
  const C = byId(contracts), D = byId(departments);
  // the copies live in the contracts' document packs: carry the name through
  // so the register can open the paper, not just name it
  const docs = await models.documents.findAll({
    where: sc(req, { owner_type: "gov_contract" }), attributes: ["id", "original_name", "slot"],
  }).catch(() => []);
  const docById = Object.fromEntries(docs.map((d) => [d.id, d]));
  const rows = bgs.map((b) => {
    const con = C[b.contract_id];
    const doc = b.bg_doc_id ? docById[b.bg_doc_id] : null;
    return {
      ...b.toJSON(),
      pct_of_contract: pctOfContract(b.amount, con) || num(b.pct_of_contract), // QA-2026-11 T9.11
      computedStatus: bgStatus(b),
      expiryDays: daysUntil(b.expiry_date),
      contract: con ? con.gemc_no : "-",
      contract_id: b.contract_id,
      department: con && D[con.customer_id] ? D[con.customer_id].name : "-",
      copy: doc ? { id: doc.id, name: doc.original_name, slot: doc.slot } : null,
    };
  });
  // Nearest expiry FIRST: the register's whole job is to stop one lapsing.
  // Released rows fall to the bottom; undated ones sit above them because an
  // undated live guarantee is a question, not a closed file.
  const rank = (r) => (r.computedStatus === "Released" ? 3 : r.expiryDays == null ? 2 : 1);
  rows.sort((a, b) => rank(a) - rank(b) || (a.expiryDays ?? 0) - (b.expiryDays ?? 0));

  // QA-2026-11 T9.13: "active" is unreleased AND not yet expired; an expired
  // guarantee is a problem to chase, counted under Expiring / expired
  const unreleased = rows.filter((r) => r.computedStatus !== "Released");
  const live = unreleased.filter((r) => r.computedStatus !== "Expired");
  const expiring = rows.filter((r) => r.computedStatus === "Expiring" || r.computedStatus === "Expired");
  const lockedUp = unreleased.reduce((s, r) => s + num(r.amount), 0);
  // the ACTUAL percentage lodged against the contracts it secures, not a
  // hardcoded 3% that told the operator nothing
  const securedValue = live.reduce((s, r) => s + contractValue(C[r.contract_id]), 0);
  const liveAmount = live.reduce((s, r) => s + num(r.amount), 0);
  const pct = securedValue ? Math.round((liveAmount / securedValue) * 1000) / 10 : null;
  // money sitting in an FDR is still earning: worth stating, since it is the
  // one consolation of having it locked away
  const interestPa = live.reduce((s, r) => s + (num(r.amount) * num(r.interest_rate)) / 100, 0);

  return ok(res, {
    bgs: rows,
    kpis: [
      { label: "Active BG / FD", val: String(live.length), sub: `${inrShort(lockedUp)} locked up`, accent: "#1d4ed8" },
      { label: "Expiring / expired", val: String(expiring.length),
        sub: expiring.slice(0, 3).map((r) => `${r.bg_no || r.fdr_no} · ${r.expiryDays < 0 ? "expired" : r.expiryDays + "d"}`).join(" · ") || "none in 90 days",
        accent: "#b45309", to: "/gov/bg" },
      { label: "Interest earning", val: interestPa, money: true, sub: interestPa ? "per year across FDRs" : "no rate recorded yet", accent: "#15803d" },
      { label: "Security % of value", val: pct == null ? "-" : `${pct}%`, sub: pct == null ? "contract values not set" : `${inrShort(securedValue)} secured`, accent: "#7c3aed" },
    ],
  });
});

/**
 * Onboarding status for the Government Contracts workspace: a live checklist
 * for setting up a new SaaS tenant. Every step's `done` is computed from real
 * data, so the page reflects the actual account, not a static tick list.
 */
router.get("/onboarding", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const t = await models.tenants.findByPk(req.tenantId);
  const [departments, tenders, contracts, deployments, drivers, bills, bgs] = await Promise.all([
    models.customers.count({ where: sc(req, { segment: "government" }) }).catch(() => 0),
    models.gov_tenders.count({ where: sc(req, {}) }).catch(() => 0),
    models.gov_contracts.count({ where: sc(req, {}) }).catch(() => 0),
    models.gov_vehicle_deployments.count({ where: sc(req, {}) }).catch(() => 0),
    models.gov_driver_enrolments.count({ where: sc(req, {}) }).catch(() => 0),
    // QA-2026-11b: the step is done by an invoice OR a bill pack, but the two are the same
    // billing seen twice (money and paperwork), so they are not added together: invoices
    // are the count, bill packs only when there is no invoice yet
    Promise.all([models.gov_bills.count({ where: sc(req, {}) }).catch(() => 0), models.gov_invoices.count({ where: sc(req, {}) }).catch(() => 0)]).then(([a, b]) => b || a),
    models.gov_bank_guarantees.count({ where: sc(req, {}) }).catch(() => 0),
  ]);
  const companyDone = !!(t?.legal_name && t?.address_line1 && t?.state && t?.gstin);
  const steps = [
    { key: "company", label: "Company & legal details", done: companyDone, link: "/core/company",
      detail: companyDone ? `${t.legal_name}` : "Legal name, registered address, state, PAN - printed on every bill." },
    { key: "gstin", label: "GSTIN (your registration)", done: !!t?.gstin, link: "/core/company",
      detail: t?.gstin ? t.gstin : "Your supplier GSTIN. Each department carries its own billing GSTIN." },
    { key: "departments", label: "Add departments / PSUs", done: departments > 0, link: "/gov/departments", count: departments,
      detail: departments > 0 ? `${departments} department(s) on file` : "The government departments you serve, each with its billing GSTIN & address." },
    { key: "tenders", label: "Record a tender", done: tenders > 0, link: "/gov/tenders", count: tenders,
      detail: tenders > 0 ? `${tenders} tender(s) in the pipeline` : "Track GeM / department tenders from identified to awarded." },
    { key: "contracts", label: "First contract", done: contracts > 0, link: "/gov/contracts", count: contracts,
      detail: contracts > 0 ? `${contracts} contract(s)` : "An awarded tender becomes a contract with rate, period and security terms." },
    { key: "fleet", label: "Deploy vehicles", done: deployments > 0, link: "/gov/vehicles", count: deployments,
      detail: deployments > 0 ? `${deployments} vehicle(s) deployed` : "Enrol vehicles from the master against a contract; compliance is auto-derived." },
    { key: "drivers", label: "Enrol drivers", done: drivers > 0, link: "/gov/drivers", count: drivers,
      detail: drivers > 0 ? `${drivers} driver(s) enrolled` : "Enrol drivers with the four mandatory documents; Active/Blocked is derived." },
    { key: "first_bill", label: "Raise a bill", done: bills > 0, link: "/gov/billing", count: bills,
      detail: bills > 0 ? `${bills} invoice(s) raised` : "Raise the first invoice on a contract; the bill pack tracks its submission." },
    { key: "bank_guarantee", label: "Bank guarantee / FD", done: bgs > 0, link: "/gov/bg", count: bgs,
      detail: bgs > 0 ? `${bgs} security instrument(s)` : "Record the EMD / performance BG or FD; expiry status is tracked for you." },
  ];
  const done = steps.filter((s) => s.done).length;
  return ok(res, {
    steps, progress: { done, total: steps.length, pct: Math.round((done / steps.length) * 100) },
    tenant: { name: t?.name, legal_name: t?.legal_name, gstin: t?.gstin, gst_pct: t?.gst_pct ?? 5 },
  });
});

// QA-2026-11 T8.2: a path the guard maps (GET /gov/invoices, /gov/terms/2 ...)
// but no handler serves answers JSON like every other gov route, not Express's
// HTML "Cannot GET" page. Must stay the LAST thing on this router.
router.use((req, res) => fail(res, 404, `No such government endpoint: ${req.method} ${req.baseUrl}${req.path}`));

module.exports = router;
