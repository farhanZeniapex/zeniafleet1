"use strict";
/**
 * A REAL PDF, WRITTEN BY HAND.
 *
 * The dispatch panel used to announce "Pulpit-CB-2041-trip-confirmation.pdf ·
 * generated" next to a filename that opened nothing. A client asking for the
 * confirmation, or a duty slip with the guest's signature on it, needs a file
 * that opens in every mail client and prints the same everywhere: that is a
 * PDF, not a screenshot of a web page.
 *
 * No dependency is added for it. The format only needs to be understood, not
 * be complete: this writes the subset we actually use, Helvetica text, rules
 * and boxes, and images (the odometer photos are JPEG from the driver's phone,
 * the signatures are PNG from a canvas). Same reasoning as the hand-rolled S3
 * signer in this codebase: one page of format knowledge beats a supply chain.
 *
 * Coordinates are TOP-LEFT origin in points, because every layout in this file
 * is read top-down. The flip to PDF's bottom-left space happens at the edge.
 */
const zlib = require("zlib");

const SIZES = { A4: [595.28, 841.89], LETTER: [612, 792] };

/* ------------------------------------------------------------------ text ---- */
/**
 * PDF's base fonts speak WinAnsi. The rupee sign is not in it: printing a
 * mangled glyph on an invoice is worse than printing "Rs.", which is what the
 * paper bills in this office say anyway.
 */
function winAnsi(s) {
  return String(s ?? "")
    .replace(/[₹]/g, "Rs.")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[·•]/g, "-")
    // an arrow is not in the base font: it used to be silently deleted by the
    // catch-all below, which is how a route card printed "A    B" with nothing
    // between the two addresses
    .replace(/[→⇒➜]/g, "»")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/✓/g, "Y")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "");
}
const esc = (s) => winAnsi(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

// Helvetica advance widths (1000-unit em): enough for wrapping and centring.
const W_REG = { " ": 278, "!": 278, '"': 355, "#": 556, $: 556, "%": 889, "&": 667, "'": 191, "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278, ":": 278, ";": 278, "<": 584, "=": 584, ">": 584, "?": 556, "@": 1015, "[": 278, "\\": 278, "]": 278, "^": 469, _: 556, "`": 333, "{": 334, "|": 260, "}": 334, "~": 584 };
const digitW = 556;
const upperW = { A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611 };
const lowerW = { a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500 };

function charWidth(ch, bold) {
  let w = upperW[ch] ?? lowerW[ch] ?? (ch >= "0" && ch <= "9" ? digitW : W_REG[ch]);
  if (w == null) w = 556;
  return bold ? Math.min(1000, w + 28) : w;
}
/** Width of a string in points at a given size. */
function textWidth(s, size, bold) {
  const t = winAnsi(s);
  let sum = 0;
  for (const ch of t) sum += charWidth(ch, bold);
  return (sum * size) / 1000;
}
/** Greedy wrap to a pixel width: used by notes and address lines. */
function wrapText(s, size, bold, maxWidth) {
  const words = winAnsi(s).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (textWidth(next, size, bold) <= maxWidth) { line = next; continue; }
    if (line) lines.push(line);
    line = w;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

/* ----------------------------------------------------------------- images --- */
/** JPEG: read the frame header for size and component count. */
function readJpeg(buf) {
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    // SOF0..SOF15, excluding the non-frame markers DHT/JPG/DAC
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return {
        kind: "jpeg", width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5),
        components: buf[i + 9], bits: buf[i + 4], data: buf,
      };
    }
    i += 2 + len;
  }
  return null;
}

/**
 * PNG: inflate, undo the per-scanline filters, drop the alpha onto white.
 *
 * A canvas signature is dark strokes on a transparent background. Handing the
 * raw RGB to the PDF without compositing would paint the transparent pixels
 * black: a signature box filled in solid ink.
 */
function readPng(buf) {
  let i = 8, w = 0, h = 0, bits = 0, ctype = 0;
  const idat = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString("ascii", i + 4, i + 8);
    const body = buf.slice(i + 8, i + 8 + len);
    if (type === "IHDR") { w = body.readUInt32BE(0); h = body.readUInt32BE(4); bits = body[8]; ctype = body[9]; }
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    i += 12 + len;
  }
  if (!w || !h || bits !== 8 || ![0, 2, 6, 4].includes(ctype)) return null;

  const srcCh = ctype === 2 ? 3 : ctype === 6 ? 4 : ctype === 4 ? 2 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * srcCh;
  const out = Buffer.alloc(w * h * 3);
  let prev = Buffer.alloc(stride);
  let p = 0;

  for (let y = 0; y < h; y++) {
    const filter = raw[p++];
    const row = Buffer.from(raw.slice(p, p + stride));
    p += stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= srcCh ? row[x - srcCh] : 0;
      const b = prev[x];
      const c = x >= srcCh ? prev[x - srcCh] : 0;
      let v = row[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[x] = v & 0xff;
    }
    for (let x = 0; x < w; x++) {
      const s = x * srcCh, d = (y * w + x) * 3;
      let r, g, bl, alpha = 255;
      if (srcCh >= 3) { r = row[s]; g = row[s + 1]; bl = row[s + 2]; if (srcCh === 4) alpha = row[s + 3]; }
      else { r = g = bl = row[s]; if (srcCh === 2) alpha = row[s + 1]; }
      // composite onto white: the page behind is white
      out[d] = Math.round(r * (alpha / 255) + 255 * (1 - alpha / 255));
      out[d + 1] = Math.round(g * (alpha / 255) + 255 * (1 - alpha / 255));
      out[d + 2] = Math.round(bl * (alpha / 255) + 255 * (1 - alpha / 255));
    }
    prev = row;
  }
  return { kind: "raw", width: w, height: h, components: 3, bits: 8, data: zlib.deflateSync(out) };
}

/** Accepts a Buffer or a `data:image/...;base64,` URL, as stored by the slip. */
function decodeImage(src) {
  try {
    let buf = src;
    if (typeof src === "string") {
      const m = /^data:([^;]+);base64,(.*)$/s.exec(src.trim());
      if (!m) return null;
      buf = Buffer.from(m[2], "base64");
    }
    if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
    if (buf[0] === 0xff && buf[1] === 0xd8) return readJpeg(buf);
    if (buf.slice(0, 8).toString("hex") === "89504e470d0a1a0a") return readPng(buf);
    return null;
  } catch { return null; }
}

/* -------------------------------------------------------------- document ---- */
function create({ size = "A4", margin = 40 } = {}) {
  const [pageW, pageH] = SIZES[size] || SIZES.A4;
  const pages = [];
  const images = [];        // {ref placeholder index, meta}
  let cur = null;

  const num = (n) => Math.round(n * 100) / 100;

  const doc = {
    pageW, pageH, margin,
    get width() { return pageW - margin * 2; },

    addPage() {
      cur = { ops: [], xobjects: new Map() };
      pages.push(cur);
      return doc;
    },

    /** Fill colour helper: accepts "#rrggbb". */
    _col(hex) {
      const h = String(hex || "#000").replace("#", "");
      const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
      return `${num(r)} ${num(g)} ${num(b)}`;
    },

    text(str, x, y, { size: fs = 10, bold = false, color = "#111827", align = "left", width } = {}) {
      const s = esc(str);
      let tx = x;
      if (align !== "left" && width) {
        const w = textWidth(str, fs, bold);
        tx = align === "center" ? x + (width - w) / 2 : x + width - w;
      }
      cur.ops.push(`BT /${bold ? "F2" : "F1"} ${fs} Tf ${doc._col(color)} rg ${num(tx)} ${num(pageH - y - fs)} Td (${s}) Tj ET`);
      return doc;
    },

    /** Wrapped paragraph; returns the y after the last line. */
    para(str, x, y, w, { size: fs = 9, bold = false, color = "#374151", leading = 1.35 } = {}) {
      const lines = wrapText(str, fs, bold, w);
      lines.forEach((ln, i) => doc.text(ln, x, y + i * fs * leading, { size: fs, bold, color }));
      return y + lines.length * fs * leading;
    },

    rect(x, y, w, h, { fill, stroke, lineWidth = 0.7, radius = 0 } = {}) {
      const ops = [];
      if (fill) ops.push(`${doc._col(fill)} rg`);
      if (stroke) ops.push(`${doc._col(stroke)} RG ${lineWidth} w`);
      const yy = pageH - y - h;
      if (radius > 0) {
        // four corner arcs as béziers: rounded boxes read as UI, not as a form
        const r = Math.min(radius, w / 2, h / 2), k = r * 0.5523;
        ops.push(`${num(x + r)} ${num(yy)} m`);
        ops.push(`${num(x + w - r)} ${num(yy)} l ${num(x + w - r + k)} ${num(yy)} ${num(x + w)} ${num(yy + r - k)} ${num(x + w)} ${num(yy + r)} c`);
        ops.push(`${num(x + w)} ${num(yy + h - r)} l ${num(x + w)} ${num(yy + h - r + k)} ${num(x + w - r + k)} ${num(yy + h)} ${num(x + w - r)} ${num(yy + h)} c`);
        ops.push(`${num(x + r)} ${num(yy + h)} l ${num(x + r - k)} ${num(yy + h)} ${num(x)} ${num(yy + h - r + k)} ${num(x)} ${num(yy + h - r)} c`);
        ops.push(`${num(x)} ${num(yy + r)} l ${num(x)} ${num(yy + r - k)} ${num(x + r - k)} ${num(yy)} ${num(x + r)} ${num(yy)} c`);
        ops.push("h");
      } else {
        ops.push(`${num(x)} ${num(yy)} ${num(w)} ${num(h)} re`);
      }
      ops.push(fill && stroke ? "B" : fill ? "f" : "S");
      cur.ops.push(ops.join(" "));
      return doc;
    },

    line(x1, y1, x2, y2, { color = "#e5e7eb", width = 0.7 } = {}) {
      cur.ops.push(`${doc._col(color)} RG ${width} w ${num(x1)} ${num(pageH - y1)} m ${num(x2)} ${num(pageH - y2)} l S`);
      return doc;
    },

    /**
     * Place an image, fitted inside w×h keeping its aspect. Returns the box it
     * actually used, or null when the source could not be decoded: a caller
     * that gets null prints "photo unavailable" instead of a blank rectangle.
     */
    image(src, x, y, w, h, { fit = "contain" } = {}) {
      const img = decodeImage(src);
      if (!img) return null;
      const idx = images.push(img) - 1;
      const name = `Im${idx}`;
      cur.xobjects.set(name, idx);

      // "contain" fits the whole photo inside the box and leaves margins where
      // the aspect differs. "cover" fills the box and clips the overflow, so a
      // row of odometer photographs is a row of identical rectangles however
      // each driver held the phone: the frame is the same, the evidence is
      // whatever was inside it.
      const scale = fit === "cover"
        ? Math.max(w / img.width, h / img.height)
        : Math.min(w / img.width, h / img.height);
      const dw = img.width * scale, dh = img.height * scale;
      const dx = x + (w - dw) / 2, dy = y + (h - dh) / 2;
      const draw = `${num(dw)} 0 0 ${num(dh)} ${num(dx)} ${num(pageH - dy - dh)} cm /${name} Do`;
      cur.ops.push(fit === "cover"
        // clip to the box first, so the overflow never paints outside it
        ? `q ${num(x)} ${num(pageH - y - h)} ${num(w)} ${num(h)} re W n ${draw} Q`
        : `q ${draw} Q`);
      return fit === "cover" ? { x, y, w, h } : { x: dx, y: dy, w: dw, h: dh };
    },

    textWidth,

    /** Which page is being drawn, 1-based: so a footer can say "Page 2". */
    get pageNo() { return pages.length; },

    /** Serialise. Objects are numbered as they are pushed; xref is computed. */
    end() {
      const objects = [];   // 1-indexed content strings/buffers
      const put = (body) => objects.push(body);

      const catalogRef = 1, pagesRef = 2, fontRegRef = 3, fontBoldRef = 4;
      put(`<< /Type /Catalog /Pages ${pagesRef} 0 R >>`);
      put("");   // pages, filled once kids are known
      put("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
      put("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

      // image xobjects first so pages can reference them
      const imageRefs = images.map((img) => {
        const filter = img.kind === "jpeg" ? "/DCTDecode" : "/FlateDecode";
        const cs = img.components === 1 ? "/DeviceGray" : img.components === 4 ? "/DeviceCMYK" : "/DeviceRGB";
        const dict = `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace ${cs} /BitsPerComponent ${img.bits || 8} /Filter ${filter} /Length ${img.data.length} >>`;
        return put({ dict, stream: img.data });
      });

      const kids = [];
      for (const p of pages) {
        const content = Buffer.from(p.ops.join("\n"), "latin1");
        const contentRef = put({ dict: `<< /Length ${content.length} >>`, stream: content });
        const xo = [...p.xobjects.entries()].map(([name, idx]) => `/${name} ${imageRefs[idx]} 0 R`).join(" ");
        const pageRef = put(
          `<< /Type /Page /Parent ${pagesRef} 0 R /MediaBox [0 0 ${num(pageW)} ${num(pageH)}] ` +
          `/Resources << /Font << /F1 ${fontRegRef} 0 R /F2 ${fontBoldRef} 0 R >>${xo ? ` /XObject << ${xo} >>` : ""} >> ` +
          `/Contents ${contentRef} 0 R >>`
        );
        kids.push(`${pageRef} 0 R`);
      }
      objects[pagesRef - 1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;

      const chunks = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")];
      let offset = chunks[0].length;
      const xref = [];
      objects.forEach((body, i) => {
        xref.push(offset);
        const head = Buffer.from(`${i + 1} 0 obj\n`, "latin1");
        let mid;
        if (typeof body === "string") mid = Buffer.from(`${body}\n`, "latin1");
        else mid = Buffer.concat([Buffer.from(`${body.dict}\nstream\n`, "latin1"), body.stream, Buffer.from("\nendstream\n", "latin1")]);
        const tail = Buffer.from("endobj\n", "latin1");
        const obj = Buffer.concat([head, mid, tail]);
        chunks.push(obj);
        offset += obj.length;
      });
      const startxref = offset;
      let table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
      for (const off of xref) table += `${String(off).padStart(10, "0")} 00000 n \n`;
      table += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogRef} 0 R >>\nstartxref\n${startxref}\n%%EOF\n`;
      chunks.push(Buffer.from(table, "latin1"));
      return Buffer.concat(chunks);
    },
  };

  doc.addPage();
  return doc;
}

module.exports = { create, textWidth, wrapText, decodeImage };
