"use strict";
// Government workspace end-to-end regression. Usage: node regress.js <repo-api-dir> [label]
// Creates QA-TEST rows only. Target: QA_BASE (default http://localhost:5055).
const http = require("http");
const path = require("path");
const API = process.argv[2] || path.resolve(__dirname, "../../..");
process.chdir(API);
require(path.join(API, "src/env"));
const mysql = require(path.join(API, "node_modules/mysql2/promise"));
const _u = new URL(process.env.QA_BASE || "http://localhost:5055");
const BASE = { host: _u.hostname, port: Number(_u.port || 80) };
const ts = String(Date.now()).slice(-6);
const results = [];
let token = null;
function call(method, p, body, { raw = false, auth = true, prefix = "/admin/v1" } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : JSON.stringify(body);
    const req = http.request({ ...BASE, method, path: prefix + p, headers: { ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}), ...(auth && token ? { Authorization: `Bearer ${token}` } : {}) }, timeout: 30000 }, (res) => {
      let buf = ""; res.on("data", (c) => (buf += c));
      res.on("end", () => { let j = null; if (!raw) { try { j = JSON.parse(buf); } catch { j = null; } } resolve({ status: res.statusCode, body: j, text: buf, headers: res.headers }); });
    });
    req.on("timeout", () => { req.destroy(new Error("timeout (hang) " + method + " " + p)); });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}
function rec(step, pass, evidence) { results.push({ step, pass: !!pass, evidence: String(evidence).slice(0, 300) }); console.log(`${pass ? "PASS" : "FAIL"}  ${step}  ::  ${String(evidence).slice(0, 300)}`); }
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.006;
// duplicate ids inside any array of objects in a JSON answer
function dupScan(obj, where, out = []) {
  if (Array.isArray(obj)) {
    const ids = obj.filter((x) => x && typeof x === "object" && !Array.isArray(x) && x.id != null).map((x) => x.id);
    const seen = new Set(), d = new Set();
    for (const i of ids) { if (seen.has(i)) d.add(i); seen.add(i); }
    if (d.size) out.push(`${where}: duplicate ids ${[...d].slice(0, 8).join(",")}`);
    if (obj.length && Array.isArray(obj[0])) { // report rows
      const s2 = new Set(); let n = 0; for (const r of obj) { const k = JSON.stringify(r); if (s2.has(k)) n++; s2.add(k); }
      if (n) out.push(`${where}: ${n} identical rows`);
    }
    obj.forEach((x, i) => { if (x && typeof x === "object") dupScan(x, `${where}[${i}]`, out); });
  } else if (obj && typeof obj === "object") for (const [k, v] of Object.entries(obj)) if (v && typeof v === "object") dupScan(v, `${where}.${k}`, out);
  return out;
}
(async () => {
  const db = await mysql.createConnection({ host: process.env.DB_HOST || "127.0.0.1", port: Number(process.env.DB_PORT || 3307), user: process.env.DB_USER, password: process.env.DB_PASS, database: process.env.DB_NAME });
  const one = async (sql, p = []) => (await db.query(sql, p))[0][0];
  const login = await call("POST", "/auth/login", { email: "admin@pulpitcabs.local", password: "FleetOps@2026" }, { auth: false });
  token = login.body && login.body.token; rec("0 login", !!token, `status ${login.status}`);
  const G = (p) => call("GET", "/gov" + p), P = (p, b) => call("POST", "/gov" + p, b), U = (p, b) => call("PATCH", "/gov" + p, b), D = (p) => call("DELETE", "/gov" + p);

  // 1 contract
  const gemc = `QA-TEST-GEMC-B-${ts}`;
  let r = await P("/contracts", { gemc_no: gemc, department_name: `QA-TEST Dept B ${ts}`, monthly_rate: 60000, vehicle_spec: "QA-TEST Sedan", km_included: 2000, start_date: "2026-04-01", end_date: "2028-03-31", city: "QA-TEST City" });
  const C = r.body && r.body.contract; rec("1.1 create contract", r.status === 200 && C && C.id, `status ${r.status} id ${C && C.id} ${gemc}`);
  if (!C) throw new Error("no contract: " + r.text);
  r = await P("/contracts", { gemc_no: gemc }); rec("1.2 duplicate GEMC refused", r.status >= 400 && r.status < 500, `status ${r.status} ${r.body && r.body.message}`);
  r = await P("/contracts", { gemc_no: gemc.toLowerCase().replace(/-/g, " ") }); rec("1.2b same GEMC, different case/spacing refused", r.status >= 400 && r.status < 500, `status ${r.status} ${r.body && (r.body.message || (r.body.contract && "CREATED id " + r.body.contract.id))}`);
  if (r.status === 200 && r.body.contract) await db.query("DELETE FROM gov_contracts WHERE id=?", [r.body.contract.id]);
  r = await P("/contracts", { gemc_no: `${gemc}-X1`, department_name: `qa-test  dept b ${ts}.` });
  rec("1.2c same department typed with other case and dots reuses the department", r.status === 200 && r.body.contract.customer_id === C.customer_id, `status ${r.status} dept ${r.body.contract && r.body.contract.customer_id} (first ${C.customer_id}) ${r.body.message || ""}`);
  const X1 = r.body.contract;
  r = await P("/contracts", { gemc_no: `${gemc}-X2`, department_name: `QA-TEST Department B ${ts}` });
  rec("1.2d department that differs only by an abbreviation is refused (409) with the existing one named", r.status === 409 && /nearly the same name/.test(r.body.message || ""), `status ${r.status} ${r.body && (r.body.message || "CREATED " + (r.body.contract && r.body.contract.id))}`);
  if (r.status === 200 && r.body.contract) await db.query("DELETE FROM gov_contracts WHERE id=? AND gemc_no LIKE 'QA-TEST%'", [r.body.contract.id]);
  if (X1) await db.query("DELETE FROM gov_contracts WHERE id=? AND gemc_no LIKE 'QA-TEST%'", [X1.id]);
  r = await G(`/lookup/duplicates?kind=department&name=${encodeURIComponent("qa test dept b " + ts)}`);
  rec("1.2e duplicate lookup finds the department", r.status === 200 && (r.body.blocking || []).some((x) => x.id === C.customer_id), `status ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
  r = await U(`/contracts/${C.id}`, { term_years: 2, emd_amount: 50000, emd_mode: "DD", emd_status: "paid", emd_paid_on: "2026-03-20", cycle_day: 16, billing_cycle: "16-15" });
  rec("1.3 tenure / EMD / billing day", r.status === 200 && r.body.contract.cycle_day === 16 && near(r.body.contract.emd_amount, 50000), `status ${r.status} cycle_day ${r.body.contract && r.body.contract.cycle_day} emd ${r.body.contract && r.body.contract.emd_amount}`);
  r = await U(`/contracts/${C.id}`, { cycle_day: 31 }); rec("1.4 billing day 31 refused", r.status === 400, `status ${r.status} ${r.body && r.body.message}`);
  r = await U(`/contracts/${C.id}`, { emd_paid_on: "2026-02-30" }); rec("1.5 bad EMD date refused", r.status === 400, `status ${r.status}`);
  // terms
  r = await P(`/contracts/${C.id}/terms`, { kind: "penalty", title: "QA-TEST late reporting", basis: "percent", value: 10 }); const T1 = r.body && r.body.term;
  rec("2.1 add penalty clause", r.status === 200 && T1 && near(T1.value, 10), `status ${r.status} id ${T1 && T1.id}`);
  r = await P(`/contracts/${C.id}/terms`, { kind: "penalty", title: "QA-TEST bad", basis: "percent", value: 150 }); rec("2.2 150 percent clause refused", r.status === 400, `status ${r.status}`);
  r = await U(`/terms/${T1.id}`, { status: "waived" }); rec("2.3 waive clause", r.status === 200 && r.body.term.status === "waived", `status ${r.status}`);
  r = await G(`/contracts/${C.id}/terms`); rec("2.4 terms read", r.status === 200 && r.body.terms.length === 1 && near(r.body.tenure.emd_amount, 50000) && r.body.tenure.cycle_preview, `terms ${r.body.terms && r.body.terms.length} preview ${JSON.stringify(r.body.tenure && r.body.tenure.cycle_preview)}`);
  r = await P(`/contracts/${C.id}/terms`, { kind: "sla", title: "QA-TEST to delete" }); const T2 = r.body.term; r = await D(`/terms/${T2.id}`); rec("2.5 delete clause", r.status === 200, `status ${r.status}`);
  // cycle preview
  r = await G(`/contracts/${C.id}/cycle-preview?date=2026-11-10`);
  rec("3.1 cycle preview (16th to 15th, END-month label)", r.status === 200 && r.body.month_label === "November 2026" && r.body.period_from === "2026-10-16" && r.body.period_to === "2026-11-15", JSON.stringify(r.body));
  r = await G(`/contracts/${C.id}/cycle-preview?date=garbage`); rec("3.2 cycle preview bad date", r.status === 400, `status ${r.status}`);
  // invoice
  r = await P(`/contracts/${C.id}/invoice`, { gross: 100000, invoice_date: "2026-11-10", invoice_no: `QA-TEST-INV-${ts}-1` }); const I1 = r.body && r.body.invoice, CY = r.body && r.body.cycle;
  rec("4.1 raise invoice", r.status === 200 && I1 && near(I1.it_tds, 2000) && near(I1.gst_tds, 2000) && near(I1.net, 96000) && CY.month_label === "November 2026", `status ${r.status} inv ${I1 && I1.id} cycle ${CY && CY.id} ${CY && CY.month_label} net ${I1 && I1.net}`);
  r = await P(`/contracts/${C.id}/invoice`, { gross: 5000, invoice_date: "2026-11-12", invoice_no: `QA-TEST-INV-${ts}-2` }); rec("4.2 second invoice on the cycle refused", r.status === 400, `status ${r.status} ${r.body && r.body.message}`);
  r = await P(`/contracts/${C.id}/invoice`, { gross: 5000, invoice_date: "2026-11-12", invoice_no: `QA-TEST-INV-${ts}-2`, allow_second: true }); const I2 = r.body && r.body.invoice;
  rec("4.3 second invoice with the tick", r.status === 200 && I2 && I2.cycle_id === CY.id, `status ${r.status} inv ${I2 && I2.id} cycle ${I2 && I2.cycle_id}`);
  r = await P(`/contracts/${C.id}/invoice`, { gross: 7000, invoice_date: "2026-12-20", invoice_no: `QA-TEST-INV-${ts}-1` }); rec("4.4 duplicate invoice number refused", r.status >= 400 && r.status < 500, `status ${r.status} ${r.body && r.body.message}`);
  r = await P(`/contracts/${C.id}/invoice`, { gross: 7000, invoice_date: "2026-12-20", invoice_no: `qa-test-inv-${ts}-1 ` }); rec("4.4b same invoice number in lower case refused", r.status >= 400 && r.status < 500, `status ${r.status} ${r.body && (r.body.message || "CREATED " + (r.body.invoice && r.body.invoice.id))}`);
  for (const g of [0, -5000, "abc"]) { r = await P(`/contracts/${C.id}/invoice`, { gross: g, invoice_date: "2026-12-20" }); rec(`4.5 gross ${g} refused`, r.status === 400, `status ${r.status}`); }
  const cyN = await one("SELECT COUNT(*) n FROM gov_cycles WHERE contract_id=?", [C.id]); rec("4.6 no orphan cycle left by refusals", Number(cyN.n) === 1 || Number(cyN.n) === 2, `cycles on contract ${cyN.n}`);
  // payouts of each type
  const types = ["salary_advance", "salary", "pf", "core", "penalty"]; const pays = [];
  for (const [i, t] of types.entries()) {
    r = await P(`/invoices/${I1.id}/payouts`, { amount: 10000 + i * 1000, pay_type: t, party_name: `QA-TEST Vendor ${ts}`, paid_on: `2026-11-${12 + i}`, utr: `QATEST${ts}${i}` });
    const p = r.body && r.body.payout; pays.push(p);
    rec(`5.1 payout ${t}`, r.status === 200 && p && p.pay_type === t && near(p.tds_amount, (10000 + i * 1000) * 0.01) && near(p.net_paid, (10000 + i * 1000) * 0.99), `status ${r.status} id ${p && p.id} tds ${p && p.tds_amount} net ${p && p.net_paid}`);
  }
  r = await P(`/invoices/${I1.id}/payouts`, { amount: 10000, pay_type: "bribe" }); rec("5.2 unknown payout type refused", r.status === 400, `status ${r.status}`);
  r = await P(`/invoices/${I1.id}/payouts`, { amount: 60000, pay_type: "core" }); rec("5.3 payouts above invoice gross refused", r.status === 400, `status ${r.status} ${r.body && r.body.message}`);
  r = await P(`/invoices/${I1.id}/payouts`, { amount: 100, tds_pct: 150 }); rec("5.4 TDS 150 percent refused", r.status === 400, `status ${r.status}`);
  r = await P(`/invoices/${I1.id}/payouts`, { amount: 10000, pay_type: "salary_advance", party_name: `QA-TEST Vendor ${ts}`, paid_on: "2026-11-12", utr: `QATEST${ts}0` });
  rec("5.5 same payout typed twice (same party, amount, date, UTR) is stopped or warned", r.status === 409 || (r.status === 200 && r.body.warning && /already|same/i.test(r.body.warning)), `status ${r.status} ${r.body && (r.body.message || r.body.warning || "CREATED payout " + (r.body.payout && r.body.payout.id) + " silently")}`);
  if (r.status === 200 && r.body.payout) { await D(`/payouts/${r.body.payout.id}`); }
  r = await P(`/invoices/${I1.id}/payouts`, { amount: 10000, pay_type: "salary_advance", party_name: `QA-TEST Vendor ${ts}`, paid_on: "2026-11-12", allow_duplicate: true });
  rec("5.6 a real second transfer of the same amount goes through with the tick", r.status === 200 && r.body.payout, `status ${r.status} ${r.body && r.body.message || ""}`);
  if (r.status === 200 && r.body.payout) { await D(`/payouts/${r.body.payout.id}`); }
  // receipt part / full
  r = await U(`/invoices/${I1.id}`, { received: 50000, received_on: "2026-11-25" }); rec("6.1 part receipt", r.status === 200 && r.body.invoice.status === "part", `status ${r.status} inv status ${r.body.invoice && r.body.invoice.status}`);
  r = await U(`/invoices/${I1.id}`, { received: 96000, received_on: "2026-11-28" }); rec("6.2 full receipt", r.status === 200 && r.body.invoice.status === "received", `status ${r.status} inv status ${r.body.invoice && r.body.invoice.status}`);
  r = await U(`/invoices/${I1.id}`, { received: 150000 }); rec("6.3 over-receipt refused", r.status === 400, `status ${r.status}`);
  r = await U(`/invoices/${I1.id}`, { received: -5 }); rec("6.4 negative receipt refused", r.status === 400, `status ${r.status}`);
  // money card vs SQL
  r = await G(`/contracts/${C.id}/money`);
  const sq = await one("SELECT (SELECT ROUND(SUM(gross),2) FROM gov_invoices WHERE contract_id=?) billed, (SELECT ROUND(SUM(received),2) FROM gov_invoices WHERE contract_id=?) received, (SELECT ROUND(SUM(amount),2) FROM gov_payouts WHERE contract_id=?) paid", [C.id, C.id, C.id]);
  rec("7.1 Cycles & money totals equal SQL", r.status === 200 && near(r.body.totals.billed, sq.billed) && near(r.body.totals.received, sq.received) && near(r.body.totals.paid, sq.paid) && near(r.body.totals.margin, sq.received - sq.paid), `api ${JSON.stringify(r.body.totals)} sql ${JSON.stringify(sq)}`);
  rec("7.2 money card: no duplicate rows", dupScan(r.body, "money").length === 0, dupScan(r.body, "money").join("; ") || "none");
  r = await G(`/contracts/${C.id}`); const det = r.body;
  rec("7.3 contract page header equals money card", r.status === 200 && near(det.contract.billed_amount, sq.billed) && near(det.contract.received_amount, sq.received) && near(det.money.invoiced, sq.billed) && near(det.money.driver_paid, sq.paid), `billed ${det.contract.billed_amount} received ${det.contract.received_amount} money.invoiced ${det.money.invoiced}`);
  rec("7.4 contract page: no duplicate rows in any list", dupScan(det, "detail").length === 0, dupScan(det, "detail").join("; ") || "none");
  // a cancelled invoice counts for nothing, on every screen
  r = await U(`/invoices/${I1.id}`, { status: "cancelled" }); rec("7.5 an invoice with money received cannot be cancelled", r.status === 400, `status ${r.status} ${r.body && r.body.message}`);
  r = await U(`/invoices/${I2.id}`, { status: "cancelled" }); rec("7.6 cancel the second invoice (nothing received on it)", r.status === 200 && r.body.invoice.status === "cancelled", `status ${r.status}`);
  {
    const live = await one("SELECT ROUND(SUM(gross),2) billed, ROUND(SUM(received),2) received FROM gov_invoices WHERE contract_id=? AND status<>'cancelled'", [C.id]);
    const card = await G(`/contracts/${C.id}/money`), page = await G(`/contracts/${C.id}`), reg = await G("/contracts?tab=All"), rpt = await G(`/reports/collections?contract=${C.id}`), cr = await G(`/contracts/${C.id}/reports/invoiced`);
    const row = reg.body.contracts.find((x) => x.id === C.id);
    const vals = { sql: Number(live.billed), card: card.body.totals.billed, header: page.body.contract.billed_amount, money_block: page.body.money.invoiced, register: row.billed_amount, collections: rpt.body.totals.gross, contract_report: cr.body.totals.gross };
    rec("7.7 after a cancel, Billed is one figure on the card, header, register, Collections and the contract report", Object.values(vals).every((x) => near(x, live.billed)), JSON.stringify(vals));
    sq.billed = live.billed; sq.received = live.received;
  }
  // bills
  r = await P("/bills", { contract_id: C.id, bill_no: `QA-TEST-BILL-${ts}`, period_from: "2026-10-16", period_to: "2026-11-15", amount: 100000 }); const B = r.body && r.body.bill;
  rec("8.1 create bill", r.status === 200 && B && near(B.gst_pct, 5) && B.status === "Created", `status ${r.status} id ${B && B.id} gst ${B && B.gst_pct}`);
  r = await P("/bills", { contract_id: C.id, bill_no: `QA-TEST-BILL-${ts}`, period_from: "2026-10-16", period_to: "2026-11-15", amount: 100000 });
  rec("8.1b same bill number again refused", r.status >= 400 && r.status < 500, `status ${r.status} ${r.body && (r.body.message || "CREATED bill " + (r.body.bill && r.body.bill.id))}`);
  const dupBillId = r.status === 200 && r.body.bill ? r.body.bill.id : null;
  r = await P("/bills", { contract_id: C.id, bill_no: `QA-TEST-BILL-${ts}-S`, period_from: "2026-10-16", period_to: "2026-11-15", amount: 5000 });
  rec("8.1c second bill for the same contract and period refused without the tick", r.status === 409, `status ${r.status} ${r.body && (r.body.message || "CREATED " + (r.body.bill && r.body.bill.id))}`);
  if (r.status === 200 && r.body.bill) await db.query("DELETE FROM gov_bills WHERE id=? AND bill_no LIKE 'QA-TEST%'", [r.body.bill.id]);
  r = await U(`/bills/${B.id}`, { set_status: "Submitted" }); rec("8.2 submit without the pack refused", r.status === 400, `status ${r.status} ${r.body && r.body.message}`);
  r = await U(`/bills/${B.id}`, { pack_logbook: 1, pack_pf: 1, pack_salary: 1, pack_gst_invoice: 1, set_status: "Submitted" }); rec("8.3 submit with the pack", r.status === 200 && r.body.bill.status === "Submitted", `status ${r.status} ${r.body.bill && r.body.bill.status}`);
  r = await U(`/bills/${B.id}`, { set_status: "Query raised", query_note: "QA-TEST query" }); rec("8.4 query raised", r.status === 200 && r.body.bill.status === "Query raised", `status ${r.status}`);
  r = await U(`/bills/${B.id}`, { set_status: "Solved" }); rec("8.5 solved", r.status === 200 && r.body.bill.status === "Solved", `status ${r.status}`);
  r = await U(`/bills/${B.id}`, { set_status: "Paid" }); rec("8.6 Paid without UTR refused", r.status === 400, `status ${r.status}`);
  r = await U(`/bills/${B.id}`, { set_status: "Paid", utr: `QATESTUTR${ts}`, paid_on: "2026-11-28" }); rec("8.7 Paid with UTR", r.status === 200 && r.body.bill.status === "Paid" && near(r.body.bill.paid_amount, 100000), `status ${r.status} paid ${r.body.bill && r.body.bill.paid_amount}`);
  r = await G("/bills"); rec("8.8 bills list: no duplicate rows", r.status === 200 && dupScan(r.body, "bills").length === 0, `${r.body.bills.length} bills; ${dupScan(r.body, "bills").join("; ") || "no duplicates"}`);
  const afterBill = await G(`/contracts/${C.id}`);
  rec("8.9 a Paid bill does not add to Received (invoice is the money record)", near(afterBill.body.contract.received_amount, sq.received), `received still ${afterBill.body.contract.received_amount}`);
  // tenders
  r = await P("/tenders", { bid_id: `QA-TEST-BID-${ts}`, department_name: `QA-TEST Dept B ${ts}`, est_value_yearly: 720000, emd_amount: 20000, due_date: "2026-12-31" }); const TN = r.body && r.body.tender;
  rec("9.1 create tender", r.status === 200 && TN && TN.stage === "Found", `status ${r.status} id ${TN && TN.id}`);
  r = await P("/tenders", { bid_id: `QA-TEST-BID-${ts}`, department_name: "QA-TEST again" });
  rec("9.1b same bid number again refused", r.status >= 400 && r.status < 500, `status ${r.status} ${r.body && (r.body.message || "CREATED tender " + (r.body.tender && r.body.tender.id))}`);
  const dupTenderId = r.status === 200 && r.body.tender ? r.body.tender.id : null;
  r = await U(`/tenders/${TN.id}`, { stage: "Bogus" }); rec("9.2 unknown stage refused", r.status === 400, `status ${r.status}`);
  r = await U(`/tenders/${TN.id}`, { stage: "Won" }); rec("9.3 stage Won", r.status === 200 && r.body.tender.stage === "Won", `status ${r.status}`);
  r = await P(`/tenders/${TN.id}/convert`, { gemc_no: `QA-TEST-GEMC-CONV-${ts}` }); const C2 = r.body && r.body.contract;
  rec("9.4 convert to contract", r.status === 200 && C2 && near(C2.monthly_rate, 60000) && near(C2.emd_amount, 20000) && C2.customer_id === C.customer_id, `status ${r.status} contract ${C2 && C2.id} rate ${C2 && C2.monthly_rate} dept ${C2 && C2.customer_id} (first contract dept ${C.customer_id})`);
  r = await P(`/tenders/${TN.id}/convert`, { gemc_no: `QA-TEST-GEMC-CONV-${ts}-X` }); rec("9.5 second convert refused", r.status === 400, `status ${r.status} ${r.body && r.body.message}`);
  r = await G("/tenders"); rec("9.6 tenders list: no duplicate rows", dupScan(r.body, "tenders").length === 0, `${r.body.tenders.length} tenders`);
  // BG
  r = await P(`/contracts/${C.id}/bg`, { bg_no: `QA-TEST-BG-${ts}`, bank: "QA-TEST Bank", amount: 43200, issued_date: "2026-04-01", expiry_date: "2028-06-30" }); const BG = r.body && r.body.bg;
  rec("10.1 lodge BG", r.status === 200 && BG && near(BG.pct_of_contract, 3), `status ${r.status} id ${BG && BG.id} pct ${BG && BG.pct_of_contract}`);
  r = await P(`/contracts/${C.id}/bg`, { bg_no: `QA-TEST-BG-${ts}`, bank: "QA-TEST Bank", amount: 43200 });
  rec("10.1b same BG number again refused", r.status >= 400 && r.status < 500, `status ${r.status} ${r.body && (r.body.message || "CREATED bg " + (r.body.bg && r.body.bg.id))}`);
  const dupBgId = r.status === 200 && r.body.bg ? r.body.bg.id : null;
  r = await call("PATCH", `/gov/contracts/${C.id}/bg/${BG.id}`, { notes: "QA-TEST note" }); rec("10.2 edit BG", r.status === 200, `status ${r.status}`);
  r = await G("/bg"); const bgRow = (r.body.bgs || []).find((x) => x.id === BG.id); rec("10.3 BG register", r.status === 200 && bgRow && bgRow.computedStatus === "Active" && dupScan(r.body, "bg").length === 0, `row ${bgRow && bgRow.computedStatus}; ${dupScan(r.body, "bg").join("; ") || "no duplicates"}`);
  // deployment + logbook + attendance (deployments have no create API: a QA-TEST vehicle through the master, the deployment row by SQL)
  r = await call("POST", "/core/vehicles", { registration_number: `QA99TE${ts.slice(-4)}`, vehicle_class: "Sedan", brand_model: "QA-TEST Car", ownership: "owned" }); const VEH = r.body && r.body.vehicle;
  rec("11.1 QA-TEST vehicle in the master", r.status === 200 && VEH, `status ${r.status} id ${VEH && VEH.id} ${r.body && r.body.message || ""}`);
  r = await call("POST", "/core/vehicles", { registration_number: `qa-99 te ${ts.slice(-4)}`, vehicle_class: "Sedan" }); rec("11.1b same registration, different spacing refused (409)", r.status === 409, `status ${r.status} ${r.body && r.body.message}`);
  const DRVPHONE = `90${ts}11`.slice(0, 10).padEnd(10, "7");
  r = await call("POST", "/core/drivers", { name: `QA-TEST Driver ${ts}`, phone_number: DRVPHONE, licence_number: `QA-DL-${ts}` }); const DRV = r.body && r.body.driver;
  rec("11.2 QA-TEST driver in the master", r.status === 200 && DRV, `status ${r.status} id ${DRV && DRV.id} ${r.body && r.body.message || ""}`);
  let depId = null, enrId = null;
  r = await P("/vehicles", { registration_number: `qa 99 te-${ts.slice(-4)}`, contract_id: C.id, deployed_from: "2026-10-16", driver_id: DRV && DRV.id });
  depId = r.body.deployment && r.body.deployment.id;
  rec("11.3 deploy the cab on the contract (found by registration, any spacing)", r.status === 200 && depId && r.body.deployment.km_limit === 2000 && r.body.deployment.log_token, `status ${r.status} deployment ${depId} ${r.body.message || ""}`);
  r = await P("/vehicles", { vehicle_id: VEH.id, contract_id: C.id }); rec("11.3b same cab on the same contract again refused (409)", r.status === 409, `status ${r.status} ${r.body && r.body.message}`);
  r = await P("/vehicles", { vehicle_id: VEH.id, contract_id: C2.id }); rec("11.3c same cab on a second running contract refused (409)", r.status === 409, `status ${r.status} ${r.body && r.body.message}`);
  r = await P("/vehicles", { vehicle_id: VEH.id, contract_id: C2.id, allow_overlap: true }); rec("11.3d ... and allowed with the tick", r.status === 200, `status ${r.status}`);
  const dep2 = r.body.deployment && r.body.deployment.id;
  r = await P("/drivers", { driver_id: DRV.id, contract_id: C.id, deployment_id: depId }); enrId = r.body.enrolment && r.body.enrolment.id;
  rec("11.3e enrol the driver on the contract", r.status === 200 && enrId, `status ${r.status} enrolment ${enrId} ${r.body.message || ""}`);
  r = await P("/drivers", { driver_id: DRV.id, contract_id: C.id }); rec("11.3f same driver on the same contract again refused (409)", r.status === 409, `status ${r.status} ${r.body && r.body.message}`);
  r = await P("/drivers", { phone_number: DRVPHONE, contract_id: C2.id }); rec("11.3g same driver (found by phone) on a second running contract refused (409)", r.status === 409, `status ${r.status} ${r.body && r.body.message}`);
  {
    const veh = await G("/vehicles"), drv = await G("/drivers");
    const mineV = veh.body.vehicles.filter((x) => x.vehicle_id === VEH.id), mineD = drv.body.drivers.filter((x) => x.driver_id === DRV.id);
    const sv = await one("SELECT COUNT(DISTINCT vehicle_id) n FROM gov_vehicle_deployments WHERE tenant_id=1"), sd = await one("SELECT COUNT(DISTINCT driver_id) n FROM gov_driver_enrolments WHERE tenant_id=1");
    rec("11.3h a cab on two contracts is ONE card on Vehicles, and the count is cabs", mineV.length === 1 && mineV[0].deployments === 2 && veh.body.total === Number(sv.n), `cards for the cab ${mineV.length}, deployments ${mineV[0] && mineV[0].deployments}, total ${veh.body.total} sql distinct ${sv.n}`);
    rec("11.3i Drivers lists each driver once, and the count is people", mineD.length === 1 && drv.body.total === Number(sd.n) && new Set(drv.body.drivers.map((x) => x.driver_id)).size === drv.body.drivers.length, `cards ${mineD.length}, total ${drv.body.total} sql distinct ${sd.n}`);
  }
  if (dep2) await db.query("DELETE FROM gov_vehicle_deployments WHERE id=?", [dep2]);
  r = await P(`/logbook/${depId}/entries`, { log_date: "2026-10-20", start_km: 1000, end_km: 1080, day_status: "Duty", remarks: "QA-TEST" }); const L1 = r.body && r.body.entry;
  rec("11.4 logbook day", r.status === 200 && L1 && L1.total_km === 80, `status ${r.status} id ${L1 && L1.id} km ${L1 && L1.total_km}`);
  r = await P(`/logbook/${depId}/entries`, { log_date: "2026-10-20", start_km: 1000, end_km: 1080 }); rec("11.5 same day again refused (409)", r.status === 409, `status ${r.status} ${r.body && r.body.message}`);
  r = await P(`/logbook/${depId}/entries`, { log_date: "2026-10-21", start_km: 1080, end_km: 1150, day_status: "Duty", remarks: "QA-TEST" }); const L2 = r.body && r.body.entry;
  r = await P(`/logbook/${depId}/entries`, { log_date: "2026-10-22", day_status: "On Leave", remarks: "QA-TEST" });
  r = await P(`/logbook/${depId}/entries`, { log_date: "2026-10-23", start_km: 500, end_km: 400 }); rec("11.6 closing below opening refused", r.status === 400, `status ${r.status}`);
  r = await U(`/logbook/entries/${L2.id}`, { end_km: 1160 }); rec("11.7 edit logbook day", r.status === 200 && r.body.entry.total_km === 80, `status ${r.status} km ${r.body.entry && r.body.entry.total_km}`);
  r = await G(`/logbook/${depId}`); rec("11.8 vehicle logbook", r.status === 200 && r.body.entries.length === 3 && r.body.summary.used === 160 && dupScan(r.body, "logbook").length === 0, `days ${r.body.entries && r.body.entries.length} used ${r.body.summary && r.body.summary.used}`);
  r = await G(`/logbook/${depId}/sheet?month=2026-10`); rec("11.9 printed sheet", r.status === 200, `status ${r.status}`);
  r = await G("/logbook"); rec("11.10 logbook list: no duplicate rows", r.status === 200 && dupScan(r.body, "logbook").length === 0, dupScan(r.body, "logbook").join("; ") || "none");
  r = await G(`/cycles/${CY.id}/attendance`); const att = (r.body.rows || []).find((x) => x.deployment_id === depId);
  rec("11.11 attendance from the logbook (2 duty days of 3 logged, 31-day cycle)", r.status === 200 && att && att.present_days === 2 && att.logged_days === 3 && r.body.total_days === 31, JSON.stringify(att) + ` total_days ${r.body.total_days}`);
  // company-wide reports JSON + CSV vs SQL
  const tid = 1;
  const sC = await one("SELECT ROUND(SUM(gross),2) gross, ROUND(SUM(received),2) received, ROUND(SUM(GREATEST(0, gross-IFNULL(it_tds,0)-IFNULL(gst_tds,0)-IFNULL(other_ded,0)-IFNULL(received,0))),2) pending, COUNT(*) n FROM gov_invoices WHERE tenant_id=? AND status<>'cancelled'", [tid]);
  const sCn = await one("SELECT COUNT(*) n FROM gov_invoices WHERE tenant_id=?", [tid]); sC.n = sCn.n;
  r = await G("/reports/collections"); const tc = r.body.totals;
  rec("12.1 Collections report equals SQL", near(tc.gross, sC.gross) && near(tc.received, sC.received) && near(tc.pending, sC.pending) && tc.count === Number(sC.n), `api ${JSON.stringify(tc)} sql ${JSON.stringify(sC)}`);
  let csv = await call("GET", "/gov/reports/collections?format=csv", null, { raw: true }); rec("12.2 Collections CSV", csv.status === 200 && /text\/csv/.test(csv.headers["content-type"]) && csv.text.split("\n").length === r.body.rows.length + 1, `lines ${csv.text.split("\n").length} rows ${r.body.rows.length}`);
  rec("12.2b Collections: no identical rows", dupScan(r.body.rows, "rows").length === 0, dupScan(r.body.rows, "rows").join("; ") || "none");
  const sP = await one("SELECT ROUND(SUM(amount),2) amount, ROUND(SUM(tds_amount),2) tds, COUNT(*) n FROM gov_payouts WHERE tenant_id=?", [tid]);
  r = await G("/reports/payouts"); const tp = r.body.totals;
  rec("12.3 Payouts report equals SQL", near(tp.amount, sP.amount) && near(tp.tds, sP.tds) && tp.count === Number(sP.n), `api ${JSON.stringify(tp)} sql ${JSON.stringify(sP)}`);
  csv = await call("GET", "/gov/reports/payouts?format=csv", null, { raw: true }); rec("12.4 Payouts CSV", csv.status === 200 && csv.text.split("\n").length === r.body.rows.length + 1, `lines ${csv.text.split("\n").length}`);
  const sPd = await one("SELECT ROUND(SUM(amount),2) amount, COUNT(*) n FROM gov_payouts WHERE tenant_id=? AND paid_on BETWEEN '2026-11-01' AND '2026-11-30'", [tid]);
  r = await G("/reports/payouts?from=2026-11-01&to=2026-11-30"); rec("12.5 Payouts with a date filter equals SQL", near(r.body.totals.amount, sPd.amount) && r.body.totals.count === Number(sPd.n), `api ${r.body.totals.amount}/${r.body.totals.count} sql ${sPd.amount}/${sPd.n} undated_excluded ${r.body.undated_excluded}`);
  const sN = await one("SELECT (SELECT ROUND(SUM(gross),2) FROM gov_invoices WHERE tenant_id=? AND status<>'cancelled') billed, (SELECT ROUND(SUM(received),2) FROM gov_invoices WHERE tenant_id=? AND status<>'cancelled') received, (SELECT ROUND(SUM(amount),2) FROM gov_payouts WHERE tenant_id=?) paid, (SELECT COUNT(*) FROM (SELECT contract_id FROM gov_invoices WHERE tenant_id=1 AND status<>'cancelled' UNION SELECT contract_id FROM gov_payouts WHERE tenant_id=1) x) n", [tid, tid, tid]);
  r = await G("/reports/pnl"); const tn = r.body.totals;
  rec("12.6 Contract P&L equals SQL", near(tn.billed, sN.billed) && near(tn.received, sN.received) && near(tn.paid, sN.paid) && near(tn.margin, sN.received - sN.paid) && tn.count === Number(sN.n), `api ${JSON.stringify(tn)} sql ${JSON.stringify(sN)}`);
  csv = await call("GET", "/gov/reports/pnl?format=csv", null, { raw: true }); rec("12.7 P&L CSV", csv.status === 200 && csv.text.split("\n").length === r.body.rows.length + 1, `lines ${csv.text.split("\n").length}`);
  const sE = await one("SELECT ROUND(SUM(p.amount),2) invested, COUNT(DISTINCT p.contract_id) n FROM gov_payouts p LEFT JOIN gov_invoices i ON i.id=p.invoice_id WHERE p.tenant_id=? AND (i.id IS NULL OR i.status='cancelled' OR COALESCE(i.received,0)=0)", [tid]);
  r = await G("/reports/exposure"); rec("12.8 Exposure report equals SQL", near(r.body.totals.invested, sE.invested) && r.body.totals.count === Number(sE.n), `api ${JSON.stringify(r.body.totals)} sql ${JSON.stringify(sE)}`);
  csv = await call("GET", "/gov/reports/exposure?format=csv", null, { raw: true }); rec("12.9 Exposure CSV", csv.status === 200 && csv.text.split("\n").length === r.body.rows.length + 1, `lines ${csv.text.split("\n").length}`);
  r = await G("/reports/departments"); csv = await call("GET", "/gov/reports/departments?format=csv", null, { raw: true });
  const sDp = await one("SELECT ROUND(SUM(gross),2) billed, ROUND(SUM(GREATEST(0, gross-IFNULL(it_tds,0)-IFNULL(gst_tds,0)-IFNULL(other_ded,0)-IFNULL(received,0))),2) outstanding FROM gov_invoices WHERE tenant_id=1 AND status<>'cancelled'");
  rec("12.10 By department report equals SQL, JSON and CSV", r.status === 200 && near(r.body.totals.billed, sDp.billed) && near(r.body.totals.outstanding, sDp.outstanding) && csv.status === 200 && csv.text.split("\n").length === r.body.rows.length + 1, `api ${JSON.stringify(r.body.totals)} sql ${JSON.stringify(sDp)}`);
  // contract reports + shares
  r = await G(`/contracts/${C.id}/reports`); const types2 = r.body.types || [];
  rec("13.1 contract report pickers", r.status === 200 && types2.length >= 9, `types ${types2.join(",")} vendors ${JSON.stringify((r.body.vendors || []).map((v) => v.name || v))}`.slice(0, 280));
  let okAll = true, ev = [];
  for (const t of types2) {
    const q = t === "vendor-statement" ? `?vendor=${encodeURIComponent(`QA-TEST Vendor ${ts}`)}` : "";
    const j = await G(`/contracts/${C.id}/reports/${t}${q}`); const c2 = await call("GET", `/gov/contracts/${C.id}/reports/${t}${q ? q + "&" : "?"}format=csv`, null, { raw: true });
    const good = j.status === 200 && c2.status === 200 && /text\/csv/.test(c2.headers["content-type"] || "");
    if (!good) okAll = false; ev.push(`${t}:${j.status}/${c2.status}`);
  }
  rec("13.2 nine contract reports, JSON and CSV", okAll, ev.join(" "));
  r = await G(`/contracts/${C.id}/reports/invoiced`); rec("13.3 contract Invoiced report equals SQL", JSON.stringify(r.body.totals || {}).includes(String(Math.round(sq.billed))) , `totals ${JSON.stringify(r.body.totals).slice(0, 200)} sql billed ${sq.billed}`);
  r = await P(`/contracts/${C.id}/shares`, { vendor: `QA-TEST Vendor ${ts}`, days: 7 }); const SH = r.body;
  rec("13.4 make a vendor statement link", r.status === 200 && SH.token, `status ${r.status} ${r.body && r.body.message || ""}`);
  if (SH && SH.token) {
    r = await call("GET", `/duty/share/${SH.token}`, null, { auth: false, prefix: "" }); rec("13.5 public link opens", r.status === 200, `status ${r.status}`);
    r = await G(`/contracts/${C.id}/shares`); rec("13.6 links list", r.status === 200 && r.body.shares.length >= 1 && dupScan(r.body, "shares").length === 0, `${r.body.shares.length} link(s)`);
    r = await D(`/contracts/${C.id}/shares/${SH.share.id}`); const st = await call("GET", `/duty/share/${SH.token}`, null, { auth: false, prefix: "" });
    rec("13.7 stop the link", r.status === 200 && r.body.share.status === "stopped" && st.status !== 200, `status ${r.status} public now ${st.status}`);
  }
  // overview / lists
  r = await G("/overview"); const k = Object.fromEntries(r.body.kpis.map((x) => [x.label, x.val]));
  const sO = await one("SELECT ROUND(SUM(gross),2) billed, ROUND(SUM(received),2) received, ROUND(SUM(GREATEST(0, gross-IFNULL(it_tds,0)-IFNULL(gst_tds,0)-IFNULL(other_ded,0)-IFNULL(received,0))),2) outstanding FROM gov_invoices WHERE tenant_id=1 AND status<>'cancelled'");
  rec("14.1 Dashboard Billed / Outstanding equal SQL", near(k["Billed to date"], sO.billed) && near(k["Outstanding"], sO.outstanding) && near(r.body.received, sO.received), `api billed ${k["Billed to date"]} outstanding ${k["Outstanding"]} sql ${JSON.stringify(sO)}`);
  const sRun = await one("SELECT COUNT(*) n FROM gov_contracts WHERE tenant_id=1 AND status='Running'"); rec("14.2 Dashboard running contracts equals SQL", Number(k["Running contracts"]) === Number(sRun.n), `api ${k["Running contracts"]} sql ${sRun.n}`);
  const moneyTiles = r.body.kpis.filter((x) => x.money).map((x) => `${x.label}=${Math.round(x.val)}`);
  const sPaid = await one("SELECT ROUND(SUM(amount),2) paid FROM gov_payouts WHERE tenant_id=1");
  rec("14.3 Dashboard: one receivable tile, and 'Paid to vendors' equals SQL (no tile from the archived sheet or the Zoho mirror)", !("Pending to receive" in k) && !("Invested with vendors" in k) && near(k["Paid to vendors"], sPaid.paid), moneyTiles.join(" | "));
  const sDuty = await one("SELECT COUNT(DISTINCT d.vehicle_id) n FROM gov_vehicle_deployments d JOIN gov_contracts c ON c.id=d.contract_id WHERE d.tenant_id=1 AND c.status IN ('Running','Expiring')");
  rec("14.3b Dashboard 'Vehicles on duty' counts cabs on running contracts, each once", Number(k["Vehicles on duty"]) === Number(sDuty.n), `api ${k["Vehicles on duty"]} sql ${sDuty.n}`);
  const sFlow = await one("SELECT ROUND(IFNULL(SUM(received),0)) v FROM gov_invoices WHERE tenant_id=1 AND status<>'cancelled' AND received_on >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 11 MONTH), '%Y-%m-01') AND received_on <= LAST_DAY(CURDATE())");
  const flowSum = (r.body.moneyFlow || []).reduce((s2, m) => s2 + m.received, 0);
  rec("14.3c Dashboard money flow (12 months received) equals SQL on the live invoices", Math.abs(flowSum - Number(sFlow.v)) <= 12, `api ${flowSum} sql ${sFlow.v}`);
  const bs = (r.body.byStatus || []).reduce((s, x) => s + x.count, 0); const sB = await one("SELECT COUNT(*) n FROM gov_bills WHERE tenant_id=1");
  rec("14.4 Dashboard 'Bills by status' shows every bill", bs === Number(sB.n), `dashboard shows ${bs} of ${sB.n} bills`);
  r = await G("/recon");
  const sAr = await one("SELECT COUNT(*) n, ROUND(SUM(IFNULL(invoice_amount,0)),2) inv, ROUND(SUM(IFNULL(driver_payment,0)),2) paid FROM gov_payment_lines WHERE tenant_id=1");
  const ar = r.body.archive || [];
  rec("14.5b Archive page shows the old sheet itself and equals SQL", ar.reduce((s2, x) => s2 + x.lines, 0) === Number(sAr.n) && near(ar.reduce((s2, x) => s2 + x.invoiced, 0), sAr.inv) && near(ar.reduce((s2, x) => s2 + x.paid, 0), sAr.paid), `lines ${ar.reduce((s2, x) => s2 + x.lines, 0)} sql ${sAr.n} invoiced ${ar.reduce((s2, x) => s2 + x.invoiced, 0).toFixed(2)} sql ${sAr.inv}`);
  const rk = Object.fromEntries(r.body.kpis.map((x) => [x.label, x.val]));
  rec("14.5 Recon totals equal SQL", near(rk["Billed to date"], sO.billed) && near(rk["Received"], sO.received) && near(rk["Outstanding"], sO.outstanding), `api ${JSON.stringify(rk)}`.slice(0, 200));
  for (const p of ["/contracts", "/contracts?tab=All", "/departments", "/vendors", "/drivers", "/vehicles", "/onboarding", "/logbook/options"]) {
    r = await G(p); const d = dupScan(r.body, p); rec(`14.6 list ${p}: 200 and no duplicate rows`, r.status === 200 && d.length === 0, d.join("; ") || `status ${r.status}`);
  }
  r = await G("/contracts?tab=All"); const mine = r.body.contracts.find((x) => x.id === C.id);
  rec("14.7 register row equals money card", mine && near(mine.billed_amount, sq.billed) && near(mine.received_amount, sq.received), `billed ${mine && mine.billed_amount}`);
  const sumReg = r.body.contracts.reduce((s, x) => s + Number(x.billed_amount || 0), 0); rec("14.8 register total billed equals Dashboard (no contract counted twice)", near(sumReg, sO.billed), `register ${sumReg.toFixed(2)} sql ${sO.billed}`);
  r = await G("/departments"); const sumDep = r.body.departments.reduce((s, x) => s + Number(x.outstanding || 0), 0);
  const sNoDept = await one("SELECT ROUND(IFNULL(SUM(GREATEST(0, i.gross-IFNULL(i.it_tds,0)-IFNULL(i.gst_tds,0)-IFNULL(i.other_ded,0)-IFNULL(i.received,0))),0),2) o FROM gov_invoices i JOIN gov_contracts c ON c.id=i.contract_id LEFT JOIN customers cu ON cu.id=c.customer_id AND cu.segment='government' WHERE i.tenant_id=1 AND i.status<>'cancelled' AND cu.id IS NULL");
  rec("14.9 Departments outstanding + contracts with no department = Dashboard outstanding", near(sumDep + Number(sNoDept.o), sO.outstanding), `departments ${sumDep.toFixed(2)} + no-department ${sNoDept.o} vs ${sO.outstanding}`);
  // stints, archive line, lookup
  r = await P(`/contracts/${C.id}/vendors`, { name: `QA-TEST Vendor ${ts}`, vehicle_no: `QA99TE${ts.slice(-4)}`, from_date: "2026-10-16", agreed_amount: 45000 }); const S1 = r.body.stint;
  const r2 = await P(`/contracts/${C.id}/vendors`, { name: `QA-TEST Vendor ${ts}`, vehicle_no: `QA99TE${ts.slice(-4)}`, from_date: "2026-10-16" });
  rec("15.1 vendor stint, and the same stint twice returns the first", r.status === 200 && S1 && r2.body.stint && r2.body.stint.id === S1.id, `stint ${S1 && S1.id} again ${r2.body.stint && r2.body.stint.id}`);
  const r3 = await P(`/contracts/${C.id}/vendors`, { name: `qa-test vendor ${ts} `, vehicle_no: `qa 99 te ${ts.slice(-4)}`, from_date: "2026-10-16" });
  rec("15.1b same stint typed with different case/spacing is not added twice", r3.body.stint && r3.body.stint.id === S1.id, `first ${S1 && S1.id} now ${r3.body.stint && r3.body.stint.id}`);
  if (r3.body.stint && r3.body.stint.id !== S1.id) await D(`/contracts/${C.id}/vendors/${r3.body.stint.id}`);
  r = await P(`/contracts/${C.id}/payments`, { invoice_no: `QA-TEST-ARCH-${ts}`, invoice_amount: 1000, driver_name: "QA-TEST archive line" }); const LN = r.body.line;
  rec("15.2 archive sheet line add", r.status === 200 && LN, `status ${r.status} id ${LN && LN.id}`);
  const m2 = await G(`/contracts/${C.id}/money`); rec("15.3 an archive line does not change the live totals", near(m2.body.totals.billed, sq.billed), `billed ${m2.body.totals.billed}`);
  r = await D(`/contracts/${C.id}/payments/${LN.id}`); rec("15.4 archive line delete", r.status === 200, `status ${r.status}`);
  r = await D(`/contracts/${C.id}/vendors/${S1.id}`); rec("15.5 stint delete", r.status === 200, `status ${r.status}`);
  r = await G(`/lookup?kind=vehicle&q=qa 99 te ${ts.slice(-4)}`.replace(/ /g, "%20")); rec("15.6 lookup finds the cab whatever the spacing", r.status === 200 && r.body.results.length === 1, `results ${r.body.results && r.body.results.length}`);
  r = await G("/invoices"); rec("15.7 bare path answers JSON 404", r.status === 404 && r.body && r.body.ok === false, `status ${r.status}`);
  // enrolment duplicate through the API
  if (enrId && DRV) {
    const [e2] = await db.query("INSERT INTO gov_driver_enrolments (tenant_id, driver_id, contract_id, enrolled_on, created_at, updated_at) VALUES (1,?,?, '2026-10-16', NOW(), NOW())", [DRV.id, C2 ? C2.id : null]);
    r = await G(`/lookup/duplicates?kind=driver&phone=${DRVPHONE}&name=x`);
    rec("16.0 duplicate lookup finds a driver by phone", r.status === 200 && (r.body.blocking || []).some((x) => x.id === DRV.id), `status ${r.status} ${JSON.stringify(r.body).slice(0, 140)}`);
    r = await call("PATCH", `/gov/drivers/${e2.insertId}`, { contract_id: C.id });
    rec("16.1 moving an enrolment onto a contract where the driver is already enrolled is refused", r.status === 409, `status ${r.status} ${r.body && (r.body.message || "ACCEPTED")}`);
    await db.query("DELETE FROM gov_driver_enrolments WHERE id=?", [e2.insertId]);
  }
  // clean the duplicates the old code let in
  if (dupBillId) await db.query("DELETE FROM gov_bills WHERE id=? AND bill_no LIKE 'QA-TEST%'", [dupBillId]);
  if (dupTenderId) await db.query("DELETE FROM gov_tenders WHERE id=? AND bid_id LIKE 'QA-TEST%'", [dupTenderId]);
  if (dupBgId) await db.query("DELETE FROM gov_bank_guarantees WHERE id=? AND bg_no LIKE 'QA-TEST%'", [dupBgId]);
  await db.end();
  const fails = results.filter((x) => !x.pass);
  console.log(`\nSUMMARY ${results.length} steps, ${results.length - fails.length} pass, ${fails.length} fail`);
  for (const f of fails) console.log(`  FAIL ${f.step} :: ${f.evidence}`);
  console.log("IDS " + JSON.stringify({ contract: C.id, converted: C2 && C2.id, invoice1: I1.id, invoice2: I2 && I2.id, cycle: CY.id, bill: B.id, tender: TN.id, bg: BG.id, vehicle: VEH && VEH.id, driver: DRV && DRV.id, deployment: depId, enrolment: enrId }));
  require("fs").writeFileSync(path.join(require("os").tmpdir(), `zf-gov-regress-${process.argv[3] || "run"}.json`), JSON.stringify(results, null, 1));
})().catch((e) => { console.error("ABORT", e); process.exit(1); });
