"use strict";
/**
 * TAX INVOICE CUM DUTY SLIP: one document, in the fleet's own name.
 *
 * The office used to produce this in three pieces and staple them in Acrobat:
 * a Zoho tax invoice, the driver's duty slip, and a photograph of the toll
 * receipt. The client got a merged PDF whose parts did not agree with each
 * other, because the invoice was typed from a WhatsApp message.
 *
 * Here it is one file built from one trip:
 *   page 1  the tax invoice: letterhead, GSTIN, HSN/SAC, taxable value,
 *           CGST+SGST or IGST, amount in words, bank details, signature block
 *   page 2  the duty slip: odometer, where it ran, the guest's signature
 *   page 3+ the photographs: odometer shots and the toll/parking receipts
 *
 * Everything above the line items belongs to the TENANT, never to this file:
 * a platform that hard-codes one company's letterhead issues tax documents in
 * the wrong entity's name.
 */
const pdf = require("./pdf");
const letterhead = require("./letterhead");

const INK = "#0b1220", MUTED = "#8792a4", LINE = "#dfe5ee", HAIR = "#e8ecf2";

const money = (n) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (v) => {
  if (!v) return "-";
  const d = new Date(v);
  if (isNaN(d)) return String(v);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
};

/* ------------------------------------------------------- amount in words --- */
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigits(n) {
  if (n < 20) return ONES[n];
  const t = TENS[Math.floor(n / 10)];
  const o = ONES[n % 10];
  return o ? `${t}-${o}` : t;
}
/** Indian numbering: crore, lakh, thousand, hundred. */
function inWords(n) {
  n = Math.floor(Math.abs(Number(n) || 0));
  if (!n) return "Zero";
  const parts = [];
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  const hundred = Math.floor(n / 100); n %= 100;
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (hundred) parts.push(`${ONES[hundred]} Hundred`);
  if (n) parts.push(twoDigits(n));
  return parts.join(" ");
}
/**
 * "Indian Rupee Nine Thousand Four Hundred Fifty Only", and with paise when
 * there are any, exactly as the fleet's existing invoices read.
 */
function rupeesInWords(total) {
  const whole = Math.floor(total);
  const paise = Math.round((total - whole) * 100);
  const head = `Indian Rupee ${inWords(whole)}`;
  return paise ? `${head} and ${inWords(paise)} Paise Only` : `${head} Only`;
}

/* ----------------------------------------------------------------- pieces -- */
function cell(d, x, y, w, h, { fill } = {}) {
  d.rect(x, y, w, h, { fill: fill || undefined, stroke: LINE, lineWidth: 0.6 });
}
function kv(d, x, y, label, value, labelW = 92) {
  d.text(label, x, y, { size: 8, color: INK });
  d.text(`: ${value ?? "-"}`, x + labelW, y, { size: 8, bold: true, color: INK });
}

/* --------------------------------------------------------- 1 · the invoice - */
function invoicePage(d, { tenant, client, trip, lines, tax }) {
  const M = d.margin, W = d.width;
  let y = M;

  // ---- letterhead ----------------------------------------------------------
  // shared with the confirmation and the duty slip: three documents, one company
  const P = letterhead.palette(tenant);
  // A per-trip bill in the PF series is a proforma (2026-11-09): the GST tax
  // invoice is the monthly one, so this page must not call itself one.
  const proforma = /^PF/i.test(String(trip.bill_no || ""));
  y = letterhead.draw(d, { tenant, title: proforma ? "PROFORMA INVOICE" : "TAX INVOICE", rule: false });

  // Settled or owing, stated once at the top. An accounts clerk should not have
  // to read down to the totals to learn whether this invoice still wants paying.
  const settled = !(Number(tax.balance_due) > 0);
  letterhead.chipRight(d, settled ? "PAID IN FULL" : `BALANCE DUE ${money(tax.balance_due)}`,
    M + W, y - 22, settled ? { fill: "#e8f5ee", color: "#127a45" } : { fill: "#fdecec", color: "#b42318" });
  y += 4;

  // ---- the two meta boxes --------------------------------------------------
  // the right column carries six rows to the left column's four, so the box is
  // sized to the taller of the two: the first cut clipped "End Date" and RCM
  const boxH = 96, half = W / 2;
  cell(d, M, y, half, boxH);
  cell(d, M + half, y, half, boxH);
  let a = y + 8, b = y + 8;
  kv(d, M + 8, a, proforma ? "Proforma#" : "Invoice#", trip.bill_no); a += 13;
  kv(d, M + 8, a, proforma ? "Proforma Date" : "Invoice Date", dmy(trip.billed_at || new Date())); a += 13;
  kv(d, M + 8, a, "Terms", tenant.invoice_terms || "Due on Receipt"); a += 13;
  kv(d, M + 8, a, "Due Date", dmy(trip.billed_at || new Date()));

  /**
   * Place of supply. The state code is only printed when we actually know it -
   * the tenant's own registration tells us their code, so it may be appended
   * for a client in the SAME state. Printing "(24)" beside Maharashtra would be
   * a false declaration on a tax document.
   */
  const clientState = client?.state || trip.state || tenant.state;
  const sameState = String(clientState || "").trim().toLowerCase() === String(tenant.state || "").trim().toLowerCase();
  const supply = [clientState, sameState && tenant.state_code ? `(${tenant.state_code})` : ""].filter(Boolean).join(" ");
  kv(d, M + half + 8, b, "Place Of Supply", supply); b += 13;
  kv(d, M + half + 8, b, "Date of Ride", dmy(trip.trip_date)); b += 13;
  kv(d, M + half + 8, b, "Type of Vehicle", trip.vehicle_class); b += 13;
  kv(d, M + half + 8, b, "Name of Rider", trip.guest_name); b += 13;
  kv(d, M + half + 8, b, "Start Date", dmy(trip.trip_date)); b += 13;
  kv(d, M + half + 8, b, "End Date", dmy(trip.trip_end_date || trip.trip_date)); b += 13;
  // reverse charge: the client's accounts team looks for this line before they
  // book the invoice. Forward charge → NO; an RCM client's document carries no
  // tax and says so here.
  kv(d, M + half + 8, b, "RCM", tax.rcm ? "YES" : "NO");
  y += boxH;

  // ---- bill to -------------------------------------------------------------
  cell(d, M, y, W, 16, { fill: "#f1f5f9" });
  d.text("Bill To", M + 8, y + 4.5, { size: 8, bold: true, color: MUTED });
  y += 16;
  const billTop = y;
  d.text(client?.name || "-", M + 8, y + 8, { size: 12, bold: true });
  let cy = y + 24;
  [client?.address, client?.city && [client.city, client.state, client.pincode].filter(Boolean).join(" "),
   client?.gstin ? `GSTIN - ${client.gstin}` : null,
  ].filter(Boolean).forEach((l) => { cy = d.para(l, M + 8, cy, W - 20, { size: 8, color: INK }) + 2; });
  const billH = Math.max(52, cy - billTop + 8);
  cell(d, M, billTop, W, billH);
  y = billTop + billH;

  // ---- line items ----------------------------------------------------------
  const COLS = [
    { k: "no", label: "No", w: 26, align: "center" },
    { k: "desc", label: "Services & Description", w: W - 26 - 62 - 52 - 62 - 68 },
    { k: "hsn", label: "HSN/SAC", w: 62, align: "center" },
    { k: "qty", label: "KM/Qty\n/Usage", w: 52, align: "center" },
    { k: "rate", label: "Rate", w: 62, align: "right" },
    { k: "amt", label: "Amount", w: 68, align: "right" },
  ];
  const headH = 24;
  cell(d, M, y, W, headH, { fill: P.ACCENT_WASH });
  let cx = M;
  COLS.forEach((c) => {
    const t = c.label.split("\n");
    t.forEach((line, i) => d.text(line.toUpperCase(), cx + 4, y + (t.length > 1 ? 4 : 8) + i * 8.5, {
      size: 6.8, bold: true, color: P.ACCENT, align: c.align === "right" ? "right" : c.align === "center" ? "center" : "left", width: c.w - 8,
    }));
    if (cx > M) d.line(cx, y, cx, y + headH, { color: LINE, width: 0.6 });
    cx += c.w;
  });
  y += headH;

  lines.forEach((ln, i) => {
    const body = [ln.title, ln.mode, ln.route].filter(Boolean);
    const rowH = Math.max(30, 12 + body.length * 10.5);
    cell(d, M, y, W, rowH, { fill: i % 2 ? "#fbfcfe" : undefined });
    let x = M;
    COLS.forEach((c) => {
      if (x > M) d.line(x, y, x, y + rowH, { color: LINE, width: 0.6 });
      const opts = { size: 8, color: INK, align: c.align === "right" ? "right" : c.align === "center" ? "center" : "left", width: c.w - 8 };
      if (c.k === "no") d.text(String(i + 1), x + 4, y + 8, opts);
      if (c.k === "hsn") d.text(ln.hsn, x + 4, y + 8, opts);
      if (c.k === "qty") d.text(ln.qty, x + 4, y + 8, opts);
      if (c.k === "rate") d.text(money(ln.rate), x + 4, y + 8, opts);
      if (c.k === "amt") d.text(money(ln.amount), x + 4, y + 8, opts);
      if (c.k === "desc") body.forEach((t, j) => d.text(t, x + 4, y + 7 + j * 10.5, { size: 8, color: INK }));
      x += c.w;
    });
    y += rowH;
  });

  // ---- totals (right) + words/bank (left) ---------------------------------
  const totalsX = M + W * 0.55, totalsW = W * 0.45;
  let ty = y;
  const totalRow = (label, value, opts = {}) => {
    const h = opts.tall ? 20 : 17;
    cell(d, totalsX, ty, totalsW, h, { fill: opts.fill });
    d.text(label, totalsX + 8, ty + (opts.tall ? 6 : 5), { size: opts.tall ? 9 : 8, bold: !!opts.bold, color: INK });
    d.text(money(value), totalsX, ty + (opts.tall ? 6 : 5), { size: opts.tall ? 9 : 8, bold: !!opts.bold, align: "right", width: totalsW - 8, color: INK });
    ty += h;
  };
  totalRow("Total Taxable Amount", tax.taxable);
  tax.rows.forEach((r) => totalRow(r.label, r.amount));
  if (tax.round_off) totalRow("Round Off", tax.round_off);
  totalRow("Total", tax.total, { bold: true, tall: true, fill: "#f7f9fc" });
  if (tax.rcm && tax.rcm_note) {
    const h = 24;
    cell(d, totalsX, ty, totalsW, h, { fill: "#fff8e6" });
    d.para(tax.rcm_note, totalsX + 8, ty + 5, totalsW - 16, { size: 6.5, color: "#8a6d1a" });
    ty += h;
  }
  // the one dark block on the page is the figure the reader came for
  const dueH = 30;
  d.rect(totalsX, ty, totalsW, dueH, { fill: INK });
  d.text("BALANCE DUE", totalsX + 8, ty + 10, { size: 8, bold: true, color: "#ffffff" });
  d.text(money(tax.balance_due), totalsX, ty + 8.5, { size: 12, bold: true, color: "#ffffff", align: "right", width: totalsW - 8 });
  ty += dueH;

  // left column beside the totals
  let wy = y + 6;
  d.text("TOTAL IN WORDS", M + 4, wy, { size: 6.8, bold: true, color: P.ACCENT }); wy += 11;
  wy = d.para(rupeesInWords(tax.total), M + 4, wy, W * 0.5, { size: 8.5, bold: true, color: INK }) + 8;
  if (tenant.invoice_notes) {
    d.text("NOTES", M + 4, wy, { size: 6.8, bold: true, color: P.ACCENT }); wy += 11;
    wy = d.para(tenant.invoice_notes, M + 4, wy, W * 0.5, { size: 8, color: INK }) + 8;
  }
  if (tenant.bank_account_no) {
    d.text("BANK DETAILS", M + 4, wy, { size: 6.8, bold: true, color: P.ACCENT }); wy += 11;
    [tenant.bank_account_name, `ACCOUNT NO - ${tenant.bank_account_no}`,
     `BANK NAME - ${tenant.bank_name || ""}`, `BRANCH - ${tenant.bank_branch || ""}`,
     `IFC CODE - ${tenant.bank_ifsc || ""}`,
    ].filter(Boolean).forEach((l) => { d.text(l, M + 4, wy, { size: 7.5, color: INK }); wy += 9.5; });
  }

  // signature block, level with the bank details
  const sigTop = ty + 4, sigH = Math.max(96, wy - sigTop);
  cell(d, totalsX, sigTop, totalsW, sigH);
  d.text("Authorized Signature", totalsX, sigTop + sigH - 14, { size: 8, color: INK, align: "center", width: totalsW });

  // ---- footer --------------------------------------------------------------
  if (tenant.invoice_footer) {
    d.line(M, d.pageH - 54, M + W, d.pageH - 54, { color: HAIR });
    d.text(tenant.invoice_footer, M, d.pageH - 44, { size: 8, color: MUTED, align: "center", width: W });
  }
}

/* ------------------------------------------------------ 2 · the duty slip -- */
function dutySlipPage(d, { tenant, trip, client, media, locations }) {
  const M = d.margin, W = d.width;
  const P = letterhead.palette(tenant);
  d.addPage();
  let y = letterhead.draw(d, {
    tenant, title: "DUTY SLIP",
    rightRows: [trip.bill_no || trip.trip_code || "", "Signed by the guest"],
  });

  const row = (label, value) => {
    d.text(String(label).toUpperCase(), M + 4, y, { size: 7, color: MUTED });
    y = d.para(value ?? "-", M + 4, y + 10, W - 10, { size: 9.5, color: INK }) + 6;
  };
  const twoUp = (l1, v1, l2, v2) => {
    const half = W / 2;
    d.text(String(l1).toUpperCase(), M + 4, y, { size: 7, color: MUTED });
    d.text(String(l2).toUpperCase(), M + half + 4, y, { size: 7, color: MUTED });
    const b1 = d.para(v1 ?? "-", M + 4, y + 10, half - 14, { size: 9.5, color: INK });
    const b2 = d.para(v2 ?? "-", M + half + 4, y + 10, half - 14, { size: 9.5, color: INK });
    y = Math.max(b1, b2) + 6;
  };

  y = letterhead.sectionHead(d, "Trip", y, { accent: P.ACCENT });
  twoUp("Client", client?.name, "Guest", [trip.guest_name, trip.guest_phone].filter(Boolean).join(" · "));
  const svcLabel = { airport: "Airport", rental: "Rental / Local", outstation: "Outstation" };
  twoUp("Service", [svcLabel[String(trip.service_type || "").toLowerCase()] || trip.service_type, trip.rental_package].filter(Boolean).join(" · "),
        "Cab & driver", [(trip.vehicle_label || "").split("·")[0].trim(), trip.driver_name].filter(Boolean).join(" · "));
  twoUp("Pickup", trip.pickup_address, "Drop", trip.drop_address);

  y = letterhead.sectionHead(d, "Journey", y, { accent: P.ACCENT });
  twoUp("Started", trip.started_at ? new Date(trip.started_at).toLocaleString("en-GB") : "-",
        "Ended", trip.ended_at ? new Date(trip.ended_at).toLocaleString("en-GB") : "-");
  twoUp("Start location", locations?.start?.address || locations?.start?.coords || "not captured",
        "End location", locations?.end?.address || locations?.end?.coords || "not captured");

  // odometer strip
  y = letterhead.sectionHead(d, "Odometer", y, { accent: P.ACCENT });
  const cells = [
    ["Start KM", trip.start_km ?? "-"], ["End KM", trip.end_km ?? "-"],
    ["Guest run", trip.distance_km != null ? `${trip.distance_km} km` : "-"],
    ["Garage KM", trip.garage_km ? `${trip.garage_km} km` : "-"],
    ["Total run", `${(trip.distance_km || 0) + (trip.garage_km || 0)} km`],
  ];
  // Start and End take half the strip at more than twice the size: every rupee
  // on page 1 descends from those two numbers, and they used to be set in the
  // same 13pt as "garage km".
  const kpiH = 62, bigW = W * 0.26;
  letterhead.card(d, M, y, W, kpiH);
  cells.slice(0, 2).forEach(([k, v], i) => {
    const bx = M + i * bigW;
    if (i) d.line(bx, y + 12, bx, y + kpiH - 12, { color: HAIR });
    d.text(k.toUpperCase(), bx + 16, y + 14, { size: 7, bold: true, color: MUTED });
    d.text(String(v), bx + 16, y + 28, { size: 22, bold: true, color: INK });
  });
  const restCells = cells.slice(2), restX = M + bigW * 2, restW = (W - bigW * 2) / restCells.length;
  restCells.forEach(([k, v], i) => {
    const bx = restX + i * restW;
    d.line(bx, y + 12, bx, y + kpiH - 12, { color: HAIR });
    d.text(k.toUpperCase(), bx + 14, y + 18, { size: 6.5, bold: true, color: MUTED });
    d.text(String(v), bx + 14, y + 31, { size: 12, bold: i === restCells.length - 1, color: INK });
  });
  y += kpiH + 18;

  // signature
  const sig = (media || []).find((m) => m.kind === "signature" && m.data_url);
  y = letterhead.sectionHead(d, "Authorisation", y, { accent: P.ACCENT });
  const half = W / 2 - 8;
  letterhead.card(d, M, y, half, 92, { fill: "#ffffff" });
  d.text("GUEST", M + 12, y + 10, { size: 7, color: MUTED });
  if (sig) d.image(sig.data_url, M + 12, y + 22, half - 24, 40);
  else if (trip.auth_method === "otp") d.text("Authorised by OTP to the guest's mobile", M + 12, y + 36, { size: 9, color: INK });
  else d.text("Not signed", M + 12, y + 36, { size: 9, color: MUTED });
  d.text(`${trip.slip_signed_by || trip.guest_name || ""}${trip.slip_submitted_at ? ` · ${new Date(trip.slip_submitted_at).toLocaleString("en-GB")}` : ""}`,
    M + 12, y + 76, { size: 7.5, color: MUTED });

  letterhead.card(d, M + W / 2 + 8, y, half, 92, { fill: "#ffffff" });
  d.text("DRIVER", M + W / 2 + 20, y + 10, { size: 7, color: MUTED });
  d.text(trip.driver_name || "-", M + W / 2 + 20, y + 34, { size: 10, bold: true, color: INK });
  d.text(trip.driver_phone || "", M + W / 2 + 20, y + 50, { size: 9, color: MUTED });
  if (trip.guest_rating) d.text(`Rated ${trip.guest_rating}/5 by the guest`, M + W / 2 + 20, y + 76, { size: 7.5, color: MUTED });

  letterhead.footer(d, "The evidence behind the invoice on page 1: odometer photographs and receipts follow.", { tenant });
}

/* --------------------------------------------------- 3 · the photographs --- */
function photoPages(d, { tenant, trip, media }) {
  const rs = (n) => "Rs. " + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const shots = [
    ...media.filter((m) => m.kind === "start_odo").map((m) => ["Start odometer", m, trip.start_km != null ? `${trip.start_km} km` : null]),
    ...media.filter((m) => m.kind === "end_odo").map((m) => ["End odometer", m, trip.end_km != null ? `${trip.end_km} km` : null]),
    ...media.filter((m) => m.kind === "toll_receipt").map((m) => ["Toll receipt", m, trip.toll ? rs(trip.toll) : null]),
    ...media.filter((m) => m.kind === "parking_receipt").map((m) => ["Parking receipt", m, trip.parking ? rs(trip.parking) : null]),
    ...media.filter((m) => m.kind === "other_receipt").map((m) => ["Other receipt", m, trip.other_charges ? rs(trip.other_charges) : null]),
  ].filter(([, m]) => m.data_url);
  if (!shots.length) return;

  const M = d.margin, W = d.width;
  const P = letterhead.palette(tenant);
  const banner = () => letterhead.draw(d, {
    tenant, title: "PHOTOGRAPHS",
    rightRows: [trip.bill_no || trip.trip_code || "", "Duty slip attachments"],
  });
  d.addPage();
  let y = banner();
  y = letterhead.sectionHead(d, "Captured on the driver's phone", y, { accent: P.ACCENT });
  const gap = W - letterhead.PHOTO_BOX.w * 2;
  let rowH = 0;
  shots.forEach(([label, m, reading], i) => {
    const col = i % 2;
    if (col === 0 && i > 0) y += rowH + 16;
    if (y + letterhead.PHOTO_BOX.h + 80 > d.pageH - 50) { d.addPage(); y = banner(); rowH = 0; }
    rowH = letterhead.photoTile(d, M + col * (letterhead.PHOTO_BOX.w + gap), y, {
      label, src: m.data_url, reading,
      caption: [m.label, m.captured_at ? new Date(m.captured_at).toLocaleString("en-GB") : null].filter(Boolean).join(" · "),
    });
  });
  letterhead.footer(d, "Each photograph carries the GPS fix and time stamped on it at capture.", { tenant });
}

/* ------------------------------- consolidated (monthly) invoice: F2 ------- */
const DOC_TITLES = {
  tax_invoice: "TAX INVOICE", bill_of_supply: "BILL OF SUPPLY", proforma: "PROFORMA INVOICE",
  credit_note: "CREDIT NOTE", debit_note: "DEBIT NOTE",
};

/**
 * One GST document over many trips: page 1+ the invoice with a row per trip
 * (paginates), then a vehicle-wise annexure: the statement a corporate
 * accounts desk reconciles against their own duty register.
 *
 * @param invoice  the corporate_invoices row (doc_type, tax split, round_off…)
 * @param lines    corporate_invoice_lines rows
 */
function consolidatedInvoice({ tenant, client, invoice, lines, parent, noteNet = 0 }) {
  const d = pdf.create();
  const M = d.margin, W = d.width;
  const P = letterhead.palette(tenant);
  const title = DOC_TITLES[invoice.doc_type] || "TAX INVOICE";
  // an invoice written line by line (a contract month, a one-off charge) reads
  // as items with quantity and rate; a trip invoice keeps its trip columns
  const itemised = !(lines || []).some((l) => l.trip_id) && !invoice.trip_count;
  const periodText = invoice.period_from && invoice.period_to
    ? `${invoice.period_label ? `${invoice.period_label} · ` : ""}${dmy(invoice.period_from)} - ${dmy(invoice.period_to)}`
    : (invoice.period_label || "-");

  let y = letterhead.draw(d, { tenant, title, rule: false });
  if (invoice.status === "cancelled")
    letterhead.chipRight(d, "CANCELLED", M + W, y - 22, { fill: "#fdecec", color: "#b42318" });
  else if (!["proforma", "credit_note", "debit_note"].includes(invoice.doc_type)) {
    // a note is not collected on its own: its effect shows on the invoice it amends
    const due = Math.max(0, Math.round(((invoice.total || 0) - (invoice.amount_paid || 0) - noteNet) * 100) / 100);
    letterhead.chipRight(d, due > 0 ? `BALANCE DUE ${money(due)}` : "PAID IN FULL", M + W, y - 22,
      due > 0 ? { fill: "#fdecec", color: "#b42318" } : { fill: "#e8f5ee", color: "#127a45" });
  }
  y += 4;

  // meta boxes
  const boxH = 96, half = W / 2;
  cell(d, M, y, half, boxH); cell(d, M + half, y, half, boxH);
  let a = y + 8, b = y + 8;
  const noLabel = invoice.doc_type === "credit_note" ? "Credit Note#" : invoice.doc_type === "debit_note" ? "Debit Note#" : "Invoice#";
  kv(d, M + 8, a, noLabel, invoice.invoice_no || "DRAFT"); a += 13;
  kv(d, M + 8, a, "Date", dmy(invoice.invoice_date || invoice.issued_at)); a += 13;
  kv(d, M + 8, a, "Period", periodText); a += 13;
  if (parent) { kv(d, M + 8, a, "Against Invoice", parent.invoice_no); a += 13; }
  else { kv(d, M + 8, a, "Terms", tenant.invoice_terms || "Due on Receipt"); a += 13; }
  kv(d, M + 8, a, "Due Date", dmy(invoice.due_date || invoice.invoice_date));
  kv(d, M + half + 8, b, "Place Of Supply", invoice.place_of_supply || "-"); b += 13;
  kv(d, M + half + 8, b, "SAC", invoice.sac || "9964"); b += 13;
  if (itemised) { if (invoice.contract_ref) { kv(d, M + half + 8, b, "Contract", invoice.contract_ref); b += 13; } }
  else { kv(d, M + half + 8, b, "Trips", String(invoice.trip_count || (lines || []).length)); b += 13; }
  if (invoice.supplier_gstin) { kv(d, M + half + 8, b, "Supplier GSTIN", invoice.supplier_gstin); b += 13; }
  kv(d, M + half + 8, b, "RCM", invoice.rcm ? "YES" : "NO");
  if (invoice.reason) { b += 13; kv(d, M + half + 8, b, "Reason", invoice.reason); }
  y += boxH;

  // bill to
  cell(d, M, y, W, 16, { fill: "#f1f5f9" });
  d.text("Bill To", M + 8, y + 4.5, { size: 8, bold: true, color: MUTED });
  y += 16;
  const billTop = y;
  d.text(client?.name || "-", M + 8, y + 8, { size: 12, bold: true });
  let cy = y + 24;
  [client?.address, [client?.city, client?.home_state].filter(Boolean).join(", "),
   (invoice.buyer_gstin || client?.gstin) ? `GSTIN - ${invoice.buyer_gstin || client.gstin}` : null,
  ].filter(Boolean).forEach((l) => { cy = d.para(l, M + 8, cy, W - 20, { size: 8, color: INK }) + 2; });
  const billH = Math.max(48, cy - billTop + 8);
  cell(d, M, billTop, W, billH);
  y = billTop + billH + 4;

  // line table, paginating
  const COLS = itemised ? [
    { k: "no", label: "No", w: 24, align: "center" },
    { k: "desc", label: "Description", w: W - 24 - 44 - 50 - 62 - 40 - 70 },
    { k: "sac", label: "SAC", w: 44, align: "center" },
    { k: "qty", label: "Qty", w: 50, align: "center" },
    { k: "rate", label: "Rate", w: 62, align: "right" },
    { k: "gst", label: "GST %", w: 40, align: "center" },
    { k: "amt", label: "Amount", w: 70, align: "right" },
  ] : [
    { k: "no", label: "No", w: 24, align: "center" },
    { k: "date", label: "Date", w: 56, align: "center" },
    { k: "desc", label: "Trip · Guest · Route", w: W - 24 - 56 - 48 - 44 - 70 },
    { k: "sac", label: "SAC", w: 48, align: "center" },
    { k: "qty", label: "Km", w: 44, align: "center" },
    { k: "amt", label: "Amount", w: 70, align: "right" },
  ];
  const tableHead = () => {
    const headH = 20;
    cell(d, M, y, W, headH, { fill: P.ACCENT_WASH });
    let cx = M;
    COLS.forEach((c) => {
      d.text(c.label.toUpperCase(), cx + 4, y + 6.5, {
        size: 6.8, bold: true, color: P.ACCENT,
        align: c.align === "right" ? "right" : c.align === "center" ? "center" : "left", width: c.w - 8,
      });
      if (cx > M) d.line(cx, y, cx, y + headH, { color: LINE, width: 0.6 });
      cx += c.w;
    });
    y += headH;
  };
  tableHead();
  (lines || []).forEach((ln, i) => {
    const desc = String(ln.description || "").split(" · ");
    const rows = [desc.slice(0, 2).join(" · "), desc.slice(2).join(" · ")].filter(Boolean);
    const rowH = Math.max(22, 10 + rows.length * 10);
    if (y + rowH > d.pageH - 60) {
      d.addPage();
      y = letterhead.draw(d, { tenant, title, rightRows: [invoice.invoice_no, "continued"] });
      tableHead();
    }
    cell(d, M, y, W, rowH, { fill: i % 2 ? "#fbfcfe" : undefined });
    let x = M;
    COLS.forEach((c) => {
      if (x > M) d.line(x, y, x, y + rowH, { color: LINE, width: 0.6 });
      const opts = { size: 7.5, color: INK, align: c.align === "right" ? "right" : c.align === "center" ? "center" : "left", width: c.w - 8 };
      if (c.k === "no") d.text(String(i + 1), x + 4, y + 7, opts);
      if (c.k === "date") d.text(dmy(ln.trip_date), x + 4, y + 7, opts);
      if (c.k === "sac") d.text(ln.sac || "9964", x + 4, y + 7, opts);
      if (c.k === "qty") d.text(ln.qty != null ? `${ln.qty}${itemised && ln.unit ? ` ${ln.unit}` : ""}` : "-", x + 4, y + 7, opts);
      if (c.k === "rate") d.text(ln.rate != null ? money(ln.rate) : "-", x + 4, y + 7, opts);
      if (c.k === "gst") d.text(`${Number(ln.gst_pct || 0)}%`, x + 4, y + 7, opts);
      if (c.k === "amt") d.text(money(ln.amount), x + 4, y + 7, opts);
      if (c.k === "desc") rows.forEach((t, j) => d.text(t, x + 4, y + 6 + j * 10, { size: 7.5, color: INK }));
      x += c.w;
    });
    y += rowH;
  });

  // totals block: new page if the footer would not fit
  if (y + 190 > d.pageH - 40) {
    d.addPage();
    y = letterhead.draw(d, { tenant, title, rightRows: [invoice.invoice_no, "totals"] });
  }
  const totalsX = M + W * 0.55, totalsW = W * 0.45;
  let ty = y + 6;
  const totalRow = (label, value, opts = {}) => {
    const h = opts.tall ? 20 : 17;
    cell(d, totalsX, ty, totalsW, h, { fill: opts.fill });
    d.text(label, totalsX + 8, ty + (opts.tall ? 6 : 5), { size: opts.tall ? 9 : 8, bold: !!opts.bold, color: INK });
    d.text(money(value), totalsX, ty + (opts.tall ? 6 : 5), { size: opts.tall ? 9 : 8, bold: !!opts.bold, align: "right", width: totalsW - 8, color: INK });
    ty += h;
  };
  totalRow("Total Taxable Amount", invoice.subtotal);
  const pct = (lines || [])[0]?.gst_pct || 0;
  if (invoice.cgst) totalRow(`CGST (${pct / 2}%)`, invoice.cgst);
  if (invoice.sgst) totalRow(`SGST (${pct / 2}%)`, invoice.sgst);
  if (invoice.igst) totalRow(`IGST (${pct}%)`, invoice.igst);
  if (invoice.round_off) totalRow("Round Off", invoice.round_off);
  totalRow("Total", invoice.total, { bold: true, tall: true, fill: "#f7f9fc" });
  // what has already been settled, and what is left to pay
  if (!["proforma", "credit_note", "debit_note"].includes(invoice.doc_type) && ((invoice.amount_paid || 0) > 0 || noteNet)) {
    if (noteNet > 0) totalRow("Less: Credit notes", -noteNet);
    if (noteNet < 0) totalRow("Add: Debit notes", -noteNet);
    const adv = Number(invoice.advance_adjusted) || 0;
    if (adv > 0) totalRow("Less: Advance adjusted", -adv);
    const rest = Math.round(((invoice.amount_paid || 0) - adv) * 100) / 100;
    if (rest > 0) totalRow("Less: Received (incl. TDS)", -rest);
    totalRow("Balance Due", Math.max(0, Math.round(((invoice.total || 0) - (invoice.amount_paid || 0) - noteNet) * 100) / 100), { bold: true, tall: true, fill: "#fdf2f2" });
  }
  if (invoice.rcm) {
    const h = 26;
    cell(d, totalsX, ty, totalsW, h, { fill: "#fff8e6" });
    d.para(`GST payable by the recipient under reverse charge (Notif. 13/2017, SAC ${invoice.sac || "9964"}).`,
      totalsX + 8, ty + 5, totalsW - 16, { size: 6.5, color: "#8a6d1a" });
    ty += h;
  }

  let wy = y + 12;
  d.text("TOTAL IN WORDS", M + 4, wy, { size: 6.8, bold: true, color: P.ACCENT }); wy += 11;
  wy = d.para(rupeesInWords(invoice.total || 0), M + 4, wy, W * 0.5, { size: 8.5, bold: true, color: INK }) + 8;
  if (invoice.notes) {
    d.text("NOTES", M + 4, wy, { size: 6.8, bold: true, color: P.ACCENT }); wy += 11;
    wy = d.para(invoice.notes, M + 4, wy, W * 0.5, { size: 8, color: INK }) + 8;
  }
  if (tenant.bank_account_no) {
    d.text("BANK DETAILS", M + 4, wy, { size: 6.8, bold: true, color: P.ACCENT }); wy += 11;
    [tenant.bank_account_name, `ACCOUNT NO - ${tenant.bank_account_no}`,
     `BANK NAME - ${tenant.bank_name || ""}`, `BRANCH - ${tenant.bank_branch || ""}`,
     `IFC CODE - ${tenant.bank_ifsc || ""}`,
    ].filter(Boolean).forEach((l) => { d.text(l, M + 4, wy, { size: 7.5, color: INK }); wy += 9.5; });
  }
  const sigTop = ty + 4, sigH = Math.max(80, wy - sigTop);
  cell(d, totalsX, sigTop, totalsW, sigH);
  d.text("Authorized Signature", totalsX, sigTop + sigH - 14, { size: 8, color: INK, align: "center", width: totalsW });

  // ---- annexure: vehicle-wise statement -----------------------------------
  if ((lines || []).length > 1) {
    d.addPage();
    let ay = letterhead.draw(d, { tenant, title: "ANNEXURE", rightRows: [invoice.invoice_no, "Vehicle-wise statement"] });
    ay = letterhead.sectionHead(d, "By vehicle", ay, { accent: P.ACCENT });
    const groups = {};
    (lines || []).forEach((l) => {
      const key = (l.vehicle_label || "Unassigned").split("·")[0].trim() || "Unassigned";
      const g = (groups[key] = groups[key] || { trips: 0, km: 0, amount: 0 });
      g.trips += 1; g.km += Number(l.qty) || 0; g.amount += Number(l.amount) || 0;
    });
    const AC = [
      { label: "Vehicle", w: W - 70 - 70 - 90, align: "left" },
      { label: "Trips", w: 70, align: "center" },
      { label: "Km", w: 70, align: "center" },
      { label: "Amount", w: 90, align: "right" },
    ];
    cell(d, M, ay, W, 20, { fill: P.ACCENT_WASH });
    let ax = M;
    AC.forEach((c) => {
      d.text(c.label.toUpperCase(), ax + 6, ay + 6.5, { size: 6.8, bold: true, color: P.ACCENT, align: c.align, width: c.w - 12 });
      ax += c.w;
    });
    ay += 20;
    Object.entries(groups).sort((p, q) => q[1].amount - p[1].amount).forEach(([veh, g], i) => {
      cell(d, M, ay, W, 20, { fill: i % 2 ? "#fbfcfe" : undefined });
      let x = M;
      [[veh, "left"], [String(g.trips), "center"], [g.km ? String(g.km) : "-", "center"], [money(g.amount), "right"]]
        .forEach(([v, al], j) => { d.text(v, x + 6, ay + 6.5, { size: 8, color: INK, align: al, width: AC[j].w - 12 }); x += AC[j].w; });
      ay += 20;
    });
    letterhead.footer(d, "Trip-level detail on the invoice pages; duty slips available per trip on request.", { tenant });
  }

  return d.end();
}

/* ------------------------------------------------------------------ build -- */
/**
 * @param tax  {taxable, rows:[{label,amount}], total, balance_due}: computed by
 *             the caller so the split (CGST+SGST vs IGST) is decided once.
 */
function invoiceCumDutySlip({ tenant, client, trip, lines, tax, media = [], locations = {} }) {
  const d = pdf.create();
  invoicePage(d, { tenant, client, trip, lines, tax });
  dutySlipPage(d, { tenant, trip, client, media, locations });
  photoPages(d, { tenant, trip, media });
  return d.end();
}

module.exports = { invoiceCumDutySlip, consolidatedInvoice, rupeesInWords, inWords };
