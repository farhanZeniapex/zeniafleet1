"use strict";
/**
 * One mobile-number rule for the whole platform.
 *
 * Dispatch calls and WhatsApps whatever is stored, so the number has to be a
 * real ten-digit Indian mobile no matter which screen typed it: the masters
 * had grown "88495 3491", "+91 98980 12345" and "919898989898" for the same
 * person, and a lookup by phone found none of them.
 *
 * Normalising strips +91 / leading 0 and every separator; anything that isn't
 * left as a valid mobile is REFUSED rather than quietly corrected, because a
 * wrong number is worse than a blocked save.
 */

function normalisePhone(raw) {
  if (raw == null || raw === "") return { ok: true, value: raw === "" ? "" : null };
  let d = String(raw).replace(/\D+/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length !== 10) return { ok: false, message: `Mobile number must be 10 digits, got ${d.length || 0}` };
  if (!/^[6-9]/.test(d)) return { ok: false, message: "An Indian mobile number starts with 6, 7, 8 or 9" };
  return { ok: true, value: d };
}

/**
 * Tidy a number we do NOT control, without judging it.
 *
 * The rule above is right for everyone we ring: drivers, vendors, our own
 * staff: because dispatch has to be able to call them. It is wrong for the two
 * contacts that belong to the client: a visiting director may be on a foreign
 * mobile, and a corporate travel desk is usually a board line with an
 * extension. Refusing those numbers does not make the data cleaner; it makes
 * the desk type a fake one to get past the form, and a fake number is worse
 * than an unusual one.
 *
 * So: strip the junk, keep what was typed, store nothing invented.
 */
function tidyPhone(raw) {
  if (raw == null || raw === "") return raw === "" ? "" : null;
  // digits, the usual separators, and extension notation (x / ext / #): a
  // travel desk is "079-26851234 x204" and the extension is the useful part
  const s = String(raw).replace(/[^\d+\-() #,xXeEtT]/g, "").replace(/\s+/g, " ").trim();
  return s.slice(0, 24) || null;
}

/** Tidy the named fields in-place. Never fails: see tidyPhone. */
function applyLoosePhones(body, ...fields) {
  if (!body) return null;
  for (const f of fields) {
    if (body[f] === undefined) continue;
    body[f] = tidyPhone(body[f]);
  }
  return null;
}

/** Normalise the named fields in-place on `body`; returns an error message or null. */
function applyPhones(body, ...fields) {
  if (!body) return null;
  for (const f of fields) {
    if (body[f] === undefined) continue;
    const r = normalisePhone(body[f]);
    if (!r.ok) return r.message;
    body[f] = r.value;
  }
  return null;
}

module.exports = { normalisePhone, applyPhones, tidyPhone, applyLoosePhones };
