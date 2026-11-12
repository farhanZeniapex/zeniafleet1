"use strict";
/**
 * PUBLIC rental inquiry intake - /intake/v1. A tenant's own website posts its
 * "request a call back" form here and the lead lands in that tenant's rental
 * Inquiries queue with the 30 minute call clock running. No rates go out: the
 * office confirms the price on the call.
 *
 * The tenant is named by the form (X-Tenant-Id header, or tenant / tenant_id
 * as an id or slug) and must have the Vehicle Rental workspace. The door is
 * public by nature, so it validates hard, keeps only lead fields, and rate
 * limits per client address.
 *
 * WEBSITE KEYS (Control Center). A request carrying a site key (X-Site-Key
 * header, then ?site_key= or ?key= in the URL, then site_key in the body; the
 * one keyOf() in routes/widget.js, shared with the CORS check) is handled
 * differently: the key must be active, the browser's Origin must exactly equal
 * one of the key's allowed_origins, and the tenant comes from the key, never
 * from the form. Where the enquiry lands depends on what the tenant bought:
 *   vehicle_rental -> rental_inquiries (the rental Inquiries queue, as today)
 *   fleet_ops      -> trip_bookings_offline_visitor (Fleet Ops > Visitors),
 *                     source "widget": an enquiry, not a priced quote, so the
 *                     abandoned-quote emails never pick it up
 *   anything else  -> crm_leads, source "Website" (the tenant's CRM leads)
 * A request WITHOUT a key behaves exactly as before.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const { models } = require("../db");
const { normalisePhone } = require("../phone");

const WINDOW_MS = 10 * 60 * 1000, MAX_PER_WINDOW = 12;
const hits = new Map(); // ip -> [timestamps]
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  return list.length > MAX_PER_WINDOW;
}

async function resolveTenant(req) {
  const raw = req.headers["x-tenant-id"] || (req.body || {}).tenant_id || (req.body || {}).tenant || req.query.tenant || req.query.tenant_id;
  if (!raw) return null;
  const s = String(raw).trim();
  const t = /^\d+$/.test(s)
    ? await models.tenants.findByPk(Number(s))
    : await models.tenants.findOne({ where: { slug: s.toLowerCase() } });
  if (!t) return null;
  const ws = Array.isArray(t.workspaces) ? t.workspaces : (() => { try { return JSON.parse(t.workspaces || "[]"); } catch { return []; } })();
  return ws.includes("vehicle_rental") ? t : null;
}

const clip = (v, n) => (v == null || v === "" ? null : String(v).trim().slice(0, n));
const when = (v) => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; };

const siteKeys = () => require("./widget").helpers;
const workspacesOf = (t) => (Array.isArray(t.workspaces) ? t.workspaces : (() => { try { return JSON.parse(t.workspaces || "[]"); } catch { return []; } })());

/** A keyed enquiry for a tenant without Vehicle Rental. → response body */
async function saveKeyedEnquiry(t, b, req) {
  const name = clip(b.name, 160);
  const ph = normalisePhone(b.phone);
  const email = b.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email)) ? clip(b.email, 160) : null;
  if (!ph.ok || !ph.value) {
    if (!email) return { status: 400, body: { ok: false, message: ph.ok ? "A mobile number or email is required" : ph.message } };
  }
  const phone = ph.ok ? ph.value : null;
  const pickupAt = when(b.pickup_at), returnAt = when(b.return_at);
  if (pickupAt && returnAt && returnAt <= pickupAt) return { status: 400, body: { ok: false, message: "Return must be after pickup" } };
  const city = clip(b.city || b.pickup_location, 120);
  const message = clip(b.notes || b.message, 400);
  const thanks = "Thank you. Our team will call you shortly.";
  const ist = (d) => (d ? new Date(d.getTime() + 5.5 * 3600e3).toISOString() : null);

  if (workspacesOf(t).includes("fleet_ops")) {
    const V = models.trip_bookings_offline_visitor;
    if (phone) {
      const recent = await V.findOne({ where: { tenant_id: t.id, phone_number: phone, created_at: { [Op.gte]: new Date(Date.now() - WINDOW_MS) } }, order: [["id", "DESC"]] });
      if (recent) return { status: 200, body: { ok: true, enquiry_id: recent.id, stored_in: "visitors", duplicate: true, message: thanks } };
    }
    const [first, ...rest] = String(name || "Website visitor").split(/\s+/);
    const row = await V.create({
      tenant_id: t.id, trip_type: returnAt ? 3 : 1, first_name: first, last_name: rest.join(" ") || null,
      email, phone_number: phone || "", pickup_address: city || "Not given", pickup_city: city,
      drop_address: clip(b.drop_location || b.destination, 200), booked_date: pickupAt ? ist(pickupAt).slice(0, 10) : null,
      booked_time: pickupAt ? ist(pickupAt).slice(11, 19) : null, return_date: returnAt ? ist(returnAt).slice(0, 10) : null,
      is_round_trip: returnAt ? 1 : 0, source: "widget", landing_page: clip(req.headers.origin, 255), referrer: clip(req.headers.referer, 255),
      ip_address: clip(req.ip, 64), status: 1,
    });
    return { status: 200, body: { ok: true, enquiry_id: row.id, stored_in: "visitors", message: thanks } };
  }

  const row = await models.crm_leads.create({
    tenant_id: t.id, company: name || "Website enquiry", contact_name: name, phone, email,
    source: "Website", status: "new",
    requirement: [city ? `City: ${city}` : null, pickupAt ? `From: ${ist(pickupAt).slice(0, 10)}` : null, returnAt ? `To: ${ist(returnAt).slice(0, 10)}` : null, message].filter(Boolean).join(". ").slice(0, 2000) || null,
  });
  return { status: 200, body: { ok: true, enquiry_id: row.id, stored_in: "crm_leads", message: thanks } };
}

router.post(["/inquiry", "/rental-inquiry"], async (req, res) => {
  try {
    if (limited(req.ip || "?")) return res.status(429).json({ ok: false, message: "Too many requests. Please call us instead." });
    const keyStr = siteKeys().keyOf(req);
    let t, siteKey = null;
    if (keyStr) {
      const chk = await siteKeys().checkKey(keyStr, req.headers.origin);
      if (!chk.ok) {
        console.warn(`[intake] site key refused: ${chk.reason} (origin ${req.headers.origin || "none"}, ip ${req.ip})`);
        return res.status(403).json({ ok: false, message: "This website is not allowed to send enquiries here" });
      }
      t = chk.tenant; siteKey = chk.key;
      if (!workspacesOf(t).includes("vehicle_rental")) {
        const r = await saveKeyedEnquiry(t, req.body || {}, req);
        if (r.body.ok && !r.body.duplicate) await siteKeys().countUse(siteKey);
        return res.status(r.status).json(r.body);
      }
    } else {
      t = await resolveTenant(req);
    }
    if (!t) return res.status(404).json({ ok: false, message: "This business does not take rental inquiries here" });
    const b = req.body || {};
    const name = clip(b.name, 160);
    const ph = normalisePhone(b.phone);
    const email = b.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email)) ? clip(b.email, 160) : null;
    if (!ph.ok || !ph.value) {
      if (!email) return res.status(400).json({ ok: false, message: ph.ok ? "A mobile number or email is required" : ph.message });
    }
    const pickupAt = when(b.pickup_at), returnAt = when(b.return_at);
    if (pickupAt && returnAt && returnAt <= pickupAt) return res.status(400).json({ ok: false, message: "Return must be after pickup" });
    // the same number asking again within 10 minutes is the same lead, not a new one
    const phone = ph.ok ? ph.value : null;
    if (phone) {
      const recent = await models.rental_inquiries.findOne({ where: { tenant_id: t.id, phone, created_at: { [Op.gte]: new Date(Date.now() - WINDOW_MS) } }, order: [["id", "DESC"]] });
      if (recent) return res.json({ ok: true, inquiry_id: recent.id, duplicate: true, message: "Thank you. Our team will call you shortly to confirm your booking." });
    }
    const customer = phone ? await models.rider_users.findOne({ where: { tenant_id: t.id, phone }, attributes: ["id"] }) : null;
    const row = await models.rental_inquiries.create({
      tenant_id: t.id, customer_ref: customer ? customer.id : null, name, phone, email,
      vehicle_type: clip(b.vehicle_type || b.car_type, 40), pickup_location: clip(b.pickup_location || b.city, 200),
      return_location: clip(b.return_location, 200), pickup_at: pickupAt, return_at: returnAt,
      duration_days: b.duration_days != null && !Number.isNaN(Number(b.duration_days)) ? Math.max(0, Math.min(365, Math.round(Number(b.duration_days)))) : null,
      notes: clip(b.notes || b.message, 400), source: clip(b.source, 24) || "website", lead_status: "new",
    });
    try {
      await require("../services/rental-ops").fire(t.id, "rental.inquiry_created", {
        entity: { type: "rental_inquiry", id: row.id },
        direct: phone || email ? { customer: { name: name || "Guest", phone, email } } : undefined,
        vars: { customer_name: name || "Guest", customer_phone: phone || "", vehicle_type: row.vehicle_type || "", pickup_at: pickupAt ? pickupAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "", return_at: returnAt ? returnAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "", pickup_location: row.pickup_location || "", source: row.source },
      });
    } catch (_) { /* the lead is saved; messaging is best effort */ }
    if (siteKey) await siteKeys().countUse(siteKey);
    return res.json({ ok: true, inquiry_id: row.id, message: "Thank you. Our team will call you shortly to confirm your booking." });
  } catch (e) {
    return res.status(500).json({ ok: false, message: "Could not save your request. Please call us." });
  }
});

module.exports = router;
