"use strict";
/**
 * ADMIN › RIDERS (RP4): the desk's view of the rider portal's members.
 *
 * Mounted under /admin/v1/riders, BEHIND the admin wall (req.admin/req.tenantId
 * are already on the request). Riders are a tenant-1 concept (pulpitcabs.com),
 * so everything here is pinned to that tenant regardless of workspace.
 *
 * The trip/spend numbers use the SAME match the portal uses (rider_user_id OR
 * the rider's phone OR email), so what the admin sees for a rider is exactly
 * what that rider sees in their own portal: one contract, two windows.
 */
const router = require("express").Router();
const { models } = require("../db");
const { Op } = require("sequelize");
const notify = require("../services/notify");
const { OTP_TTL_MIN, issueOtp } = require("../services/rider-otp");
const { WEBSITE_TENANT_ID, websiteTenantOnly } = require("../services/website-tenant");
const { phoneTail, phoneTailIn } = require("../services/phone-match");

// Riders belong to the website tenant only. Other companies (even with the
// fleet.bookings module) get a 403 here; that tenant and platform staff pass.
router.use(websiteTenantOnly);

const TENANT = WEBSITE_TENANT_ID;
const ok = (res, body) => res.json({ ok: true, ...body });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });
const money = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });

const matchOf = (r) => ({
  tenant_id: TENANT,
  [Op.or]: [
    { rider_user_id: r.id },
    phoneTail("trip_bookings_offline", r.phone),
    ...(r.email ? [{ email: r.email }] : []),
  ],
});

/** Account email with the rider as a direct recipient (same shape as /rider/v1). */
const email = (rider, eventKey, vars) =>
  notify.emit({ tenantId: TENANT, admin: { name: "admin-riders" } }, eventKey, {
    entity: { type: "rider_user", id: rider.id },
    direct: { customer: { name: rider.name, email: rider.email, phone: rider.phone } },
    vars: { rider_name: rider.name, ...vars },
  });

/* -------------------------------------------------------------------- list --- */
router.get("/", async (req, res) => {
  const where = { tenant_id: TENANT };
  const q = String(req.query.q || "").trim();
  if (q) {
    where[Op.or] = [
      { name: { [Op.like]: `%${q}%` } },
      { email: { [Op.like]: `%${q}%` } },
      { phone: { [Op.like]: `%${q}%` } },
      { company_name: { [Op.like]: `%${q}%` } },
    ];
  }
  const riders = await models.rider_users.findAll({ where, order: [["id", "DESC"]], limit: 500 });

  // one bookings pass, tallied in JS: the list is hundreds, not millions
  const phones = riders.map((r) => r.phone).filter(Boolean);
  const emails = riders.map((r) => r.email).filter(Boolean);
  const bookings = riders.length
    ? await models.trip_bookings_offline.findAll({
        where: {
          tenant_id: TENANT,
          [Op.or]: [
            { rider_user_id: { [Op.in]: riders.map((r) => r.id) } },
            phoneTailIn("trip_bookings_offline", phones),
            ...(emails.length ? [{ email: { [Op.in]: emails } }] : []),
          ],
        },
        attributes: ["id", "rider_user_id", "phone_number", "email", "grand_total", "payment_amount", "status"],
        limit: 5000,
      })
    : [];
  const norm = (v) => String(v || "").replace(/\D/g, "").slice(-10);
  const tally = new Map();
  for (const b of bookings) {
    const owner =
      riders.find((r) => r.id === b.rider_user_id) ||
      riders.find((r) => r.phone && norm(b.phone_number) === norm(r.phone)) ||
      riders.find((r) => r.email && String(b.email || "").toLowerCase() === r.email);
    if (!owner) continue;
    const t = tally.get(owner.id) || { trips: 0, spent: 0, pending: 0 };
    t.trips += 1;
    t.spent += Number(b.payment_amount) || 0;
    const total = Number(b.grand_total) || 0, paid = Number(b.payment_amount) || 0;
    if (total > paid) t.pending += total - paid;
    tally.set(owner.id, t);
  }

  const logins = await models.rider_logins.findAll({
    where: { tenant_id: TENANT }, order: [["id", "DESC"]], limit: 1000,
    attributes: ["rider_id", "at", "method"],
  });
  const lastLogin = new Map();
  for (const l of logins) if (!lastLogin.has(l.rider_id)) lastLogin.set(l.rider_id, l);

  return ok(res, {
    riders: riders.map((r) => {
      const t = tally.get(r.id) || { trips: 0, spent: 0, pending: 0 };
      const ll = lastLogin.get(r.id);
      return {
        id: r.id, name: r.name, company_name: r.company_name, email: r.email, phone: r.phone,
        email_verified: !!r.email_verified, phone_verified: !!r.phone_verified,
        gstin: r.gstin, status: r.status, member_since: r.created_at,
        last_login_at: ll?.at || r.last_login_at || null, last_login_method: ll?.method || null,
        trips: t.trips, total_spent: Math.round(t.spent), pending: Math.round(t.pending),
        booking_emails_on: (r.notif_prefs || {}).email_booking !== 0,
      };
    }),
  });
});

/* ------------------------------------------------------------------ detail --- */
router.get("/:id", async (req, res) => {
  const rider = await models.rider_users.findOne({ where: { tenant_id: TENANT, id: req.params.id } });
  if (!rider) return fail(res, 404, "Rider not found");

  const [addresses, logins, bookings, outbox] = await Promise.all([
    models.rider_addresses.findAll({ where: { tenant_id: TENANT, rider_id: rider.id }, order: [["id", "ASC"]] }),
    models.rider_logins.findAll({ where: { tenant_id: TENANT, rider_id: rider.id }, order: [["id", "DESC"]], limit: 25 }),
    models.trip_bookings_offline.findAll({ where: matchOf(rider), order: [["id", "DESC"]], limit: 100 }),
    models.notif_outbox.findAll({
      where: {
        tenant_id: TENANT,
        [Op.or]: [
          { event_key: { [Op.like]: "rider.%" }, recipient_contact: rider.email },
          { entity_type: "rider_user", entity_id: rider.id },
        ],
      },
      order: [["id", "DESC"]], limit: 25,
      attributes: ["id", "event_key", "channel", "status", "subject", "recipient_contact", "created_at", "sent_at", "error"],
    }),
  ]);

  return ok(res, {
    rider: {
      id: rider.id, name: rider.name, company_name: rider.company_name,
      email: rider.email, phone: rider.phone,
      email_verified: !!rider.email_verified, phone_verified: !!rider.phone_verified,
      gstin: rider.gstin, billing_address: rider.billing_address,
      notif_prefs: rider.notif_prefs || {}, status: rider.status,
      member_since: rider.created_at, last_login_at: rider.last_login_at,
    },
    addresses,
    logins,
    emails: outbox,
    bookings: bookings.map((b) => ({
      id: b.id, order_id: b.order_id, trip_type: b.trip_type, booked_date: b.booked_date,
      pickup_city: b.pickup_city, drop_city: b.drop_city, source: b.source, status: b.status,
      grand_total: Math.round(Number(b.grand_total) || 0),
      paid: Math.round(Number(b.payment_amount) || 0),
      payment_status: b.payment_status,
      linked: b.rider_user_id === rider.id, // vs matched by phone/email only
    })),
  });
});

/* ----------------------------------------------------------------- actions --- */

/** Resend one booking's invoice summary to the rider's inbox. */
router.post("/:id/resend-invoice/:bookingId", async (req, res) => {
  const rider = await models.rider_users.findOne({ where: { tenant_id: TENANT, id: req.params.id } });
  if (!rider) return fail(res, 404, "Rider not found");
  const b = await models.trip_bookings_offline.findOne({ where: { ...matchOf(rider), id: req.params.bookingId } });
  if (!b) return fail(res, 404, "That booking does not belong to this rider");
  if (!(Number(b.grand_total) > 0)) return fail(res, 400, "This booking has no confirmed fare yet");
  await email(rider, "rider.invoice_email", {
    booking_id: b.order_id, travel_date: b.booked_date,
    invoice_total: money(b.grand_total), gst_amount: money(b.GSTCalculate || 0),
    amount_paid: money(b.payment_amount || 0),
    balance_due: money(Math.max(0, (Number(b.grand_total) || 0) - (Number(b.payment_amount) || 0))),
  });
  return ok(res, { message: `Invoice email for ${b.order_id} queued to ${rider.email}` });
});

/** Manual triggers for the support desk: verification code or welcome email. */
router.post("/:id/send-email", async (req, res) => {
  const rider = await models.rider_users.findOne({ where: { tenant_id: TENANT, id: req.params.id } });
  if (!rider) return fail(res, 404, "Rider not found");
  const kind = String(req.body?.kind || "");
  if (kind === "verify") {
    if (rider.email_verified) return fail(res, 400, "This rider's email is already verified");
    const code = await issueOtp("verify_email", rider.email, rider.id);
    await email(rider, "rider.verify_email", { otp: code, valid_minutes: OTP_TTL_MIN });
    return ok(res, { message: `Fresh verification code sent to ${rider.email}` });
  }
  if (kind === "welcome") {
    await email(rider, "rider.welcome", {});
    return ok(res, { message: `Welcome email queued to ${rider.email}` });
  }
  return fail(res, 400, "kind must be verify or welcome");
});

/** Disable / re-enable an account. Disabled riders cannot sign in (wall checks status). */
router.post("/:id/toggle", async (req, res) => {
  const rider = await models.rider_users.findOne({ where: { tenant_id: TENANT, id: req.params.id } });
  if (!rider) return fail(res, 404, "Rider not found");
  await rider.update({ status: rider.status === 1 ? 0 : 1, updated_at: new Date() });
  return ok(res, {
    status: rider.status,
    message: rider.status === 1 ? `${rider.name} can sign in again` : `${rider.name} is now blocked from signing in`,
  });
});

module.exports = router;
