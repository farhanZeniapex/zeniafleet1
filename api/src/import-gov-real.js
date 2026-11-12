"use strict";
/**
 * Replace the seeded government-contract demo with the real operation.
 *
 * Three sources, each authoritative about something different, joined on the
 * GeM contract number:
 *
 *   CURRENT CONTRACT LIST MARCH 2026.xlsx  what is RUNNING: start/end dates,
 *                                          BG amount, monthly billing, terms
 *   Tender_Data.xlsx → Running Vehicle     the OPERATION: vehicle registration,
 *                                          driver, bank details, doc expiries
 *   zoho_invoices (already in the DB)      the MONEY: what was billed and paid
 *
 * A contract present in Zoho but absent from the current list has ended; that
 * difference is how running and past contracts are told apart, which is exactly
 * what the end-date column is for.
 *
 * DOCUMENTS ARE INDEXED, NOT UPLOADED. Every PDF on the drive is catalogued
 * with its type, path and whether it actually exists, and that manifest is
 * stored on the record. Pushing 200-odd files into S3 is a separate, explicit
 * decision: this script will not do it silently.
 *
 * Run:  node src/import-gov-real.js            (dry run, reports, changes nothing)
 *       node src/import-gov-real.js --apply    (writes)
 */
require("./env");
const fs = require("fs");
const path = require("path");
const { sequelize, models } = require("./db");
const { Op } = require("sequelize");

const APPLY = process.argv.includes("--apply");
const TID = 1;
const ROOT = "/Volumes/Drive E - PULPIT MOBILIY/PULPIT_MOBILITY/Tender - Vender -New";
const CURRENT_XLSX = path.join(ROOT, "ALL DOC RUNNING VEHICLE", "CURRENT CONTRACT LIST MARCH 2026.xlsx");
const TENDER_XLSX = path.join(ROOT, "Tender-Vender", "Tender_Data.xlsx");
const DOC_ROOTS = [
  path.join(ROOT, "ALL DOC RUNNING VEHICLE"),
  path.join(ROOT, "Tender-Vender", "ALL DOC RUNNING VEHICLE"),
];
const CONTRACT_PDF_ROOT = path.join(ROOT, "Goverment_Contracts", "Contracts");
const BG_ROOT = path.join(ROOT, "Goverment_Contracts", "BG");

const clean = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
const num = (s) => {
  const n = parseFloat(String(s || "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** "1.7.23" / "30.6.26" → ISO. Day-first, two-digit year, as the desk writes it. */
function parseDate(s) {
  const t = clean(s);
  if (!t) return null;
  let m = t.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})$/);
  if (m) {
    let [, d, mo, y] = m;
    y = Number(y); if (y < 100) y += 2000;
    const dt = new Date(Date.UTC(y, Number(mo) - 1, Number(d)));
    return Number.isNaN(+dt) ? null : dt.toISOString().slice(0, 10);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  return null;
}

// ---------------------------------------------------------------- xlsx ----
// An xlsx is a zip of XML. Reading it directly beats adding a dependency for
// a one-off import, and keeps this script runnable on a bare server.
const { execFileSync } = require("child_process");
function readSheet(file, sheet) {
  const py = path.join(__dirname, "..", "scripts", "xlsx_dump.py");
  const out = execFileSync("python3", [py, file, sheet], { maxBuffer: 64 * 1024 * 1024 }).toString();
  return JSON.parse(out);
}

// ------------------------------------------------------------ documents ---
/** What kind of document a filename is. Order matters: "bank" before "pan". */
const DOC_PATTERNS = [
  // "police verification", "ankit Pv.pdf", "PV_G.pdf": the desk writes it
  // three ways and only one of them says the word.
  [/police|(^|[\s_\-])pv([\s_.\-)]|$)/i, "police_verification"],
  [/driv(ing)?[\s_]*licen|(^|[^a-z])dl([^a-z]|$)/i, "driving_licence"],
  [/rc[\s_]*book|(^|[^a-z])rc([^a-z]|$)/i, "rc_book"],
  [/insur|inssuan/i, "insurance"],
  [/permit/i, "permit"],
  [/\bpuc\b/i, "puc"],
  [/fitness/i, "fitness"],
  [/bank/i, "bank_details"],
  [/aadha|adhar/i, "aadhaar"],
  [/\bpan\b/i, "pan"],
  [/affidavit/i, "affidavit"],
  [/agreement/i, "agreement"],
  [/logbook|log[\s_]book/i, "logbook"],
];
const classify = (name) => {
  for (const [re, kind] of DOC_PATTERNS) if (re.test(name)) return kind;
  return "other";
};

/** folder name → [{kind, file, path, bytes}] across both document roots. */
function indexDocuments() {
  const idx = new Map();
  for (const root of DOC_ROOTS) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const dir = path.join(root, entry.name);
      let files = [];
      try { files = fs.readdirSync(dir); } catch { continue; }
      const docs = files
        .filter((f) => /\.(pdf|jpe?g|png)$/i.test(f))
        .map((f) => {
          let bytes = 0;
          try { bytes = fs.statSync(path.join(dir, f)).size; } catch {}
          return { kind: classify(f), file: f, path: path.join(dir, f), bytes };
        });
      if (!docs.length) continue;
      const key = entry.name.toUpperCase();
      idx.set(key, (idx.get(key) || []).concat(docs));
    }
  }
  return idx;
}

/**
 * Match a vehicle to its document folder by TOKENS, not substrings.
 *
 * The folders are named the way the office thinks: first name plus where the
 * cab runs: "AIYUB_Bhuj", "ANIKET_WEBCOS", "Ankit_Gothangam_Ertiga". The
 * spreadsheet holds full legal names, "AIYUB USMAN KURESHI". A substring test
 * never bridges that; matching on shared name tokens does, and scoring the
 * candidates means the best folder wins rather than the first plausible one.
 *
 * A token must be 4+ characters to count, so "GJ" or "AB" cannot drag in a
 * stranger's licence. Prefix matches are allowed in one direction only:
 * "BHAGIRATH" matches "BHAGIRATHSINH": because Gujarati names are commonly
 * recorded with and without the -bhai / -sinh suffix.
 */
const tokens = (s) =>
  clean(s).toUpperCase().split(/[^A-Z0-9]+/).filter((t) => t.length >= 4);

const tokenHit = (a, b) => a === b || (a.length >= 5 && b.startsWith(a)) || (b.length >= 5 && a.startsWith(b));

function findDocs(idx, { driver, identification, reg, location } = {}) {
  const nameToks = tokens(driver);
  const idToks = tokens(identification);
  const locToks = tokens(location);
  const regKey = clean(reg).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!nameToks.length && !idToks.length && !regKey) return { folder: null, docs: [], score: 0 };

  let best = null;
  for (const [folder, docs] of idx) {
    const ft = tokens(folder);
    const fkey = folder.toUpperCase().replace(/[^A-Z0-9]/g, "");
    let score = 0;
    // The driver's own name is the strongest signal a folder is theirs.
    for (const t of nameToks) if (ft.some((f) => tokenHit(t, f))) score += 3;
    for (const t of idToks) if (ft.some((f) => tokenHit(t, f))) score += 2;
    for (const t of locToks) if (ft.some((f) => tokenHit(t, f))) score += 1;
    if (regKey && regKey.length >= 8 && fkey.includes(regKey)) score += 5;
    if (score > (best?.score || 0)) best = { folder, docs, score };
  }
  // Two weak location hits are not evidence: demand at least one real signal.
  return best && best.score >= 2 ? best : { folder: null, docs: [], score: best?.score || 0 };
}

/** Contract and bank-guarantee PDFs, matched by folder name. */
function findContractPdfs(narration, location) {
  const out = [];
  if (fs.existsSync(CONTRACT_PDF_ROOT)) {
    const dirs = fs.readdirSync(CONTRACT_PDF_ROOT, { withFileTypes: true })
      .filter((d) => d.isDirectory()).map((d) => d.name);
    const want = [narration, location].filter(Boolean).map((x) => clean(x).toUpperCase().replace(/[^A-Z0-9]/g, ""));
    for (const d of dirs) {
      const norm = d.toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!want.some((w) => w.length >= 4 && (norm.includes(w) || w.includes(norm)))) continue;
      const full = path.join(CONTRACT_PDF_ROOT, d);
      for (const f of fs.readdirSync(full)) {
        if (!/\.pdf$/i.test(f)) continue;
        out.push({ kind: /epbg|bg/i.test(f) ? "bank_guarantee" : "gem_contract", file: f, path: path.join(full, f) });
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ run ---
/**
 * The sheet names five body styles; the vehicle master holds three, and those
 * three ARE the fare engine's cards. Adding rows there to match a spreadsheet
 * would silently change what every website quote offers, so instead each is
 * mapped to its nearest priced class and the original wording is kept on the
 * vehicle as `vehicle_class`.
 */
const TYPE_MAP = {
  HATCHBACK: "Hatch Back", SEDAN: "Sedan", "P.SEDAN": "Sedan",
  SUV: "SUV", MUV: "SUV", ERTIGA: "SUV", CAMPER: "SUV",
  BOLERO: "SUV", SCORPIO: "SUV", CRYSTA: "SUV",
};
let TYPE_IDS = {};
const typeIdFor = (label) => {
  const key = clean(label).toUpperCase();
  return TYPE_IDS[TYPE_MAP[key] || "Sedan"] || null;
};

const today = new Date().toISOString().slice(0, 10);
const statusFor = (end) => {
  if (!end) return "Running";
  if (end < today) return "Expired";
  const in90 = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  return end <= in90 ? "Expiring" : "Running";
};

async function main() {
  await sequelize.authenticate();
  console.log(`\nGovernment contracts: real-data import ${APPLY ? "(APPLY)" : "(dry run)"}\n${"=".repeat(64)}`);

  for (const f of [CURRENT_XLSX, TENDER_XLSX]) {
    if (!fs.existsSync(f)) { console.error(`! source not readable: ${f}\n  Is the drive mounted?`); process.exit(1); }
  }

  // ---- sources ----------------------------------------------------------
  const current = readSheet(CURRENT_XLSX, "Table 1").slice(2)
    .map((r) => r.map(clean))
    .filter((r) => r[0])
    .map((r) => ({
      gemc: r[0].replace(/\s/g, ""), narration: r[1], duration: r[2],
      start: parseDate(r[3]), end: parseDate(r[4]), bg: num(r[5]),
      city: r[6], dept: r[7], location: r[8], vehicle_type: r[9],
      vehicles: num(r[10]) || 1, driver1: r[11], driver2: r[12],
      km_terms: r[16], monthly: num(r[17]), bill_with_gst: num(r[18]),
    }));

  const running = readSheet(TENDER_XLSX, "Running Vehicle(July-24)").slice(1)
    .map((r) => r.map(clean)).filter((r) => r[1])
    .map((r) => ({
      gemc: r[1].replace(/\s/g, ""), invoice_name: r[2], identification: r[3],
      vehicle_type: r[4], model: r[5], make: r[6], reg: r[7],
      department: r[8], location: r[9], sub_dept: r[10],
      driver: r[11], phone: r[12], duration: r[13],
      basic: num(r[14]), final: num(r[17]),
      km: num(r[21]), start: parseDate(r[22]), end: parseDate(r[23]),
      bank_name_on_acct: r[30], bank: r[31], account: r[32], ifsc: r[33],
      managed_by: r[34], agreement_pdf: r[35],
      insurance_expiry: parseDate(r[36]), permit_expiry: parseDate(r[37]), fitness_expiry: parseDate(r[38]),
    }));

  const zoho = await sequelize.query(`
    SELECT contract_no, MIN(customer_name) customer_name, MAX(customer_id) customer_id,
           COUNT(*) invoices, SUM(total) billed, SUM(total - IFNULL(balance,0)) received,
           MIN(date) first_invoice, MAX(date) last_invoice
    FROM zoho_invoices WHERE contract_no IS NOT NULL AND contract_no <> ''
    GROUP BY contract_no`, { type: sequelize.QueryTypes.SELECT });
  const zohoBy = new Map(zoho.map((z) => [clean(z.contract_no).replace(/\s/g, ""), z]));

  const docIndex = indexDocuments();
  TYPE_IDS = Object.fromEntries((await models.vehicle_types.findAll()).map((v) => [v.name, v.id]));

  console.log(`sources: ${current.length} running contracts · ${running.length} running vehicles · ` +
              `${zoho.length} contracts in Zoho · ${docIndex.size} document folders`);

  // ---- merge on the GeM number -----------------------------------------
  const byGemc = new Map();
  const add = (gemc) => {
    if (!byGemc.has(gemc)) byGemc.set(gemc, { gemc, deployments: [], docs: [], sources: new Set() });
    return byGemc.get(gemc);
  };
  for (const c of current) {
    const g = add(c.gemc); g.sources.add("current_list");
    Object.assign(g, {
      narration: c.narration, city: c.city || g.city, dept: c.dept || g.dept,
      location: c.location || g.location, vehicle_spec: c.vehicle_type,
      start_date: c.start || g.start_date, bg_amount: c.bg ?? g.bg_amount,
      monthly_rate: c.monthly ?? g.monthly_rate, bill_with_gst: c.bill_with_gst ?? g.bill_with_gst,
      km_included: num(c.km_terms) ?? g.km_included, duration: c.duration,
    });
    // One GeM number can carry several locations: each is its own deployment.
    g.end_date = g.end_date && g.end_date > (c.end || "") ? g.end_date : (c.end || g.end_date);
    g.deployments.push({ location: c.location, end: c.end, vehicles: c.vehicles, drivers: [c.driver1, c.driver2].filter(Boolean) });
  }
  for (const v of running) {
    const g = add(v.gemc); g.sources.add("running_vehicles");
    g.customer_name = g.customer_name || v.invoice_name;
    g.city = g.city || v.location;
    g.dept = g.dept || v.department;
    g.vehicles = (g.vehicles || []).concat([v]);
    g.km_included = g.km_included ?? v.km;
    g.start_date = g.start_date || v.start;
  }
  for (const [gemc, z] of zohoBy) {
    const g = add(gemc); g.sources.add("zoho");
    g.customer_name = g.customer_name || z.customer_name;
    g.customer_id = g.customer_id || z.customer_id;
    g.billed_amount = Number(z.billed) || 0;
    g.received_amount = Number(z.received) || 0;
    g.invoice_count = Number(z.invoices);
    g.first_invoice = z.first_invoice; g.last_invoice = z.last_invoice;
  }

  // documents per contract
  let docsFound = 0, docsMissing = [];
  for (const g of byGemc.values()) {
    const pdfs = findContractPdfs(g.narration, g.location);
    g.docs.push(...pdfs);
    for (const v of g.vehicles || []) {
      const { folder, docs } = findDocs(docIndex, {
        driver: v.driver, identification: v.identification, reg: v.reg, location: v.location,
      });
      if (folder) g.docs.push(...docs.map((d) => ({ ...d, for: v.reg || v.driver, folder })));
      else if (v.identification) docsMissing.push({ gemc: g.gemc, looked_for: v.identification });
      if (v.agreement_pdf) {
        const hit = docs.find((d) => d.file.toLowerCase() === v.agreement_pdf.toLowerCase());
        if (!hit) docsMissing.push({ gemc: g.gemc, referenced: v.agreement_pdf, in_folder: folder || "(no folder matched)" });
      }
    }
    docsFound += g.docs.length;
  }

  const all = [...byGemc.values()];
  const bySource = (s) => all.filter((g) => g.sources.has(s)).length;
  const runningNow = all.filter((g) => g.sources.has("current_list"));
  const endedOnes = all.filter((g) => !g.sources.has("current_list") && g.sources.has("zoho"));

  console.log(`\nmerged: ${all.length} distinct GeM contracts`);
  console.log(`  ${bySource("current_list")} on the current running list`);
  console.log(`  ${bySource("running_vehicles")} with vehicle/driver/bank detail`);
  console.log(`  ${bySource("zoho")} with Zoho invoices`);
  console.log(`  ${endedOnes.length} in Zoho only → ended (no longer on the running list)`);
  console.log(`  ${docsFound} documents indexed, ${docsMissing.length} referenced-but-not-found`);

  console.log(`\nRUNNING (by end date):`);
  for (const g of runningNow.sort((a, b) => (a.end_date || "") .localeCompare(b.end_date || ""))) {
    const z = zohoBy.get(g.gemc);
    console.log(`  ${g.gemc}  ${String(g.narration || "").slice(0, 10).padEnd(11)}` +
      `${String(g.location || "").slice(0, 18).padEnd(19)} end ${g.end_date || "?"}  ${statusFor(g.end_date).padEnd(8)}` +
      `${z ? `₹${Math.round(z.billed / 100000)}L billed / ${z.invoices} inv` : "no Zoho invoices"}`);
  }

  if (!APPLY) {
    console.log(`\nDry run: nothing written. Re-run with --apply to import.`);
    if (docsMissing.length) {
      console.log(`\nReferenced but not found (${docsMissing.length}):`);
      for (const m of docsMissing.slice(0, 15)) console.log(`  ${JSON.stringify(m)}`);
    }
    await sequelize.close();
    return;
  }

  // ---- write ------------------------------------------------------------
  const t = await sequelize.transaction();
  try {
    const seeded = await models.gov_contracts.findAll({ where: { tenant_id: TID }, transaction: t });
    const ids = seeded.map((c) => c.id);
    console.log(`\nremoving ${ids.length} seeded contracts and their dependent rows…`);
    for (const M of ["gov_bills", "gov_bank_guarantees", "gov_logbook_entries", "gov_vehicle_deployments", "gov_driver_enrolments"]) {
      if (models[M]) await models[M].destroy({ where: { contract_id: { [Op.in]: ids.length ? ids : [0] } }, transaction: t });
    }
    await models.gov_contracts.destroy({ where: { tenant_id: TID }, transaction: t });

    let made = 0, drivers = 0, vehicles = 0, vendorsMade = 0;
    for (const g of all) {
      // customer
      let customer = null;
      const cname = clean(g.customer_name);
      if (cname) {
        [customer] = await models.customers.findOrCreate({
          where: { tenant_id: TID, name: cname.slice(0, 190) },
          defaults: {
            tenant_id: TID, name: cname.slice(0, 190), segment: "government",
            entity_type: "government", city: g.city || null, sub_dept: g.dept || null,
            contract_ref: g.gemc, status: 1,
          },
          transaction: t,
        });
      }

      const contract = await models.gov_contracts.create({
        tenant_id: TID, gemc_no: g.gemc, customer_id: customer?.id || null,
        city: (g.city || "").slice(0, 80) || null,
        vehicle_spec: (g.vehicle_spec || "").slice(0, 60) || null,
        km_included: g.km_included || null,
        monthly_rate: g.monthly_rate || 0,
        billing_cycle: g.duration || null,
        start_date: g.start_date || null, end_date: g.end_date || null,
        status: g.sources.has("current_list") ? statusFor(g.end_date) : "Ended",
        billed_amount: g.billed_amount || 0, received_amount: g.received_amount || 0,
        // The manifest: what exists on the drive, where, and of what kind.
        // Indexed only: nothing has been uploaded anywhere.
        docs: {
          indexed_at: new Date().toISOString(),
          uploaded: false,
          items: g.docs.map((d) => ({ kind: d.kind, file: d.file, path: d.path, for: d.for || null })),
        },
      }, { transaction: t });
      made++;

      for (const v of g.vehicles || []) {
        // the owner-operator, with the bank details the payout actually uses
        let vendor = null;
        if (v.bank_name_on_acct || v.account) {
          [vendor] = await models.vendors.findOrCreate({
            where: { tenant_id: TID, name: clean(v.bank_name_on_acct || v.driver).slice(0, 190) },
            defaults: {
              tenant_id: TID, name: clean(v.bank_name_on_acct || v.driver).slice(0, 190),
              vendor_type: "owner_operator", city: v.location || null, state: "Gujarat",
              phone: (v.phone || "").slice(0, 20) || null,
              bank_name: (v.bank || "").slice(0, 120) || null,
              bank_account: (v.account || "").slice(0, 40) || null,
              bank_ifsc: (v.ifsc || "").slice(0, 20) || null,
              vendor_status: "active", status: 1,
            },
            transaction: t,
          });
          if (vendor) vendorsMade++;
        }

        let vehicle = null;
        if (v.reg) {
          [vehicle] = await models.fleet_vehicles.findOrCreate({
            where: { tenant_id: TID, registration_number: v.reg.slice(0, 40) },
            defaults: {
              tenant_id: TID, registration_number: v.reg.slice(0, 40),
              brand_model: clean(`${v.make} ${v.model}`).slice(0, 80) || null,
              vehicle_type_id: typeIdFor(v.vehicle_type),
              // the operator's own word for it, kept verbatim beside the priced class
              vehicle_class: (v.vehicle_type || "").slice(0, 40) || null,
              home_city: (v.location || "").slice(0, 60) || null,
              ownership: "vendor", vendor: vendor?.name || null, vendor_id: vendor?.id || null,
              insurance_expiry: v.insurance_expiry, permit_expiry: v.permit_expiry,
              fitness_expiry: v.fitness_expiry,
              availability: "deployed", veh_status: "active", status: 1,
            },
            transaction: t,
          });
          vehicles++;
          await models.gov_vehicle_deployments.create({
            tenant_id: TID, vehicle_id: vehicle.id, contract_id: contract.id,
            km_limit: v.km || null, deployed_from: v.start || g.start_date || null,
            deployed_to: v.end || g.end_date || null,
          }, { transaction: t });
        }

        if (v.driver) {
          const [driver] = await models.drivers.findOrCreate({
            where: { tenant_id: TID, name: clean(v.driver).slice(0, 120) },
            defaults: {
              tenant_id: TID, name: clean(v.driver).slice(0, 120),
              // NOT NULL in the schema. A driver we hold no number for is
              // recorded as blank, which the console can show as "no mobile on
              // file": inventing one would be worse than admitting the gap.
              phone_number: (v.phone || "").slice(0, 20),
              home_city: (v.location || "").slice(0, 60) || null, home_state: "Gujarat",
              vehicle_label: v.reg || null, vendor: vendor?.name || null, vendor_id: vendor?.id || null,
              assigned_vehicle_id: vehicle?.id || null,
              driver_status: "active", availability: "deployed", status: 1,
            },
            transaction: t,
          });
          drivers++;
          const dd = (g.docs || []).filter((d) => d.for === (v.reg || v.driver));
          await models.gov_driver_enrolments.create({
            tenant_id: TID, driver_id: driver.id, contract_id: contract.id,
            vendor_id: vendor?.id || null,
            // These are yes/no flags: "do we hold this document for this driver".
            // Set from what is actually on the drive, never from what the
            // spreadsheet claims should be there.
            doc_agreement: dd.some((d) => d.kind === "agreement") ? 1 : 0,
            doc_police_verification: dd.some((d) => d.kind === "police_verification") ? 1 : 0,
            doc_affidavit: dd.some((d) => d.kind === "affidavit") ? 1 : 0,
            enrolled_on: v.start || g.start_date || null,
          }, { transaction: t });
        }
      }
    }

    await t.commit();
    console.log(`\nimported: ${made} contracts · ${vehicles} vehicles · ${drivers} driver enrolments · ${vendorsMade} vendors`);
    console.log(`documents indexed on the contracts: ${docsFound} (uploaded: none, that is a separate step)`);
    if (docsMissing.length) console.log(`referenced but not found: ${docsMissing.length}`);
  } catch (err) {
    await t.rollback();
    console.error("\nimport failed, rolled back:", err.message);
    process.exitCode = 1;
  }
  await sequelize.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
