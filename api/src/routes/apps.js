"use strict";
/**
 * Apps workspace API: /admin/v1/apps (mounted after admin auth, tenant-scoped).
 * The control room for the Partner (driver) and Rider apps: the numbers an
 * operator checks when they open the apps: new users, pending approvals,
 * available drivers, trips in play. Every count is a cheap COUNT on the same
 * tables the apps write to at login/booking, so the dashboard is live.
 */
const router = require("express").Router();
const { Op } = require("sequelize");
const { models } = require("../db");

const ok = (res, data) => res.json({ ok: true, ...data });
const sc = (req, where = {}) => ({ ...where, tenant_id: req.tenantId });
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(0, 0, 0, 0); return d; };

const last10 = (p) => String(p || "").replace(/\D/g, "").slice(-10);
async function phoneCollisions(req) {
  const [drivers, employees] = await Promise.all([
    models.drivers.findAll({ where: sc(req, { phone_number: { [Op.ne]: null } }), attributes: ["id", "name", "phone_number", "driver_status"], raw: true }),
    models.etms_employees.findAll({ where: sc(req, { phone: { [Op.ne]: null } }), attributes: ["id", "name", "phone"], raw: true }).catch(() => []),
  ]);
  const by = new Map();
  const add = (phone, who) => {
    const k = last10(phone);
    if (k.length !== 10) return;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(who);
  };
  for (const d of drivers) add(d.phone_number, { kind: "driver", id: d.id, name: d.name, status: d.driver_status, to: `/core/drivers?id=${d.id}` });
  for (const e of employees) add(e.phone, { kind: "etms_employee", id: e.id, name: e.name, to: "/w/corporate_live/employees" });
  return [...by.entries()].filter(([, list]) => list.length > 1)
    .map(([phone, list]) => ({ phone: `******${phone.slice(-4)}`, people: list }));
}

router.get("/overview", async (req, res) => {
  if (req.tenantId == null) return res.status(400).json({ ok: false, code: "TENANT_REQUIRED", message: "Choose a company first. Add tenant_id to the request." });
  const today = startOfToday(), week = daysAgo(7);
  const safe = (p) => p.then((n) => Number(n) || 0).catch(() => 0);

  const [
    ridersTotal, ridersToday, riders7d,
    driversTotal, driversActive, driversAvailable, driversOnTrip, driversBlocked, driversPending,
    vehiclesTotal,
    pendingApprovals, draftApps,
    bookingsToday, bookingsUnassigned, bookingsAssigned,
  ] = await Promise.all([
    safe(models.rider_users.count({ where: sc(req) })),
    safe(models.rider_users.count({ where: sc(req, { created_at: { [Op.gte]: today } }) })),
    safe(models.rider_users.count({ where: sc(req, { created_at: { [Op.gte]: week } }) })),
    safe(models.drivers.count({ where: sc(req) })),
    safe(models.drivers.count({ where: sc(req, { driver_status: "active" }) })),
    safe(models.drivers.count({ where: sc(req, { availability: "available" }) })),
    safe(models.drivers.count({ where: sc(req, { availability: "on_trip" }) })),
    safe(models.drivers.count({ where: sc(req, { driver_status: "blocked" }) })),
    safe(models.drivers.count({ where: sc(req, { driver_status: "pending" }) })),
    safe(models.fleet_vehicles.count({ where: sc(req) })),
    safe(models.partner_onboarding.count({ where: sc(req, { status: { [Op.in]: ["submitted", "under_review"] } }) })),
    safe(models.partner_onboarding.count({ where: sc(req, { status: "draft" }) })),
    safe(models.trip_bookings_offline.count({ where: sc(req, { created_at: { [Op.gte]: today } }) })),
    safe(models.trip_bookings_offline.count({ where: sc(req, { status: 1 }) })),
    safe(models.trip_bookings_offline.count({ where: sc(req, { status: 2 }) })),
  ]);

  // QA-2026-11 P2 (T39): one phone is one sign-in. Unified OTP login resolves by
  // phone, so two drivers (or a driver and an ETMS employee) on one number get
  // several identities. Surface every such number as a to-do for the desk.
  const collisions = await phoneCollisions(req).catch(() => []);

  return ok(res, {
    collisions: { count: collisions.length, items: collisions.slice(0, 25) },
    riders: { total: ridersTotal, new_today: ridersToday, new_week: riders7d },
    drivers: { total: driversTotal, active: driversActive, available: driversAvailable, on_trip: driversOnTrip, blocked: driversBlocked, pending: driversPending },
    vehicles: { total: vehiclesTotal },
    approvals: { pending: pendingApprovals, draft: draftApps },
    trips: { today: bookingsToday, unassigned: bookingsUnassigned, assigned: bookingsAssigned, live: bookingsUnassigned + bookingsAssigned },
  });
});

module.exports = router;
