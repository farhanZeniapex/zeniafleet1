const { call, rec, results } = require("./h.js");
const { execSync } = require("child_process");
const q = (sql) => execSync(`"${__dirname}/q.sh" "${sql.replace(/"/g, '\\"')}"`).toString();
const one = (sql) => { const l = q(sql).trim().split("\n"); return l.length > 1 ? l[1].split("\t") : null; };
const issue = (role, phone, tid, ident) => execSync(`node "${__dirname}/issue.js" ${role} ${phone} ${tid} ${ident || ""}`).toString().trim();
const H = 3600e3, now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
function photos(bid, stage) {
  for (const a of ["front", "back", "left", "right"]) q(`insert into documents (tenant_id,owner_type,owner_id,slot,original_name,stored_name,rel_path,ext,mime,size_bytes,version,uploaded_by,created_at,updated_at,storage,status) values (1,'rental_trip_photo',${bid},'${stage}:${a}','QA-TEST-${a}.jpg','QA-TEST-${a}.jpg','qa-test/QA-TEST-${a}.jpg','jpg','image/jpeg',10,'v1.0','QA-TEST',now(),now(),'local','pending')`);
}
async function sign(bid) {
  const code = issue("agr", "9000077001", 1, bid);
  return call("POST", `rental/agreements/${bid}/sign`, { otp: code });
}
async function lifecycle(label, vehicle, pickupAt, returnAt, settleBody) {
  let r = await call("POST", "rental/bookings", { vehicle_id: vehicle, customer_ref: 670, rate_plan_id: 644, pickup_at: iso(pickupAt), return_at: iso(returnAt), idempotency_key: `QA-TEST-${label}-${now}` });
  if (r.s !== 201) { console.log(label, "book", r.s, r.j); return null; }
  const bid = r.j.booking.id;
  r = await call("POST", `rental/bookings/${bid}/transition`, { to: "ready" });
  r = await call("POST", `rental/bookings/${bid}/deposit`, { amount: 5000, method: "cash" }); if (r.s !== 200) console.log("deposit", r.s, r.j);
  r = await sign(bid); if (r.s !== 200) console.log("sign", r.s, r.j);
  photos(bid, "handover");
  r = await call("POST", `rental/bookings/${bid}/handover`, { odo_km: 10000, fuel_level: 80 }); if (r.s !== 200) console.log("handover", r.s, r.j);
  photos(bid, "return");
  r = await call("POST", `rental/bookings/${bid}/return`, { odo_km: 10500, fuel_level: 80, fuel_capacity_l: 40, fuel_price_per_litre: 100 }); if (r.s !== 200) console.log("return", r.s, r.j);
  return bid;
}
(async () => {
  let r;
  // R02 rate plan negative
  r = await call("POST", "rental/rate-plans", { name: "QA-TEST neg", daily_rate: -500 }); rec("R02", "400", r, r.s === 400);
  r = await call("PATCH", "rental/rate-plans/644", { extra_km_rate: -1 }); rec("R02b patch", "400", r, r.s === 400);
  // R09 negative total/deposit
  r = await call("POST", "rental/bookings", { vehicle_id: 354, pickup_at: "2026-12-20T10:00:00Z", return_at: "2026-12-21T10:00:00Z", total: -999, deposit_amount: -5 }); rec("R09", "400", r, r.s === 400);
  // R13 / R27 / R26: booking on 354
  r = await call("POST", "rental/bookings", { vehicle_id: 354, customer_ref: 671, rate_plan_id: 644, pickup_at: "2026-12-20T10:00:00Z", return_at: "2026-12-21T10:00:00Z" });
  const bx = r.j.booking.id;
  r = await call("POST", `rental/bookings/${bx}/deposit`, { amount: -100 }); rec("R13 negative deposit", "400", r, r.s === 400);
  r = await call("POST", `rental/bookings/${bx}/deposit`, { amount: 0 }); rec("R13b zero deposit", "400", r, r.s === 400);
  r = await call("POST", `rental/bookings/${bx}/cancel`, { reason: "QA-TEST cancel confirmed" }); rec("R26a cancel confirmed", "200", r, r.s === 200 && r.j.booking.status === "cancelled");
  r = await call("POST", `rental/bookings/${bx}/deposit`, { amount: 1000 }); rec("R27 deposit on cancelled", "409", r, r.s === 409);
  const ev = one(`select count(*) from notif_outbox where event_key='rental.booking_cancelled' and created_at > now() - interval 5 minute`);
  console.log("rental.booking_cancelled outbox rows (catalogue may not exist yet):", ev && ev[0]);

  // L1: normal lifecycle with settlement
  const L1 = await lifecycle("L1", 357, now - 72 * H, now - 1 * H);
  r = await call("POST", `rental/bookings/${L1}/cancel`, {}); rec("R26b cancel in inspection", "409", r, r.s === 409);
  // R25: force the invoice insert to fail inside the settlement (pre-claim the next number)
  const t = one("select invoice_counter from tenants where id=1"); const nextNo = "INV2627C" + String(Number(t[0]) + 1).padStart(3, "0");
  q(`insert into rental_invoices (tenant_id, booking_id, invoice_no, invoice_type, created_at, updated_at) values (1, 0, '${nextNo}', 'blocker', now(), now())`);
  const depBefore = one(`select deposit_state, adjusted_amount from rental_deposits where booking_id=${L1}`);
  r = await call("POST", `rental/bookings/${L1}/settle`, { cleaning: 500 });
  const after = { set: one(`select count(*) from rental_settlements where booking_id=${L1}`)[0], dep: one(`select deposit_state, adjusted_amount from rental_deposits where booking_id=${L1}`).join("/"), bk: one(`select status from rental_bookings where id=${L1}`)[0], ctr: one("select invoice_counter from tenants where id=1")[0] };
  rec("R25 all-or-nothing", "error, 0 settlement rows, deposit untouched, booking inspection, counter unchanged", r, r.s >= 400 && after.set === "0" && after.dep === depBefore.join("/") && after.bk === "inspection" && after.ctr === t[0], JSON.stringify(after));
  q(`delete from rental_invoices where invoice_no='${nextNo}' and invoice_type='blocker'`);
  // R24 / R30 settle
  r = await call("POST", `rental/bookings/${L1}/settle`, { cleaning: 500 });
  const inv = r.j && r.j.invoice;
  rec("R24 settle", "200 + rental_invoices row with CGST/SGST", r, r.s === 200 && inv && typeof inv.invoice_no === "string" && inv.cgst > 0 && inv.sgst > 0, JSON.stringify(inv));
  const dbInv = q(`select invoice_no, taxable, cgst, sgst, igst, total from rental_invoices where booking_id=${L1}`);
  console.log("rental_invoices:", dbInv.replace(/\n/g, " | "));
  rec("R30 GST persisted", "row with cgst+sgst = gst", r, /INV2627C\d+/.test(dbInv), dbInv.split("\n")[1]);
  // idempotent retry
  const r2 = await call("POST", `rental/bookings/${L1}/settle`, { cleaning: 500 });
  const cnt = one(`select (select count(*) from rental_settlements where booking_id=${L1}), (select count(*) from rental_invoices where booking_id=${L1})`);
  rec("R24b settle retry idempotent", "200 idempotent, 1 settlement, 1 invoice", r2, r2.s === 200 && r2.j.idempotent === true && cnt.join(",") === "1,1" && r2.j.invoice.invoice_no === inv.invoice_no, cnt.join(","));
  const bst = one(`select b.status, s.rental_status from rental_bookings b join rental_vehicle_state s on s.vehicle_id=b.vehicle_id and s.tenant_id=1 where b.id=${L1}`);
  rec("R24c booking + vehicle", "completed / available", r, bst.join("/") === "completed/available", bst.join("/"));

  // L2: early return proration (booked 5 days, returned after ~3)
  const L2 = await lifecycle("L2", 357, now - 70 * H, now + 50 * H);
  r = await call("POST", `rental/bookings/${L2}/settle`, {});
  rec("R29 early return credit", "credit of 2 days base + GST", r, r.s === 200 && r.j.early_return_credit && r.j.early_return_credit.taxable === 4000, JSON.stringify({ credit: r.j.early_return_credit, invoice: r.j.invoice }));

  // R33 .exe upload
  require("fs").writeFileSync(require("os").tmpdir() + "/zf-evil.exe", Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]));
  const out = execSync(`curl -s -w ' [%{http_code}]' -H "Authorization: Bearer $(cat ${process.env.QA_TOKEN_FILE || "/tmp/zf-qa-token.txt"})" -F subject_type=customer -F subject_id=670 -F doc_type=dl -F "file=@${require("os").tmpdir()}/zf-evil.exe;type=application/x-msdownload" ${process.env.QA_BASE || "http://localhost:5055"}/admin/v1/rental/compliance/upload`).toString();
  rec("R33 .exe upload", "400", { s: Number(out.match(/\[(\d+)\]/)[1]), j: JSON.parse(out.replace(/ \[\d+\]$/, "")) }, / \[400\]$/.test(out));
  // R36 ledger excludes the cancelled booking 1018 settlement
  r = await call("GET", "rental/finance/customer-ledger/670");
  const has1018 = (r.j.entries || []).some((e) => e.booking_id === 1018 && e.type === "charge");
  rec("R36 ledger", "no charge for cancelled 1018", r, r.s === 200 && !has1018, `charged ${r.j.charged}`);
  console.log(JSON.stringify({ bx, L1, L2 }));
  require("fs").writeFileSync(require("os").tmpdir() + "/zf-rental-results.json", JSON.stringify(results, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });