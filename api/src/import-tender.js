"use strict";
/**
 * Tender Management import: the complete money trail for GeM contracts.
 *
 * Three verified sources, one join key (the contract number):
 *   1. Vendor payment sheet  → gov_payment_lines   (invoice + TDS + receipt + driver payout)
 *   2. ICICI statement       → bank_txns           (balance-verified, GEMC parsed from narration)
 *   3. ICICI payment report  → bank_payouts        (every outgoing NEFT with STATUS + UTR)
 *
 * Then the matching passes that CONNECT them:
 *   A. pay-sheet section     → gov_contracts        by GEMC number
 *   B. pay-sheet invoice     → zoho_invoices        by invoice number
 *   C. pay-sheet driver      → drivers              by name tokens
 *   D. pay-sheet vehicle     → fleet_vehicles       by registration
 *   E. bank credit           → gov_contracts        by GEMC in the narration
 *   F. bank credit           → pay-sheet receipt    same contract + amount + nearest date
 *   G. payout (report)       → pay-sheet payout leg by amount + driver-name tokens + date
 *   H. payout (report)       → drivers / vendors    by name tokens
 *
 * Every figure is copied, never computed; every match records how it was made;
 * whatever does not match is REPORTED, not invented.
 *
 * Idempotent: re-running wipes and rebuilds the three mirror tables.
 *
 * Run:  node src/import-tender.js
 * Env:  TENDER_PAYSHEET / TENDER_STMT / TENDER_REPORT to point at other files.
 */
require("./env");
const { execFileSync } = require("child_process");
const path = require("path");
const { sequelize, models } = require("./db");

const TENANT = 1;
const BASE = "/Users/yogeshsharma/Downloads/Mixed/ACCOUNTS-RECOSILATION 2";
const PAYSHEET = process.env.TENDER_PAYSHEET || path.join(BASE, "new book UPDATED MAY (2).xlsx");
const STMT = process.env.TENDER_STMT || path.join(BASE, "OpTransactionHistoryUX321-06-2026.xls");
const REPORT = process.env.TENDER_REPORT || path.join(BASE, "Report_341403.pdf");
const ACCOUNT = "016505006005";

const py = (script, file) =>
  JSON.parse(execFileSync("python3", [path.join(__dirname, "../scripts", script), file],
    { maxBuffer: 256 * 1024 * 1024 }).toString());

// ---------- small shared helpers ----------
const num = (v) => {
  const n = parseFloat(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};
// The sheet's date columns hold four things: ISO strings (date-styled cells the
// dump already converted), raw 1900-epoch serials, hand-typed d/m/y or d.m.y
// (2- or 4-digit year, sometimes a doubled separator like "23/8//24"), and
// plain words ("penalty", "Water & cess") on adjustment rows: those stay null.
const sheetDate = (v) => {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const n = num(s);
  if (n && n > 40000 && n < 60000) {
    return new Date(Date.UTC(1899, 11, 30) + n * 86400e3).toISOString().slice(0, 10);
  }
  const m = s.match(/^(\d{1,2})[/.]+(\d{1,2})[/.]+(\d{2,4})$/);
  if (m) {
    const d = m[1].padStart(2, "0"), mo = m[2].padStart(2, "0");
    const y = m[3].length === 2 ? "20" + m[3] : m[3];
    const iso = `${y}-${mo}-${d}`;
    // hand-typed dates include impossible days ("29/2/25"): round-trip
    // through a real calendar and drop what doesn't survive
    const chk = new Date(iso + "T00:00:00Z");
    if (!Number.isNaN(chk.getTime()) && chk.toISOString().slice(0, 10) === iso) return iso;
  }
  return null;
};
const dmy = (s, sep) => {
  const m = String(s || "").trim().match(new RegExp(`^(\\d{2})${sep}(\\d{2})${sep}(\\d{4})`));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const tokens = (s) => String(s || "").toUpperCase().split(/[^A-Z]+/).filter((t) => t.length >= 3);
const flat = (s) => String(s || "").toUpperCase().replace(/[^A-Z]/g, "");
const nameScore = (a, b) => {
  // the bank's payout report concatenates names without spaces
  // ("NileshKumarVasudevbhaiPatel"), so token overlap alone is blind to it:
  // letters-only containment catches those, scored high enough to win alone
  const fa = flat(a), fb = flat(b);
  const contained = fa.length >= 10 && fb.length >= 10 && (fa.includes(fb) || fb.includes(fa));
  const ta = tokens(a), tb = new Set(tokens(b));
  const overlap = ta.filter((t) => tb.has(t)).length;
  return overlap + (contained ? 3 : 0);
};
const reg = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

async function main() {
  await sequelize.authenticate();
  for (const t of ["gov_payment_lines", "bank_txns", "bank_payouts"]) {
    await models[t].sync();
    await models[t].destroy({ where: { tenant_id: TENANT } });
  }

  const contracts = await models.gov_contracts.findAll({ where: { tenant_id: TENANT } });
  const byGem = new Map(contracts.map((c) => [c.gemc_no.replace(/[^0-9]/g, ""), c]));
  const byRef = new Map(contracts.map((c) => [c.gemc_no.toUpperCase(), c]));
  const drivers = await models.drivers.findAll({ where: { tenant_id: TENANT } });
  const vendors = await models.vendors.findAll({ where: { tenant_id: TENANT } });
  const vehicles = await models.fleet_vehicles.findAll({ where: { tenant_id: TENANT } });
  const byReg = new Map(vehicles.map((v) => [reg(v.registration_number), v]));
  const invoices = await models.zoho_invoices.findAll({ where: { tenant_id: TENANT } });
  const byInvNo = new Map(invoices.map((i) => [String(i.invoice_number).toUpperCase(), i]));

  const bestByName = (list, name, field = "name") => {
    let best = null, bs = 0, tie = false;
    for (const d of list) {
      const s = nameScore(name, d[field]);
      if (s > bs) { best = d; bs = s; tie = false; }
      else if (s === bs && s > 0 && best && d.id !== best.id) tie = true;
    }
    return bs >= 2 && !tie ? best : null; // one shared token is a coincidence
  };

  // ======================= 1. vendor payment sheet =======================
  const sheet = py("vendorpay_dump.py", PAYSHEET);
  const stats = { lines: 0, linked: 0, zoho: 0, drv: 0, veh: 0, unmatchedRefs: new Set(), created: [] };
  let group = 0;
  for (const sec of sheet) {
    const gemDigits = sec.contract.replace(/[^0-9]/g, "");
    let contract = sec.contract.startsWith("GEMC-")
      ? byGem.get(gemDigits)
      : byRef.get(sec.contract.toUpperCase());
    const looksLikeContractNo = /^GEMC-\d{15}$/.test(sec.contract) || sec.contract.includes("/");
    if (!contract && !looksLikeContractNo) {
      // a bare word ("Alphagrep", "HALOL") is a section label, not a contract
      // number: import its lines under the label but never mint a contract
      stats.unmatchedRefs.add(sec.contract);
    }
    if (!contract && looksLikeContractNo) {
      // The sheet proves this contract exists (real invoices, real payments) even
      // though no GeM PDF / Zoho record supplied its particulars. Record ONLY
      // what the sheet states, number and department, everything else stays
      // empty until a document arrives. Never invent a rate or a tenure.
      const dept = (sec.lines.find((l) => l.dept) || {}).dept || null;
      contract = await models.gov_contracts.create({
        tenant_id: TENANT,
        gemc_no: sec.contract.slice(0, 60),
        city: null,
        vehicle_spec: null,
        monthly_rate: 0,
        status: "Running",
        docs: [{ name: `created from pay sheet (${path.basename(PAYSHEET)}); dept: ${dept || "?"}`, when: new Date().toISOString() }],
      });
      byRef.set(sec.contract.toUpperCase(), contract);
      if (sec.contract.startsWith("GEMC-")) byGem.set(gemDigits, contract);
      stats.created.push(sec.contract);
    }
    for (const l of sec.lines) {
      const hasInvoice = !!l.invoice;
      if (hasInvoice) group += 1;
      const zoho = hasInvoice ? byInvNo.get(l.invoice.toUpperCase()) : null;
      const drv = l.driver ? bestByName(drivers, l.driver) : null;
      const veh = l.vehicle ? byReg.get(reg(l.vehicle)) : null;
      await models.gov_payment_lines.create({
        tenant_id: TENANT,
        contract_ref: sec.contract,
        contract_id: contract ? contract.id : null,
        section_label: sec.label || sec.note || null,
        department: l.dept || null,
        invoice_no: l.invoice || null,
        invoice_date: sheetDate(l.inv_date),
        invoice_amount: num(l.amount),
        tds_deduction: num(l.tds_deduction),
        payment_received: num(l.payment_rec),
        payment_received_on: sheetDate(l.paid_on),
        zoho_invoice_id: zoho ? zoho.id : null,
        driver_name: l.driver || null,
        vehicle_no: l.vehicle || null,
        agreement_amount: num(l.agree_amt),
        driver_payment: num(l.driver_payment),
        tds_pay: num(l.tds_pay),
        toll: num(l.toll),
        outstation_charges: num(l.outstation),
        driver_id: drv ? drv.id : null,
        vehicle_id: veh ? veh.id : null,
        line_group: group,
        is_continuation: !hasInvoice,
        source_file: path.basename(PAYSHEET),
        source_sheet: sec.sheet,
      });
      stats.lines += 1;
      if (contract) stats.linked += 1;
      if (zoho) stats.zoho += 1;
      if (drv) stats.drv += 1;
      if (veh) stats.veh += 1;
    }
  }

  // ========================= 2. bank statement ==========================
  const stmt = py("icici_xls_dump.py", STMT);
  const gemInNarr = (narr) => {
    const m = String(narr || "").replace(/\s/g, "").match(/GEMC-?(\d{10,15})/i);
    if (!m) return null;
    // the narration often truncates the 15-digit number: match by prefix
    for (const [digits, c] of byGem) {
      if (digits.startsWith(m[1]) || m[1].startsWith(digits.slice(0, 12))) return c;
    }
    return { gemc_no: "GEMC-" + m[1], id: null }; // number present, contract unknown
  };
  const bs = { rows: 0, gem: 0, gemLinked: 0 };
  const txnRows = [];
  for (const t of stmt) {
    const hit = gemInNarr(t.narration);
    txnRows.push({
      tenant_id: TENANT,
      account_no: ACCOUNT,
      txn_ref: t.txn_ref,
      value_date: dmy(t.value_date, "/"),
      posted_at: new Date(t.posted) > new Date("2000-01-01") ? new Date(t.posted) : null,
      narration: t.narration,
      crdr: t.crdr,
      amount: t.amount,
      balance: t.balance,
      gemc_no: hit ? (hit.gemc_no || null) : null,
      contract_id: hit && hit.id ? hit.id : null,
      utr: (String(t.narration).match(/\b(NEFT|RTGS)-([A-Z0-9]{12,22})/) || [])[2] || null,
      source_file: path.basename(STMT),
    });
    bs.rows += 1;
    if (hit) bs.gem += 1;
    if (hit && hit.id) bs.gemLinked += 1;
  }
  await models.bank_txns.bulkCreate(txnRows);

  // ========================= 3. payment report ==========================
  const report = py("bank_report_pdf.py", REPORT);
  const pr = { rows: 0, drv: 0, ven: 0 };
  const payoutRows = [];
  for (const r of report) {
    const drv = bestByName(drivers, r.bene_name);
    const ven = drv ? null : bestByName(vendors, r.bene_name);
    payoutRows.push({
      tenant_id: TENANT,
      pay_mode: (r.pay_mode || "").slice(0, 12),
      file_seq: r.file_seq || null,
      debit_account: r.debit_ac || null,
      bene_name: r.bene_name || null,
      bene_account: r.bene_account || null,
      ifsc: r.ifsc || null,
      amount: num(r.amount) ?? 0,
      remark: (r.remark || "").slice(0, 200),
      pay_date: dmy(r.pay_date, "-"),
      status: r.status || null,
      customer_ref: r.customer_ref || null,
      utr: r.utr || null,
      driver_id: drv ? drv.id : null,
      vendor_id: ven ? ven.id : null,
      source_file: path.basename(REPORT),
    });
    pr.rows += 1;
    if (drv) pr.drv += 1;
    if (ven) pr.ven += 1;
  }
  await models.bank_payouts.bulkCreate(payoutRows);

  // ============ F. bank credit → pay-sheet receipt (same contract) ============
  const lines = await models.gov_payment_lines.findAll({
    where: { tenant_id: TENANT }, order: [["id", "ASC"]],
  });
  const credits = await models.bank_txns.findAll({
    where: { tenant_id: TENANT, crdr: "CR" },
  });
  const usedTxn = new Set();
  let receiptHits = 0;
  for (const l of lines) {
    const amt = num(l.payment_received);
    if (!amt || amt < 1) continue;
    const when = l.payment_received_on ? new Date(l.payment_received_on).getTime() : null;
    let best = null, bestGap = Infinity;
    for (const t of credits) {
      if (usedTxn.has(t.id)) continue;
      if (Math.abs(num(t.amount) - amt) > 1) continue;
      if (t.contract_id && l.contract_id && t.contract_id !== l.contract_id) continue;
      // an amount collision alone is NOT a match: it needs a date within
      // 45 days, or a narration that names this line's contract
      const sameContract = t.contract_id && l.contract_id && t.contract_id === l.contract_id;
      const gap = when && t.value_date ? Math.abs(new Date(t.value_date).getTime() - when) : null;
      if (gap !== null && gap <= 45 * 86400e3) {
        if (gap < bestGap) { best = t; bestGap = gap; }
      } else if (gap === null && sameContract && bestGap === Infinity) {
        best = t; // dated corroboration still preferred if a later credit has it
      }
    }
    if (best) {
      usedTxn.add(best.id);
      receiptHits += 1;
      await l.update({
        receipt_txn_id: best.id,
        match_notes: {
          ...(l.match_notes || {}),
          receipt: bestGap === Infinity
            ? { by: "amount+contract (no date on the sheet line)" }
            : { by: "amount+date", gap_days: Math.round(bestGap / 86400e3) },
        },
      });
      if (l.contract_id && !best.contract_id) await best.update({ contract_id: l.contract_id, match_status: "via pay-sheet" });
    }
  }

  // ============ G. payment-report payout → pay-sheet driver leg ============
  const payouts = await models.bank_payouts.findAll({
    where: { tenant_id: TENANT, status: "Success" },
  });
  const usedPayout = new Set();
  let payoutHits = 0;
  for (const l of lines) {
    const amt = num(l.driver_payment);
    if (!amt || amt < 1) continue;
    let best = null, bestScore = 0, bestGap = Infinity;
    const when = l.payment_received_on ? new Date(l.payment_received_on).getTime() : null;
    for (const p of payouts) {
      if (usedPayout.has(p.id)) continue;
      if (Math.abs(num(p.amount) - amt) > 1) continue;
      const s = nameScore(l.driver_name, p.bene_name);
      if (s < 2) continue; // a lone shared surname + amount is still a coincidence
      const gap = when && p.pay_date ? Math.abs(new Date(p.pay_date).getTime() - when) : 60 * 86400e3;
      if (s > bestScore || (s === bestScore && gap < bestGap)) { best = p; bestScore = s; bestGap = gap; }
    }
    if (best && bestGap <= 120 * 86400e3) {
      usedPayout.add(best.id);
      payoutHits += 1;
      await l.update({
        payout_id: best.id,
        match_notes: { ...(l.match_notes || {}), payout: { by: "amount+name", utr: best.utr } },
      });
      await best.update({ payment_line_id: l.id });
    }
  }

  // ==== H. backfill the contract's vendor + fleet from the sheet's facts ====
  // The sheet names the vehicle and driver that ran each month of a contract.
  // A vehicle billed on ≥2 lines of a contract IS deployed on it; the majority
  // vendor of the contract's matched drivers IS its vendor. Both are recorded
  // only where the underlying rows actually matched the masters.
  let deploymentsMade = 0, vendorsSet = 0;
  const drvById = new Map(drivers.map((d) => [d.id, d]));
  const perContract = new Map();
  for (const l of lines) {
    if (!l.contract_id) continue;
    const pc = perContract.get(l.contract_id) || { vehicles: new Map(), vendors: new Map(), from: null, to: null };
    if (l.vehicle_id) pc.vehicles.set(l.vehicle_id, (pc.vehicles.get(l.vehicle_id) || 0) + 1);
    const vend = l.driver_id && drvById.get(l.driver_id)?.vendor_id;
    if (vend) pc.vendors.set(vend, (pc.vendors.get(vend) || 0) + 1);
    const d = l.invoice_date || l.payment_received_on;
    if (d) {
      if (!pc.from || d < pc.from) pc.from = d;
      if (!pc.to || d > pc.to) pc.to = d;
    }
    perContract.set(l.contract_id, pc);
  }
  for (const [cid, pc] of perContract) {
    const existing = await models.gov_vehicle_deployments.findAll({ where: { tenant_id: TENANT, contract_id: cid } });
    const have = new Set(existing.map((e) => e.vehicle_id));
    for (const [vid, n] of pc.vehicles) {
      if (n < 2 || have.has(vid)) continue;
      await models.gov_vehicle_deployments.create({
        tenant_id: TENANT, vehicle_id: vid, contract_id: cid,
        deployed_from: pc.from, deployed_to: pc.to,
      });
      deploymentsMade += 1;
    }
    const c = contracts.find((x) => x.id === cid) || await models.gov_contracts.findByPk(cid);
    if (c && !c.vendor_id && pc.vendors.size) {
      const [topVendor, votes] = [...pc.vendors.entries()].sort((a, b) => b[1] - a[1])[0];
      const second = [...pc.vendors.values()].sort((a, b) => b - a)[1] || 0;
      if (votes >= 2 && votes > second) { // a real majority, not a coin toss
        await c.update({ vendor_id: topVendor });
        vendorsSet += 1;
      }
    }
  }

  // ------------------------------ report --------------------------------
  const L = (s) => console.log(s);
  L("\nTender Management import: what happened, honestly");
  L("=".repeat(64));
  L(`Pay sheet     ${path.basename(PAYSHEET)}`);
  L(`  lines imported          ${stats.lines}`);
  L(`  linked to a contract    ${stats.linked}  (${stats.lines - stats.linked} lines under refs with no gov_contract)`);
  L(`  refs with no contract   ${[...stats.unmatchedRefs].join(", ") || "none"}`);
  L(`  contracts created from the sheet (number + dept only): ${stats.created.join(", ") || "none"}`);
  L(`  invoice → Zoho          ${stats.zoho}`);
  L(`  driver → master         ${stats.drv}`);
  L(`  vehicle → fleet         ${stats.veh}`);
  L(`Bank statement ${path.basename(STMT)} (balance-verified by the dump script)`);
  L(`  txns imported           ${bs.rows}`);
  L(`  GEMC in narration       ${bs.gem}  → resolved to contract: ${bs.gemLinked}`);
  L(`Payment report ${path.basename(REPORT)}`);
  L(`  payouts imported        ${pr.rows}`);
  L(`  beneficiary → driver    ${pr.drv}   → vendor: ${pr.ven}`);
  L(`Connections`);
  const received = lines.filter((l) => num(l.payment_received) > 0);
  const inWindow = received.filter((l) => l.payment_received_on >= "2025-04-01" && l.payment_received_on <= "2026-03-31");
  L(`  receipts bank-verified  ${receiptHits} of ${received.length} received lines`
    + ` (${inWindow.length} fall inside the statement's FY25-26 window)`);
  L(`  driver payouts verified ${payoutHits} of ${lines.filter((l) => num(l.driver_payment) > 0).length} payment lines`);
  L(`  fleet deployments added ${deploymentsMade}; contract vendors set ${vendorsSet}`);
  await sequelize.close();
}

main().catch((e) => { console.error("import-tender failed:", e); process.exit(1); });
