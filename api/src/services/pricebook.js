"use strict";
/**
 * ZENIAFLEETS PRICE BOOK + QUOTE ENGINE (Control Center > Pricing).
 *
 * The price book is what sales quotes from. It does NOT bill anyone: tenants
 * are billed by services/subscription.js from plans + tenant_subscriptions,
 * and nothing here changes that. Converting a trial with a quote copies the
 * quote into that one tenant's subscription overrides, nothing more.
 *
 * Money is whole rupees. GST is applied once, to the total, and rounded.
 *
 * GRADUATED SLABS. Units above `included_units` are priced slab by slab, and a
 * slab's `upto` is the CUMULATIVE unit count it runs to (null = no ceiling):
 *
 *   Fleet Ops: base 999 incl. 10 cabs, slabs [<=50 ₹129, <=200 ₹99, then ₹79]
 *   25 cabs  -> 999 + (25 - 10) x 129 = 2,934
 *   260 cabs -> 999 + 40 x 129 + 150 x 99 + 60 x 79
 *
 * quote() and validateBook() are pure functions, unit-tested in
 * test-control-center.js. Only load()/save() touch the database.
 */

const WORKSPACE_KEYS = ["fleet_ops", "corporate", "corporate_live", "gov_contracts", "vehicle_rental", "enterprise_core", "finance"];

// The blueprint's temporary price list (section 02). Seeded once into
// platform_price_book; after that the Pricing screen is the source of truth.
const DEFAULT_BOOK = Object.freeze({
  currency: "INR",
  gst_pct: 18,
  free_tier: { label: "Starter", cabs: 5, users: 2, trips: 100, workspaces: ["fleet_ops"] },
  workspaces: [
    {
      key: "fleet_ops", label: "Fleet Ops", base_monthly: 999, included_units: 10,
      unit: "cab", unit_label: "cab", included_note: "10 cabs, 3 users", min_monthly: 0,
      slabs: [{ upto: 50, price: 129 }, { upto: 200, price: 99 }, { upto: null, price: 79 }],
      extras: [], active: true,
    },
    {
      key: "corporate", label: "Corporate", base_monthly: 1499, included_units: 5,
      unit: "client", unit_label: "corporate client", included_note: "5 corporate clients", min_monthly: 0,
      slabs: [{ upto: null, price: 199 }],
      extras: [], active: true,
    },
    {
      key: "corporate_live", label: "Employee Transport", base_monthly: 0, included_units: 0,
      unit: "employee", unit_label: "employee", included_note: "Minimum ₹4,999 a month", min_monthly: 4999,
      slabs: [{ upto: 500, price: 39 }, { upto: 2000, price: 29 }, { upto: null, price: 22 }],
      extras: [], active: true,
    },
    {
      key: "vehicle_rental", label: "Vehicle Rental", base_monthly: 1999, included_units: 10,
      unit: "car", unit_label: "car", included_note: "10 cars", min_monthly: 0,
      slabs: [{ upto: 50, price: 179 }, { upto: 200, price: 139 }, { upto: null, price: 99 }],
      extras: [], active: true,
    },
    {
      key: "gov_contracts", label: "Gov Contracts", base_monthly: 999, included_units: 5,
      unit: "vehicle", unit_label: "vehicle on contract", included_note: "1 contract and 5 vehicles", min_monthly: 0,
      slabs: [{ upto: null, price: 99 }],
      extras: [{ key: "contract", label: "Extra contract", unit: "contract", included: 1, price: 499 }],
      active: true,
    },
    {
      key: "finance", label: "Finance", base_monthly: 1499, included_units: 3,
      unit: "user", unit_label: "finance user", included_note: "3 users", min_monthly: 0,
      slabs: [{ upto: null, price: 199 }],
      extras: [], active: true,
    },
    {
      key: "enterprise_core", label: "Enterprise Core Pro", base_monthly: 2999, included_units: 0,
      unit: "flat", unit_label: "account", included_note: "Basic Enterprise Core is free with every plan", min_monthly: 0,
      slabs: [{ upto: null, price: 0 }],
      extras: [], active: true,
    },
  ],
  // `includes`: units of each workspace the bundle price covers. Units above
  // that are priced on the workspace's own slabs (no second base fee). The
  // slab_from workspace is counted against the bundle's included_units and
  // slabs, as before; its includes entry is only shown to staff.
  bundles: [
    { key: "operator", label: "Operator", workspaces: ["fleet_ops", "finance"], base_monthly: 1999, included_units: 10, unit: "cab", slab_from: "fleet_ops", note: "Fleet Ops and Finance",
      includes: { fleet_ops: 10, finance: 5 } },
    { key: "rental_pro", label: "Rental Pro", workspaces: ["vehicle_rental", "finance", "enterprise_core"], base_monthly: 4499, included_units: 10, unit: "car", slab_from: "vehicle_rental", note: "Vehicle Rental, Finance and Enterprise Core Pro",
      includes: { vehicle_rental: 10, finance: 3, enterprise_core: 1 } },
    { key: "corporate_etms", label: "Corporate and ETMS", workspaces: ["fleet_ops", "corporate", "corporate_live", "finance"], base_monthly: 6999, included_units: 25, unit: "cab", slab_from: "fleet_ops", note: "Fleet Ops, Corporate, Employee Transport and Finance",
      includes: { fleet_ops: 25, corporate: 10, corporate_live: 200 } },
    { key: "enterprise", label: "Enterprise", workspaces: [...WORKSPACE_KEYS], base_monthly: 19999, included_units: 50, unit: "cab", slab_from: "fleet_ops", slabs: [{ upto: null, price: 79 }], note: "Every workspace, 50 cabs, then ₹79 a cab",
      includes: { fleet_ops: 50, corporate: 25, corporate_live: 500, vehicle_rental: 50, gov_contracts: 50, finance: 10 } },
  ],
  terms: {
    annual_free_months: 2,
    trial_days: 14,
    setup: { assisted: 4999, migration: 9999, onsite_from: 25000, assisted_free_on_annual: true },
    passthrough_note: "WhatsApp, SMS and map charges are passed through at cost.",
  },
  updated_at: "",
  updated_by: "",
});

const clone = (o) => JSON.parse(JSON.stringify(o));
const isInt = (n) => Number.isInteger(n) && n >= 0;
const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");
const isLabel = (s) => typeof s === "string" && s.trim().length > 0;
const isPlainObject = (o) => !!o && typeof o === "object" && !Array.isArray(o);

/** The most units one quote line may carry. Above this is a typo, not a fleet. */
const MAX_UNITS = 1000000;
/** Units whose count becomes the subscription's included cabs on conversion. */
const VEHICLE_UNITS = ["cab", "car", "vehicle"];
/** The only top-level keys a saved price book keeps. */
const BOOK_KEYS = ["currency", "gst_pct", "free_tier", "workspaces", "bundles", "terms"];

/**
 * A copy of the book with only the keys that belong in storage. A bundle's
 * `includes` keeps only the workspaces that are still in the bundle.
 */
function pickBook(book) {
  const out = {};
  for (const k of BOOK_KEYS) if (book && book[k] !== undefined) out[k] = clone(book[k]);
  for (const b of Array.isArray(out.bundles) ? out.bundles : []) {
    if (b && isPlainObject(b.includes) && Array.isArray(b.workspaces)) {
      b.includes = Object.fromEntries(Object.entries(b.includes).filter(([k]) => b.workspaces.includes(k)));
    }
  }
  return out;
}

/**
 * A stored book saved before bundles had `includes` gets the default includes
 * for the bundle keys it knows, limited to the workspaces that bundle still
 * has. Prices and everything else are left exactly as stored. Idempotent: a
 * bundle that already has `includes` (even an empty one) is never touched.
 */
function upgradeBook(book) {
  for (const b of (book && Array.isArray(book.bundles) ? book.bundles : [])) {
    if (!b || b.includes !== undefined) continue;
    const def = DEFAULT_BOOK.bundles.find((d) => d.key === b.key);
    if (!def || !def.includes) continue;
    const ws = Array.isArray(b.workspaces) ? b.workspaces : [];
    b.includes = Object.fromEntries(Object.entries(def.includes).filter(([k]) => ws.includes(k)));
  }
  return book;
}

// ── validation ──────────────────────────────────────────────────────────────
function validateSlabs(slabs, where, errors, floor = 0) {
  if (!Array.isArray(slabs) || !slabs.length) { errors.push(`${where}: add at least one slab`); return; }
  let prev = floor;
  slabs.forEach((s, i) => {
    const last = i === slabs.length - 1;
    if (!s || typeof s !== "object") { errors.push(`${where} slab ${i + 1}: not an object`); return; }
    if (!isInt(s.price)) errors.push(`${where} slab ${i + 1}: price must be a whole number of rupees, 0 or more`);
    if (last) {
      if (s.upto !== null) errors.push(`${where}: the last slab must have no upper limit (upto: null)`);
    } else {
      if (!isInt(s.upto)) errors.push(`${where} slab ${i + 1}: upto must be a whole number`);
      else if (s.upto <= prev) errors.push(`${where} slab ${i + 1}: upto (${s.upto}) must be more than ${prev}`);
      else prev = s.upto;
    }
  });
}

/** → { ok, errors: [] }. Every message says what to fix. */
function validateBook(book) {
  const errors = [];
  if (!book || typeof book !== "object") return { ok: false, errors: ["The price book is missing"] };
  if (typeof book.currency !== "string" || !book.currency) errors.push("currency is required (INR)");
  if (!isInt(book.gst_pct) || book.gst_pct > 100) errors.push("gst_pct must be a whole number from 0 to 100");

  const ft = book.free_tier;
  if (ft != null) {
    if (typeof ft !== "object") errors.push("free_tier must be an object");
    else for (const k of ["cabs", "users", "trips"]) if (ft[k] != null && !isInt(ft[k])) errors.push(`free_tier.${k} must be a whole number, 0 or more`);
  }

  if (!Array.isArray(book.workspaces) || !book.workspaces.length) errors.push("Add at least one workspace price");
  const seen = new Set();
  for (const w of book.workspaces || []) {
    const where = `Workspace ${w?.label || w?.key || "?"}`;
    if (!w || !WORKSPACE_KEYS.includes(w.key)) { errors.push(`${where}: unknown workspace key "${w?.key}"`); continue; }
    if (seen.has(w.key)) errors.push(`${where}: listed twice`);
    seen.add(w.key);
    if (!isLabel(w.label)) errors.push(`${where}: label is required (text)`);
    for (const k of ["base_monthly", "included_units"]) if (!isInt(w[k])) errors.push(`${where}: ${k} must be a whole number, 0 or more`);
    if (w.min_monthly != null && !isInt(w.min_monthly)) errors.push(`${where}: min_monthly must be a whole number, 0 or more`);
    validateSlabs(w.slabs, where, errors, isInt(w.included_units) ? w.included_units : 0);
    if (w.extras != null && !Array.isArray(w.extras)) errors.push(`${where}: extras must be a list`);
    for (const x of Array.isArray(w.extras) ? w.extras : []) {
      if (!x || !x.key) { errors.push(`${where}: every extra needs a key`); continue; }
      if (!isLabel(x.label)) errors.push(`${where} extra ${x.key}: label is required (text)`);
      if (!isInt(x.price)) errors.push(`${where} extra ${x.key}: price must be a whole number, 0 or more`);
      if (x.included != null && !isInt(x.included)) errors.push(`${where} extra ${x.key}: included must be a whole number, 0 or more`);
    }
  }

  if (book.bundles != null && !Array.isArray(book.bundles)) errors.push("bundles must be a list");
  const bseen = new Set();
  for (const b of Array.isArray(book.bundles) ? book.bundles : []) {
    const where = `Bundle ${b?.label || b?.key || "?"}`;
    if (!b || !b.key) { errors.push("Every bundle needs a key"); continue; }
    if (bseen.has(b.key)) errors.push(`${where}: listed twice`);
    bseen.add(b.key);
    if (!isLabel(b.label)) errors.push(`${where}: label is required (text)`);
    const ws = Array.isArray(b.workspaces) ? b.workspaces : [];
    if (!ws.length) errors.push(`${where}: choose its workspaces`);
    for (const k of ws) if (!WORKSPACE_KEYS.includes(k)) errors.push(`${where}: unknown workspace "${k}"`);
    const dup = ws.filter((k, i) => ws.indexOf(k) !== i);
    if (dup.length) errors.push(`${where}: ${[...new Set(dup)].join(", ")} is listed twice`);
    for (const k of ["base_monthly", "included_units"]) if (!isInt(b[k])) errors.push(`${where}: ${k} must be a whole number, 0 or more`);
    if (!b.slab_from && b.slabs == null) errors.push(`${where}: choose slab_from (the workspace whose units it counts) or give it its own slabs`);
    if (b.slab_from && !ws.includes(b.slab_from)) errors.push(`${where}: slab_from must be one of its workspaces`);
    if (b.slabs != null) validateSlabs(b.slabs, where, errors, isInt(b.included_units) ? b.included_units : 0);
    if (b.includes != null) {
      if (!isPlainObject(b.includes)) errors.push(`${where}: includes must map each workspace to the units included, e.g. { "finance": 5 }`);
      // only workspaces inside the bundle count; an entry left behind for a
      // workspace taken out of the bundle is ignored here and dropped on save
      else for (const [k, n] of Object.entries(b.includes)) {
        if (ws.includes(k) && !isInt(n)) errors.push(`${where}: includes for ${k} must be a whole number, 0 or more`);
      }
    }
  }

  const t = book.terms || {};
  if (!isInt(t.annual_free_months) || t.annual_free_months > 11) errors.push("terms.annual_free_months must be a whole number from 0 to 11");
  if (!isInt(t.trial_days) || t.trial_days < 1 || t.trial_days > 90) errors.push("terms.trial_days must be from 1 to 90");
  const s = t.setup || {};
  for (const k of ["assisted", "migration", "onsite_from"]) if (!isInt(s[k])) errors.push(`terms.setup.${k} must be a whole number, 0 or more`);
  return { ok: errors.length === 0, errors };
}

// ── maths ───────────────────────────────────────────────────────────────────
/**
 * Graduated price of `units` when the first `included` are free.
 * → { amount, parts: [{from, to, qty, price, amount}], marginal }
 * `marginal` is the per-unit price of the NEXT unit after `units`, the rate a
 * converted tenant pays for growth beyond the quoted count.
 */
function graduated(units, included, slabs) {
  const parts = [];
  let amount = 0, prev = included, marginal = 0;
  for (const s of slabs || []) {
    const cap = s.upto == null ? Infinity : s.upto;
    if (cap <= prev) continue;
    if (units >= cap) { // fully used
      const qty = cap - prev;
      if (qty > 0) { parts.push({ from: prev + 1, to: cap, qty, price: s.price, amount: qty * s.price }); amount += qty * s.price; }
      prev = cap;
      continue;
    }
    // this is the slab `units` stops in (or before)
    marginal = s.price;
    const qty = Math.max(0, units - prev);
    if (qty > 0) { parts.push({ from: prev + 1, to: units, qty, price: s.price, amount: qty * s.price }); amount += qty * s.price; }
    break;
  }
  return { amount, parts, marginal };
}

const intUnits = (v) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };

function partLines(label, unitLabel, parts) {
  return parts.map((p) => ({
    label: `${label} extra ${unitLabel}s`,
    detail: `${p.qty} x ${inr(p.price)} (${unitLabel} ${p.from} to ${p.to})`,
    amount: p.amount,
  }));
}

/** Extras (e.g. Gov Contracts' extra contracts) above what is included. */
function priceExtras(w, item, lines) {
  let sub = 0;
  for (const x of Array.isArray(w.extras) ? w.extras : []) {
    const want = intUnits(item.extras?.[x.key]);
    const extra = Math.max(0, want - (x.included || 0));
    if (extra > 0) {
      lines.push({ label: `${w.label} ${String(x.label || x.key).toLowerCase()}`, detail: `${extra} x ${inr(x.price)}`, amount: extra * x.price });
      sub += extra * x.price;
    }
  }
  return sub;
}

/** Price one workspace on its own. */
function priceWorkspace(w, item, lines) {
  const units = intUnits(item.units);
  let sub = 0;
  if (w.base_monthly > 0 || w.included_units > 0) {
    lines.push({ label: `${w.label} base`, detail: w.included_note || (w.included_units ? `${w.included_units} ${w.unit_label || w.unit}s included` : ""), amount: w.base_monthly });
    sub += w.base_monthly;
  }
  const g = graduated(units, w.included_units, w.slabs);
  for (const l of partLines(w.label, w.unit_label || w.unit, g.parts)) lines.push(l);
  sub += g.amount;
  sub += priceExtras(w, item, lines);
  if (w.min_monthly && sub < w.min_monthly) {
    lines.push({ label: `${w.label} minimum`, detail: `Minimum ${inr(w.min_monthly)} a month`, amount: w.min_monthly - sub });
    sub = w.min_monthly;
  }
  return { subtotal: sub, units, marginal: g.marginal };
}

/**
 * Quote request:
 *   { items: [{ workspace, units, extras?: {contract: 2} }], bundle: null|key,
 *     cycle: "monthly"|"yearly", setup: "none"|"assisted"|"migration" }
 * → { lines, monthly, yearly, cycle, setup_fee, gst, first_invoice, basis }
 *
 * With a bundle: the bundle's base covers its workspaces. Units of its
 * `slab_from` workspace above the bundle's included_units are priced on the
 * bundle's own slabs if it has them, else on that workspace's slabs. Units of
 * any other bundled workspace above `bundle.includes[workspace]` are priced on
 * that workspace's own slabs (no second base fee, no minimum). A bundle with
 * no `includes` (a book saved before it existed), or a workspace missing from
 * it, keeps the old rule: the bundle covers those units. Extras of bundled
 * workspaces above their own `included` are charged. Items for workspaces
 * outside the bundle are priced on their own and added.
 *
 * `basis` is what a conversion copies into the subscription: `units` is the
 * vehicle count the quoted price covers, summed over every cab, car or
 * vehicle item (never less than what that item's price already includes),
 * plus the vehicles a bundle's `includes` covers in workspaces with no item, and
 * `marginal_price` is the next-unit price of the main vehicle workspace
 * (the bundle's slab_from, else Fleet Ops, else the first vehicle item).
 *
 * Throws an Error with .status 400 on a bad request.
 */
function quote(book, req = {}) {
  const bad = (m) => { const e = new Error(m); e.status = 400; throw e; };
  const items = Array.isArray(req.items) ? req.items : [];
  const cycle = req.cycle === "yearly" ? "yearly" : "monthly";
  const setup = ["assisted", "migration"].includes(req.setup) ? req.setup : "none";
  const byKey = Object.fromEntries((book.workspaces || []).map((w) => [w.key, w]));
  const lines = [];
  let monthly = 0;

  const tooMany = (v) => { const n = Number(v); return Number.isFinite(n) && n > MAX_UNITS; };
  if (tooMany(req.units)) bad("Units must be 1,000,000 or fewer");

  let bundle = null;
  if (req.bundle) {
    bundle = (book.bundles || []).find((b) => b.key === req.bundle);
    if (!bundle) bad(`Unknown bundle "${req.bundle}"`);
  }
  if (!bundle && !items.length) bad("Add at least one workspace or choose a bundle");

  const seen = new Set();
  for (const it of items) {
    const w = byKey[it?.workspace];
    if (!w) bad(`Unknown workspace "${it?.workspace}"`);
    if (w.active === false) bad(`${w.label} is not on sale right now. Remove it from the quote, or switch it on in the price book first.`);
    if (seen.has(it.workspace)) bad(`${w.label} is listed twice`);
    seen.add(it.workspace);
    if (tooMany(it.units)) bad("Units must be 1,000,000 or fewer");
    if (it.extras && typeof it.extras === "object") for (const v of Object.values(it.extras)) if (tooMany(v)) bad("Units must be 1,000,000 or fewer");
  }

  // vehicle basis for conversion
  let vehicleUnits = 0, main = null;
  const isVehicle = (u) => VEHICLE_UNITS.includes(u);
  const countVehicles = (unit, covered, marginal, preferred) => {
    if (!isVehicle(unit)) return;
    vehicleUnits += covered;
    if (marginal != null && (!main || preferred)) main = { unit, marginal };
  };

  if (bundle) {
    const bws = Array.isArray(bundle.workspaces) ? bundle.workspaces : [];
    const anchor = byKey[bundle.slab_from] || null;
    const item = items.find((i) => i.workspace === bundle.slab_from) || {};
    const units = intUnits(req.units ?? item.units);
    const unitLabel = anchor?.unit_label || bundle.unit || "unit";
    lines.push({ label: `${bundle.label} bundle`, detail: `${bundle.included_units} ${unitLabel}s included. ${bundle.note || ""}`.trim(), amount: bundle.base_monthly });
    monthly += bundle.base_monthly;
    const g = graduated(units, bundle.included_units, bundle.slabs || anchor?.slabs || []);
    for (const l of partLines(bundle.label, unitLabel, g.parts)) lines.push(l);
    monthly += g.amount;
    countVehicles(anchor?.unit || bundle.unit, Math.max(units, bundle.included_units), g.marginal, true);
    if (anchor) monthly += priceExtras(anchor, item, lines);

    const includes = isPlainObject(bundle.includes) ? bundle.includes : null;
    for (const it of items) {
      if (!bws.includes(it.workspace) || it.workspace === bundle.slab_from) continue;
      const w = byKey[it.workspace];
      const u = intUnits(it.units);
      if (includes && isInt(includes[w.key])) {
        const inc = includes[w.key];
        const gw = graduated(u, inc, w.slabs);
        for (const l of partLines(w.label, w.unit_label || w.unit, gw.parts)) {
          lines.push({ ...l, detail: `${l.detail}, ${inc} included in the bundle` });
        }
        monthly += gw.amount;
        countVehicles(w.unit, Math.max(u, inc), gw.marginal, false);
      } else {
        countVehicles(w.unit, u, null, false); // covered by the bundle, no unit price
      }
      monthly += priceExtras(w, it, lines);
    }
    // Vehicles the bundle price already covers in workspaces the quote has no
    // line for (Enterprise includes 50 rental cars and 50 gov vehicles). The
    // cab meter counts every vehicle of the tenant, so they belong in the
    // basis too, or the customer is billed for vehicles the quote included.
    if (includes) {
      for (const k of bws) {
        if (k === bundle.slab_from || items.some((i) => i.workspace === k)) continue;
        const w = byKey[k];
        if (w && isInt(includes[k])) countVehicles(w.unit, includes[k], null, false);
      }
    }
  }

  for (const it of items) {
    if (bundle && (bundle.workspaces || []).includes(it.workspace)) continue; // priced above
    const w = byKey[it.workspace];
    const r = priceWorkspace(w, it, lines);
    monthly += r.subtotal;
    countVehicles(w.unit, Math.max(r.units, w.included_units), r.marginal, !bundle && w.key === "fleet_ops");
  }

  const free = book.terms?.annual_free_months || 0;
  const yearly = monthly * (12 - free);
  const fees = book.terms?.setup || {};
  let setup_fee = 0;
  if (setup === "assisted") setup_fee = cycle === "yearly" && fees.assisted_free_on_annual ? 0 : (fees.assisted || 0);
  if (setup === "migration") setup_fee = fees.migration || 0;
  if (setup !== "none") {
    lines.push({
      label: setup === "assisted" ? "Assisted setup" : "Data migration",
      detail: setup_fee === 0 ? "Free on annual billing" : "One time",
      amount: setup_fee, one_time: true,
    });
  }
  const recurring = cycle === "yearly" ? yearly : monthly;
  const gstPct = book.gst_pct ?? 18;
  const gst = Math.round(((recurring + setup_fee) * gstPct) / 100);
  return {
    lines, monthly, yearly, cycle, setup, setup_fee, gst, gst_pct: gstPct,
    first_invoice: recurring + setup_fee + gst,
    bundle: bundle ? bundle.key : null,
    basis: { unit: main ? main.unit : null, units: vehicleUnits, marginal_price: main ? main.marginal : 0 },
  };
}

// ── storage ─────────────────────────────────────────────────────────────────
async function load() {
  const { models } = require("../db");
  let row = await models.platform_price_book.findOne({ order: [["id", "ASC"]] });
  if (!row) row = await models.platform_price_book.create({ book: clone(DEFAULT_BOOK), updated_by: "seed", updated_at: new Date() });
  let book = row.book;
  if (typeof book === "string") { try { book = JSON.parse(book); } catch { book = clone(DEFAULT_BOOK); } }
  // In memory only: the stored row is not rewritten here, so a read can never
  // overwrite a save that landed in between. The next save stores it.
  book = upgradeBook(clone(book || {}));
  return { ...book, updated_at: row.updated_at, updated_by: row.updated_by || "" };
}

async function save(book, by) {
  const { models } = require("../db");
  const clean = pickBook(book); // only the whitelisted top-level keys are stored
  let row = await models.platform_price_book.findOne({ order: [["id", "ASC"]] });
  if (row) await row.update({ book: clean, updated_by: by, updated_at: new Date() });
  else row = await models.platform_price_book.create({ book: clean, updated_by: by, updated_at: new Date() });
  return { ...clean, updated_at: row.updated_at, updated_by: by };
}

module.exports = {
  DEFAULT_BOOK, WORKSPACE_KEYS, BOOK_KEYS, MAX_UNITS, VEHICLE_UNITS,
  validateBook, quote, graduated, pickBook, upgradeBook, load, save,
};
