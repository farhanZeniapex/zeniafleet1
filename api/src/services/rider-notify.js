"use strict";
/**
 * RIDER JOURNEY EMAILS (RP3).
 *
 * One question, answered in one place: does this booking belong to a rider
 * account? If yes, emit the rider.* email alongside whatever fleet.* event the
 * producer already sent; if no, do nothing: guests keep the fleet messages.
 *
 * Matching is the same contract the portal's own `mine()` uses: the explicit
 * rider_user_id first, then the rider's registered phone or email. A match
 * found by phone/email also BACKFILLS rider_user_id onto the booking, so the
 * link becomes explicit the first time the journey touches it.
 *
 * Never throws into a producer: a broken email must not break a booking.
 */
const { Op } = require("sequelize");
const { models } = require("../db");
const notify = require("./notify");
const { WEBSITE_TENANT_ID } = require("./website-tenant");
const { httpsUrl } = require("./tenant-links");

const TENANT = WEBSITE_TENANT_ID; // pulpitcabs.com riders belong to the website tenant (Pulpit)
// Fallback when the website tenant has no rider_portal_url in its settings:
// RIDER_PORTAL_URL, else https://rider.pulpitcabs.com, exactly as before.
const PORTAL_LINK = process.env.RIDER_PORTAL_URL || "https://rider.pulpitcabs.com";

/** The rider portal address: tenant_settings.extra.rider_portal_url of the website tenant, else PORTAL_LINK. Never throws. */
async function portalLink() {
  try {
    const s = await models.tenant_settings.findOne({ where: { tenant_id: TENANT }, attributes: ["extra"] });
    let extra = s && s.extra;
    if (typeof extra === "string") { try { extra = JSON.parse(extra); } catch { extra = null; } }
    return httpsUrl(extra && extra.rider_portal_url) || PORTAL_LINK;
  } catch {
    return PORTAL_LINK;
  }
}

const normPhone = (v) => String(v || "").replace(/\D/g, "").slice(-10);

/** The rider a booking belongs to, or null for a guest. */
async function riderFor(booking) {
  if (!booking) return null;
  if (booking.rider_user_id) {
    const r = await models.rider_users.findByPk(booking.rider_user_id);
    return r && r.status === 1 ? r : null;
  }
  const or = [];
  const phone = normPhone(booking.phone_number);
  if (phone.length === 10) or.push({ phone });
  const email = String(booking.email || "").trim().toLowerCase();
  if (email) or.push({ email });
  if (!or.length) return null;
  const rider = await models.rider_users.findOne({
    where: { tenant_id: TENANT, status: 1, [Op.or]: or },
  });
  if (rider) {
    // make the match explicit so history and future emails stop depending on
    // string matching: and so the admin Riders screen can count this trip
    await models.trip_bookings_offline
      .update({ rider_user_id: rider.id }, { where: { id: booking.id, rider_user_id: null } })
      .catch(() => undefined);
  }
  return rider;
}

/**
 * Emit one rider journey email for a booking. No-op for guests, for riders
 * without an email, and for riders who switched booking emails off.
 */
async function journey(eventKey, booking, vars = {}) {
  try {
    const rider = await riderFor(booking);
    if (!rider || !rider.email) return null;
    const prefs = rider.notif_prefs || {};
    if (prefs.email_booking === 0) return null; // their portal toggle, honoured
    return await notify.emit(
      { tenantId: booking.tenant_id || TENANT, admin: { name: "rider-journey" } },
      eventKey,
      {
        entity: { type: "booking", id: booking.id },
        direct: { customer: { name: rider.name, email: rider.email, phone: rider.phone } },
        vars: {
          rider_name: rider.name,
          booking_id: booking.order_id || `#${booking.id}`,
          portal_link: await portalLink(),
          ...vars,
        },
      }
    );
  } catch (err) {
    console.warn(`[rider-notify] ${eventKey} failed:`, err.message);
    return null;
  }
}

module.exports = { journey, riderFor, portalLink, PORTAL_LINK };
