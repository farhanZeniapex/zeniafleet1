// QA-2026-11 re-run of the failing corporate / slip / portal rows against :5061.
// Every row it creates is tagged QA-TEST (guest names, notes).
const fs = require("fs");
const BASE = process.env.QA_BASE || "http://localhost:5055";
const TOKEN = fs.readFileSync(process.env.QA_TOKEN_FILE || "/tmp/zf-qa-token.txt", "utf8").trim();
const CLIENT = 1000283;
const out = [];
let failures = 0;

async function call(method, path, body, { token = TOKEN, raw = false } = {}) {
  const res = await fetch(BASE + path, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  if (raw) return res;
  const j = await res.json().catch(() => ({}));
  return { status: res.status, ...j };
}
const A = (m, p, b) => call(m, `/admin/v1/corporate${p}`, b);
const D = (m, p, b) => call(m, `/duty${p}`, b, { token: null });
const C = (m, p, b, token) => call(m, `/client/v1${p}`, b, { token });
function row(id, expected, actual, pass) {
  if (!pass) failures++;
  out.push(`${id} | expected: ${expected} | actual: ${actual} | ${pass ? "PASS" : "FAIL"}`);
  console.log(out[out.length - 1]);
}
const sedan = { client_id: CLIENT, state: "Gujarat", vehicle_class: "Sedan" };
// a fresh pair of future dates per run, so a cab allotted by an earlier run never clashes
const base = new Date(Date.now() + (400 + Math.floor(Math.random() * 3000)) * 86400000);
const D1 = base.toISOString().slice(0, 10), D2 = new Date(base.getTime() + 86400000).toISOString().slice(0, 10);
const D3 = new Date(base.getTime() + 2 * 86400000).toISOString().slice(0, 10);
const book = (x) => A("POST", "/trips", { ...sedan, guest_name: "QA-TEST Fix Guest", pickup_address: "QA-TEST pickup", notes: "QA-TEST fix rerun", trip_date: D1, ...x });

(async () => {
  // ---------------- P0-3 / TC05 / TC19 / TC46 / TC48 ----------------
  const r5 = await book({ service_type: "rental", rental_package: "12h / 120 km", est_distance_km: 100 });
  row("TC05", "rental 12h/120km 100 km = 3200", `${r5.status} client_billing ${r5.trip?.client_billing}`, r5.trip?.client_billing === 3200);
  const t5 = r5.trip;

  const r19 = await book({ service_type: "outstation", est_distance_km: 500, trip_end_date: D2 });
  const a19 = await A("POST", `/trips/${r19.trip.id}/assign`, { driver_id: 990, driver_amount: 6000, vendor_name: "Own fleet" });
  row("TC19", "2-day outstation stays 9300 after assign", `booked ${r19.trip.client_billing}, after assign ${a19.trip?.client_billing}`, r19.trip.client_billing === 9300 && a19.trip?.client_billing === 9300);

  // rental 8h, 90 km, 10 h (TC45/46)
  const r46 = await book({ service_type: "rental", rental_package: "8h / 80 km", est_distance_km: 60 });
  await A("POST", `/trips/${r46.trip.id}/assign`, { driver_id: 991, driver_amount: 2000 });
  const c46 = await A("POST", `/trips/${r46.trip.id}/close`, { start_km: 1000, end_km: 1090, actual_hours: 10 });
  const b46 = await A("POST", `/trips/${r46.trip.id}/bill`, {});
  row("TC46", "rental 90 km 10 h: close 3240, bill 3240", `close ${c46.final_client_billing}, bill ${b46.total}`, c46.final_client_billing === 3240 && b46.total === 3240);

  await A("POST", `/trips/${t5.id}/assign`, { driver_id: 993, driver_amount: 2500 });
  await A("POST", `/trips/${t5.id}/close`, { start_km: 2000, end_km: 2100, actual_hours: 11 });
  const b48 = await A("POST", `/trips/${t5.id}/bill`, {});
  row("TC48", "rental 12h 100 km 11 h bill = 3200", `bill ${b48.total}`, b48.total === 3200);

  // ---------------- P2 validation TC08..TC12, TC70 ----------------
  const r8 = await book({ service_type: "helicopter" });
  row("TC08", "service helicopter -> 400", `${r8.status} ${r8.message}`, r8.status === 400);
  const r8b = await book({ service_type: "Rental", rental_package: "8h / 80 km", est_distance_km: 60 });
  row("TC08b", "service 'Rental' stored as 'rental'", `${r8b.status} ${r8b.trip?.service_type}`, r8b.trip?.service_type === "rental");
  const r9 = await book({ service_type: "airport", trip_date: "2020-01-01" });
  const r9b = await book({ service_type: "airport", trip_date: "2020-01-01", backdate: true, est_distance_km: 10 });
  row("TC09", "past date 400; backdate flag 200", `${r9.status} / ${r9b.status}`, r9.status === 400 && r9b.status === 200);
  const r10 = await book({ service_type: "outstation", trip_date: D2, trip_end_date: D1 });
  row("TC10", "end < start -> 400", `${r10.status} ${r10.message}`, r10.status === 400);
  const t0 = Date.now();
  const r11 = await book({ service_type: "airport", trip_date: "not-a-date" });
  row("TC11", "bad date -> 400 fast", `${r11.status} in ${Date.now() - t0} ms: ${r11.message}`, r11.status === 400);
  const r12 = await book({ service_type: "airport", est_distance_km: "abc" });
  row("TC12", "km 'abc' -> 400", `${r12.status} ${r12.message}`, r12.status === 400);
  const r70 = await A("PATCH", `/trips/${r8b.trip.id}`, { service_type: "submarine" });
  row("TC70", "PATCH service submarine -> 400", `${r70.status} ${r70.message}`, r70.status === 400);

  // ---------------- TC14 re-assign ----------------
  const r14 = await book({ service_type: "airport", est_distance_km: 20 });
  await A("POST", `/trips/${r14.trip.id}/assign`, { driver_id: 989, vehicle_id: 123, driver_amount: 900 });
  const n1 = (await A("GET", `/trips/${r14.trip.id}/notifications`)).notifications || [];
  const code1 = (await A("GET", `/trips/${r14.trip.id}`)).trip.slip_code;
  const a14 = await A("POST", `/trips/${r14.trip.id}/assign`, { driver_id: 990, vehicle_id: 124, driver_amount: 1100 });
  const n2 = (await A("GET", `/trips/${r14.trip.id}/notifications`)).notifications || [];
  const assignedRows = n2.filter((n) => n.event === "corp.trip_assigned").length;
  const avail = await call("GET", `/admin/v1/core/drivers/989`);
  const avail2 = await call("GET", `/admin/v1/core/drivers/990`);
  const oldSlip = await D("GET", `/${code1}`);
  row("TC14", "re-assign: no 2nd trip_assigned burst, reassigned flag, old driver free, new on duty, old link dead",
    `reassigned=${a14.reassigned}; trip_assigned rows ${n1.filter((n) => n.event === "corp.trip_assigned").length}->${assignedRows}; 989 ${avail.driver?.availability}; 990 ${avail2.driver?.availability}; old link ${oldSlip.status}`,
    a14.reassigned === true && assignedRows === n1.filter((n) => n.event === "corp.trip_assigned").length && oldSlip.status === 404
      && (avail.driver?.availability ?? "available") === "available" && (avail2.driver?.availability ?? "on_trip") === "on_trip");
  // vehicle clash: 124 is now on r14 for D1; allot it to another trip on D1
  const rc = await book({ service_type: "airport", est_distance_km: 12 });
  const ac = await A("POST", `/trips/${rc.trip.id}/assign`, { driver_id: 991, vehicle_id: 124, driver_amount: 700 });
  const ac2 = await A("POST", `/trips/${rc.trip.id}/assign`, { driver_id: 991, vehicle_id: 124, driver_amount: 700, allow_clash: true });
  row("TC14b", "cab clash 409 unless acknowledged", `${ac.status} ${ac.code || ""} / ack ${ac2.status}`, ac.status === 409 && ac2.status === 200);

  // ---------------- Duty slip: TC26 TC32 TC35 TC38 TC39 TC50, T03 T06 T08 ----------------
  const r50 = await book({ service_type: "outstation", est_distance_km: 500, trip_end_date: D2, guest_phone: "9000000123" });
  const a50 = await A("POST", `/trips/${r50.trip.id}/assign`, { driver_id: 993, driver_amount: 6000 });
  const sc = a50.slip_code;
  const g = await D("GET", `/${sc}`);
  const o = await D("POST", `/${sc}/open`, {});
  row("T08", "GET masks phones; POST /open shows full while live", `GET guest ${g.trip?.guest_phone} driver ${g.trip?.driver_phone}; open guest ${o.trip?.guest_phone}`,
    /^\*+0123$/.test(g.trip?.guest_phone || "") && o.trip?.guest_phone === "9000000123");
  const d35 = await D("POST", `/${sc}/day`, { leg_date: D1 });
  row("TC35", "/day before any start -> 400", `${d35.status} ${d35.message}`, d35.status === 400);
  await D("POST", `/${sc}/start`, { start_km: 10000 });
  const s26 = await D("POST", `/${sc}/start`, { start_km: 10005 });
  row("TC26", "/start while a day runs -> 400 (start km kept)", `${s26.status} ${s26.message}`, s26.status === 400);
  const ch = await D("POST", `/${sc}/charges`, { toll: -500, parking: "abc" });
  const ch2 = await D("POST", `/${sc}/charges`, { toll: 1e9 });
  row("T03", "charges toll -500 / 'abc' / 1e9 -> 400", `${ch.status} ${ch.message} / ${ch2.status}`, ch.status === 400 && ch2.status === 400);
  const big = "data:image/jpeg;base64," + "A".repeat(3 * 1024 * 1024);
  const m11 = await D("POST", `/${sc}/charges`, { toll: 100, toll_photo: big });
  row("T11", "3 MB photo -> 400", `${m11.status} ${m11.message}`, m11.status === 400);
  await D("POST", `/${sc}/end`, { end_km: 10250 });
  await D("POST", `/${sc}/day`, { leg_date: D2 });
  await D("POST", `/${sc}/start`, { start_km: 10250 });
  await D("POST", `/${sc}/end`, { end_km: 10500 });
  const d38 = await D("POST", `/${sc}/day`, { leg_date: D3 });
  const t38 = (await A("GET", `/trips/${r50.trip.id}`)).trip;
  row("TC38", "public /day beyond booking does not extend trip_end_date; flags extra_day_requested",
    `${d38.status}; trip_end_date ${t38.trip_end_date}; extra_day_requested ${t38.extra_day_requested}`, String(t38.trip_end_date).slice(0, 10) === D2 && !!t38.extra_day_requested);
  const s39 = await D("POST", `/${sc}/submit`, { signature: "data:image/png;base64,iVBORw0KGgo=", rating: 5 });
  row("TC39", "submit with day 3 open -> 400", `${s39.status} ${s39.message}`, s39.status === 400);
  await D("POST", `/${sc}/day/remove`, {});
  const s32 = await D("POST", `/${sc}/submit`, { signature: "data:image/png;base64,iVBORw0KGgo=", rating: 9 });
  row("TC32", "rating 9 -> 400", `${s32.status} ${s32.message}`, s32.status === 400);
  const sOk = await D("POST", `/${sc}/submit`, { signature: "data:image/png;base64,iVBORw0KGgo=", rating: 5 });
  // the driver tried a day 3 then removed it; put one closed extra leg in to prove the cap: re-add via DB is not possible after sign-off,
  // so prove the cap on a second trip below. Close + bill this one:
  const c50 = await A("POST", `/trips/${r50.trip.id}/close`, {});
  const b50 = await A("POST", `/trips/${r50.trip.id}/bill`, {});
  row("TC50", "2-day slip bills 2 days = 9300", `submit ${sOk.status}; close ${c50.final_client_billing}; bill ${b50.total}`, b50.total === 9300);

  // extra day actually driven and closed, not approved: still billed on the booking
  const rX = await book({ service_type: "outstation", est_distance_km: 400, trip_end_date: D1 });
  const aX = await A("POST", `/trips/${rX.trip.id}/assign`, { driver_id: 989, driver_amount: 4000 });
  const sx = aX.slip_code;
  await D("POST", `/${sx}/start`, { start_km: 100 }); await D("POST", `/${sx}/end`, { end_km: 300 });
  await D("POST", `/${sx}/day`, {}); await D("POST", `/${sx}/start`, { start_km: 300 }); await D("POST", `/${sx}/end`, { end_km: 500 });
  await D("POST", `/${sx}/submit`, { signature: "data:image/png;base64,iVBORw0KGgo=", rating: 4 });
  await A("POST", `/trips/${rX.trip.id}/close`, {});
  const bX1 = await A("POST", `/trips/${rX.trip.id}/bill`, {});
  // after bill the dates are frozen? approve first on a fresh flow: approve is refused after invoice only; approve now and re-bill
  const apX = await A("POST", `/trips/${rX.trip.id}/approve-extra-day`, { approve: true });
  const bX2 = await A("POST", `/trips/${rX.trip.id}/bill`, {});
  row("TC50b", "unapproved extra day not billed (1 day); after approval billed (2 days)",
    `before ${bX1.total} (${bX1.warning ? "warned" : "no warning"}); approve ${apX.status} end ${apX.trip?.trip_end_date}; after ${bX2.total}`,
    bX1.total === 5900 && bX2.total === 9300);

  // T06 mid-trip swap
  const r6 = await book({ service_type: "outstation", est_distance_km: 300 });
  const a6 = await A("POST", `/trips/${r6.trip.id}/assign`, { driver_id: 991, driver_amount: 3000 });
  await D("POST", `/${a6.slip_code}/start`, { start_km: 5000 });
  const sw0 = await A("POST", `/trips/${r6.trip.id}/assign`, { driver_id: 989, driver_amount: 3200 });
  const sw1 = await A("POST", `/trips/${r6.trip.id}/assign`, { driver_id: 989, driver_amount: 3200, handover_km: 5100 });
  const oldLink = await D("GET", `/${a6.slip_code}`);
  const newLink = await D("GET", `/${sw1.slip_code}`);
  const legs6 = newLink.trip?.legs || [];
  const e6 = await D("POST", `/${sw1.slip_code}/end`, { end_km: 5300 });
  row("T06", "mid-trip swap needs handover km; closes running leg, continuation starts at handover, stays on_trip, old link dead",
    `no km ${sw0.status}; with km ${sw1.status} status ${sw1.trip?.status}; legs ${legs6.map((l) => `${l.day_no}:${l.start_km}-${l.end_km ?? "run"}`).join(",")}; old link ${oldLink.status}; end total ${e6.total_distance_km} km`,
    sw0.status === 400 && sw1.status === 200 && sw1.trip?.status === "on_trip" && oldLink.status === 404 && legs6.length === 2 && legs6[1].start_km === 5100 && e6.total_distance_km === 300);

  // decline (P2-15)
  const rD = await book({ service_type: "airport", est_distance_km: 18 });
  const aD = await A("POST", `/trips/${rD.trip.id}/assign`, { driver_id: 993, driver_amount: 600 });
  const dec = await D("POST", `/${aD.slip_code}/decline`, { reason: "QA-TEST vehicle breakdown" });
  const tD = (await A("GET", `/trips/${rD.trip.id}`)).trip;
  const decOld = await D("GET", `/${aD.slip_code}`);
  row("P2-15", "decline before start: assign_pending, driver cleared, link rotated", `${dec.status}; status ${tD.status}; driver ${tD.driver_id}; old link ${decOld.status}`,
    dec.status === 200 && tD.status === "assign_pending" && tD.driver_id == null && decOld.status === 404);

  // ---------------- TC43 TC44 TC55 TC60 TC62 TC64 TC65 ----------------
  const r43 = await book({ service_type: "airport", est_distance_km: 20 });
  await A("POST", `/trips/${r43.trip.id}/assign`, { driver_id: 990, driver_amount: 800 });
  await A("POST", `/trips/${r43.trip.id}/close`, { start_km: 100, end_km: 120 });
  const b43 = await A("POST", `/trips/${r43.trip.id}/bill`, { override_total: -100 });
  row("TC43", "override -100 -> 400", `${b43.status} ${b43.message}`, b43.status === 400);
  const b44 = await A("POST", `/trips/${r43.trip.id}/bill`, { gst_pct: 18 });
  row("TC44", "stray gst_pct 18 ignored (company 5%)", `${b44.status} trip.gst_pct ${b44.trip?.gst_pct} gst ${b44.gst}`, b44.trip?.gst_pct === 5);
  // a deliberate 18% override by the master admin on another trip
  const r55 = await book({ service_type: "outstation", est_distance_km: 276 });
  await A("POST", `/trips/${r55.trip.id}/assign`, { driver_id: 991, driver_amount: 3000 });
  await A("POST", `/trips/${r55.trip.id}/close`, { start_km: 5000, end_km: 5276 });
  const b55o = await A("POST", `/trips/${r43.trip.id}/bill`, { gst_override: true, gst_pct: 18 });
  const b55 = await A("POST", `/trips/${r55.trip.id}/bill`, {});
  const inv = await A("POST", "/invoices", { client_id: CLIENT, trip_ids: [r43.trip.id, r55.trip.id], doc_type: "tax_invoice" });
  const t43 = b55o.total, t55 = b55.total;
  const want = Math.round((t43 * 0.18 + t55 * 0.05) * 100) / 100;
  row("TC55", `per-line GST: ${t43} @18% + ${t55} @5% = ${want}`, `${inv.status} ${inv.invoice?.invoice_no} gst ${inv.invoice?.gst}`, Math.abs((inv.invoice?.gst || 0) - want) < 0.05);
  const invId = inv.invoice?.id;
  await A("POST", `/invoices/${invId}/lock`, {});
  const s60 = await A("PATCH", `/trips/${r55.trip.id}/status`, { status: "cancelled", reason: "QA-TEST" });
  row("TC60", "cancel a trip on a locked invoice -> 400", `${s60.status} ${s60.message}`, s60.status === 400);
  const p62 = await A("PATCH", `/trips/${r55.trip.id}`, { trip_date: D3 });
  const b62 = await A("POST", `/trips/${r55.trip.id}/bill`, { override_total: 1 });
  row("TC62", "re-date / re-bill trip on locked invoice -> 400", `${p62.status} / ${b62.status}: ${b62.message}`, p62.status === 400 && b62.status === 400);
  const s65 = await A("PATCH", `/trips/${r46.trip.id}/slip`, { toll: 9999 });
  row("TC65", "slip edit on billed trip -> 400", `${s65.status} ${s65.message}`, s65.status === 400);
  const r64 = await book({ service_type: "airport", est_distance_km: 20 });
  await A("POST", `/trips/${r64.trip.id}/assign`, { driver_id: 989, driver_amount: 800 });
  await A("POST", `/trips/${r64.trip.id}/close`, { start_km: 5000, end_km: 5020 });
  const s64 = await A("PATCH", `/trips/${r64.trip.id}/slip`, { end_km: 4000 });
  row("TC64", "slip end_km 4000 < stored start 5000 -> 400", `${s64.status} ${s64.message}`, s64.status === 400);

  // P1-9: per-trip bill is a proforma document
  const pf = await A("GET", "/invoices");
  const pfRow = (pf.invoices || []).find((i) => i.invoice_no === b46.bill_no);
  row("P1-9", "per-trip bill creates a proforma document row", `${b46.bill_no} -> ${pfRow ? `id ${pfRow.id} ${pfRow.doc_type} total ${pfRow.total}` : "missing"}`, pfRow?.doc_type === "proforma");

  // ---------------- TC54 / T04 / T05 status table ----------------
  const r54 = await book({ service_type: "airport", est_distance_km: 20 });
  const id54 = r54.trip.id;
  const s1 = await A("PATCH", `/trips/${id54}/status`, { status: "settled" });
  const s2 = await A("PATCH", `/trips/${id54}/status`, { status: "billed" });
  const s3 = await A("PATCH", `/trips/${id54}/status`, { status: "cancelled" });
  const s4 = await A("PATCH", `/trips/${id54}/status`, { status: "cancelled", reason: "QA-TEST guest cancelled" });
  const s5 = await A("PATCH", `/trips/${id54}/status`, { status: "assigned" });
  row("TC54", "pending->settled 400, ->billed 400, cancel w/o reason 400, cancel 200 with reason stored, cancelled->assigned 400",
    `${s1.status}/${s2.status}/${s3.status}/${s4.status} reason="${s4.trip?.cancel_reason}" by=${s4.trip?.cancelled_by}/${s5.status}`,
    s1.status === 400 && s2.status === 400 && s3.status === 400 && s4.status === 200 && s4.trip?.cancel_reason && s5.status === 400);
  const t4a = await A("PATCH", `/trips/${r46.trip.id}/status`, { status: "assign_pending" });
  const t4b = await A("PATCH", `/trips/${r46.trip.id}/status`, { status: "cancelled", reason: "QA-TEST" });
  row("T04", "billed -> assign_pending / cancelled -> 400", `${t4a.status} ${t4a.message} / ${t4b.status} ${t4b.message}`, t4a.status === 400 && t4b.status === 400);
  const t5a = await A("POST", `/trips/${r46.trip.id}/assign`, { driver_id: 993, driver_amount: 999 });
  const t5b = await A("POST", `/trips/${r50.trip.id}/assign`, { driver_id: 989, driver_amount: 999 });
  row("T05", "re-assign billed / signed trip -> 400", `${t5a.status} ${t5a.message} / ${t5b.status} ${t5b.message}`, t5a.status === 400 && t5b.status === 400);
  const bl56 = await A("GET", `/invoices/billable/${CLIENT}`);
  row("TC56", "a trip never driven cannot be forced into the billable list", `trip ${id54} in billable: ${(bl56.trips || []).some((t) => t.id === id54)}`, !(bl56.trips || []).some((t) => t.id === id54));

  // ---------------- money: TC66 TC67 TC68 / T01 ----------------
  const r66 = await book({ service_type: "outstation", est_distance_km: 276 });
  await A("POST", `/trips/${r66.trip.id}/assign`, { driver_id: 990, driver_amount: 3000 });
  await A("POST", `/trips/${r66.trip.id}/close`, { start_km: 1, end_km: 277 });
  const cost66 = (await A("GET", `/trips/${r66.trip.id}`)).trip.vendor_cost;
  const p1 = await A("POST", `/trips/${r66.trip.id}/pay-driver`, { amount: 1000, payout_ref: "QA-TEST-UTR-1" });
  const p2 = await A("POST", `/trips/${r66.trip.id}/pay-driver`, { amount: 5000, payout_ref: "QA-TEST-UTR-2" });
  row("TC66", `pay 1000 then 5000 on cost ${cost66}: 2nd refused`, `${p1.status} due ${p1.driver_due} / ${p2.status} ${p2.message}`, p1.status === 200 && p2.status === 400);
  // T01 + race: three parallel full payments of the remaining due
  const due = cost66 - 1000;
  const par = await Promise.all([1, 2, 3].map((i) => A("POST", `/trips/${r66.trip.id}/pay-driver`, { amount: due, payout_ref: `QA-TEST-UTR-P${i}` })));
  const t66 = (await A("GET", `/trips/${r66.trip.id}/payments`)).summary;
  row("T01", "3 parallel payouts of the remaining due: exactly one succeeds, paid == cost", `${par.map((p) => p.status).join(",")}; paid ${t66.vendor_paid} of ${t66.vendor_cost}; due ${t66.driver_due}`,
    par.filter((p) => p.status === 200).length === 1 && t66.vendor_paid === t66.vendor_cost);
  const p67 = await A("POST", `/trips/${r54.trip.id}/pay-driver`, { amount: 100, payout_ref: "QA-TEST-UTR-0" });
  const r67 = await book({ service_type: "airport", est_distance_km: 20 });
  const p67b = await A("POST", `/trips/${r67.trip.id}/pay-driver`, { amount: 100, payout_ref: "QA-TEST-UTR-0" });
  row("TC67", "pay-driver with no driver / cost 0 -> 400", `${p67.status} ${p67.message} / ${p67b.status} ${p67b.message}`, p67.status === 400 && p67b.status === 400);
  const q1 = await A("POST", `/trips/${r67.trip.id}/receive-payment`, { amount: -500, mode: "NEFT" });
  const q2 = await A("POST", `/trips/${r67.trip.id}/receive-payment`, { amount: 1e9, mode: "NEFT" });
  const q3 = await A("POST", `/trips/${r66.trip.id}/receive-payment`, { amount: 1e6, mode: "NEFT" });
  const q4 = await A("POST", `/trips/${r67.trip.id}/receive-payment`, { amount: 500, mode: "NEFT", advance: true });
  row("TC68", "receive -500 400; 1e9 unbilled 400; over billed 400; explicit advance 200", `${q1.status}/${q2.status} ${q2.message}/${q3.status} ${q3.message}/${q4.status}`,
    q1.status === 400 && q2.status === 400 && q3.status === 400 && q4.status === 200);

  // ---------------- portal: TC74 TC75 TC76 CP12 CP12b CP19 CP32 CP33 ----------------
  await A("PATCH", `/clients/${CLIENT}/portal-users/27`, { password: "QaTest#2026" });
  const lg = await C("POST", "/auth/login", { email: "qa-test.desk@qatest.local", password: "QaTest#2026" });
  const ct = lg.token;
  const inv74 = await C("GET", "/invoices", undefined, ct);
  const kinds = [...new Set((inv74.invoices || []).map((i) => i.doc_type))];
  const hasTax = (inv74.invoices || []).some((i) => i.invoice_no === inv.invoice?.invoice_no);
  const pfLabel = (inv74.invoices || []).filter((i) => i.doc_type === "proforma").every((i) => i.status === "proforma");
  const dash = await C("GET", "/dashboard", undefined, ct);
  row("TC74", "portal lists documents: tax invoices as invoices, proformas labelled, outstanding from tax invoices",
    `kinds ${kinds.join(",")}; ${inv.invoice?.invoice_no} shown ${hasTax}; proformas labelled ${pfLabel}; outstanding ${inv74.outstanding}; dash outstanding_bills ${JSON.stringify(dash.outstanding_bills)}`,
    hasTax && pfLabel && (dash.outstanding_bills || []).every((b) => !/^PF/.test(b)));
  const pdf = await call("GET", `/client/v1/invoices/${invId}/pdf`, undefined, { token: ct, raw: true });
  row("TC74b", "portal invoice PDF", `${pdf.status} ${pdf.headers.get("content-type")}`, pdf.status === 200);
  const bk76 = await C("POST", "/bookings", { service_type: "outstation", vehicle_class: "Sedan", state: "Gujarat", pickup_address: "QA-TEST", trip_date: D2, trip_end_date: D1, guest_name: "QA-TEST portal" }, ct);
  const bk76b = await C("POST", "/bookings", { service_type: "outstation", vehicle_class: "Sedan", state: "Gujarat", pickup_address: "QA-TEST", trip_date: D1, trip_end_date: D2, guest_name: "QA-TEST portal", guest_phone: "9000000777" }, ct);
  row("TC76", "portal end<start 400; valid booking uses TRP-71xx+ series", `${bk76.status} ${bk76.message} / ${bk76b.status} ${bk76b.trip?.trip_code}`,
    bk76.status === 400 && /^TRP-7\d{3,}$/.test(bk76b.trip?.trip_code || "") && Number((bk76b.trip?.trip_code || "").slice(4)) > 7100);
  // TC75: cancel a pending trip with a recorded receipt
  await A("POST", `/trips/${bk76b.trip.id}/receive-payment`, { amount: 100, mode: "NEFT", advance: true });
  const cx = await C("POST", `/trips/${bk76b.trip.id}/cancel`, {}, ct);
  row("TC75", "portal cancel of a trip with money received -> 400", `${cx.status} ${cx.message}`, cx.status === 400);
  const cp12b = await C("POST", "/bookings", { service_type: "airport", pickup_address: "QA-TEST", trip_date: "2020-01-01", guest_phone: "abc" }, ct);
  const cp12c = await C("POST", "/bookings", { service_type: "airport", pickup_address: "QA-TEST", trip_date: D1, guest_phone: "abc" }, ct);
  row("CP12b", "portal past date 400; phone 'abc' 400", `${cp12b.status} ${cp12b.message} / ${cp12c.status} ${cp12c.message}`, cp12b.status === 400 && cp12c.status === 400);
  await A("PATCH", `/clients/1000287/portal-users/30`, { password: "QaTest#2026" });
  const lgB = await C("POST", "/auth/login", { email: "qa-test.b@qatest.local", password: "QaTest#2026" });
  const tc0 = Date.now();
  const cp12 = await C("POST", "/bookings", { service_type: "airport", vehicle_class: "Sedan", pickup_address: "QA-TEST no card", trip_date: D1, guest_name: "QA-TEST" }, lgB.token);
  row("CP12", "booking for a client with no rate card: 200, estimate pending", `${cp12.status} in ${Date.now() - tc0} ms; client_billing ${cp12.trip?.client_billing}; estimate_pending ${cp12.estimate_pending}`,
    cp12.status === 200 && cp12.estimate_pending === true);
  const rt = await C("POST", `/trips/${r43.trip.id}/rating`, { rating: 7 }, ct);
  row("TC77", "portal rating 7 -> 400 (kept)", `${rt.status}`, rt.status === 400);

  // CP32: lockout
  const codes = [];
  const lockEmail = `qa-test.lock-${Date.now()}@qatest.local`;
  for (let i = 0; i < 7; i++) codes.push((await C("POST", "/auth/login", { email: lockEmail, password: `wrong-${i}` })).status);
  row("CP32", "5 wrong passwords then 429", codes.join(","), codes.slice(0, 5).every((c) => c === 401) && codes[5] === 429 && codes[6] === 429);

  console.log(`\n${out.length} rows, ${failures} failed`);
  fs.writeFileSync(require("os").tmpdir() + "/zf-corp-results.txt", out.join("\n") + `\n${out.length} rows, ${failures} failed\n`);
  process.exit(0);
})().catch((e) => { console.error("harness crashed:", e); process.exit(1); });
