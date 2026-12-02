"use strict";
/**
 * Website booking + payment, with the amount decided by the server.
 *
 * Runs the real /website router in-process against the local database, with
 * Razorpay replaced by an in-memory fake (no network, no money). Proves:
 *   - book_now stores the server's own total, not the browser's;
 *   - createOrder refuses an amount below the server's price, accepts the
 *     full and part-payment figures, and charges the server's figure;
 *   - a coupon is priced on the server's total, and a personal code only works
 *     for the phone it was issued to;
 *   - verify_payment records what Razorpay took, not what the browser claims;
 *   - the browser confirmation and the webhook together make ONE booking;
 *   - a production server in mock mode refuses to confirm bookings;
 *   - a cab this server never quoted cannot be paid for online.
 *
 *   node src/test-website-payment.js
 */
process.env.RAZORPAY_MODE = "live";
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");
const rzp = require("./services/razorpay");

// ── fake Razorpay ────────────────────────────────────────────────────────────
const orders = new Map();
let seq = 0;
rzp.createOrder = async ({ amount, receipt, notes }) => {
  if (!(Number(amount) >= 100)) throw Object.assign(new Error("Amount must be at least ₹1"), { statusCode: 400 });
  const o = { id: `order_TEST${Date.now()}${++seq}`, amount: Number(amount), receipt, notes };
  orders.set(o.id, o); return o;
};
rzp.getPayment = async (paymentId) => {
  const orderId = paymentId.replace(/^pay_for_/, "");
  const o = orders.get(orderId);
  if (!o) throw new Error("no such payment");
  return { id: paymentId, order_id: o.id, status: "captured", amount: o.amount };
};
rzp.verifySignature = () => true;
rzp.verifyWebhook = () => true;

const PHONE = "9871239999";
const MARK = "PAYTEST";
let pass = 0, failn = 0;
const ok = (name, cond, detail = "") => { cond ? pass++ : failn++; console.log(`  ${cond ? "ok" : "FAIL"}  ${name}${detail !== "" ? `  (${detail})` : ""}`); };

(async () => {
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use("/website", require("./routes/website"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/website`;
  const post = async (path, body) => {
    const r = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const made = { visitors: new Set(), coupons: [], issuance: [] };

  const quote = async (roundTrip = 0) => {
    const r = await post("/get_trip_fare", {
      trip_type: 3, round_trip: roundTrip, pickup: "Ahmedabad, Gujarat, India", drop: "Vadodara, Gujarat, India",
      pickup_lat: 23.0225, pickup_long: 72.5714, drop_lat: 22.3072, drop_long: 73.1812, pickup_city: "", drop_city: "",
      trip_date: "2026-12-10", trip_time: "09:00", return_date: roundTrip ? "2026-12-11" : undefined, phone_number: PHONE, first_name: MARK,
    });
    if (r.body.visitorEntryId) made.visitors.add(r.body.visitorEntryId);
    return r;
  };

  try {
    console.log("-- quote and book --");
    const q1 = await quote();
    const cards = q1.body.data || [];
    ok("quote priced", q1.status === 200 && cards.length > 0, `${cards.length} cabs`);
    const card = cards[0];
    const vid = q1.body.visitorEntryId;
    const headline = Math.trunc(Number(card.total));
    await post("/book_now", { visitorEntryId: vid, vehicle_id: card.vehicle_id, grand_total: 1, advance_booking: 20, advance_booking_amount: 500, GST: 0 });
    const v1 = await models.trip_bookings_offline_visitor.findByPk(vid);
    ok("book_now stores the server's total, not the browser's 1", Math.trunc(Number(v1.grand_total)) === headline, `${v1.grand_total} vs ${headline}`);

    console.log("\n-- order amount --");
    const tooLow = await post("/createOrder", { visitorEntryId: vid, is_full_payment: 1, advance_booking_amount: 100, first_name: MARK, phone_number: PHONE });
    ok("refuses ₹1 for the full fare", tooLow.status === 409, tooLow.body.message);
    const full = await post("/createOrder", { visitorEntryId: vid, is_full_payment: 1, advance_booking_amount: headline * 100, first_name: MARK, phone_number: PHONE });
    ok("accepts the full fare", full.status === 200 && full.body.amount === headline * 100, `amount ${full.body.amount}`);
    const pct = Number(card.advance_booking) > 0 ? Number(card.advance_booking) : 20;
    const part = Math.trunc((headline * pct) / 100);
    const partR = await post("/createOrder", { visitorEntryId: vid, is_full_payment: 0, advance_booking_amount: part * 100, first_name: MARK, phone_number: PHONE });
    ok(`accepts the ${pct}% advance`, partR.status === 200 && partR.body.amount === part * 100, `amount ${partR.body.amount}`);
    const tooHigh = await post("/createOrder", { visitorEntryId: vid, is_full_payment: 0, advance_booking_amount: (headline + 500) * 100, first_name: MARK, phone_number: PHONE });
    ok("refuses an advance above the full fare", tooHigh.status === 409);

    console.log("\n-- coupons --");
    const today = new Date(); const y = (d) => d.toISOString().slice(0, 10);
    const c = await models.coupon_code.create({ tenant_id: 1, code: `${MARK}10`, coupon_for: "OutStation", discount: 10, discount_type: "percent", max_discount: 200, start_date: y(new Date(today - 86400000)), end_date: y(new Date(+today + 86400000)), status: 1 });
    made.coupons.push(c.id);
    const ap = await post("/apply_coupon", { visitorEntryId: vid, coupon_for: "OutStation", code: `${MARK}10`, grand_total: 999999 });
    const wantDisc = Math.min(Math.round(headline * 0.1), 200);
    ok("discount worked out on the server's total, not the browser's 999999", ap.status === 200 && Number(ap.body.discount) === wantDisc, `${ap.body.discount} vs ${wantDisc}`);
    const withCoupon = headline - wantDisc;
    const cOk = await post("/createOrder", { visitorEntryId: vid, is_full_payment: 1, advance_booking_amount: withCoupon * 100, first_name: MARK, phone_number: PHONE });
    ok("accepts the discounted fare", cOk.status === 200 && cOk.body.amount === withCoupon * 100);
    const cLow = await post("/createOrder", { visitorEntryId: vid, is_full_payment: 1, advance_booking_amount: (withCoupon - 50) * 100, first_name: MARK, phone_number: PHONE });
    ok("refuses more discount than the coupon gives", cLow.status === 409);
    const cDrop = await post("/createOrder", { visitorEntryId: vid, is_full_payment: 1, advance_booking_amount: headline * 100, first_name: MARK, phone_number: PHONE });
    ok("accepts the full fare when the customer drops the coupon", cDrop.status === 200);

    const pc = await models.coupon_code.create({ tenant_id: 1, code: `${MARK}PX`, coupon_for: "ALL", discount: 10, discount_type: "percent", max_discount: 200, start_date: y(new Date(today - 86400000)), end_date: y(new Date(+today + 86400000)), status: 1 });
    made.coupons.push(pc.id);
    const iss = await models.promo_issuance.create({ tenant_id: 1, code: `${MARK}PX`, coupon_id: pc.id, phone: "9000000001", discount_type: "percent", discount: 10, max_discount: 200 });
    made.issuance.push(iss.id);
    const other = await post("/apply_coupon", { visitorEntryId: vid, coupon_for: "OutStation", code: `${MARK}PX`, grand_total: headline });
    ok("personal code refused for another phone", other.status === 400, other.body.message);

    console.log("\n-- payment confirmation --");
    const q2 = await quote(); const v2id = q2.body.visitorEntryId; const c2 = q2.body.data[0];
    await post("/book_now", { visitorEntryId: v2id, vehicle_id: c2.vehicle_id });
    const amt2 = Math.trunc(Number(c2.total)) * 100;
    const o2 = await post("/createOrder", { visitorEntryId: v2id, is_full_payment: 1, advance_booking_amount: amt2, first_name: MARK, phone_number: PHONE });
    const vp = await post("/verify_payment", { visitorEntryId: v2id, razorpay_order_id: o2.body.order_id, razorpay_payment_id: `pay_for_${o2.body.order_id}`, razorpay_signature: "x", advance_booking_amount: 100 });
    const bk = await models.trip_bookings_offline.findOne({ where: { visitor_id: v2id } });
    ok("payment confirmed", vp.status === 200 && !!vp.body.booking_id, vp.body.message);
    ok("records what Razorpay took, not the browser's ₹1", bk && Number(bk.payment_amount) === amt2 / 100, bk && `${bk.payment_amount}`);
    const again = await post("/verify_payment", { visitorEntryId: v2id, razorpay_order_id: o2.body.order_id, razorpay_payment_id: `pay_for_${o2.body.order_id}`, razorpay_signature: "x" });
    ok("second confirmation returns the same booking", again.body.booking_id === vp.body.booking_id, again.body.message);

    const q3 = await quote(); const v3id = q3.body.visitorEntryId; const c3 = q3.body.data[0];
    await post("/book_now", { visitorEntryId: v3id, vehicle_id: c3.vehicle_id });
    const o3 = await post("/createOrder", { visitorEntryId: v3id, is_full_payment: 1, advance_booking_amount: Math.trunc(Number(c3.total)) * 100, first_name: MARK, phone_number: PHONE });
    const hook = { event: "payment.captured", payload: { payment: { entity: { id: `pay_for_${o3.body.order_id}`, order_id: o3.body.order_id, amount: o3.body.amount } } } };
    await Promise.all([
      post("/verify_payment", { visitorEntryId: v3id, razorpay_order_id: o3.body.order_id, razorpay_payment_id: `pay_for_${o3.body.order_id}`, razorpay_signature: "x" }),
      fetch(base + "/razorpay_webhook", { method: "POST", headers: { "Content-Type": "application/json", "x-razorpay-signature": "x" }, body: JSON.stringify(hook) }),
      fetch(base + "/razorpay_webhook", { method: "POST", headers: { "Content-Type": "application/json", "x-razorpay-signature": "x" }, body: JSON.stringify(hook) }),
    ]);
    await new Promise((r) => setTimeout(r, 1500)); // the webhook works after it answers
    const n3 = await models.trip_bookings_offline.count({ where: { visitor_id: v3id } });
    ok("browser + two webhooks at once make ONE booking", n3 === 1, `${n3} bookings`);

    console.log("\n-- guards --");
    const q4 = await quote(); const v4id = q4.body.visitorEntryId;
    await models.trip_bookings_offline_visitor.update({ quoted_fares: null }, { where: { id: v4id } }); // like a placeholder or pre-quote enquiry
    const unq = await post("/createOrder", { visitorEntryId: v4id, is_full_payment: 1, advance_booking_amount: 150000, first_name: MARK, phone_number: PHONE });
    ok("a cab this server never quoted cannot be paid online", unq.status === 409, unq.body.message);

    process.env.RAZORPAY_MODE = "mock"; const prevEnv = process.env.NODE_ENV; process.env.NODE_ENV = "production";
    const mock = await post("/createOrder", { visitorEntryId: v4id, is_full_payment: 1, advance_booking_amount: 150000, first_name: MARK, phone_number: PHONE });
    const mockBk = await models.trip_bookings_offline.count({ where: { visitor_id: v4id } });
    ok("production in mock mode refuses, and creates no booking", mock.status === 503 && mockBk === 0, mock.body.message);
    process.env.RAZORPAY_MODE = "live"; process.env.NODE_ENV = prevEnv;
  } catch (e) {
    failn++; console.error("ERROR", e);
  } finally {
    const vids = [...made.visitors];
    if (vids.length) {
      const bks = await models.trip_bookings_offline.findAll({ where: { visitor_id: vids }, attributes: ["id"] });
      const bkIds = bks.map((b) => b.id);
      if (bkIds.length) {
        await models.trip_bookings_offline_payment_settlement.destroy({ where: { trip_bookings_offline_id: bkIds } });
        await models.notif_outbox.destroy({ where: { entity_type: "booking", entity_id: bkIds } }).catch(() => undefined);
        await models.trip_bookings_offline.destroy({ where: { id: bkIds } });
      }
      await models.notif_outbox.destroy({ where: { entity_type: "visitor", entity_id: vids } }).catch(() => undefined);
      await models.trip_bookings_offline_visitor.destroy({ where: { id: vids } });
    }
    if (made.issuance.length) await models.promo_issuance.destroy({ where: { id: made.issuance } });
    // the quote step mints the test phone its own personal promo code
    const minted = await models.promo_issuance.findAll({ where: { phone: { [require("sequelize").Op.like]: `%${PHONE}` } } });
    for (const m of minted) { if (m.coupon_id) made.coupons.push(m.coupon_id); await m.destroy(); }
    if (made.coupons.length) await models.coupon_code.destroy({ where: { id: made.coupons } });
    const left = await models.trip_bookings_offline_visitor.count({ where: { first_name: MARK } });
    console.log(`\ncleanup: ${left} test enquiries left`);
    console.log(`[test-website-payment] ${failn ? "FAILED" : "ok"}: ${pass} passed, ${failn} failed`);
    server.close();
    await sequelize.close();
    process.exit(failn ? 1 : 0);
  }
})();
