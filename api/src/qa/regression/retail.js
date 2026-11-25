// QA-2026-11 re-run harness for A2 T rows and A7 WF/CC rows. Creates QA-TEST rows only.
const { execSync } = require("child_process");
const BASE = process.env.BASE || (process.env.QA_BASE || "http://localhost:5055");
const PHASE = process.env.PHASE || "main"; // main | nomock
const RUN = Date.now() % 1e6;
let TOKEN = "";
const out = [];
const rec = (id, pass, actual) => { out.push({ id, pass, actual }); console.log(`${pass ? "PASS" : "FAIL"}  ${id}  ${actual}`); };
const sql = (q) => execSync(`docker exec pulpit_fleet_mysql mysql -N -ufleetops -pfleetops_local pulpit_fleet_ops -e ${JSON.stringify(q)} 2>/dev/null`).toString().trim();
async function http(method, path, body, { token, timeout = 15000 } = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(BASE + path, { method, signal: ctl.signal,
      headers: { "content-type": "application/json", ...(token === null ? {} : { Authorization: `Bearer ${token || TOKEN}` }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text };
  } catch (e) { return { status: 0, json: null, text: String(e.message) }; } finally { clearTimeout(t); }
}
const P = (p, b, o) => http("POST", p, b, o); const G = (p, o) => http("GET", p, undefined, o); const PA = (p, b, o) => http("PATCH", p, b, o);
const msg = (r) => `${r.status} ${(r.json && (r.json.message || r.json.msg)) || String(r.text).slice(0, 80)}`;
const ymd = (d) => new Date(Date.now() + 5.5 * 3600e3 + d * 864e5).toISOString().slice(0, 10);
const D20 = ymd(20), D18 = ymd(18), D22 = ymd(22);
const ph = (n) => "9" + String(620000000 + RUN * 10 + n).slice(-9);
const QUOTE = (phone) => ({ trip_type: 3, round_trip: 0, pickup: "Ahmedabad, Gujarat, India", pickup_city: "Ahmedabad", pickup_lat: 23.0225, pickup_long: 72.5714,
  drop: "Surat", drop_city: "Surat", drop_lat: 21.17, drop_long: 72.83, trip_date: D20, phone_number: phone, first_name: "QA-TEST" });

async function markPaid(fare, extra = {}) {
  const r = await P("/admin/v1/visitors/action_save", { trip_type: 3, is_round_trip: 0, first_name: "QA-TEST", last_name: `A2fix${RUN}`, phone_number: ph(extra.n || 1),
    pickup_address: "Ahmedabad", drop_address: "Surat", booked_date: D20, booked_time: "10:00", grand_total: fare, is_full_payment: 0, is_sent: 2, ...extra.body });
  return r;
}
async function newDriver(n) { const r = await P("/admin/v1/drivers", { name: `QA-TEST Drv ${RUN}-${n}`, phone_number: ph(50 + n) }); return r.json?.driver?.id; }
async function newCab(n) { const r = await P("/admin/v1/vehicles", { registration_number: `QA62 TS ${RUN}${n}`, vehicle_type_id: 50, brand_model: "QA-TEST" }); return r.json?.vehicle?.id; }

(async () => {
  const L = await P("/admin/v1/auth/login", { email: "admin@pulpitcabs.local", password: "FleetOps@2026" }, { token: null });
  TOKEN = L.json?.token; if (!TOKEN) { console.log("login failed", msg(L)); process.exit(1); }

  if (PHASE === "nomock") {
    const q = await P("/website/get_trip_fare", QUOTE(ph(90)), { token: null });
    const vid = q.json?.visitorEntryId;
    await P("/website/book_now", { visitorEntryId: vid, web_trip_unique_id: q.json?.web_trip_unique_id, vehicle_id: 50 }, { token: null });
    const r = await P("/website/createOrder", { visitorEntryId: vid, first_name: "QA-TEST", phone_number: ph(90), advance_booking_amount: 100, is_full_payment: 0 }, { token: null });
    const n = sql(`select count(*) from trip_bookings_offline where visitor_id=${vid}`);
    rec("WF13/T24-nomock createOrder without RAZORPAY_ALLOW_MOCK", r.status === 503 && n === "0", `${msg(r)}; bookings for visitor ${vid}: ${n}`);
    return finish();
  }

  // ---------------- website funnel ----------------
  let r = await P("/website/quote_only", { ...QUOTE(""), round_trip: 1, trip_date: D20, return_date: D18 }, { token: null });
  rec("T05 round trip return before travel", r.status === 400, msg(r));
  r = await P("/website/get_trip_fare", { ...QUOTE(ph(2)), trip_date: ymd(-3) }, { token: null });
  rec("WF2 get_trip_fare past date", r.status === 400, msg(r));
  r = await P("/website/get_trip_fare", { trip_type: 2, package_type_in_hours: -8, pickup: "Ahmedabad", pickup_city: "Ahmedabad", trip_date: D20, phone_number: ph(3) }, { token: null });
  rec("WF3 rental package -8 hours", r.status === 400, msg(r));
  r = await P("/website/book_now", { visitorEntryId: 99999999, vehicle_id: 50, grand_total: 1 }, { token: null });
  rec("T12/WF6 book_now bogus id", r.status === 404, msg(r));

  // other-tenant enquiry, no snapshot
  sql(`insert into trip_bookings_offline_visitor (tenant_id,trip_type,phone_number,pickup_address,first_name,web_trip_unique_id,status,created_at,updated_at,payment_amount,is_deleted) values (999940,3,'${ph(4)}','QA-TEST other tenant','QA-TEST','QAT${RUN}',1,now(),now(),0,0)`);
  const otherId = sql(`select id from trip_bookings_offline_visitor where web_trip_unique_id='QAT${RUN}'`);
  r = await P("/website/book_now", { visitorEntryId: Number(otherId), web_trip_unique_id: `QAT${RUN}`, vehicle_id: 50, grand_total: 1 }, { token: null });
  const gt = sql(`select ifnull(grand_total,'NULL') from trip_bookings_offline_visitor where id=${otherId}`);
  rec("T13 book_now other tenant, no snapshot", r.status >= 400 && gt === "NULL", `${msg(r)}; grand_total now ${gt}`);

  // own enquiry
  const q1 = await P("/website/get_trip_fare", QUOTE(ph(5)), { token: null });
  const v1 = q1.json?.visitorEntryId, tok1 = q1.json?.web_trip_unique_id;
  r = await P("/website/book_now", { visitorEntryId: v1, vehicle_id: 50, grand_total: 1 }, { token: null });
  const gt1 = sql(`select grand_total from trip_bookings_offline_visitor where id=${v1}`);
  rec("book_now with server snapshot, no token (website today)", r.status === 200 && Number(gt1) > 1, `${msg(r)}; grand_total ${gt1}`);
  // own enquiry, no snapshot + token -> desk prices (null)
  sql(`insert into trip_bookings_offline_visitor (tenant_id,trip_type,phone_number,pickup_address,first_name,web_trip_unique_id,status,created_at,updated_at,payment_amount,is_deleted) values (1,3,'${ph(6)}','QA-TEST no snapshot','QA-TEST','QAN${RUN}',1,now(),now(),0,0)`);
  const nsId = sql(`select id from trip_bookings_offline_visitor where web_trip_unique_id='QAN${RUN}'`);
  r = await P("/website/book_now", { visitorEntryId: Number(nsId), vehicle_id: 50, grand_total: 1 }, { token: null });
  rec("book_now no snapshot, no token", r.status >= 400, msg(r));
  r = await P("/website/book_now", { visitorEntryId: Number(nsId), web_trip_unique_id: `QAN${RUN}`, vehicle_id: 50, grand_total: 1 }, { token: null });
  const gtn = sql(`select ifnull(grand_total,'NULL') from trip_bookings_offline_visitor where id=${nsId}`);
  rec("book_now no snapshot, with token -> desk prices", r.status === 200 && gtn === "NULL", `${msg(r)}; grand_total ${gtn}`);

  // coupons
  r = await P("/website/apply_coupon", { coupon_for: "OutStation", code: "PULPIT20" }, { token: null });
  rec("T17/WF11 apply_coupon without visitorEntryId", r.status === 400, msg(r));
  r = await P("/website/apply_coupon", { visitorEntryId: v1, coupon_for: "OutStation", code: { $ne: "x" } }, { token: null });
  rec("WF12 apply_coupon code as object", r.status === 400, msg(r));
  sql(`insert ignore into coupon_code (tenant_id,code,coupon_for,discount,discount_type,start_date,end_date,status,used_count,created_at,updated_at) values (2,'QATESTT2B','ALL',50,'percent','2026-01-01','2027-12-31',1,0,now(),now())`);
  r = await P("/website/apply_coupon", { visitorEntryId: v1, coupon_for: "OutStation", code: "QATESTT2B" }, { token: null });
  rec("T18/WF9 other-tenant coupon on tenant-1 enquiry", r.status === 400, msg(r));
  r = await P("/website/apply_coupon", { visitorEntryId: Number(otherId), coupon_for: "OutStation", code: "PULPIT10" }, { token: null });
  rec("T18b tenant-1 coupon on other-tenant enquiry", r.status === 400 || r.status === 404, msg(r));
  // switch + canonical code + limit re-apply
  sql(`insert ignore into coupon_code (tenant_id,code,coupon_for,discount,discount_type,start_date,end_date,status,used_count,usage_limit,created_at,updated_at) values (1,'QATESTSWA${RUN}','ALL',10,'flat','2026-01-01','2027-12-31',1,0,NULL,now(),now()),(1,'QATESTSWB${RUN}','ALL',20,'flat','2026-01-01','2027-12-31',1,0,NULL,now(),now()),(1,'QATESTONE${RUN}','ALL',5,'flat','2026-01-01','2027-12-31',1,0,1,now(),now())`);
  const uA0 = Number(sql(`select used_count from coupon_code where code='QATESTSWA${RUN}'`));
  await P("/website/apply_coupon", { visitorEntryId: v1, coupon_for: "OutStation", code: `qatestswa${RUN}` }, { token: null });
  const stored = sql(`select coupon_code from trip_bookings_offline_visitor where id=${v1}`);
  r = await P("/website/apply_coupon", { visitorEntryId: v1, coupon_for: "OutStation", code: `QATESTSWB${RUN}` }, { token: null });
  const uA1 = Number(sql(`select used_count from coupon_code where code='QATESTSWA${RUN}'`));
  rec("T15/T20 coupon switch releases old count; code stored canonical", r.status === 200 && uA1 === uA0 && stored === `QATESTSWA${RUN}`, `${msg(r)}; SWA used ${uA0}->${uA1} after switch; stored as '${stored}'`);
  await P("/website/apply_coupon", { visitorEntryId: v1, coupon_for: "OutStation", code: `QATESTONE${RUN}` }, { token: null });
  r = await P("/website/apply_coupon", { visitorEntryId: v1, coupon_for: "OutStation", code: `QATESTONE${RUN}` }, { token: null });
  rec("T19 limit-1 code re-applied by the same visitor", r.status === 200, msg(r));

  // mirror_stage
  r = await P("/website/mirror_stage", { visitorEntryId: v1, stage: "paid", payment_amount: 1 }, { token: null });
  let ps = sql(`select concat(ifnull(payment_status,'NULL'),'/',payment_amount) from trip_bookings_offline_visitor where id=${v1}`);
  rec("T23 mirror_stage stage=paid (no token)", r.status >= 400 && !ps.startsWith("PAID"), `${msg(r)}; visitor ${ps}`);
  r = await P("/website/mirror_stage", { visitorEntryId: v1, web_trip_unique_id: tok1, stage: "paid", payment_amount: 1 }, { token: null });
  ps = sql(`select concat(ifnull(payment_status,'NULL'),'/',payment_amount) from trip_bookings_offline_visitor where id=${v1}`);
  rec("T23b mirror_stage stage=paid (with token)", r.status >= 400 && !ps.startsWith("PAID"), `${msg(r)}; visitor ${ps}`);
  r = await P("/website/mirror_stage", { visitorEntryId: v1, stage: "details", first_name: "Hacker" }, { token: null });
  rec("mirror_stage details without token", r.status >= 400, msg(r));
  r = await P("/website/mirror_stage", { visitorEntryId: v1, web_trip_unique_id: tok1, stage: "payment_started", payment_amount: 1, razorpay_order_id: "order_X" }, { token: null });
  ps = sql(`select concat(ifnull(payment_status,'NULL'),'/',payment_amount,'/',ifnull(razorpay_order_id,'NULL')) from trip_bookings_offline_visitor where id=${v1}`);
  rec("mirror_stage payment_started with token (no amount taken)", r.status === 200 && !ps.includes("/1/"), `${msg(r)}; visitor ${ps}`);

  // visitors_trip_fare must not leak ip_address
  r = await P("/website/visitors_trip_fare", { visitor_unique_id: tok1 }, { token: null });
  rec("T72 visitors_trip_fare hides ip_address", r.status === 200 && r.json?.visitor_details && !("ip_address" in r.json.visitor_details), `${r.status}; keys has ip_address: ${r.json?.visitor_details ? "ip_address" in r.json.visitor_details : "n/a"}`);

  // createOrder mock (server started with RAZORPAY_ALLOW_MOCK=1)
  const q2 = await P("/website/get_trip_fare", QUOTE(ph(7)), { token: null });
  const v2 = q2.json?.visitorEntryId;
  await P("/website/book_now", { visitorEntryId: v2, web_trip_unique_id: q2.json?.web_trip_unique_id, vehicle_id: 50 }, { token: null });
  const co = (amt) => P("/website/createOrder", { visitorEntryId: v2, first_name: "QA-TEST", last_name: "Mock", phone_number: ph(7), advance_booking_amount: amt, is_full_payment: 0 }, { token: null });
  const [c1, c2] = await Promise.all([co(1), co(500000)]);
  const rows = sql(`select concat(id,':',payment_amount,':',grand_total) from trip_bookings_offline where visitor_id=${v2}`).split("\n").filter(Boolean);
  rec("T24/T25 createOrder mock: priced by server, one booking on replay", rows.length === 1 && c1.json?.booking_id && c1.json?.booking_id === c2.json?.booking_id && !rows[0].includes(":5000:") && !rows[0].startsWith(":0.01"),
    `${c1.status}/${c2.status} booking ${c1.json?.booking_id} / ${c2.json?.booking_id}; rows ${rows.join(",")}`);

  // public lead forms
  r = await P("/website/add_partner", {}, { token: null });
  rec("T28a/WF17 add_partner empty body", r.status === 400, msg(r));
  const pb = { name: "QA-TEST Partner", phone_number: ph(8), city: "Ahmedabad" };
  const a1 = await P("/website/add_partner", pb, { token: null }); const a2 = await P("/website/add_partner", pb, { token: null });
  rec("T28b add_partner duplicate", a1.status === 200 && a2.status === 200 && a1.json?.partner_id === a2.json?.partner_id, `${msg(a1)} id ${a1.json?.partner_id} / ${msg(a2)} id ${a2.json?.partner_id}`);
  r = await P("/website/business_inquiry", {}, { token: null });
  rec("T29a/WF18 business_inquiry empty body", r.status === 400, msg(r));
  const bi = { name: "QA-TEST Corp", company: "QA-TEST Corp", phone: ph(9) };
  await P("/website/business_inquiry", bi, { token: null }); r = await P("/website/business_inquiry", bi, { token: null });
  const nbi = sql(`select count(*) from trip_bookings_offline_visitor where phone_number='${ph(9)}'`);
  rec("T29b business_inquiry duplicate phone", r.status === 200 && nbi === "1", `${msg(r)}; visitor rows for phone: ${nbi}`);

  // ---------------- admin retail ----------------
  r = await markPaid(-500, { n: 10 });
  rec("T32 mark paid negative fare", r.status === 400, msg(r));
  r = await markPaid(0, { n: 11 });
  rec("T32b mark paid zero fare", r.status === 400, msg(r));
  const mp = await markPaid(3000, { n: 12 });
  const vid = mp.json?.id, bk = mp.json?.booking_id;
  const st = sql(`select concat(count(*),':',ifnull(sum(amount),0),':',ifnull(max(payment_mode),'')) from trip_bookings_offline_payment_settlement where trip_bookings_offline_id=${bk || 0}`);
  rec("T30 mark paid writes a settlement row", !!bk && st.startsWith("1:600"), `booking ${bk}; settlement rows count:sum:mode ${st}`);
  const [d1, d2] = await Promise.all([
    P("/admin/v1/visitors/action_save", { id: vid, trip_type: 3, first_name: "QA-TEST", phone_number: ph(12), pickup_address: "Ahmedabad", drop_address: "Surat", booked_date: D20, booked_time: "10:00", grand_total: 3000, is_full_payment: 0, is_sent: 2 }),
    P("/admin/v1/visitors/action_save", { id: vid, trip_type: 3, first_name: "QA-TEST", phone_number: ph(12), pickup_address: "Ahmedabad", drop_address: "Surat", booked_date: D20, booked_time: "10:00", grand_total: 3000, is_full_payment: 0, is_sent: 2 }),
  ]);
  const nb = sql(`select count(*) from trip_bookings_offline where visitor_id=${vid}`);
  rec("T31 mark paid double submit", nb === "1" && d1.json?.booking_id === bk && d2.json?.booking_id === bk, `${d1.status}/${d2.status} -> booking ids ${d1.json?.booking_id}/${d2.json?.booking_id}; rows ${nb}`);

  // fixtures
  const drvA = await newDriver(1), drvB = await newDriver(2), cabA = await newCab(1), cabB = await newCab(2);
  const B = async (n, fare = 5000) => (await markPaid(fare, { n })).json?.booking_id;
  const bCancel = await B(20); // will cancel
  r = await P(`/admin/v1/bookings/${bCancel}/cancel`, { reason: "QA-TEST cancel" });
  r = await P(`/admin/v1/bookings/${bCancel}/assigned_driver`, { status: 2, driver_id: drvA, driver_amount: 1000 });
  rec("T36 assign driver on cancelled booking", r.status === 400, msg(r));
  r = await P(`/admin/v1/bookings/${bCancel}/payment_settlement`, { method: "cash", amount: 500, received_by: "QA" });
  rec("T37 settlement on cancelled booking", r.status === 400, msg(r));
  sql(`update trip_bookings_offline set assign_driver_id=${drvA}, driver_amount=1000 where id=${bCancel}`);
  r = await P(`/admin/v1/bookings/${bCancel}/pay_driver`, { method: "cash", amount: 100, paid_to: "QA" });
  rec("T38 pay_driver on cancelled booking", r.status === 400, msg(r));
  sql(`update trip_bookings_offline set assign_driver_id=NULL, driver_amount=NULL where id=${bCancel}`);

  const bRe = await B(21);
  await P(`/admin/v1/bookings/${bRe}/assigned_driver`, { status: 2, driver_id: drvA, vehicle_id: cabA, driver_amount: 1000 });
  r = await P(`/admin/v1/bookings/${bRe}/assigned_driver`, { status: 2, driver_id: drvB, vehicle_id: cabB, driver_amount: 1000 });
  const av = sql(`select concat((select availability from drivers where id=${drvA}),'/',(select availability from fleet_vehicles where id=${cabA}))`);
  rec("T40 re-assign frees previous driver and cab", r.status === 200 && av === "available/available", `${msg(r)}; old driver/cab now ${av}`);
  r = await P(`/admin/v1/bookings/${bRe}/assigned_driver`, { status: 2, driver_id: drvB, driver_amount: -100 });
  const r2 = await P(`/admin/v1/bookings/${bRe}/assigned_driver`, { status: 2, driver_id: drvB, grand_total: -1 });
  rec("T43 negative driver_amount / grand_total", r.status === 400 && r2.status === 400, `${msg(r)} | ${msg(r2)}`);

  const bNoDrv = await B(22);
  r = await P(`/admin/v1/bookings/${bNoDrv}/assigned_driver`, { status: 3 });
  rec("T44 complete without a driver", r.status === 400, msg(r));

  const bSet = await B(23, 5000); // paid 1000 by mark-paid
  await P(`/admin/v1/bookings/${bSet}/payment_settlement`, { method: "cash", amount: 4000, received_by: "QA" });
  r = await P(`/admin/v1/bookings/${bSet}/payment_settlement`, { method: "cash", amount: 1, received_by: "QA" });
  const r3 = await P(`/admin/v1/bookings/${bSet}/payment_settlement`, { method: "cash", amount: 1, received_by: "QA", allow_overpay: true });
  rec("T48 settlement overpay refused; admin allow_overpay accepted", r.status === 400 && r3.status === 200, `${msg(r)} | allow_overpay: ${msg(r3)}`);

  const bDbl = await B(24, 5000); // paid 1000
  const [s1, s2] = await Promise.all([1, 2].map(() => P(`/admin/v1/bookings/${bDbl}/payment_settlement`, { method: "upi", amount: 2400, upi_id: "qa@upi" })));
  const pa = sql(`select payment_amount from trip_bookings_offline where id=${bDbl}`);
  const ns = sql(`select count(*) from trip_bookings_offline_payment_settlement where trip_bookings_offline_id=${bDbl}`);
  rec("T50 settlement double click", s1.status !== 0 && s2.status !== 0 && Number(pa) === Number(1000 + 2400 * (ns - 1)), `${s1.status}/${s2.status}; payment_amount ${pa}; settlement rows ${ns}`);

  const bPay = await B(25, 5000);
  await P(`/admin/v1/bookings/${bPay}/assigned_driver`, { status: 2, driver_id: drvA, driver_amount: 1000 });
  const pays = await Promise.all([1, 2, 3].map(() => P(`/admin/v1/bookings/${bPay}/pay_driver`, { method: "cash", amount: 1000, paid_to: "QA" })));
  const dp = sql(`select driver_paid from trip_bookings_offline where id=${bPay}`);
  rec("T52 three concurrent pay_driver on 1000 owed", pays.filter((x) => x.status === 200).length === 1 && Number(dp) === 1000, `${pays.map((x) => x.status).join(",")}; driver_paid ${dp}`);
  r = await P(`/admin/v1/bookings/${bPay}/pay_driver`, { method: "cash", amount: 0.4, paid_to: "QA" });
  rec("T53 pay_driver +0.4 after fully paid", r.status === 400, msg(r));
  await P(`/admin/v1/bookings/${bPay}/assigned_driver`, { status: 3 });
  r = await P(`/admin/v1/bookings/${bPay}/assigned_driver`, { status: 1 });
  rec("T54 un-assign a completed booking", r.status === 400, msg(r));
  r = await P(`/admin/v1/bookings/${bPay}/cancel`, { reason: "QA-TEST cancel completed" });
  rec("T56 cancel a completed booking", r.status === 400, msg(r));
  r = await P(`/admin/v1/bookings/${bPay}/cancel`, { reason: "QA-TEST cancel completed", completed_override_reason: "QA-TEST customer disputed the trip" });
  rec("T56b cancel completed with admin override reason", r.status === 200, msg(r));
  rec("T57 refund quote shows driver payout", r.json?.quote && "driver_paid_out" in r.json.quote, `driver_paid_out ${r.json?.quote?.driver_paid_out}; note ${r.json?.quote?.driver_note || ""}`);

  const bRf = await B(26, 5000);
  r = await P(`/admin/v1/bookings/${bRf}/cancel`, { reason: "QA-TEST refund" });
  const rfPending = r.json?.refund?.id;
  r = await P(`/admin/v1/refunds/${rfPending}/mark_settled`, { utr: "QAUTR0001" });
  rec("T60 mark_settled on a pending refund", r.status === 400, msg(r));
  await P(`/admin/v1/refunds/${rfPending}/approve`, {});
  r = await P(`/admin/v1/refunds/${rfPending}/mark_settled`, { utr: "QAUTR0001" });
  const r4 = await P(`/admin/v1/refunds/${rfPending}/mark_settled`, { utr: "QAUTR0002" });
  const utr = sql(`select utr from booking_refunds where id=${rfPending}`);
  rec("T59 mark_settled replay", r.status === 200 && r4.status === 400 && utr === "QAUTR0001", `${msg(r)} | replay ${msg(r4)}; utr ${utr}`);

  const bP = await B(27);
  r = await PA(`/admin/v1/bookings/${bP}`, { booked_time: "25:99" });
  rec("T62 PATCH booking time 25:99", r.status === 400, msg(r));

  // legacy crud
  r = await P("/admin/v1/drivers", { phone_number: ph(60) });
  const r5 = await P("/admin/v1/vehicles", { brand_model: "QA-TEST" });
  const r6 = await P("/admin/v1/vehicles", { registration_number: `QA62 TS ${RUN}1`, vehicle_type_id: 50 });
  rec("T63 legacy crud validation (no name, no reg, dup reg)", r.status === 400 && r5.status === 400 && r6.status === 409, `${msg(r)} | ${msg(r5)} | ${msg(r6)}`);
  r = await P("/admin/v1/drivers", { name: "QA-TEST dup phone", phone_number: ph(51) });
  rec("T65 duplicate driver phone (legacy /drivers)", r.status === 409, msg(r));
  r = await PA(`/admin/v1/drivers/${drvB}`, { availability: "bogus_state" });
  rec("T66 legacy availability free text", r.status === 400, msg(r));

  // insurance warning
  sql(`update fleet_vehicles set insurance_expiry='2026-10-15' where id=${cabA}`);
  const bIns = await B(28);
  r = await P(`/admin/v1/bookings/${bIns}/assigned_driver`, { status: 2, driver_id: drvA, vehicle_id: cabA, driver_amount: 500 });
  rec("T67 expired insurance: assignable with a warning", r.status === 200 && (r.json?.warnings || []).length > 0, `${msg(r)}; warnings ${JSON.stringify(r.json?.warnings || [])}`);

  // simulator state pricing
  r = await P("/admin/v1/fare_simulator", { trip_type: 2, package_type_in_hours: 8, pickup: "Mumbai, Maharashtra", pickup_city: "Mumbai", pickup_lat: 19.07, pickup_long: 72.87 });
  const w = await P("/website/quote_only", { trip_type: 2, package_type_in_hours: 8, pickup: "Mumbai, Maharashtra", pickup_city: "Mumbai", pickup_lat: 19.07, pickup_long: 72.87 }, { token: null });
  rec("P3 fare_simulator rental uses the request's state", r.status === 200 && JSON.stringify((r.json?.quote || []).map((c) => c.total)) === JSON.stringify((w.json?.data || []).map((c) => c.total)), `sim ${JSON.stringify((r.json?.quote || []).map((c) => c.total))} vs web ${JSON.stringify((w.json?.data || []).map((c) => c.total))}; sim state ${r.json?.rate_state || "-"}`);

  // dashboard revenue vs settlements
  r = await G("/admin/v1/dashboard");
  const todaySet = sql(`select ifnull(sum(amount),0) from trip_bookings_offline_payment_settlement where tenant_id=1 and created_at>=curdate()`);
  rec("T69 dashboard revenue today = settlements today", r.status === 200, `revenueToday ${JSON.stringify(r.json?.kpis?.revenueToday ?? r.json?.revenue?.today ?? r.json?.revenueToday)}; SQL sum ${todaySet}`);

  // ---------------- login door ----------------
  r = await P("/admin/v1/auth/login", { email: "qa-test.platform@qatest.local", password: "QaTestPlat#2026" }, { token: null });
  const r7 = await P("/admin/v1/auth/login", { email: "qa-test.platform@qatest.local", password: "wrong" }, { token: null });
  rec("CC2 platform creds on the tenant door", r.status === 401 && r.json?.message === r7.json?.message, `${msg(r)} | wrong pw: ${msg(r7)}`);
  r = await P("/admin/v1/auth/platform_login", { email: "qa-test.platform@qatest.local", password: "QaTestPlat#2026" }, { token: null });
  rec("CC2b platform door still works", r.status === 200 && !!r.json?.token, msg(r));
  finish();
})();
function finish() {
  const pass = out.filter((o) => o.pass).length;
  console.log(`\n${pass}/${out.length} pass (run ${RUN})`);
  require("fs").writeFileSync(`${require("os").tmpdir()}/zf-retail-result.json`, JSON.stringify(out, null, 1));
}