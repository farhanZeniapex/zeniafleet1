"use strict";
/**
 * QA-2026-11b: duplicate detection for the Government Contracts workspace.
 *
 * One library, two callers:
 *   src/audit/gov-duplicates.js            READ-ONLY report (safe on production)
 *   src/repair/qa-2026-11-gov-dedupe.js    merges only the exact-safe duplicates
 *
 * Nothing in this file writes. Every check is one SQL statement (GROUP BY or a
 * keyed self-join), so it stays fast on masters with 10,000+ vendors, vehicles
 * and drivers: no per-row loops against the database. The few name checks that
 * need abbreviation rules (Dy. / Deputy, Dept / Department ...) read the short
 * list of government departments once and compare in memory.
 *
 * The caller hands in `run(sql)`, which returns the rows of a SELECT. The audit
 * gives a read-only connection; the repair gives its transaction.
 *
 * Tables and columns are looked up in information_schema first, so the audit
 * also runs on a database that is behind on migrations: a check whose table or
 * column is missing is listed as skipped, it does not fail the run.
 */

// ---------- normalisers: the same rule in SQL and in JS ----------
// Portable SQL (nested REPLACE, no REGEXP_REPLACE) so it runs on MySQL 5.7, 8.x
// and MariaDB alike. Characters are given by code so no quoting can go wrong.
const STRIP_CODES = [32, 46, 44, 45, 95, 47, 92, 40, 41, 38, 39, 34, 58, 59, 43, 42, 35, 9, 10, 13];
const sqlAlnum = (col) => `UPPER(${STRIP_CODES.reduce((acc, c) => `REPLACE(${acc}, CHAR(${c}), '')`, `IFNULL(${col}, '')`)})`;
const sqlDigits = (col) => [32, 45, 43, 40, 41, 46, 47].reduce((acc, c) => `REPLACE(${acc}, CHAR(${c}), '')`, `IFNULL(${col}, '')`);
/** last 10 digits of a phone, '' when it is not a 10-digit number */
const sqlPhone10 = (col) => `(CASE WHEN CHAR_LENGTH(${sqlDigits(col)}) >= 10 THEN RIGHT(${sqlDigits(col)}, 10) ELSE '' END)`;

const alnum = (s) => String(s == null ? "" : s).toUpperCase().replace(/[^A-Z0-9]/g, "");
const phone10 = (s) => { const d = String(s == null ? "" : s).replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };

// department names: the abbreviations a government office is written with
const ABBREV = {
  DY: "DEPUTY", DEPT: "DEPARTMENT", DEPTT: "DEPARTMENT", GOVT: "GOVERNMENT", GOV: "GOVERNMENT",
  LTD: "LIMITED", SR: "SENIOR", JR: "JUNIOR", CORP: "CORPORATION", CORPN: "CORPORATION", CO: "COMPANY",
  RLY: "RAILWAY", RAILWAYS: "RAILWAY", WESTERN: "WEST", EASTERN: "EAST", NORTHERN: "NORTH", SOUTHERN: "SOUTH",
  ENGR: "ENGINEER", ENGG: "ENGINEERING", EXE: "EXECUTIVE", EXEC: "EXECUTIVE", DIV: "DIVISION", DIVN: "DIVISION",
  DIST: "DISTRICT", DISTT: "DISTRICT", MIN: "MINISTRY", ADMN: "ADMINISTRATION", AND: "", THE: "", OF: "",
  MS: "", MESSRS: "", OFFICE: "", OO: "", PVT: "PRIVATE", ASST: "ASSISTANT", ASSTT: "ASSISTANT", SUPDT: "SUPERINTENDENT",
};
/** "Office of the Dy. Collector" and "Deputy Collector" read the same after this */
function canonName(s) {
  return String(s == null ? "" : s).toUpperCase()
    .replace(/\bO\s*\/\s*O\b/g, " ").replace(/\bM\s*\/\s*S\b/g, " ").replace(/&/g, " ")
    .split(/[^A-Z0-9]+/).filter(Boolean).map((w) => (w in ABBREV ? ABBREV[w] : w)).join("");
}
/** one edit apart (a dropped, added or changed character) */
function oneEditApart(a, b) {
  if (a === b) return false;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1);
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

const LIVE_STATUSES = "'Running','Expiring','Pending Approval'";

/**
 * @param run      async (sql) => rows   (SELECT only)
 * @param tenantId integer or null (null = every tenant)
 */
function makeLib({ run, tenantId = null }) {
  if (tenantId != null && !Number.isInteger(tenantId)) throw new Error("tenantId must be a whole number");
  const T = (alias) => (tenantId == null ? "" : ` AND ${alias}.tenant_id = ${tenantId}`);
  let schema = null; // Map table -> Set(columns)

  async function init() {
    await run("SET SESSION group_concat_max_len = 16384");
    const cols = await run("SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()");
    schema = new Map();
    for (const r of cols) { if (!schema.has(r.t)) schema.set(r.t, new Set()); schema.get(r.t).add(r.c); }
    return schema;
  }
  const has = (table, ...cols) => schema.has(table) && cols.every((c) => schema.get(table).has(c));
  const missing = (needs) => Object.entries(needs).filter(([t, cols]) => !has(t, ...cols)).map(([t, cols]) => (schema.has(t) ? `${t}.${cols.filter((c) => !schema.get(t).has(c)).join("/")}` : t));

  /** duplicate groups of one table on a normalised key: all the work is one GROUP BY */
  const groups = (table, keyExpr, { where = "1=1", label = "t.id", minLen = 1 } = {}) => run(
    `SELECT x.tenant_id, x.k, COUNT(*) AS n, GROUP_CONCAT(x.id ORDER BY x.id) AS ids,
            GROUP_CONCAT(x.lbl ORDER BY x.id SEPARATOR ' | ') AS labels
       FROM (SELECT t.tenant_id, t.id, ${keyExpr} AS k, LEFT(${label}, 70) AS lbl FROM \`${table}\` t WHERE ${where}${T("t")}) x
      WHERE x.k IS NOT NULL AND CHAR_LENGTH(x.k) >= ${minLen}
      GROUP BY x.tenant_id, x.k HAVING COUNT(*) > 1
      ORDER BY n DESC, x.k`);
  const asGroup = (r, extra = "") => ({ tenant_id: Number(r.tenant_id), n: Number(r.n), ids: String(r.ids || "").split(",").map(Number), text: `ids ${String(r.ids).replace(/,/g, ", ")}: ${r.labels}${extra}` });
  const asPair = (r, text) => ({ tenant_id: Number(r.tenant_id), n: 2, ids: [Number(r.a_id), Number(r.b_id)], text });

  const PAYOUT_KEY = `CONCAT(IFNULL(t.invoice_id, 0), '#', IFNULL(t.cycle_id, 0), '#', ${sqlAlnum("t.party_name")}, '#', IFNULL(t.vendor_id, 0), '#', IFNULL(t.driver_id, 0), '#', t.amount, '#', IFNULL(t.paid_on, ''))`;
  const PAYOUT_LABEL = "CONCAT('contract ', t.contract_id, ' ', IFNULL(t.party_name, 'no name'), ' ', t.amount, ' on ', IFNULL(t.paid_on, 'no date'), IF(t.utr IS NULL OR t.utr = '', '', CONCAT(' UTR ', t.utr)))";

  // ---------------------------------------------------------------------------
  // The checks. action: "auto" = the dedupe script merges the exact-safe ones,
  // "person" = report only, somebody decides, "info" = context, not a defect.
  // ---------------------------------------------------------------------------
  const CHECKS = [
    // ---- contracts ----
    { key: "contracts_same_gemc", title: "Contracts with the same GEMC / work-order number", action: "person", needs: { gov_contracts: ["gemc_no"] },
      fn: async () => (await groups("gov_contracts", sqlAlnum("t.gemc_no"), { label: "CONCAT_WS(' ', t.gemc_no, CONCAT('[', t.status, ']'))", minLen: 3 })).map((r) => asGroup(r)) },
    { key: "contracts_near_gemc", title: "Contracts whose GEMC numbers differ by one character (possible typo of the same contract)", action: "person", needs: { gov_contracts: ["gemc_no"] },
      fn: async () => {
        const rows = await run(`SELECT t.id, t.tenant_id, t.gemc_no, t.status FROM gov_contracts t WHERE 1=1${T("t")} ORDER BY t.tenant_id, t.id`);
        const out = [];
        const byTenant = new Map();
        for (const r of rows) { if (!byTenant.has(r.tenant_id)) byTenant.set(r.tenant_id, []); byTenant.get(r.tenant_id).push({ ...r, k: alnum(r.gemc_no) }); }
        for (const [tid, list] of byTenant) {
          const long = list.filter((x) => x.k.length >= 10);
          if (long.length > 4000) { out.push({ tenant_id: Number(tid), n: 0, ids: [], text: `skipped: ${long.length} contracts is too many to compare pair by pair` }); continue; }
          for (let i = 0; i < long.length; i++) for (let j = i + 1; j < long.length; j++) {
            if (oneEditApart(long[i].k, long[j].k)) out.push({ tenant_id: Number(tid), n: 2, ids: [long[i].id, long[j].id], text: `ids ${long[i].id}, ${long[j].id}: ${long[i].gemc_no} [${long[i].status}] | ${long[j].gemc_no} [${long[j].status}]` });
          }
        }
        return out;
      } },
    { key: "contracts_same_name", title: "Contracts with the same name", action: "person", needs: { gov_contracts: ["name"] },
      fn: async () => (await groups("gov_contracts", sqlAlnum("t.name"), { label: "CONCAT_WS(' ', t.name, CONCAT('(', t.gemc_no, ')'))", minLen: 3 })).map((r) => asGroup(r)) },

    // ---- departments (customers with segment government) ----
    { key: "departments_same_name", title: "Departments with the same name (ignoring case, dots and spaces)", action: "auto", needs: { customers: ["name", "segment"] },
      fn: async () => (await deptGroups()).same },
    { key: "departments_near_name", title: "Departments with nearly the same name (abbreviations such as Dy. / Deputy, Ltd / Limited, or one name starting with the other)", action: "person", needs: { customers: ["name", "segment"] },
      fn: async () => (await deptGroups()).near },
    { key: "departments_other_segment", title: "Department that also exists as a corporate or retail customer under the same name", action: "person", needs: { customers: ["name", "segment"] },
      fn: async () => (await deptGroups()).cross },
    { key: "departments_shared_gstin", title: "Departments sharing one GSTIN (normal for units of one organisation, shown for context)", action: "info", needs: { customers: ["gstin", "segment"] },
      fn: async () => (await groups("customers", sqlAlnum("t.gstin"), { where: "t.segment = 'government'", label: "t.name", minLen: 15 })).map((r) => asGroup(r)) },

    // ---- vendors ----
    { key: "vendors_same_name", title: "Vendors with the same name", action: "auto", needs: { vendors: ["name"] },
      fn: async () => (await groups("vendors", sqlAlnum("t.name"), { label: "CONCAT_WS(' / ', t.name, NULLIF(t.phone,''), NULLIF(t.city,''))", minLen: 3 })).map((r) => asGroup(r)) },
    { key: "vendors_same_phone", title: "Vendors with the same phone number", action: "person", needs: { vendors: ["phone"] },
      fn: async () => (await groups("vendors", sqlPhone10("t.phone"), { label: "t.name", minLen: 10 })).map((r) => asGroup(r, ` (phone ${r.k})`)) },
    { key: "vendors_same_pan", title: "Vendors with the same PAN", action: "person", needs: { vendors: ["pan"] },
      fn: async () => (await groups("vendors", sqlAlnum("t.pan"), { label: "t.name", minLen: 10 })).map((r) => asGroup(r, ` (PAN ${r.k})`)) },
    { key: "vendors_same_gstin", title: "Vendors with the same GSTIN", action: "person", needs: { vendors: ["gstin"] },
      fn: async () => (await groups("vendors", sqlAlnum("t.gstin"), { label: "t.name", minLen: 15 })).map((r) => asGroup(r, ` (GSTIN ${r.k})`)) },
    { key: "vendors_same_bank_account", title: "Vendors with the same bank account number", action: "person", needs: { vendors: ["bank_account"] },
      fn: async () => (await groups("vendors", sqlAlnum("t.bank_account"), { label: "t.name", minLen: 6 })).map((r) => asGroup(r, ` (account ending ${String(r.k).slice(-4)})`)) },

    // ---- drivers ----
    { key: "drivers_same_phone", title: "Drivers with the same phone number", action: "auto", needs: { drivers: ["phone_number"] },
      fn: async () => (await groups("drivers", sqlPhone10("t.phone_number"), { label: "t.name", minLen: 10 })).map((r) => asGroup(r, ` (phone ${r.k})`)) },
    { key: "drivers_same_licence", title: "Drivers with the same licence number", action: "person", needs: { drivers: ["licence_number"] },
      fn: async () => (await groups("drivers", sqlAlnum("t.licence_number"), { label: "t.name", minLen: 5 })).map((r) => asGroup(r, ` (licence ${r.k})`)) },
    { key: "drivers_same_name_vendor", title: "Drivers with the same name under the same vendor", action: "person", needs: { drivers: ["name", "vendor_id"] },
      fn: async () => (await groups("drivers", `CONCAT(${sqlAlnum("t.name")}, '#', IFNULL(t.vendor_id, 0))`, { where: `CHAR_LENGTH(${sqlAlnum("t.name")}) >= 3`, label: "CONCAT_WS(' / ', t.name, NULLIF(t.phone_number,''))", minLen: 5 })).map((r) => asGroup(r)) },

    // ---- vehicles ----
    { key: "vehicles_same_registration", title: "Vehicles with the same registration (ignoring spaces and dashes)", action: "auto", needs: { fleet_vehicles: ["registration_number"] },
      fn: async () => (await groups("fleet_vehicles", sqlAlnum("t.registration_number"), { label: "t.registration_number", minLen: 4 })).map((r) => asGroup(r)) },

    // ---- vendor links on a contract ----
    { key: "stints_exact_duplicate", title: "The same vendor stint entered twice on a contract (same vendor, cab and start date)", action: "auto", needs: { gov_contract_vendors: ["contract_id", "name", "vehicle_no", "from_date"] },
      fn: async () => (await groups("gov_contract_vendors", `CONCAT(t.contract_id, '#', ${sqlAlnum("t.name")}, '#', ${sqlAlnum("t.vehicle_no")}, '#', t.from_date)`, { label: "CONCAT('contract ', t.contract_id, ' ', t.name, ' ', IFNULL(t.vehicle_no,''), ' from ', t.from_date)" })).map((r) => asGroup(r)) },
    { key: "stints_overlapping", title: "The same vendor with two overlapping stints on one contract", action: "person", needs: { gov_contract_vendors: ["contract_id", "name", "from_date", "to_date"] },
      fn: async () => (await run(
        `SELECT a.tenant_id, a.id AS a_id, b.id AS b_id, a.contract_id, a.name, a.vehicle_no AS va, b.vehicle_no AS vb, a.from_date AS af, a.to_date AS at_, b.from_date AS bf, b.to_date AS bt
           FROM gov_contract_vendors a JOIN gov_contract_vendors b
             ON b.tenant_id = a.tenant_id AND b.contract_id = a.contract_id AND b.id > a.id
            AND ((a.vendor_id IS NOT NULL AND a.vendor_id = b.vendor_id) OR ${sqlAlnum("a.name")} = ${sqlAlnum("b.name")})
            AND a.from_date <= IFNULL(b.to_date, '9999-12-31') AND b.from_date <= IFNULL(a.to_date, '9999-12-31')
            AND NOT (a.from_date = b.from_date AND ${sqlAlnum("a.vehicle_no")} = ${sqlAlnum("b.vehicle_no")})
          WHERE 1=1${T("a")} ORDER BY a.contract_id, a.id`)).map((r) => asPair(r, `stints ${r.a_id}, ${r.b_id} on contract ${r.contract_id}: ${r.name} ${r.va || ""} ${r.af} to ${r.at_ || "open"} | ${r.vb || ""} ${r.bf} to ${r.bt || "open"}`)) },
    { key: "contract_vendor_also_stint", title: "Contract names a vendor in its header and again as a stint (by design: header = current vendor, stints = history; no money is counted twice)", action: "info", needs: { gov_contract_vendors: ["contract_id", "vendor_id"], gov_contracts: ["vendor_id"] },
      fn: async () => (await run(
        `SELECT c.tenant_id, c.id, c.gemc_no, c.vendor_id, COUNT(*) AS n, GROUP_CONCAT(s.id ORDER BY s.id) AS ids
           FROM gov_contracts c JOIN gov_contract_vendors s ON s.tenant_id = c.tenant_id AND s.contract_id = c.id AND s.vendor_id = c.vendor_id
          WHERE c.vendor_id IS NOT NULL${T("c")} GROUP BY c.tenant_id, c.id, c.gemc_no, c.vendor_id`)).map((r) => ({ tenant_id: Number(r.tenant_id), n: Number(r.n) + 1, ids: [Number(r.id)], text: `contract ${r.id} (${r.gemc_no}): vendor ${r.vendor_id} in the header and in stint(s) ${r.ids}` })) },

    // ---- deployments ----
    { key: "deployments_same_contract", title: "The same vehicle deployed twice on one contract", action: "person", needs: { gov_vehicle_deployments: ["vehicle_id", "contract_id"] },
      fn: async () => (await groups("gov_vehicle_deployments", "CONCAT(t.contract_id, '#', t.vehicle_id)", { where: "t.contract_id IS NOT NULL", label: "CONCAT('contract ', t.contract_id, ' vehicle ', t.vehicle_id)" })).map((r) => asGroup(r)) },
    { key: "deployments_overlap_live", title: "The same vehicle deployed on two live contracts with overlapping dates", action: "person", needs: { gov_vehicle_deployments: ["vehicle_id", "contract_id", "deployed_from", "deployed_to"], gov_contracts: ["status"], fleet_vehicles: ["registration_number"] },
      fn: async () => (await run(
        `SELECT a.tenant_id, a.id AS a_id, b.id AS b_id, v.registration_number AS reg, ca.gemc_no AS ga, cb.gemc_no AS gb,
                a.deployed_from AS af, a.deployed_to AS at_, b.deployed_from AS bf, b.deployed_to AS bt
           FROM gov_vehicle_deployments a
           JOIN gov_vehicle_deployments b ON b.tenant_id = a.tenant_id AND b.vehicle_id = a.vehicle_id AND b.id > a.id AND b.contract_id <> a.contract_id
           JOIN gov_contracts ca ON ca.id = a.contract_id AND ca.status IN (${LIVE_STATUSES})
           JOIN gov_contracts cb ON cb.id = b.contract_id AND cb.status IN (${LIVE_STATUSES})
           LEFT JOIN fleet_vehicles v ON v.id = a.vehicle_id
          WHERE IFNULL(a.deployed_from, '1900-01-01') <= IFNULL(b.deployed_to, '9999-12-31')
            AND IFNULL(b.deployed_from, '1900-01-01') <= IFNULL(a.deployed_to, '9999-12-31')${T("a")}
          ORDER BY a.vehicle_id, a.id`)).map((r) => asPair(r, `deployments ${r.a_id}, ${r.b_id}: ${r.reg || "vehicle ?"} on ${r.ga} (${r.af || "no start"} to ${r.at_ || "open"}) and ${r.gb} (${r.bf || "no start"} to ${r.bt || "open"})`)) },

    // ---- driver enrolments ----
    { key: "enrolments_same_contract", title: "The same driver enrolled twice on one contract", action: "person", needs: { gov_driver_enrolments: ["driver_id", "contract_id"] },
      fn: async () => (await groups("gov_driver_enrolments", "CONCAT(t.contract_id, '#', t.driver_id)", { where: "t.contract_id IS NOT NULL", label: "CONCAT('contract ', t.contract_id, ' driver ', t.driver_id)" })).map((r) => asGroup(r)) },
    { key: "enrolments_two_live_contracts", title: "The same driver enrolled on two live contracts at once", action: "person", needs: { gov_driver_enrolments: ["driver_id", "contract_id"], gov_contracts: ["status"], drivers: ["name"] },
      fn: async () => (await run(
        `SELECT e.tenant_id, e.driver_id, d.name, COUNT(DISTINCT e.contract_id) AS n, GROUP_CONCAT(DISTINCT e.id ORDER BY e.id) AS ids, GROUP_CONCAT(DISTINCT c.gemc_no ORDER BY c.id SEPARATOR ' | ') AS labels
           FROM gov_driver_enrolments e JOIN gov_contracts c ON c.id = e.contract_id AND c.status IN (${LIVE_STATUSES})
           LEFT JOIN drivers d ON d.id = e.driver_id
          WHERE 1=1${T("e")} GROUP BY e.tenant_id, e.driver_id, d.name HAVING COUNT(DISTINCT e.contract_id) > 1`)).map((r) => ({ tenant_id: Number(r.tenant_id), n: Number(r.n), ids: String(r.ids).split(",").map(Number), text: `driver ${r.driver_id} ${r.name || ""}: enrolments ${String(r.ids).replace(/,/g, ", ")} on ${r.labels}` })) },

    // ---- cycles ----
    { key: "cycles_same_label", title: "Billing cycles with the same month on one contract", action: "auto", needs: { gov_cycles: ["contract_id", "month_label"] },
      fn: async () => (await groups("gov_cycles", "CONCAT(t.contract_id, '#', t.month_label)", { where: "t.month_label IS NOT NULL AND t.month_label <> ''", label: "CONCAT('contract ', t.contract_id, ' ', t.month_label)" })).map((r) => asGroup(r)) },
    { key: "cycles_overlapping", title: "Billing cycles on one contract whose date windows overlap (different month labels)", action: "person", needs: { gov_cycles: ["contract_id", "period_from", "period_to", "month_label"] },
      fn: async () => (await run(
        `SELECT a.tenant_id, a.id AS a_id, b.id AS b_id, a.contract_id, a.month_label AS la, b.month_label AS lb, a.period_from AS af, a.period_to AS at_, b.period_from AS bf, b.period_to AS bt
           FROM gov_cycles a JOIN gov_cycles b ON b.tenant_id = a.tenant_id AND b.contract_id = a.contract_id AND b.id > a.id
            AND a.period_from <= b.period_to AND b.period_from <= a.period_to AND IFNULL(a.month_label, '') <> IFNULL(b.month_label, '')
          WHERE a.period_from IS NOT NULL AND a.period_to IS NOT NULL${T("a")} ORDER BY a.contract_id, a.period_from`)).map((r) => asPair(r, `cycles ${r.a_id}, ${r.b_id} on contract ${r.contract_id}: ${r.la || "no label"} (${r.af} to ${r.at_}) | ${r.lb || "no label"} (${r.bf} to ${r.bt})`)) },

    // ---- invoices ----
    { key: "invoices_same_number_contract", title: "Invoices with the same invoice number on one contract", action: "person", needs: { gov_invoices: ["contract_id", "invoice_no", "status"] },
      fn: async () => (await groups("gov_invoices", `CONCAT(t.contract_id, '#', ${sqlAlnum("t.invoice_no")})`, { where: `t.invoice_no IS NOT NULL AND ${sqlAlnum("t.invoice_no")} <> '' AND IFNULL(t.status,'') <> 'cancelled'`, label: "CONCAT(t.invoice_no, ' ', IFNULL(t.invoice_date,''), ' gross ', t.gross, ' [', IFNULL(t.source,''), ']')" })).map((r) => asGroup(r)) },
    { key: "invoices_same_number_other_contract", title: "The same invoice number used on two different contracts", action: "person", needs: { gov_invoices: ["contract_id", "invoice_no", "status"] },
      fn: async () => (await run(
        `SELECT x.tenant_id, x.k, COUNT(*) AS n, GROUP_CONCAT(x.id ORDER BY x.id) AS ids, GROUP_CONCAT(x.lbl ORDER BY x.id SEPARATOR ' | ') AS labels
           FROM (SELECT t.tenant_id, t.id, t.contract_id, ${sqlAlnum("t.invoice_no")} AS k, CONCAT(t.invoice_no, ' on contract ', t.contract_id, ' gross ', t.gross) AS lbl
                   FROM gov_invoices t WHERE t.invoice_no IS NOT NULL AND IFNULL(t.status,'') <> 'cancelled'${T("t")}) x
          WHERE x.k <> '' GROUP BY x.tenant_id, x.k HAVING COUNT(DISTINCT x.contract_id) > 1 ORDER BY n DESC`)).map((r) => asGroup(r)) },
    { key: "invoices_same_cycle_gross_date", title: "Invoices that look entered twice (same cycle, same gross, same date, and no different invoice numbers to tell them apart)", action: "person", needs: { gov_invoices: ["cycle_id", "gross", "invoice_date", "status", "invoice_no"] },
      fn: async () => (await run(
        `SELECT x.tenant_id, COUNT(*) AS n, GROUP_CONCAT(x.id ORDER BY x.id) AS ids, GROUP_CONCAT(x.lbl ORDER BY x.id SEPARATOR ' | ') AS labels
           FROM (SELECT t.tenant_id, t.id, t.cycle_id, t.gross, t.invoice_date, NULLIF(${sqlAlnum("t.invoice_no")}, '') AS k,
                        LEFT(CONCAT('contract ', t.contract_id, ' ', IFNULL(t.invoice_no, 'no number'), ' ', IFNULL(t.invoice_date, 'no date'), ' gross ', t.gross, ' received ', IFNULL(t.received, 0), ' [', IFNULL(t.source,''), ']'), 90) AS lbl
                   FROM gov_invoices t WHERE IFNULL(t.status,'') <> 'cancelled' AND t.gross IS NOT NULL${T("t")}) x
          GROUP BY x.tenant_id, x.cycle_id, x.gross, x.invoice_date
         HAVING COUNT(*) > 1 AND COUNT(*) > COUNT(DISTINCT x.k) ORDER BY n DESC`)).map((r) => asGroup(r)) },
    { key: "invoices_document_twice", title: "One invoice document booked on two money lines", action: "person", needs: { gov_invoices: ["document_id"] },
      fn: async () => (await groups("gov_invoices", "CONCAT('doc', t.document_id)", { where: "t.document_id IS NOT NULL", label: "CONCAT(IFNULL(t.invoice_no,'no number'), ' gross ', t.gross)" })).map((r) => asGroup(r)) },

    // ---- payouts ----
    { key: "payouts_typed_twice", title: "Payouts typed in twice by hand (same invoice, party, amount and date)", action: "person", needs: { gov_payouts: ["invoice_id", "cycle_id", "party_name", "amount", "paid_on", "source"] },
      fn: async () => (await groups("gov_payouts", PAYOUT_KEY, { where: "t.amount IS NOT NULL AND IFNULL(t.source, '') <> 'migrated'", label: PAYOUT_LABEL })).map((r) => asGroup(r)) },
    { key: "payouts_same_utr_amount", title: "Payouts with the same UTR / bank reference and the same amount (one bank transfer recorded twice)", action: "person", needs: { gov_payouts: ["utr", "amount"] },
      fn: async () => (await groups("gov_payouts", `CONCAT(${sqlAlnum("t.utr")}, '#', t.amount)`, { where: `t.utr IS NOT NULL AND CHAR_LENGTH(${sqlAlnum("t.utr")}) >= 4`, label: PAYOUT_LABEL })).map((r) => asGroup(r)) },
    { key: "payouts_same_utr", title: "Payouts sharing one UTR / bank reference with different amounts (one transfer split over lines, or a retyped reference)", action: "info", needs: { gov_payouts: ["utr", "amount"] },
      fn: async () => (await run(
        `SELECT x.tenant_id, x.k, COUNT(*) AS n, GROUP_CONCAT(x.id ORDER BY x.id) AS ids, GROUP_CONCAT(x.lbl ORDER BY x.id SEPARATOR ' | ') AS labels
           FROM (SELECT t.tenant_id, t.id, t.amount, ${sqlAlnum("t.utr")} AS k, LEFT(${PAYOUT_LABEL}, 90) AS lbl FROM gov_payouts t WHERE t.utr IS NOT NULL AND t.utr <> ''${T("t")}) x
          WHERE CHAR_LENGTH(x.k) >= 4 GROUP BY x.tenant_id, x.k HAVING COUNT(*) > 1 AND COUNT(DISTINCT x.amount) > 1 ORDER BY n DESC`)).map((r) => asGroup(r, ` (UTR ${r.k})`)) },
    { key: "payouts_identical_sheet_lines", title: "Payouts carried over from the old sheet that are identical (same cycle, party and amount; the date was filled in from the sheet month, so it proves nothing)", action: "person", needs: { gov_payouts: ["invoice_id", "cycle_id", "party_name", "amount", "paid_on", "source"] },
      fn: async () => (await groups("gov_payouts", PAYOUT_KEY, { where: "t.amount IS NOT NULL AND t.source = 'migrated'", label: PAYOUT_LABEL })).map((r) => asGroup(r)) },

    // ---- bills ----
    { key: "bills_same_number", title: "Bills with the same bill number", action: "person", needs: { gov_bills: ["bill_no"] },
      fn: async () => (await groups("gov_bills", sqlAlnum("t.bill_no"), { label: "CONCAT(t.bill_no, ' contract ', IFNULL(t.contract_id, 0), ' ', t.amount, ' [', t.status, ']')", minLen: 1 })).map((r) => asGroup(r)) },
    { key: "bills_same_contract_period", title: "Two bills for the same contract and period", action: "person", needs: { gov_bills: ["contract_id", "period_from", "period_to"] },
      fn: async () => (await groups("gov_bills", "CONCAT(t.contract_id, '#', IFNULL(t.period_from, ''), '#', IFNULL(t.period_to, ''))", { where: "t.contract_id IS NOT NULL AND t.period_from IS NOT NULL", label: "CONCAT(t.bill_no, ' ', t.period_from, ' to ', t.period_to, ' ', t.amount)" })).map((r) => asGroup(r)) },
    { key: "bills_match_invoice", title: "A bill and an invoice for the same contract, period and amount (one event recorded in two places)", action: "info", needs: { gov_bills: ["contract_id", "period_from", "period_to", "amount"], gov_invoices: ["contract_id", "cycle_id", "gross"], gov_cycles: ["period_from", "period_to"] },
      fn: async () => (await run(
        `SELECT b.tenant_id, b.id AS a_id, i.id AS b_id, b.bill_no, b.amount, b.status, i.invoice_no, i.gross, b.contract_id
           FROM gov_bills b JOIN gov_invoices i ON i.tenant_id = b.tenant_id AND i.contract_id = b.contract_id AND IFNULL(i.status,'') <> 'cancelled'
            AND (ABS(i.gross - b.amount) < 0.01 OR ABS(i.gross - ROUND(b.amount * (1 + IFNULL(b.gst_pct, 0) / 100), 2)) < 1)
           JOIN gov_cycles cy ON cy.id = i.cycle_id AND cy.period_from <= b.period_to AND cy.period_to >= b.period_from
          WHERE 1=1${T("b")} ORDER BY b.id`)).map((r) => asPair(r, `bill ${r.a_id} (${r.bill_no}, ${r.amount}, ${r.status}) and invoice ${r.b_id} (${r.invoice_no || "no number"}, ${r.gross}) on contract ${r.contract_id}`)) },

    // ---- bank guarantees, tenders ----
    { key: "bg_same_number", title: "Bank guarantees / FDRs with the same number", action: "person", needs: { gov_bank_guarantees: ["bg_no"] },
      fn: async () => (await groups("gov_bank_guarantees", has("gov_bank_guarantees", "fdr_no") ? sqlAlnum("COALESCE(NULLIF(t.bg_no, ''), t.fdr_no)") : sqlAlnum("t.bg_no"), { label: "CONCAT(IFNULL(t.bg_no, ''), ' ', IFNULL(t.bank, ''), ' ', t.amount, ' contract ', IFNULL(t.contract_id, 0))", minLen: 2 })).map((r) => asGroup(r)) },
    { key: "tenders_same_bid", title: "Tenders with the same bid number", action: "person", needs: { gov_tenders: ["bid_id"] },
      fn: async () => (await groups("gov_tenders", sqlAlnum("t.bid_id"), { label: "CONCAT(t.bid_id, ' ', IFNULL(t.department_name, ''), ' [', t.stage, ']')", minLen: 2 })).map((r) => asGroup(r)) },

    // ---- logbook ----
    { key: "logbook_exact_duplicate", title: "Logbook day entered twice with identical readings", action: "auto", needs: { gov_logbook_entries: ["deployment_id", "log_date", "start_km", "end_km"] },
      fn: async () => (await logbookGroups()).filter((g) => g.exact) },
    { key: "logbook_same_day_conflict", title: "Logbook day entered twice with different readings", action: "person", needs: { gov_logbook_entries: ["deployment_id", "log_date", "start_km", "end_km"] },
      fn: async () => (await logbookGroups()).filter((g) => !g.exact) },
    { key: "logbook_same_vehicle_day", title: "The same vehicle logged on the same day under two deployments", action: "person", needs: { gov_logbook_entries: ["deployment_id", "log_date"], gov_vehicle_deployments: ["vehicle_id"] },
      fn: async () => (await run(
        `SELECT l.tenant_id, d.vehicle_id, l.log_date, COUNT(DISTINCT l.deployment_id) AS n, GROUP_CONCAT(l.id ORDER BY l.id) AS ids
           FROM gov_logbook_entries l JOIN gov_vehicle_deployments d ON d.id = l.deployment_id
          WHERE 1=1${T("l")} GROUP BY l.tenant_id, d.vehicle_id, l.log_date HAVING COUNT(DISTINCT l.deployment_id) > 1`)).map((r) => ({ tenant_id: Number(r.tenant_id), n: Number(r.n), ids: String(r.ids).split(",").map(Number), text: `vehicle ${r.vehicle_id} on ${r.log_date}: entries ${String(r.ids).replace(/,/g, ", ")}` })) },

    // ---- the archived sheet against the live money (double counting) ----
    { key: "sheet_section_in_two_tabs", title: "DOUBLE COUNT: a contract's section was imported from two tabs of the old payment sheet, so its invoices, receipts and payouts are in the live money twice", action: "person", needs: { gov_payment_lines: ["contract_id", "source_sheet", "invoice_amount", "payment_received", "driver_payment"], gov_invoices: ["source", "source_ref", "gross", "received"], gov_payouts: ["source", "source_ref", "amount"], gov_contracts: ["gemc_no"] },
      fn: async () => {
        const tabs = await run(
          `SELECT t.tenant_id, t.contract_id, c.gemc_no, IFNULL(t.source_sheet, '') AS tab, COUNT(*) AS n_lines, MIN(t.id) AS lo, MAX(t.id) AS hi,
                  ROUND(SUM(IFNULL(t.invoice_amount, 0)), 2) AS invoiced, ROUND(SUM(IFNULL(t.payment_received, 0)), 2) AS received, ROUND(SUM(IFNULL(t.driver_payment, 0)), 2) AS paid
             FROM gov_payment_lines t JOIN gov_contracts c ON c.id = t.contract_id
             JOIN (SELECT tenant_id, contract_id FROM gov_payment_lines WHERE contract_id IS NOT NULL AND IFNULL(source_file, '') <> 'manual' GROUP BY tenant_id, contract_id HAVING COUNT(DISTINCT IFNULL(source_sheet, '')) > 1) d
               ON d.tenant_id = t.tenant_id AND d.contract_id = t.contract_id
            WHERE IFNULL(t.source_file, '') <> 'manual'${T("t")}
            GROUP BY t.tenant_id, t.contract_id, c.gemc_no, IFNULL(t.source_sheet, '') ORDER BY t.contract_id, lo`);
        // live rows that came from every tab after the first (the first tab is the one with the lowest line ids)
        const live = await run(
          `SELECT l.tenant_id, l.contract_id, IFNULL(l.source_sheet, '') AS tab,
                  COUNT(DISTINCT i.id) AS n_inv, ROUND(IFNULL(SUM(i.gross), 0), 2) AS gross, ROUND(IFNULL(SUM(i.received), 0), 2) AS received, GROUP_CONCAT(DISTINCT i.id ORDER BY i.id) AS inv_ids
             FROM gov_payment_lines l JOIN gov_invoices i ON i.tenant_id = l.tenant_id AND i.source = 'migrated' AND i.source_ref REGEXP '^[0-9]+$' AND CAST(i.source_ref AS UNSIGNED) = l.id
            WHERE IFNULL(l.source_file, '') <> 'manual'${T("l")} GROUP BY l.tenant_id, l.contract_id, IFNULL(l.source_sheet, '')`);
        const livePay = await run(
          `SELECT l.tenant_id, l.contract_id, IFNULL(l.source_sheet, '') AS tab, COUNT(DISTINCT p.id) AS n_pay, ROUND(IFNULL(SUM(p.amount), 0), 2) AS paid, GROUP_CONCAT(DISTINCT p.id ORDER BY p.id) AS pay_ids
             FROM gov_payment_lines l JOIN gov_payouts p ON p.tenant_id = l.tenant_id AND p.source = 'migrated' AND p.source_ref REGEXP '^[0-9]+$' AND CAST(p.source_ref AS UNSIGNED) = l.id
            WHERE IFNULL(l.source_file, '') <> 'manual'${T("l")} GROUP BY l.tenant_id, l.contract_id, IFNULL(l.source_sheet, '')`);
        const key = (r) => `${r.tenant_id}|${r.contract_id}|${r.tab}`;
        const li = new Map(live.map((r) => [key(r), r])), lp = new Map(livePay.map((r) => [key(r), r]));
        const byContract = new Map();
        for (const r of tabs) { const k = `${r.tenant_id}|${r.contract_id}`; if (!byContract.has(k)) byContract.set(k, []); byContract.get(k).push(r); }
        const out = [];
        for (const list of byContract.values()) {
          const [first, ...later] = list;
          for (const r of later) {
            const i = li.get(key(r)) || {}, p = lp.get(key(r)) || {};
            out.push({ tenant_id: Number(r.tenant_id), n: Number(i.n_inv || 0) + Number(p.n_pay || 0), ids: [Number(r.contract_id)],
              // for the person who decides: the exact live rows that came from the repeated tab (shown with --json)
              detail: { tab: r.tab, sheet_line_ids: `${r.lo} to ${r.hi}`, gross: Number(i.gross || 0), received: Number(i.received || 0), paid_out: Number(p.paid || 0),
                invoice_ids: String(i.inv_ids || "").split(",").filter(Boolean).map(Number), payout_ids: String(p.pay_ids || "").split(",").filter(Boolean).map(Number) },
              text: `contract ${r.contract_id} (${r.gemc_no}): tab ${first.tab || "?"} has ${first.n_lines} lines (invoiced ${first.invoiced}); tab ${r.tab || "?"} repeats it with ${r.n_lines} lines, ids ${r.lo} to ${r.hi} (invoiced ${r.invoiced}, received ${r.received}, paid out ${r.paid}). Live money counted a second time from tab ${r.tab || "?"}: ${i.n_inv || 0} invoices, gross ${i.gross || 0}, received ${i.received || 0}; ${p.n_pay || 0} payouts, ${p.paid || 0}.` });
          }
        }
        return out;
      } },
    { key: "archive_vs_live_totals", title: "Old payment sheet (archive) against the live money: the same money is held in both by design, so no screen may add the two", action: "info", needs: { gov_payment_lines: ["invoice_amount", "payment_received", "driver_payment"], gov_invoices: ["gross", "received", "source"], gov_payouts: ["amount", "source"] },
      fn: async () => (await run(
        `SELECT s.tenant_id, s.n_lines, s.invoiced, s.received, s.paid, IFNULL(i.gross, 0) AS live_gross, IFNULL(i.received, 0) AS live_received, IFNULL(p.paid, 0) AS live_paid,
                IFNULL(i.gross_all, 0) AS all_gross, IFNULL(p.paid_all, 0) AS all_paid
           FROM (SELECT t.tenant_id, COUNT(*) AS n_lines, ROUND(SUM(IFNULL(t.invoice_amount, 0)), 2) AS invoiced, ROUND(SUM(IFNULL(t.payment_received, 0)), 2) AS received, ROUND(SUM(IFNULL(t.driver_payment, 0)), 2) AS paid FROM gov_payment_lines t WHERE 1=1${T("t")} GROUP BY t.tenant_id) s
           LEFT JOIN (SELECT tenant_id, ROUND(SUM(IF(source = 'migrated', gross, 0)), 2) AS gross, ROUND(SUM(IF(source = 'migrated', received, 0)), 2) AS received, ROUND(SUM(gross), 2) AS gross_all FROM gov_invoices GROUP BY tenant_id) i ON i.tenant_id = s.tenant_id
           LEFT JOIN (SELECT tenant_id, ROUND(SUM(IF(source = 'migrated', amount, 0)), 2) AS paid, ROUND(SUM(amount), 2) AS paid_all FROM gov_payouts GROUP BY tenant_id) p ON p.tenant_id = s.tenant_id`)).map((r) => ({ tenant_id: Number(r.tenant_id), n: Number(r.n_lines), ids: [], text: `sheet: ${r.n_lines} lines, invoiced ${r.invoiced}, received ${r.received}, paid out ${r.paid}. Live rows migrated from it: gross ${r.live_gross}, received ${r.live_received}, paid out ${r.live_paid}. All live: gross ${r.all_gross}, paid out ${r.all_paid}.` })) },
    { key: "archive_lines_added_by_hand", title: "Lines typed into the old payment sheet after the move to Cycles and money (they are not in any live total)", action: "person", needs: { gov_payment_lines: ["source_file", "contract_id", "invoice_no"] },
      fn: async () => (await run(
        `SELECT t.tenant_id, t.id, t.contract_id, t.invoice_no, t.invoice_amount, t.payment_received, t.driver_payment, t.driver_name
           FROM gov_payment_lines t WHERE t.source_file = 'manual'${T("t")} ORDER BY t.id`)).map((r) => ({ tenant_id: Number(r.tenant_id), n: 1, ids: [Number(r.id)], text: `line ${r.id} on contract ${r.contract_id}: invoice ${r.invoice_no || "-"} ${r.invoice_amount || 0}, received ${r.payment_received || 0}, paid out ${r.driver_payment || 0} ${r.driver_name || ""}` })) },
    { key: "zoho_mirror_vs_live", title: "Zoho invoice mirror against the live invoices (why 'unpaid in Zoho' and 'Outstanding' can differ)", action: "info", needs: { zoho_invoices: ["segment", "balance", "invoice_number", "total"], gov_invoices: ["invoice_no", "gross"] },
      fn: async () => (await run(
        `SELECT z.tenant_id, COUNT(*) AS n, ROUND(SUM(z.total), 2) AS total, ROUND(SUM(z.balance), 2) AS balance, SUM(z.balance > 0) AS unpaid,
                SUM(i.id IS NULL) AS not_live, ROUND(SUM(IF(i.id IS NULL, z.balance, 0)), 2) AS not_live_balance
           FROM zoho_invoices z
           LEFT JOIN (SELECT tenant_id, invoice_no, MIN(id) AS id FROM gov_invoices WHERE invoice_no IS NOT NULL GROUP BY tenant_id, invoice_no) i ON i.tenant_id = z.tenant_id AND BINARY i.invoice_no = BINARY z.invoice_number
          WHERE z.segment = 'government'${T("z")} GROUP BY z.tenant_id`)).map((r) => ({ tenant_id: Number(r.tenant_id), n: Number(r.n), ids: [], text: `Zoho mirror: ${r.n} government invoices, total ${r.total}, unpaid balance ${r.balance} on ${r.unpaid} invoices. ${r.not_live} of them have no live invoice with the same number (unpaid balance ${r.not_live_balance}).` })) },
    { key: "contracts_without_department", title: "Contracts with no department (they fall outside the Departments totals)", action: "person", needs: { gov_contracts: ["customer_id"], customers: ["segment"] },
      fn: async () => (await run(
        `SELECT c.tenant_id, c.id, c.gemc_no, c.status FROM gov_contracts c LEFT JOIN customers cu ON cu.id = c.customer_id AND cu.tenant_id = c.tenant_id
          WHERE cu.id IS NULL${T("c")} ORDER BY c.id`)).map((r) => ({ tenant_id: Number(r.tenant_id), n: 1, ids: [Number(r.id)], text: `contract ${r.id} ${r.gemc_no} [${r.status}]` })) },
  ];

  // ---- shared loaders (memoised: two checks read the same rows) ----
  let _dept = null;
  async function deptGroups() {
    if (_dept) return _dept;
    const hasSub = has("customers", "sub_dept"), hasCity = has("customers", "city"), hasGst = has("customers", "gstin");
    const rows = await run(
      `SELECT c.id, c.tenant_id, c.segment, c.name${hasSub ? ", c.sub_dept" : ""}${hasCity ? ", c.city" : ""}${hasGst ? ", c.gstin" : ""}
         FROM customers c WHERE c.name IS NOT NULL${T("c")} ORDER BY c.tenant_id, c.id`);
    const same = [], near = [], cross = [];
    const byTenant = new Map();
    for (const r of rows) { if (!byTenant.has(r.tenant_id)) byTenant.set(r.tenant_id, []); byTenant.get(r.tenant_id).push(r); }
    const show = (r) => `${r.name}${r.sub_dept ? " / " + r.sub_dept : ""}${r.city ? " / " + r.city : ""}${r.gstin ? " / " + r.gstin : ""}`;
    for (const [tid, list] of byTenant) {
      const gov = list.filter((r) => r.segment === "government").map((r) => ({ ...r, k: alnum(r.name), c: canonName(r.name) })).filter((r) => r.k.length >= 3);
      // exact (normalised) name
      const byK = new Map();
      for (const r of gov) { if (!byK.has(r.k)) byK.set(r.k, []); byK.get(r.k).push(r); }
      const inSame = new Set();
      for (const g of byK.values()) if (g.length > 1) {
        g.forEach((r) => inSame.add(r.id));
        same.push({ tenant_id: Number(tid), n: g.length, ids: g.map((r) => r.id), text: `ids ${g.map((r) => r.id).join(", ")}: ${g.map(show).join(" | ")}` });
      }
      // near: same after abbreviation rules, or one canonical name is the start of the other
      const byC = new Map();
      for (const r of gov) { if (!byC.has(r.c)) byC.set(r.c, []); byC.get(r.c).push(r); }
      for (const g of byC.values()) {
        const distinctK = new Set(g.map((r) => r.k));
        if (g.length > 1 && distinctK.size > 1) near.push({ tenant_id: Number(tid), n: g.length, ids: g.map((r) => r.id), text: `ids ${g.map((r) => r.id).join(", ")}: ${g.map(show).join(" | ")} (same after abbreviations)` });
      }
      const canon = [...byC.keys()].filter((c) => c.length >= 5).sort();
      for (let i = 0; i < canon.length; i++) for (let j = i + 1; j < canon.length && canon[j].startsWith(canon[i]); j++) {
        const a = byC.get(canon[i]), b = byC.get(canon[j]);
        near.push({ tenant_id: Number(tid), n: a.length + b.length, ids: [...a, ...b].map((r) => r.id), text: `ids ${[...a, ...b].map((r) => r.id).join(", ")}: ${[...a, ...b].map(show).join(" | ")} (one name starts with the other)` });
      }
      // a department that is also a corporate / retail customer
      const others = new Map();
      for (const r of list) if (r.segment !== "government") { const k = alnum(r.name); if (k.length >= 3) { if (!others.has(k)) others.set(k, []); others.get(k).push(r); } }
      for (const r of gov) if (others.has(r.k)) {
        const o = others.get(r.k);
        cross.push({ tenant_id: Number(tid), n: 1 + o.length, ids: [r.id, ...o.map((x) => x.id)], text: `department ${r.id} ${r.name} | ${o.map((x) => `${x.segment} customer ${x.id} ${x.name}`).join(" | ")}` });
      }
    }
    _dept = { same, near, cross };
    return _dept;
  }

  const LOG_FIELDS = ["start_km", "end_km", "total_km", "day_status", "start_time", "end_time", "hours", "from_place", "to_place", "purpose", "used_by", "remarks"];
  let _log = null;
  async function logbookGroups() {
    if (_log) return _log;
    const cols = LOG_FIELDS.filter((f) => has("gov_logbook_entries", f));
    const sig = `CONCAT_WS('|', ${cols.map((f) => `IFNULL(t.\`${f}\`, '')`).join(", ")})`;
    const rows = await run(
      `SELECT t.tenant_id, t.deployment_id, t.log_date, COUNT(*) AS n, COUNT(DISTINCT ${sig}) AS variants, GROUP_CONCAT(t.id ORDER BY t.id) AS ids
         FROM gov_logbook_entries t WHERE t.deployment_id IS NOT NULL${T("t")}
        GROUP BY t.tenant_id, t.deployment_id, t.log_date HAVING COUNT(*) > 1 ORDER BY t.deployment_id, t.log_date`);
    _log = rows.map((r) => ({ tenant_id: Number(r.tenant_id), n: Number(r.n), ids: String(r.ids).split(",").map(Number), exact: Number(r.variants) === 1, deployment_id: Number(r.deployment_id), log_date: r.log_date, text: `deployment ${r.deployment_id} on ${r.log_date}: entries ${String(r.ids).replace(/,/g, ", ")}` }));
    return _log;
  }

  /** Run every check. Returns { checks: [{ key, title, action, groups: [...] }], skipped: [{ key, title, reason }] } */
  async function runAll() {
    if (!schema) await init();
    const checks = [], skipped = [];
    for (const c of CHECKS) {
      const miss = missing(c.needs);
      if (miss.length) { skipped.push({ key: c.key, title: c.title, reason: `not in this database: ${miss.join(", ")}` }); continue; }
      const started = Date.now();
      try {
        const found = await c.fn();
        checks.push({ key: c.key, title: c.title, action: c.action, ms: Date.now() - started, groups: found });
      } catch (e) {
        // one check that this database cannot answer (an older schema) must not stop the others
        skipped.push({ key: c.key, title: c.title, reason: `could not run here: ${String(e.message).slice(0, 160)}` });
      }
    }
    return { checks, skipped };
  }

  return { init, has, runAll, groups, deptGroups, logbookGroups, schemaOf: () => schema, T };
}

module.exports = { makeLib, alnum, phone10, canonName, oneEditApart, sqlAlnum, sqlPhone10, STRIP_CODES };
