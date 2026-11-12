"use strict";
/**
 * THE TWO DOCUMENTS A CORPORATE TRIP PRODUCES.
 *
 *   1. The CONFIRMATION the travel desk gets when the cab is allotted. The
 *      dispatch panel used to name a file: "Pulpit-CB-2041-trip-confirmation
 *      .pdf · generated": that no one could open, because none was ever made.
 *
 *   2. The DUTY SLIP the client is billed against: the odometer readings with
 *      the driver's photographs, where the trip actually started and ended in
 *      words, the guest's signature, and the fare worked out line by line. The
 *      office used to assemble this by hand from a screenshot and a WhatsApp
 *      forward: one PDF, one attachment, nothing to collate.
 *
 * Both are built with the in-house PDF writer, so a fleet gets real files
 * without this repo taking a dependency to print an invoice. Both wear the same
 * letterhead and the same house style as the invoice: see ./letterhead.
 */
const pdf = require("./pdf");
const ui = require("./letterhead");

const { INK, BODY, MUTED, HAIR, WASH } = ui;

const rs = (n) => "Rs. " + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const dash = (v) => (v === 0 || v ? String(v) : "-");
function dt(v, withTime = true) {
  if (!v) return "-";
  const d = new Date(v);
  if (isNaN(d)) return String(v);
  const day = d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return withTime ? `${day} · ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : day;
}
const hhmm = (t) => String(t || "").slice(0, 5);

/** How many calendar days the booking covers: 28th to 31st is four, not three. */
function spanDays(trip) {
  if (!trip.trip_date || !trip.trip_end_date) return 1;
  const a = new Date(`${String(trip.trip_date).slice(0, 10)}T00:00:00`);
  const b = new Date(`${String(trip.trip_end_date).slice(0, 10)}T00:00:00`);
  return isNaN(a) || isNaN(b) || b < a ? 1 : Math.round((b - a) / 86400000) + 1;
}

const SERVICE = { airport: "Airport transfer", rental: "Local / rental", outstation: "Outstation" };
const serviceLabel = (t) => [SERVICE[String(t.service_type || "").toLowerCase()] || t.service_type, t.rental_package]
  .filter(Boolean).join(" · ");

/* ---------------------------------------------------------------- chrome ---- */
/**
 * The same letterhead the invoice prints: logo, registered name, address and
 * GSTIN. These two documents used to wear a navy bar with the brand name in it,
 * so a client who received a confirmation, a duty slip and an invoice for one
 * trip got three documents that looked like they came from three companies.
 *
 * `tenant` is the whole row; `brand` remains the fallback for any caller that
 * still passes only a name.
 */
function header(d, { tenant, brand, title, sub, rightTop, rightBottom }) {
  return ui.draw(d, {
    tenant: tenant || { name: brand },
    title,
    subtitle: sub,
    rightRows: [rightTop, rightBottom],
  });
}

/**
 * The journey, as one line: where it starts, where it ends, and the arrow
 * between them. This is the first thing a travel desk looks for, so it gets
 * the top of the page and the largest type on it.
 */
function routeCard(d, trip, y, { accent }) {
  const M = d.margin, W = d.width;
  const days = spanDays(trip);
  const h = 92;
  ui.card(d, M, y, W, h);

  const half = W / 2 - 26;
  d.text("PICKUP", M + 16, y + 14, { size: 6.8, bold: true, color: MUTED });
  const pb = d.para(trip.pickup_address || "-", M + 16, y + 25, half, { size: 11.5, bold: true, color: INK, leading: 1.25 });

  // the arrow sits between the two addresses, on their line: not under them
  const mid = M + W / 2;
  d.text("→", mid - 6, y + 26, { size: 14, bold: true, color: accent });

  d.text("DROP", mid + 22, y + 14, { size: 6.8, bold: true, color: MUTED });
  const db = d.para(trip.drop_address || "-", mid + 22, y + 25, half, { size: 11.5, bold: true, color: INK, leading: 1.25 });

  const foot = Math.max(pb, db, y + 52) + 6;
  d.line(M + 16, foot, M + W - 16, foot, { color: HAIR });
  const reporting = [dt(trip.trip_date, false), hhmm(trip.trip_time)].filter((s) => s && s !== "-").join(" · ");
  d.text(reporting || "-", M + 16, foot + 9, { size: 9, bold: true, color: BODY });
  const back = days > 1
    ? `returns ${dt(trip.trip_end_date, false)}${trip.trip_end_time ? ` · ${hhmm(trip.trip_end_time)}` : ""}`
    : "same-day return";
  d.text(back, M, foot + 9, { size: 9, color: MUTED, align: "right", width: W - 16 });
  return y + h + 18;
}

/**
 * THE TWO READINGS, LARGE.
 *
 * Every rupee on the bill descends from the start and end odometer, and they
 * used to sit in a row of five identical cells at the same size as "garage km",
 * so the two numbers a client disputes were the hardest on the page to read.
 * They now take half the strip at nearly twice the size; the three figures
 * derived FROM them are smaller, because that is what they are.
 */
function odometerStrip(d, trip, y) {
  const M = d.margin, W = d.width;
  const h = 62;
  ui.card(d, M, y, W, h);

  const bigW = W * 0.26;
  const big = [["Start KM", dash(trip.start_km)], ["End KM", dash(trip.end_km)]];
  big.forEach(([k, v], i) => {
    const x = M + i * bigW;
    if (i) d.line(x, y + 12, x, y + h - 12, { color: HAIR });
    d.text(k.toUpperCase(), x + 16, y + 14, { size: 7, bold: true, color: MUTED });
    d.text(v, x + 16, y + 28, { size: 22, bold: true, color: INK });
  });

  const rest = [
    ["Guest run", trip.distance_km != null ? `${trip.distance_km} km` : "-"],
    ["Garage KM", trip.garage_km ? `${trip.garage_km} km` : "-"],
    ["Total run", `${(trip.distance_km || 0) + (trip.garage_km || 0)} km`],
  ];
  const restX = M + bigW * 2, restW = (W - bigW * 2) / rest.length;
  rest.forEach(([k, v], i) => {
    const x = restX + i * restW;
    d.line(x, y + 12, x, y + h - 12, { color: HAIR });
    d.text(k.toUpperCase(), x + 14, y + 18, { size: 6.5, bold: true, color: MUTED });
    d.text(v, x + 14, y + 31, { size: 12, bold: i === rest.length - 1, color: INK });
  });
  return y + h + 20;
}

/* ------------------------------------------------------- 1 · confirmation --- */
/**
 * @param recipients [{channel, name, role, contact}] straight from the outbox:
 *        the document states who it was sent to, because "we sent it" is the
 *        first thing disputed when a guest says nobody told them.
 */
function confirmation({ trip, client, tenant, brand, recipients = [], slipUrl }) {
  const d = pdf.create();
  const P = ui.palette(tenant || {});
  const days = spanDays(trip);

  let y = header(d, {
    tenant, brand, sub: "Corporate car rental",
    title: "TRIP CONFIRMATION", rightTop: trip.trip_code || "",
    rightBottom: trip.booked_at ? `Booked ${dt(trip.booked_at)}` : "",
  });

  // status chips: the trip's state and, when it runs over days, its span
  let cx = d.margin;
  cx += ui.chip(d, client?.name || "Client", cx, y, { fill: P.ACCENT, color: "#ffffff" }) + 6;
  cx += ui.chip(d, serviceLabel(trip) || "Trip", cx, y) + 6;
  if (days > 1) ui.chip(d, `${days} days`, cx, y);
  y += 28;

  y = routeCard(d, trip, y, { accent: P.ACCENT });

  y = ui.sectionHead(d, "Passenger & booking", y, { accent: P.ACCENT });
  y = ui.fieldGrid(d, [
    ["Guest", [trip.guest_name, trip.guest_phone].filter(Boolean).join(" · ")],
    ["Booked by (travel desk)", [trip.booker_name, trip.booker_phone].filter(Boolean).join(" · ")],
    ["Vehicle class", trip.vehicle_class],
    ["Service", serviceLabel(trip)],
  ], y);

  y = ui.sectionHead(d, "Cab & driver", y, { accent: P.ACCENT });
  // "no cab NUMBER recorded" and "nobody allotted" are different facts: the
  // confirmation must not tell a client no cab is coming when one is.
  const allotted = Boolean(trip.vehicle_label);
  const cabLine = allotted ? trip.vehicle_label.split("·")[0].trim()
    : trip.driver_name ? "Cab number to follow" : "Cab to be allotted";
  ui.card(d, d.margin, y, d.width, 58, { fill: WASH });
  d.text(cabLine, d.margin + 16, y + 14, { size: 15, bold: true, color: INK });
  d.text([trip.driver_name, trip.driver_phone].filter(Boolean).join(" · ") || "Driver to be allotted",
    d.margin + 16, y + 36, { size: 9, color: MUTED });
  const veh = (trip.vehicle_label || "").split("·").slice(1).join("·").trim();
  if (veh) d.text(veh, d.margin, y + 16, { size: 9, color: MUTED, align: "right", width: d.width - 16 });
  y += 74;

  y = ui.sectionHead(d, "Contracted fare", y, { accent: P.ACCENT });
  const est = trip.client_billing || 0;
  d.text(`Estimated distance ${dash(trip.est_distance_km)} km`, d.margin + 2, y, { size: 9, color: BODY });
  d.text(rs(est), d.margin, y, { size: 9, color: BODY, align: "right", width: d.width - 2 });
  y += 20;
  y = ui.totalBar(d, "Estimated billing: before actuals & GST", rs(est), y, { fill: INK });
  d.para("An estimate against the contracted rate card. The final bill is recomputed from the odometer readings on the signed duty slip.",
    d.margin + 2, y, d.width - 4, { size: 8, color: MUTED });
  y += 24;

  if (recipients.length) {
    y = ui.sectionHead(d, "This confirmation was sent to", y, { accent: P.ACCENT });
    recipients.forEach((r) => {
      ui.chip(d, r.channel === "whatsapp" ? "WhatsApp" : "Email", d.margin, y - 3, { size: 6.8, h: 14, padX: 7 });
      d.text(`${r.name || r.role || ""}: ${r.contact || "no contact on file"}`, d.margin + 68, y, { size: 9, color: BODY });
      y += 17;
    });
    y += 8;
  }

  if (slipUrl) {
    ui.card(d, d.margin, y, d.width, 40, { fill: P.ACCENT_WASH, stroke: P.ACCENT_WASH });
    d.text("DRIVER'S DIGITAL DUTY SLIP", d.margin + 16, y + 10, { size: 6.8, bold: true, color: P.ACCENT });
    d.text(slipUrl, d.margin + 16, y + 22, { size: 9, color: BODY });
  }

  ui.footer(d, "Computer-generated confirmation: no signature required.", { tenant });
  return d.end();
}

/* ---------------------------------------------------- 2 · duty slip / bill -- */
/**
 * @param media [{kind, data_url, label, captured_at}]: the driver's photographs
 *        and the guest's signature, exactly as captured on the phone.
 */
function dutySlip({ trip, client, tenant, brand, media = [], quote, locations = {} }) {
  const d = pdf.create();
  const P = ui.palette(tenant || {});
  const M = d.margin, W = d.width;
  const byKind = (k) => media.filter((m) => m.kind === k && m.data_url);
  const billNo = trip.bill_no || trip.trip_code;
  const days = spanDays(trip);

  let y = header(d, {
    tenant, brand, sub: "Signed by the guest",
    title: "DUTY SLIP", rightTop: billNo, rightBottom: trip.trip_code !== billNo ? trip.trip_code : "",
  });

  let cx = M;
  cx += ui.chip(d, client?.name || "Client", cx, y, { fill: P.ACCENT, color: "#ffffff" }) + 6;
  cx += ui.chip(d, serviceLabel(trip) || "Trip", cx, y) + 6;
  if (days > 1) ui.chip(d, `${days} days`, cx, y);
  y += 28;

  y = routeCard(d, trip, y, { accent: P.ACCENT });

  y = ui.sectionHead(d, "Trip", y, { accent: P.ACCENT });
  y = ui.fieldGrid(d, [
    ["Guest", [trip.guest_name, trip.guest_phone].filter(Boolean).join(" · ")],
    ["Cab & driver", [(trip.vehicle_label || "").split("·")[0].trim(), trip.driver_name].filter(Boolean).join(" · ")],
    ["Started", dt(trip.started_at)],
    ["Ended", dt(trip.ended_at)],
    ["Start location", locations.start?.address || trip.start_address || locations.start?.coords || "not captured"],
    ["End location", locations.end?.address || trip.end_address || locations.end?.coords || "not captured"],
  ], y);

  // ---- the meter: the numbers the bill is built from ----
  y = ui.sectionHead(d, "Odometer", y, { accent: P.ACCENT });
  y = odometerStrip(d, trip, y);

  // ---- what it costs ----
  // GST is charged on the fare + driver allowance only. Toll & parking are
  // pass-through reimbursements (no GST) unless the tenant configured otherwise;
  // they are added to the total untaxed. Rules are per-tenant (SaaS-configurable).
  y = ui.sectionHead(d, "Bill", y, { accent: P.ACCENT });
  const rules = {
    toll: !!(tenant && tenant.gst_on_toll),
    parking: !!(tenant && tenant.gst_on_parking),
    other: tenant && tenant.gst_on_other != null ? !!tenant.gst_on_other : true,
  };
  const isReimb = (label) => {
    const L = String(label || "").toLowerCase();
    if (/toll/.test(L)) return !rules.toll;
    if (/parking/.test(L)) return !rules.parking;
    if (/other/.test(L)) return !rules.other;
    return false;
  };
  const gstPct = trip.gst_pct ?? 5;
  let taxableLines = [], reimbLines = [];
  const bd = quote?.breakdown || [];
  if (bd.length) {
    bd.forEach((l) => (isReimb(l.label) ? reimbLines : taxableLines).push([l.label, l.amount]));
  } else {
    const full = trip.final_client_billing ?? trip.client_billing ?? 0;
    const reimb = (rules.toll ? 0 : (trip.toll || 0)) + (rules.parking ? 0 : (trip.parking || 0)) + (rules.other ? 0 : (trip.other_charges || 0));
    taxableLines = [["Contracted fare", full - reimb]];
    if (!rules.toll && trip.toll) reimbLines.push(["Toll (actuals)", trip.toll]);
    if (!rules.parking && trip.parking) reimbLines.push(["Parking (actuals)", trip.parking]);
    if (!rules.other && trip.other_charges) reimbLines.push(["Other charges", trip.other_charges]);
  }
  const taxableSubtotal = Math.round(taxableLines.reduce((s, [, a]) => s + (Number(a) || 0), 0));
  const reimbSubtotal = Math.round(reimbLines.reduce((s, [, a]) => s + (Number(a) || 0), 0));
  const gst = Math.round(taxableSubtotal * (gstPct / 100));
  const grandTotal = taxableSubtotal + gst + reimbSubtotal;

  const drawLine = (label, amount, opts = {}) => {
    d.text(label, M + 2, y, { size: 9, color: opts.muted ? MUTED : BODY });
    d.text(rs(amount), M, y, { size: 9, color: BODY, align: "right", width: W - 2 });
    y += 16;
  };
  taxableLines.forEach(([label, amount]) => drawLine(label, amount));
  d.line(M, y + 2, M + W, y + 2, { color: HAIR }); y += 12;
  drawLine("Taxable amount", taxableSubtotal, { muted: true });
  drawLine(`GST ${gstPct}%`, gst, { muted: true });
  if (reimbLines.length) {
    d.text("Reimbursements (no GST)", M + 2, y, { size: 8, color: MUTED }); y += 14;
    reimbLines.forEach(([label, amount]) => drawLine(label, amount));
  }
  y += 4;
  y = ui.totalBar(d, "TOTAL PAYABLE", rs(grandTotal), y);

  // ---- who signed for it ----
  y = ui.sectionHead(d, "Authorisation", y, { accent: P.ACCENT });
  const sig = byKind("signature")[0];
  const boxH = 96, half = W / 2 - 9;
  ui.card(d, M, y, half, boxH, { fill: "#ffffff" });
  d.text("GUEST", M + 14, y + 12, { size: 6.8, bold: true, color: MUTED });
  if (sig) {
    d.image(sig.data_url, M + 14, y + 24, half - 28, 42);
  } else if (trip.auth_method === "otp") {
    d.text("Authorised by OTP to the guest's mobile", M + 14, y + 40, { size: 9, color: BODY });
  } else {
    d.text("Not signed", M + 14, y + 40, { size: 9, color: MUTED });
  }
  d.text(`${trip.slip_signed_by || trip.guest_name || ""}${trip.slip_submitted_at ? ` · ${dt(trip.slip_submitted_at)}` : ""}`,
    M + 14, y + boxH - 17, { size: 7.2, color: MUTED });

  ui.card(d, M + W / 2 + 9, y, half, boxH, { fill: "#ffffff" });
  d.text("DRIVER", M + W / 2 + 23, y + 12, { size: 6.8, bold: true, color: MUTED });
  d.text(trip.driver_name || "-", M + W / 2 + 23, y + 36, { size: 11, bold: true, color: INK });
  d.text(trip.driver_phone || "", M + W / 2 + 23, y + 52, { size: 9, color: MUTED });
  if (trip.guest_rating) {
    d.text(`Rated ${trip.guest_rating}/5 by the guest`, M + W / 2 + 23, y + boxH - 17, { size: 7.2, color: MUTED });
  }

  ui.footer(d, `Duty slip ${trip.slip_code || ""}: odometer photographs and receipts overleaf.`, { tenant });

  /* ---- page 2: the evidence ---- */
  const shots = [
    ...byKind("start_odo").map((m) => ["Start odometer", m, trip.start_km != null ? `${trip.start_km} km` : null]),
    ...byKind("end_odo").map((m) => ["End odometer", m, trip.end_km != null ? `${trip.end_km} km` : null]),
    ...byKind("toll_receipt").map((m) => ["Toll receipt", m, trip.toll ? rs(trip.toll) : null]),
    ...byKind("parking_receipt").map((m) => ["Parking receipt", m, trip.parking ? rs(trip.parking) : null]),
    ...byKind("other_receipt").map((m) => ["Other receipt", m, trip.other_charges ? rs(trip.other_charges) : null]),
  ];
  if (shots.length) {
    const banner = () => header(d, { tenant, brand, sub: "Duty slip attachments", title: "PHOTOGRAPHS", rightTop: billNo });
    d.addPage();
    let py = banner();
    py = ui.sectionHead(d, "Captured on the driver's phone", py, { accent: P.ACCENT });
    const gap = W - ui.PHOTO_BOX.w * 2;
    let rowH = 0;
    shots.forEach(([label, m, reading], i) => {
      const col = i % 2;
      if (col === 0 && i > 0) py += rowH + 16;
      if (py + ui.PHOTO_BOX.h + 80 > d.pageH - 60) { d.addPage(); py = banner(); rowH = 0; }
      rowH = ui.photoTile(d, M + col * (ui.PHOTO_BOX.w + gap), py, {
        label, src: m.data_url, reading,
        caption: [m.label, m.captured_at ? dt(m.captured_at) : null].filter(Boolean).join(" · "),
      });
    });
    ui.footer(d, "Each photograph carries the GPS fix and time it was taken, stamped on the image at capture.", { tenant });
  }

  return d.end();
}

module.exports = { confirmation, dutySlip };
