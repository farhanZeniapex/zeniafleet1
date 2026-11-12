"use strict";
/**
 * DISPATCH: one allotment board over every kind of booking.
 *
 * A trip that still needs a driver used to sit in one of two queues that never
 * met: website / phone / WhatsApp bookings (trip_bookings_offline, status 1) in
 * Fleet Ops, corporate trips (corporate_trips, assign_pending) in Corporate.
 * The desk had to open both and work out for itself which one left first. This
 * reads both and answers three questions in one place:
 *   needs a driver   what has to be allotted, the trip leaving soonest first
 *   needs attention  trips that stopped moving (date passed, duty never closed,
 *                    slip never came back, completed but never billed)
 *   allotted         the plan for the next days: who drives what, when
 *
 * Availability is worked out from the trips themselves, by date. The old
 * availability flag ("on_trip") flips at assignment and back only at completion,
 * so a driver given a trip next Friday vanished from every picker until then,
 * and a trip never closed hid its driver for good. Here a driver is busy on a
 * day only if another live trip of theirs falls on that day.
 *
 * Allotting itself still goes through the existing endpoints
 * (POST /bookings/:id/assigned_driver, POST /corporate/trips/:id/assign), so the
 * money, the dispatch messages and the duty slip link behave exactly as before.
 */
const { Op } = require("sequelize");
const { models } = require("../db");

const sc = (tenantId, where = {}) => (tenantId == null ? where : { ...where, tenant_id: tenantId });
const IST_MS = 5.5 * 3600000;
const todayIst = () => new Date(Date.now() + IST_MS).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(new Date(`${ymd}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const ymd = (d) => (d ? String(d instanceof Date ? d.toISOString() : d).slice(0, 10) : null);
const hm = (t) => (t ? String(t).slice(0, 5) : null);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Website / phone bookings: live states (1 needs driver, 2 allotted). */
const BOOKING_LIVE = [1, 2];
/** Corporate trips that hold a driver and a cab on their dates. */
const TRIP_HOLDING = ["assigned", "on_trip", "awaiting_slip"];

/** How urgent a departure date is, the way the desk sorts it. */
function bucketOf(date, today = todayIst()) {
  if (!date) return "undated";
  if (date < today) return "overdue";
  if (date === today) return "today";
  if (date === addDays(today, 1)) return "tomorrow";
  if (date <= addDays(today, 6)) return "week";
  return "later";
}
const BUCKETS = ["overdue", "today", "tomorrow", "week", "later", "undated"];

const SOURCE_LABEL = { Website: "Website", Phone: "Phone", WhatsApp: "WhatsApp", "Rider Portal": "Rider app", Ads: "Ads" };

/** One row of the board, whatever table it came from. */
function bookingItem(b, today) {
  const date = ymd(b.booked_date);
  const end = ymd(b.return_date) || date;
  const name = [b.first_name, b.last_name].filter(Boolean).join(" ").trim();
  return {
    kind: "booking", id: b.id, ref: b.order_id || `#${b.id}`,
    source: SOURCE_LABEL[b.source] || b.source || "Booking", client: null,
    date, end_date: end && date && end > date ? end : date, time: hm(b.booked_time),
    bucket: bucketOf(date, today),
    pickup: b.pickup_address || b.pickup_city || "", drop: b.drop_address || b.drop_city || "",
    pickup_city: b.pickup_city || null,
    trip_type: Number(b.trip_type) === 1 ? "Local" : Number(b.trip_type) === 2 ? "Rental" : Number(b.is_round_trip) === 1 ? "Outstation RT" : "Outstation OW",
    vehicle_class: b.vehicle_type?.name || null, vehicle_type_id: b.vehicle_id || null,
    guest: name || null, guest_phone: b.phone_number || null,
    amount: r2(b.grand_total), paid: r2(b.payment_amount), payment_status: b.payment_status || null,
    driver: b.driver ? { id: b.driver.id, name: b.driver.name, phone: b.assigned_mobile_number || b.driver.phone_number } : null,
    vehicle: b.fleet_vehicle ? { id: b.fleet_vehicle.id, reg: b.fleet_vehicle.registration_number } : null,
    stage: Number(b.status) === 1 ? "needs_driver" : Number(b.status) === 2 ? "allotted" : Number(b.status) === 3 ? "completed" : "cancelled",
    link: `/bookings/${b.id}`,
  };
}

function tripItem(t, today, clientName) {
  const date = ymd(t.trip_date);
  const end = ymd(t.trip_end_date) || date;
  return {
    kind: "corporate_trip", id: t.id, ref: t.trip_code || `#${t.id}`,
    source: "Corporate", client: clientName || null,
    date, end_date: end && date && end > date ? end : date, time: hm(t.trip_time) || t.reporting_at || null,
    bucket: bucketOf(date, today),
    pickup: t.pickup_address || "", drop: t.drop_address || "", pickup_city: null,
    trip_type: t.service_type || null, vehicle_class: t.vehicle_class || null, vehicle_type_id: null,
    guest: t.guest_name || null, guest_phone: t.guest_phone || null,
    amount: r2(t.final_client_billing || t.client_billing), paid: r2(t.client_received), payment_status: null,
    driver: t.driver_id ? { id: t.driver_id, name: t.driver_name, phone: t.driver_phone } : null,
    vehicle: t.vehicle_id || t.vehicle_label ? { id: t.vehicle_id || null, reg: t.vehicle_label || null } : null,
    stage: t.status, link: `/corporate/bookings?phase=all&q=${encodeURIComponent(t.trip_code || "")}`,
  };
}

const order = (a, b) => (a.date || "9999") .localeCompare(b.date || "9999") || (a.time || "99").localeCompare(b.time || "99") || a.id - b.id;

/**
 * The whole board in one read. `horizon` limits the allotted plan (days ahead);
 * everything that needs a driver is returned whatever its date, because a trip
 * three weeks out that nobody has allotted is still work.
 */
async function board(tenantId, { horizon = 7 } = {}) {
  const today = todayIst();
  const planTo = addDays(today, Math.max(1, Math.min(31, Number(horizon) || 7)));
  const B = models.trip_bookings_offline;
  const T = models.corporate_trips;
  const bookingInclude = [
    { model: models.vehicle_types, attributes: ["id", "name"] },
    { model: models.drivers, attributes: ["id", "name", "phone_number"] },
    { model: models.fleet_vehicles, attributes: ["id", "registration_number"] },
  ];
  const [bkNeed, bkPlan, bkStale, trNeed, trLive] = await Promise.all([
    B.findAll({ where: sc(tenantId, { order_id: { [Op.ne]: null }, status: 1 }), include: bookingInclude, limit: 500 }),
    B.findAll({ where: sc(tenantId, { order_id: { [Op.ne]: null }, status: 2, booked_date: { [Op.gte]: today, [Op.lte]: planTo } }), include: bookingInclude, limit: 500 }),
    // allotted but the travel (or return) date has gone: completed or cancelled, never closed
    B.findAll({
      where: sc(tenantId, { order_id: { [Op.ne]: null }, status: 2, booked_date: { [Op.lt]: today } }),
      include: bookingInclude, limit: 200, order: [["booked_date", "DESC"]],
    }),
    T.findAll({ where: sc(tenantId, { status: "assign_pending", archived_at: null }), limit: 500 }),
    T.findAll({ where: sc(tenantId, { status: { [Op.in]: [...TRIP_HOLDING, "completed"] }, archived_at: null }), limit: 1000 }),
  ]);
  const clientIds = [...new Set([...trNeed, ...trLive].map((t) => t.client_id).filter(Boolean))];
  const clients = clientIds.length ? await models.customers.findAll({ where: sc(tenantId, { id: clientIds }), attributes: ["id", "name"] }) : [];
  const C = Object.fromEntries(clients.map((c) => [c.id, c.name]));

  const needs = [
    ...bkNeed.map((b) => bookingItem(b, today)),
    ...trNeed.map((t) => tripItem(t, today, C[t.client_id])),
  ].sort(order);
  // a confirmed booking that is not paid yet is still allotted, but say so
  for (const n of needs) if (n.kind === "booking" && n.payment_status && n.payment_status !== "PAID") n.flags = [`Payment ${String(n.payment_status).toLowerCase()}`];

  const plan = [
    ...bkPlan.map((b) => bookingItem(b, today)),
    ...trLive.filter((t) => t.status === "assigned" && ymd(t.trip_date) >= today && ymd(t.trip_date) <= planTo).map((t) => tripItem(t, today, C[t.client_id])),
  ].sort(order);

  const attention = [];
  for (const b of bkStale) {
    const it = bookingItem(b, today);
    const last = it.end_date || it.date;
    if (last >= today) continue;              // a round trip still on the road
    const days = daysBetween(last, today);
    attention.push({ ...it, issue: "travel_passed", days, reason: `Travel date passed ${days} day${days === 1 ? "" : "s"} ago and the booking is still open`, action: "Mark completed or cancel" });
  }
  const now = Date.now();
  for (const t of trLive) {
    const it = tripItem(t, today, C[t.client_id]);
    const last = it.end_date || it.date;
    if (t.status === "assigned" && last && last < today && !t.started_at) {
      const days = daysBetween(last, today);
      attention.push({ ...it, issue: "never_started", days, reason: `Trip date passed ${days} day${days === 1 ? "" : "s"} ago and the duty never started`, action: "Close the trip or cancel it" });
    } else if (t.status === "on_trip") {
      const since = t.started_at ? new Date(t.started_at).getTime() : null;
      const hours = since ? Math.floor((now - since) / 3600000) : null;
      if ((last && last < today) || (hours != null && hours >= 24)) {
        const days = hours != null ? Math.floor(hours / 24) : daysBetween(last, today);
        attention.push({ ...it, issue: "on_trip_long", days, reason: `On trip for ${days} day${days === 1 ? "" : "s"}: the duty was never closed`, action: "Close the duty" });
      }
    } else if (t.status === "awaiting_slip") {
      const ref = t.ended_at || t.updated_at;
      const days = ref ? Math.floor((now - new Date(ref).getTime()) / 86400000) : null;
      if (days == null || days >= 2) attention.push({ ...it, issue: "slip_missing", days, reason: `Waiting ${days ?? "?"} day${days === 1 ? "" : "s"} for the duty slip`, action: "Collect the slip or close from the office" });
    } else if (t.status === "completed" && !t.invoice_id) {
      const ref = t.slip_submitted_at || t.ended_at || t.updated_at;
      const days = ref ? Math.floor((now - new Date(ref).getTime()) / 86400000) : null;
      if (days == null || days >= 3) attention.push({ ...it, issue: "not_billed", days, reason: `Completed ${days ?? "?"} day${days === 1 ? "" : "s"} ago, not billed`, action: "Bill the client" });
    }
    // a date a year or more out is almost always a typed year (2027 for 2026)
    if (it.date && daysBetween(today, it.date) > 180 && TRIP_HOLDING.includes(t.status)) {
      attention.push({ ...it, issue: "date_suspect", days: null, reason: `Trip date ${it.date} is more than six months away: check the year`, action: "Correct the date" });
    }
  }
  for (const n of needs) {
    if (n.date && daysBetween(today, n.date) > 180) attention.push({ ...n, issue: "date_suspect", days: null, reason: `Travel date ${n.date} is more than six months away: check the year`, action: "Correct the date" });
  }
  // the plan itself: one driver or one cab on two live trips that overlap
  const overlaps = (a, b) => a.date && b.date && a.date <= (b.end_date || b.date) && b.date <= (a.end_date || a.date);
  const seen = new Set();
  for (const [who, key] of [["driver", (x) => x.driver?.id], ["cab", (x) => x.vehicle?.id]]) {
    for (let i = 0; i < plan.length; i++) {
      for (let j = i + 1; j < plan.length; j++) {
        const a = plan[i], b = plan[j];
        if (!key(a) || key(a) !== key(b) || !overlaps(a, b)) continue;
        const tag = `${who}${key(a)}${b.kind}${b.id}`;
        if (seen.has(tag)) continue;
        seen.add(tag);
        const name = who === "driver" ? a.driver.name : a.vehicle.reg;
        attention.push({ ...b, issue: "double_booked", days: null, reason: `${name} is also on ${a.ref} on ${b.date}: the same ${who} on two trips`, action: "Re-allot one of them" });
      }
    }
  }
  attention.sort((a, b) => (b.days ?? -1) - (a.days ?? -1));

  const counts = Object.fromEntries(BUCKETS.map((k) => [k, needs.filter((n) => n.bucket === k).length]));
  return {
    today, plan_to: planTo,
    counts: {
      needs_driver: needs.length, by_bucket: counts,
      attention: attention.length,
      allotted_48h: plan.filter((p) => p.date <= addDays(today, 1)).length,
      allotted: plan.length,
    },
    needs_driver: needs, attention, allotted: plan,
  };
}

/** The badge in the menu: one cheap count over both queues. */
async function counts(tenantId) {
  const today = todayIst();
  const [bk, tr, overdueBk, overdueTr] = await Promise.all([
    models.trip_bookings_offline.count({ where: sc(tenantId, { order_id: { [Op.ne]: null }, status: 1 }) }),
    models.corporate_trips.count({ where: sc(tenantId, { status: "assign_pending", archived_at: null }) }),
    models.trip_bookings_offline.count({ where: sc(tenantId, { order_id: { [Op.ne]: null }, status: 1, booked_date: { [Op.lte]: addDays(today, 1) } }) }),
    models.corporate_trips.count({ where: sc(tenantId, { status: "assign_pending", archived_at: null, trip_date: { [Op.lte]: addDays(today, 1) } }) }),
  ]);
  return { needs_driver: bk + tr, due_by_tomorrow: overdueBk + overdueTr };
}

/** "Testpur Bus Stand, Gujarat" -> "Testpur Bus Stand": the first part of an address. */
const cityOf = (addr) => String(addr || "").split(",")[0].trim() || null;
/** Based where the trip starts: the city, or the first word of a longer pickup name. */
const sameCity = (home, w) => !!(w.city && home && [String(w.city).toLowerCase(), String(w.city).split(/\s+/)[0].toLowerCase()].includes(String(home).trim().toLowerCase()));

/** The dates a booking or trip occupies, and enough of it to rank candidates. */
async function windowOf(tenantId, kind, id) {
  if (kind === "booking") {
    const b = await models.trip_bookings_offline.findOne({ where: sc(tenantId, { id }), include: [{ model: models.vehicle_types, attributes: ["id", "name"] }] });
    if (!b) return null;
    const from = ymd(b.booked_date);
    const to = ymd(b.return_date) && ymd(b.return_date) > from ? ymd(b.return_date) : from;
    return { kind, id, from, to, time: hm(b.booked_time), city: b.pickup_city || cityOf(b.pickup_address), state: null,
      vehicle_type_id: b.vehicle_id || null, vehicle_class: b.vehicle_type?.name || null, driver_id: b.assign_driver_id || null, vehicle_id: b.assign_vehicle_id || null };
  }
  if (kind === "corporate_trip") {
    const t = await models.corporate_trips.findOne({ where: sc(tenantId, { id }) });
    if (!t) return null;
    const from = ymd(t.trip_date);
    const to = ymd(t.trip_end_date) && ymd(t.trip_end_date) > from ? ymd(t.trip_end_date) : from;
    // a corporate trip carries a state but no city: the pickup address names it
    return { kind, id, from, to, time: hm(t.trip_time), city: cityOf(t.pickup_address), state: t.state || null,
      vehicle_type_id: null, vehicle_class: t.vehicle_class || null, driver_id: t.driver_id || null, vehicle_id: t.vehicle_id || null };
  }
  return null;
}

/**
 * What else each driver / vehicle is doing in [from, to]: the live trips that
 * overlap it, from both queues, excluding the trip being allotted.
 */
async function commitments(tenantId, { driverIds = [], vehicleIds = [], from, to, exclude }) {
  const out = { drivers: new Map(), vehicles: new Map() };
  if (!from || (!driverIds.length && !vehicleIds.length)) return out;
  const end = to || from;
  const push = (map, key, v) => { if (!key) return; if (!map.has(key)) map.set(key, []); map.get(key).push(v); };
  const bookingWhere = (col, ids) => sc(tenantId, {
    [col]: ids, status: { [Op.in]: BOOKING_LIVE }, order_id: { [Op.ne]: null },
    booked_date: { [Op.lte]: end },
    [Op.or]: [{ return_date: { [Op.gte]: from } }, { booked_date: { [Op.gte]: from } }],
  });
  const tripWhere = (col, ids) => sc(tenantId, {
    [col]: ids, status: { [Op.in]: TRIP_HOLDING }, archived_at: null,
    trip_date: { [Op.lte]: end },
    [Op.or]: [{ trip_end_date: { [Op.gte]: from } }, { trip_date: { [Op.gte]: from } }],
  });
  const [bd, td, bv, tv] = await Promise.all([
    driverIds.length ? models.trip_bookings_offline.findAll({ where: bookingWhere("assign_driver_id", driverIds), attributes: ["id", "order_id", "booked_date", "booked_time", "return_date", "pickup_address", "drop_address", "assign_driver_id", "assign_vehicle_id"] }) : [],
    driverIds.length ? models.corporate_trips.findAll({ where: tripWhere("driver_id", driverIds), attributes: ["id", "trip_code", "trip_date", "trip_time", "trip_end_date", "pickup_address", "drop_address", "driver_id", "vehicle_id", "status"] }) : [],
    vehicleIds.length ? models.trip_bookings_offline.findAll({ where: bookingWhere("assign_vehicle_id", vehicleIds), attributes: ["id", "order_id", "booked_date", "booked_time", "return_date", "pickup_address", "drop_address", "assign_driver_id", "assign_vehicle_id"] }) : [],
    vehicleIds.length ? models.corporate_trips.findAll({ where: tripWhere("vehicle_id", vehicleIds), attributes: ["id", "trip_code", "trip_date", "trip_time", "trip_end_date", "pickup_address", "drop_address", "driver_id", "vehicle_id", "status"] }) : [],
  ]);
  const shortPlace = (s) => String(s || "").split(",")[0].trim();
  const bView = (b) => ({ kind: "booking", id: b.id, ref: b.order_id, date: ymd(b.booked_date), time: hm(b.booked_time), route: [shortPlace(b.pickup_address), shortPlace(b.drop_address)].filter(Boolean).join(" to ") });
  const tView = (t) => ({ kind: "corporate_trip", id: t.id, ref: t.trip_code, date: ymd(t.trip_date), time: hm(t.trip_time), route: [shortPlace(t.pickup_address), shortPlace(t.drop_address)].filter(Boolean).join(" to ") });
  const skip = (kind, id) => exclude && exclude.kind === kind && Number(exclude.id) === Number(id);
  for (const b of bd) if (!skip("booking", b.id)) push(out.drivers, b.assign_driver_id, bView(b));
  for (const t of td) if (!skip("corporate_trip", t.id)) push(out.drivers, t.driver_id, tView(t));
  for (const b of bv) if (!skip("booking", b.id)) push(out.vehicles, b.assign_vehicle_id, bView(b));
  for (const t of tv) if (!skip("corporate_trip", t.id)) push(out.vehicles, t.vehicle_id, tView(t));
  return out;
}

const like = (q) => ({ [Op.like]: `%${String(q).replace(/[%_]/g, "")}%` });
const lower = (s) => String(s || "").trim().toLowerCase();

/**
 * Drivers for one booking or trip, with what they are doing on its dates.
 * With `q`: a search over the whole driver master (name, mobile, code, cab,
 * city). Without: the people the desk would try first: those based in the
 * pickup city, then those who drove for us most recently.
 */
async function driverOptions(tenantId, { kind, id, q, limit = 30 }) {
  const w = await windowOf(tenantId, kind, id);
  if (!w) return null;
  const base = { status: 1, availability: { [Op.ne]: "inactive" } };
  const attrs = ["id", "name", "phone_number", "driver_code", "home_city", "home_state", "vehicle_label", "availability", "driver_status", "dl_expiry", "assigned_vehicle_id", "vendor", "vendor_id"];
  let rows;
  const max = Math.min(60, Number(limit) || 30);
  if (q && String(q).trim()) {
    const s = String(q).trim();
    rows = await models.drivers.findAll({
      where: sc(tenantId, { ...base, [Op.or]: [{ name: like(s) }, { phone_number: like(s) }, { driver_code: like(s) }, { vehicle_label: like(s) }, { home_city: like(s) }] }),
      attributes: attrs, order: [["name", "ASC"]], limit: max,
    });
  } else {
    let local = w.city ? await models.drivers.findAll({ where: sc(tenantId, { ...base, home_city: w.city }), attributes: attrs, order: [["name", "ASC"]], limit: max }) : [];
    // the pickup's first word is often the city itself ("Testpur Bus Stand")
    if (!local.length && w.city && w.city.includes(" ")) {
      local = await models.drivers.findAll({ where: sc(tenantId, { ...base, home_city: w.city.split(/\s+/)[0] }), attributes: attrs, order: [["name", "ASC"]], limit: max });
    }
    // then the same state, for a trip whose city nobody is based in
    if (local.length < 8 && w.state) {
      const more = await models.drivers.findAll({ where: sc(tenantId, { ...base, home_state: w.state, id: { [Op.notIn]: local.map((d) => d.id).concat(0) } }), attributes: attrs, order: [["name", "ASC"]], limit: max - local.length });
      local = [...local, ...more];
    }
    // drivers we actually used lately, from both queues
    const since = addDays(todayIst(), -90);
    const [rb, rt] = await Promise.all([
      models.trip_bookings_offline.findAll({ where: sc(tenantId, { assign_driver_id: { [Op.ne]: null }, booked_date: { [Op.gte]: since } }), attributes: ["assign_driver_id"], order: [["booked_date", "DESC"]], limit: 200, raw: true }),
      models.corporate_trips.findAll({ where: sc(tenantId, { driver_id: { [Op.ne]: null }, trip_date: { [Op.gte]: since } }), attributes: ["driver_id"], order: [["trip_date", "DESC"]], limit: 200, raw: true }),
    ]);
    const recentIds = [...new Set([...rb.map((r) => r.assign_driver_id), ...rt.map((r) => r.driver_id)])].filter((x) => !local.some((d) => d.id === x)).slice(0, max);
    const recent = recentIds.length ? await models.drivers.findAll({ where: sc(tenantId, { ...base, id: recentIds }), attributes: attrs }) : [];
    rows = [...local, ...recent];
  }
  // the driver already on the trip always appears, so changing them is visible
  if (w.driver_id && !rows.some((d) => d.id === w.driver_id)) {
    const cur = await models.drivers.findOne({ where: sc(tenantId, { id: w.driver_id }), attributes: attrs });
    if (cur) rows.unshift(cur);
  }
  const busy = await commitments(tenantId, { driverIds: rows.map((d) => d.id), from: w.from, to: w.to, exclude: { kind, id } });
  const tripDate = w.from || todayIst();
  const options = rows.map((d) => {
    const flags = [];
    const conflicts = busy.drivers.get(d.id) || [];
    if (d.availability === "deployed") flags.push({ tone: "warn", text: "On a government contract" });
    if (d.driver_status === "blocked") flags.push({ tone: "bad", text: "Blocked in the driver master" });
    if (d.dl_expiry && ymd(d.dl_expiry) < tripDate) flags.push({ tone: "bad", text: `Licence expired ${ymd(d.dl_expiry)}` });
    else if (d.dl_expiry && daysBetween(tripDate, ymd(d.dl_expiry)) <= 15) flags.push({ tone: "warn", text: `Licence expires ${ymd(d.dl_expiry)}` });
    const local = sameCity(d.home_city, w);
    return {
      id: d.id, name: d.name, phone: d.phone_number, code: d.driver_code, city: d.home_city, state: d.home_state,
      cab: d.vehicle_label, vendor: d.vendor || null, vendor_id: d.vendor_id || null, assigned_vehicle_id: d.assigned_vehicle_id || null,
      current: d.id === w.driver_id, local, conflicts, flags,
      // a contract driver works that contract every day: pickable, never "free"
      free: conflicts.length === 0 && !flags.some((f) => f.tone === "bad") && d.availability !== "deployed",
    };
  });
  const rank = (o) => (o.current ? 0 : 1) * 1000 + (o.free ? 0 : o.conflicts.length ? 2 : 3) * 100 + (o.local ? 0 : 10) + (o.flags.length ? 1 : 0);
  options.sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)));
  return { window: w, options };
}

/** Cabs for one booking or trip: right class first, free first, papers checked. */
async function vehicleOptions(tenantId, { kind, id, q, driver_id, include, limit = 30 }) {
  const w = await windowOf(tenantId, kind, id);
  if (!w) return null;
  const base = { status: 1, availability: { [Op.ne]: "inactive" } };
  const attrs = ["id", "registration_number", "vehicle_type_id", "vehicle_class", "brand_model", "home_city", "availability", "veh_status", "ownership", "vendor", "seats", "assigned_driver_id", "rc_expiry", "insurance_expiry", "permit_expiry", "fitness_expiry", "puc_expiry"];
  const max = Math.min(60, Number(limit) || 30);
  const types = await models.vehicle_types.findAll({ attributes: ["id", "name"], raw: true });
  const typeName = Object.fromEntries(types.map((t) => [t.id, t.name]));
  // the class asked for: a type id on website bookings, a name on corporate trips
  const wantType = w.vehicle_type_id || (w.vehicle_class ? (types.find((t) => lower(t.name) === lower(w.vehicle_class)) || {}).id : null);
  let rows;
  if (q && String(q).trim()) {
    const s = String(q).trim();
    rows = await models.fleet_vehicles.findAll({
      where: sc(tenantId, { ...base, [Op.or]: [{ registration_number: like(s) }, { registration_norm: like(s.replace(/[^A-Za-z0-9]/g, "")) }, { brand_model: like(s) }, { home_city: like(s) }] }),
      attributes: attrs, order: [["registration_number", "ASC"]], limit: max,
    });
  } else {
    const picks = [];
    const drv = driver_id ? await models.drivers.findOne({ where: sc(tenantId, { id: driver_id }), attributes: ["assigned_vehicle_id"] }) : null;
    // the driver's own cab, the cab already on the trip, and one the screen asks to keep
    const pin = [drv?.assigned_vehicle_id, w.vehicle_id, Number(include) || null].filter(Boolean);
    if (pin.length) picks.push(...await models.fleet_vehicles.findAll({ where: sc(tenantId, { id: pin }), attributes: attrs }));
    const cls = wantType ? { vehicle_type_id: wantType } : {};
    if (w.city) picks.push(...await models.fleet_vehicles.findAll({ where: sc(tenantId, { ...base, ...cls, home_city: [w.city, w.city.split(/\s+/)[0]] }), attributes: attrs, order: [["registration_number", "ASC"]], limit: max }));
    if (picks.length < 10) picks.push(...await models.fleet_vehicles.findAll({ where: sc(tenantId, { ...base, ...cls }), attributes: attrs, order: [["updated_at", "DESC"]], limit: max }));
    const seen = new Set();
    rows = picks.filter((v) => (seen.has(v.id) ? false : seen.add(v.id)));
  }
  const busy = await commitments(tenantId, { vehicleIds: rows.map((v) => v.id), from: w.from, to: w.to, exclude: { kind, id } });
  // cars listed for self-drive rental are kept for that business
  const listed = rows.length && models.rental_vehicle_config
    ? new Set((await models.rental_vehicle_config.findAll({ where: sc(tenantId, { vehicle_id: rows.map((v) => v.id), listed: 1 }), attributes: ["vehicle_id"], raw: true })).map((r) => r.vehicle_id))
    : new Set();
  const tripDate = w.from || todayIst();
  const options = rows.map((v) => {
    const flags = [];
    const conflicts = busy.vehicles.get(v.id) || [];
    if (listed.has(v.id)) flags.push({ tone: "warn", text: "Listed for self-drive rental" });
    for (const [k, label] of [["rc_expiry", "RC"], ["insurance_expiry", "Insurance"], ["permit_expiry", "Permit"], ["fitness_expiry", "Fitness"], ["puc_expiry", "PUC"]]) {
      if (v[k] && ymd(v[k]) < tripDate) flags.push({ tone: "bad", text: `${label} expired ${ymd(v[k])}` });
    }
    if (v.availability === "deployed") flags.push({ tone: "warn", text: "On a government contract" });
    if (v.veh_status === "blocked" || v.veh_status === "inactive") flags.push({ tone: "bad", text: `Marked ${v.veh_status} in the vehicle master` });
    const cls = typeName[v.vehicle_type_id] || v.vehicle_class || null;
    const classOk = !wantType || v.vehicle_type_id === wantType;
    if (!classOk && cls) flags.push({ tone: "warn", text: `${cls}, not ${typeName[wantType] || w.vehicle_class}` });
    return {
      id: v.id, reg: v.registration_number, model: v.brand_model, class: cls, city: v.home_city, ownership: v.ownership, vendor: v.vendor || null, seats: v.seats || null,
      current: v.id === w.vehicle_id, drivers_cab: !!driver_id && v.assigned_driver_id === Number(driver_id),
      local: sameCity(v.home_city, w), class_ok: classOk, conflicts, flags,
      free: conflicts.length === 0 && !flags.some((f) => f.tone === "bad") && v.availability !== "deployed" && !listed.has(v.id),
    };
  });
  const rank = (o) => (o.current || o.drivers_cab ? 0 : 1) * 1000 + (o.free ? 0 : o.conflicts.length ? 2 : 3) * 100 + (o.class_ok ? 0 : 20) + (o.local ? 0 : 10);
  options.sort((a, b) => rank(a) - rank(b) || String(a.reg).localeCompare(String(b.reg)));
  return { window: w, options };
}

module.exports = { board, counts, windowOf, commitments, driverOptions, vehicleOptions, bucketOf, todayIst, addDays };
