"use strict";
/**
 * Template rendering and, more importantly, template VALIDATION.
 *
 * Merge fields are named here because a human edits them. Meta wants them
 * positional, so `variable_map` carries the ordered list and `positional()`
 * converts at send time. Names in the editor, numbers on the wire.
 *
 * The one check that stops a template library rotting: a template may not
 * reference a variable its event does not publish. Someone typing {{drivr_name}}
 * finds out on save, not six weeks later when a customer gets a message with a
 * hole in it.
 */
const catalogue = require("./catalogue");

const VAR_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

/** Every {{name}} used in a string, in order of first appearance. */
function extractVars(text) {
  const out = [];
  const src = String(text || "");
  let m;
  VAR_RE.lastIndex = 0;
  while ((m = VAR_RE.exec(src))) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/**
 * Refuse a template that references an unpublished variable.
 * @returns {{ok:boolean, unknown:string[], used:string[], allowed:string[]}}
 */
function validate(eventKey, { body, subject } = {}) {
  const allowed = catalogue.variablesFor(eventKey);
  const used = [...new Set([...extractVars(subject), ...extractVars(body)])];
  const unknown = used.filter((v) => !allowed.includes(v));
  return { ok: unknown.length === 0, unknown, used, allowed };
}

const fmt = (v) => {
  if (v == null || v === "") return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
};

/**
 * Fill a template.
 *
 * A variable with no value renders as an empty string and is reported in
 * `missing`: the outbox keeps that list, so a message that went out looking
 * thin can be explained rather than guessed at. Rendering "undefined" into a
 * customer's WhatsApp is the failure mode this avoids.
 */
function render(text, vars = {}) {
  const missing = [];
  const out = String(text || "").replace(VAR_RE, (_all, name) => {
    const v = vars[name];
    if (v == null || v === "") { missing.push(name); return ""; }
    return fmt(v);
  });
  return { text: out.replace(/[ \t]+\n/g, "\n").trim(), missing };
}

/**
 * Named vars → the positional array a WhatsApp template body wants.
 * Falls back to the order the variables appear in the body, which is exactly
 * what Meta's {{1}},{{2}} numbering means anyway.
 */
function positional(template, vars = {}) {
  let order = [];
  try { order = JSON.parse(template.variable_map || "[]"); } catch { order = []; }
  if (!Array.isArray(order) || !order.length) order = extractVars(template.body);
  return order.map((name) => {
    // WhatsApp rejects a template parameter that is empty, or that contains a
    // newline, tab, or 4+ consecutive spaces: any of these fails the WHOLE send
    // with #131008 "Required parameter is missing". A blank optional field (e.g.
    // an outstation enquiry with no vehicle picked yet) is the common trigger.
    // Normalise every value to a safe, non-empty, single-line string.
    const clean = String(fmt(vars[name]) ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim();
    return clean || "-";
  });
}

module.exports = { render, validate, extractVars, positional, VAR_RE };
