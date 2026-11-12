"use strict";
/**
 * THE HOUSE STYLE: one letterhead and one set of parts for every document the
 * fleet sends out.
 *
 * The confirmation, the duty slip and the invoice all leave the building under
 * the same company's name, so they have to look like they came from the same
 * company. They did not: the invoice printed a proper letterhead while the
 * other two printed a navy bar with the brand name in it.
 *
 * Everything here is read from the TENANT. A platform that draws one company's
 * letterhead in code sends every other fleet's documents out in the wrong name.
 *
 * The look is deliberately restrained: hairlines rather than boxes, one accent
 * used sparingly, real whitespace, and a single dark block for the figure that
 * matters. A tax document earns trust by being quiet and legible; the busiest
 * page in the pile is the one that looks least like it came from a finance
 * department.
 */
const fs = require("fs");
const path = require("path");

/** The palette. `accent` follows the tenant's brand colour when one is set. */
const INK = "#0b1220";        // headings, figures
const BODY = "#1f2937";       // ordinary text
const MUTED = "#8792a4";      // labels, captions
const HAIR = "#e8ecf2";       // rules and card borders
const WASH = "#f7f9fc";       // card fill
const ACCENT = "#312e81";     // section labels, brand rule
const ACCENT_WASH = "#eef1fb";

const palette = (tenant = {}) => ({
  INK, BODY, MUTED, HAIR, WASH,
  ACCENT: tenant.brand_color || ACCENT,
  ACCENT_WASH: tenant.brand_color ? WASH : ACCENT_WASH,
});

/**
 * The logo the company uploaded in Settings (tenant_settings.logo_path), as a
 * buffer the PDF can draw (PNG or JPEG), or null.
 */
function uploadedLogo(relPath) {
  if (!relPath) return null;
  try {
    const { BRAND_DIR } = require("./branding");
    const file = path.join(BRAND_DIR, path.basename(String(relPath)));
    if (!fs.existsSync(file)) return null;
    const buf = fs.readFileSync(file);
    const png = buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const jpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    return png || jpg ? buf : null;
  } catch {
    return null;
  }
}

/**
 * The tenant's logo. Never a placeholder: a document with a stand-in logo is
 * worse than one with none.
 *
 * Takes the tenant (or, as before, just its slug). The company's own uploaded
 * logo wins when the tenant carries `logo_path` (see withLogo); otherwise the
 * brand file named after the slug, as before.
 *
 * Three directories because dev and live do not lay the admin out the same way:
 * in the repo the file sits under admin/public/brand, but the deploy ships the
 * BUILT admin, so on the server it lands at admin/brand. Missing that third
 * path is why the first live invoices printed the company name with no logo.
 */
function logo(tenantOrSlug) {
  const t = tenantOrSlug && typeof tenantOrSlug === "object" ? tenantOrSlug : { slug: tenantOrSlug };
  const own = uploadedLogo(t.logo_path);
  if (own) return own;
  const slug = t.slug;
  if (!slug) return null;
  for (const dir of [
    path.join(__dirname, "../../../admin/public/brand"),
    path.join(__dirname, "../../../admin/dist/brand"),
    path.join(__dirname, "../../../admin/brand"),
  ]) {
    const file = path.join(dir, `${String(slug).toLowerCase()}.png`);
    try { if (fs.existsSync(file)) return fs.readFileSync(file); } catch { /* ignore */ }
  }
  return null;
}

/**
 * The tenant with its uploaded logo path (tenant_settings.logo_path) attached,
 * so draw() prefers that logo over the slug file. Callers await this once
 * before drawing. Never throws: on any problem the tenant comes back as it was.
 */
async function withLogo(tenant) {
  if (!tenant || !tenant.id || tenant.logo_path !== undefined) return tenant;
  try {
    const { models } = require("../db");
    const s = await models.tenant_settings.findOne({ where: { tenant_id: tenant.id }, attributes: ["logo_path"] });
    return { ...tenant, logo_path: (s && s.logo_path) || null };
  } catch {
    return tenant;
  }
}

/* ------------------------------------------------------------------ parts -- */

/** A pill: rounded, filled, text centred. Returns its width. */
function chip(d, text, x, y, { fill = ACCENT_WASH, color = ACCENT, size = 7.5, bold = true, padX = 9, h = 16 } = {}) {
  const w = d.textWidth(String(text), size, bold) + padX * 2;
  d.rect(x, y, w, h, { fill, radius: h / 2 });
  d.text(String(text), x + padX, y + (h - size) / 2 + 0.5, { size, bold, color });
  return w;
}

/** Right-aligned pill, so a chip can sit flush to the page edge. */
function chipRight(d, text, right, y, opts = {}) {
  const size = opts.size ?? 7.5, bold = opts.bold ?? true, padX = opts.padX ?? 9;
  const w = d.textWidth(String(text), size, bold) + padX * 2;
  chip(d, text, right - w, y, opts);
  return w;
}

/**
 * A section label: small, spaced, in the accent, over a hairline. The label
 * carries an optional right-hand value so a heading can state its own total
 * without a second row.
 */
function sectionHead(d, label, y, { right, accent = ACCENT, gap = 18 } = {}) {
  const M = d.margin, W = d.width;
  d.text(String(label).toUpperCase(), M, y, { size: 7.5, bold: true, color: accent });
  if (right) d.text(String(right), M, y, { size: 8, color: MUTED, align: "right", width: W });
  d.line(M, y + 11.5, M + W, y + 11.5, { color: HAIR });
  return y + gap;
}

/** A soft card. Draw content over it; height has to be known in advance. */
function card(d, x, y, w, h, { fill = WASH, stroke = HAIR } = {}) {
  d.rect(x, y, w, h, { fill, stroke, lineWidth: 0.6, radius: 8 });
}

/**
 * A label-over-value pair. Values wrap inside their column, so a full pickup
 * address is never silently clipped to the width of the box.
 */
function field(d, label, value, x, y, w, { size = 10 } = {}) {
  d.text(String(label).toUpperCase(), x, y, { size: 6.8, bold: true, color: MUTED });
  const v = value === 0 || value ? String(value) : "-";
  return d.para(v, x, y + 9.5, w, { size, color: BODY, leading: 1.3 });
}

/** Fields laid out in columns; returns the y below the tallest one. */
function fieldGrid(d, pairs, y, cols = 2, { gutter = 22 } = {}) {
  const M = d.margin, W = d.width;
  const colW = (W - gutter * (cols - 1)) / cols;
  let rowTop = y, bottom = y;
  pairs.filter(Boolean).forEach(([label, value], i) => {
    const c = i % cols;
    if (c === 0 && i > 0) { rowTop = bottom + 12; }
    const b = field(d, label, value, M + c * (colW + gutter), rowTop, colW);
    bottom = Math.max(bottom, b);
  });
  return bottom + 14;
}

/** The one dark block on the page: the figure the reader is looking for. */
function totalBar(d, label, value, y, { x, w, fill = INK, h = 34 } = {}) {
  const M = d.margin;
  x = x ?? M; w = w ?? d.width;
  d.rect(x, y, w, h, { fill, radius: 8 });
  d.text(label, x + 14, y + (h - 10.5) / 2, { size: 9.5, bold: true, color: "#ffffff" });
  d.text(String(value), x, y + (h - 13) / 2, { size: 13, bold: true, color: "#ffffff", align: "right", width: w - 14 });
  return y + h + 12;
}

/**
 * ONE PHOTOGRAPH IN A FIXED RECTANGLE: same size, same shape, every time.
 *
 * The image FILLS the rectangle and is clipped, so a portrait photo and a
 * landscape one produce the same tile instead of a ragged row with white gaps.
 * The driver's framing guide on the slip page has this same 3:2 shape, so what
 * they frame is what prints.
 *
 * The reading the photo evidences is printed on the frame: a picture of a dial
 * without the number beside it makes the reader do the fleet's arithmetic.
 */
const PHOTO_BOX = { w: 232, h: 155 };

function photoTile(d, x, y, { label, src, caption, reading }) {
  const { w, h } = PHOTO_BOX;
  const boxH = h + 42;
  card(d, x, y, w, boxH, { fill: "#ffffff" });
  d.text(String(label).toUpperCase(), x + 12, y + 11, { size: 6.8, bold: true, color: MUTED });
  if (reading) d.text(reading, x, y + 9, { size: 9.5, bold: true, color: INK, align: "right", width: w - 12 });

  const placed = d.image(src, x + 10, y + 24, w - 20, h, { fit: "cover" });
  if (!placed) {
    d.rect(x + 10, y + 24, w - 20, h, { fill: "#f4f6fa" });
    d.text("Photo could not be rendered", x + 10, y + 24 + h / 2, { size: 8.5, color: MUTED, align: "center", width: w - 20 });
  }
  d.rect(x + 10, y + 24, w - 20, h, { stroke: HAIR, lineWidth: 0.6 });
  if (caption) d.text(caption, x + 12, y + h + 30, { size: 6.8, color: MUTED });
  return boxH;
}

/** The brand rule across the very top of every page. */
function topRule(d, accent = ACCENT) {
  d.rect(0, 0, d.pageW, 3.5, { fill: accent });
}

/**
 * Draw the letterhead and return the y to carry on from.
 *
 * @param title      "TAX INVOICE" / "DUTY SLIP" / "TRIP CONFIRMATION"
 * @param rightRows  small lines under the title: document number, date
 * @param rule       hairline under the block
 */
function draw(d, { tenant = {}, title, subtitle, rightRows = [], rule = true }) {
  const P = palette(tenant);
  const M = d.margin, W = d.width;
  topRule(d, P.ACCENT);
  const y = M;

  const mark = logo(tenant);
  const placed = mark ? d.image(mark, M, y, 104, 42) : null;
  const x = M + (placed ? 118 : 0);

  // The registered name and the document title share this line. "PULPIT MOBILITY
  // PVT LTD" ran straight into "TRIP CONFIRMATION" when both were drawn as if
  // they owned the width, so the TITLE gives way: it steps down a point at a
  // time until the name fits beside it on one line. A registered name broken
  // across two lines is the thing a letterhead can least afford.
  const name = tenant.legal_name || tenant.name || "Zenia Fleets";
  const nameNeeds = d.textWidth(name, 12.5, true);
  let titleSize = 21;
  while (title && titleSize > 13
    && d.textWidth(title, titleSize, true) + nameNeeds + (x - M) + 26 > W) titleSize -= 0.5;
  const titleW = title ? d.textWidth(title, titleSize, true) : 0;
  const nameW = Math.max(140, W - (x - M) - titleW - 26);
  let ly = d.para(name, x, y + 1, nameW, { size: 12.5, bold: true, color: INK, leading: 1.2 }) + 3;
  [
    tenant.address_line1,
    tenant.address_line2,
    [tenant.city, tenant.state, tenant.pincode].filter(Boolean).join(" "),
    tenant.gstin ? `GSTIN ${tenant.gstin}` : null,
    tenant.billing_phone ? `Phone ${tenant.billing_phone}` : null,
  ].filter(Boolean).forEach((line) => { d.text(line, x, ly, { size: 7.4, color: MUTED }); ly += 9.6; });

  if (title) d.text(title, M, y - 1 + (21 - titleSize) * 0.5, { size: titleSize, bold: true, color: INK, align: "right", width: W });
  let ry = y + 26;
  if (subtitle) { d.text(subtitle, M, ry, { size: 7.4, color: MUTED, align: "right", width: W }); ry += 12; }
  rightRows.filter(Boolean).forEach((line) => {
    d.text(line, M, ry, { size: 8.4, color: BODY, align: "right", width: W });
    ry += 11.5;
  });

  let bottom = Math.max(ly, ry, y + 46) + 8;
  if (rule) { d.line(M, bottom, d.pageW - M, bottom, { color: HAIR }); bottom += 16; }
  return bottom;
}

/** Footer: a hairline, a note, and which page this is. */
function footer(d, note, { tenant } = {}) {
  const y = d.pageH - 44;
  d.line(d.margin, y, d.pageW - d.margin, y, { color: HAIR });
  if (note) d.text(note, d.margin, y + 9, { size: 7.2, color: MUTED });
  d.text(`Page ${d.pageNo}`, d.margin, y + 9, { size: 7.2, color: MUTED, align: "right", width: d.width });
  if (tenant?.name) {
    d.text(tenant.name, d.margin, y + 9, { size: 7.2, color: MUTED, align: "center", width: d.width });
  }
}

module.exports = {
  logo, withLogo, draw, footer, palette,
  chip, chipRight, sectionHead, card, field, fieldGrid, totalBar, topRule,
  photoTile, PHOTO_BOX,
  INK, BODY, MUTED, HAIR, WASH, ACCENT, ACCENT_WASH,
};
