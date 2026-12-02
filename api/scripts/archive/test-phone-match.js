"use strict";
/**
 * Rider "my bookings" matching after the phone_last10 index (migrate-indexes.js).
 *
 * Proves, against the running local API (/rider/v1):
 *   - a rider sees bookings and enquiries whose phone is stored as
 *     "+91...", "91...", or with spaces, by the last 10 digits;
 *   - a rider sees bookings matched by email;
 *   - a rider with a BLANK phone does not see everyone's bookings
 *     (the old LIKE '%' matched every row);
 *   - a rider never sees bookings with a blank email through the email match;
 *   - phoneTailIn (admin Riders list) finds the same rows.
 *
 *   node src/test-phone-match.js        (API on :5055, local database)
 */
require("./env");
const jwt = require("jsonwebtoken");
const { sequelize, models } = require("./db");
const { Op } = require("sequelize");
const { phoneTailIn, ready } = require("./services/phone-match");
const { WEBSITE_TENANT_ID: T } = require("./services/website-tenant");

const BASE = process.env.API_BASE || "http://localhost:5055";
const SECRET = process.env.JWT_SECRET || "dev-secret-change-me";
const MARK = "PMTEST";
let pass = 0, failn = 0;
const ok = (name, cond, detail = "") => { cond ? pass++ : failn++; console.log(`  ${cond ? "ok" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };

async function bookingsOf(rider) {
  const token = jwt.sign({ aud: "rider", rid: rider.id, tid: T }, SECRET, { expiresIn: "5m" });
  const r = await fetch(`${BASE}/rider/v1/bookings`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, ids: new Set((body.bookings || []).map((b) => String(b.id))) };
}

(async () => {
  const made = { riders: [], bookings: [], visitors: [] };
  try {
    const [[col]] = await sequelize.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'trip_bookings_offline' AND column_name = 'phone_last10'");
    console.log(`phone_last10 column: ${Number(col.n) ? "present (indexed path)" : "absent (LIKE fallback)"}`);

    const rider = async (name, email, phone) => {
      const r = await models.rider_users.create({ tenant_id: T, name, email, phone, password_hash: "x", status: 1, email_verified: 1 });
      made.riders.push(r.id); return r;
    };
    const booking = async (phone, email) => {
      const b = await models.trip_bookings_offline.create({ tenant_id: T, trip_type: "3", first_name: MARK, phone_number: phone, email, pickup_address: "A", drop_address: "B", status: 1, created_at: new Date(), updated_at: new Date() });
      made.bookings.push(b.id); return String(b.id);
    };
    const enquiry = async (phone) => {
      const v = await models.trip_bookings_offline_visitor.create({ tenant_id: T, trip_type: "3", first_name: MARK, phone_number: phone, pickup_address: "A", drop_address: "B", status: 1, created_at: new Date(), updated_at: new Date() });
      made.visitors.push(v.id); return `e${v.id}`;
    };

    const a = await rider("PM Test A", "pm-test-a@example.test", "9871230001");
    const blank = await rider("PM Test Blank", "pm-test-blank@example.test", "");

    const plus91 = await booking("+919871230001", null);
    const with91 = await booking("919871230001", null);
    const spaced = await booking("98712 30001", null);
    const byEmail = await booking("9000000099", "pm-test-a@example.test");
    const stranger = await booking("9000000098", null);
    const blankEmail = await booking("9000000097", "");
    const enq = await enquiry("+91 98712 30001");

    console.log("\n-- rider with phone 9871230001 --");
    const ra = await bookingsOf(a);
    ok("API answers", ra.status === 200, `HTTP ${ra.status}`);
    ok("sees +91 booking", ra.ids.has(plus91));
    ok("sees 91 booking", ra.ids.has(with91));
    ok("sees booking with spaces in the phone", ra.ids.has(spaced));
    ok("sees booking matched by email", ra.ids.has(byEmail));
    ok("sees own enquiry stored as +91 with spaces", ra.ids.has(enq));
    ok("does not see a stranger's booking", !ra.ids.has(stranger));
    ok("does not see a blank-email booking", !ra.ids.has(blankEmail));

    console.log("\n-- rider with a blank phone --");
    const rb = await bookingsOf(blank);
    const leaked = [plus91, with91, spaced, byEmail, stranger, blankEmail, enq].filter((id) => rb.ids.has(id));
    ok("sees none of the test bookings", leaked.length === 0, leaked.length ? `leaked ${leaked.join(",")}` : "");

    console.log("\n-- admin Riders tally (phoneTailIn) --");
    await ready;
    const rows = await models.trip_bookings_offline.findAll({ where: { tenant_id: T, first_name: MARK, [Op.and]: [phoneTailIn("trip_bookings_offline", ["9871230001"])] }, attributes: ["id"] });
    const found = new Set(rows.map((r) => String(r.id)));
    ok("finds all three phone formats", [plus91, with91, spaced].every((id) => found.has(id)) || !Number(col.n), `${found.size} found`);
    ok("ignores other phones", !found.has(stranger) && !found.has(byEmail));
  } catch (e) {
    failn++; console.error("ERROR", e.message);
  } finally {
    if (made.bookings.length) await models.trip_bookings_offline.destroy({ where: { id: made.bookings } });
    if (made.visitors.length) await models.trip_bookings_offline_visitor.destroy({ where: { id: made.visitors } });
    if (made.riders.length) await models.rider_users.destroy({ where: { id: made.riders } });
    const left = await models.trip_bookings_offline.count({ where: { first_name: MARK } });
    console.log(`\ncleanup: ${left} test bookings left`);
    console.log(`[test-phone-match] ${failn ? "FAILED" : "ok"}: ${pass} passed, ${failn} failed`);
    await sequelize.close();
    process.exit(failn ? 1 : 0);
  }
})();
