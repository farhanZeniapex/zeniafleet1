"use strict";
/**
 * QA-2026-11: WHICH EVENTS ACTUALLY HAVE A SENDER.
 *
 * The catalogue's `live` flag says whether the emitting MODULE exists. It does
 * not say whether any line of code emits the event, and 71 catalogued events
 * had no producer at all: an operator could switch them on and nothing would
 * ever fire.
 *
 * So the answer is computed from the code, once per process, by reading
 * api/src for the four ways an event is announced:
 *
 *   notify.emit(ctx, "key", ...)         the engine
 *   fire(tenantId, "key", ...)           rental-ops / etms-ops wrappers
 *   journey("key", booking, ...)         rider-notify
 *   email(req, "key", ...)               rider route helpers
 *
 * A call whose key is a variable (the scheduler's abandoned-quote `step`) is
 * resolved from that variable's assignment in the same file. Files that only
 * LIST keys (this folder's catalogue and templates, tenant-onboard's sweep
 * list, tests, migrations, seeds, repair scripts) are not producers and are
 * skipped, so a key that is only mentioned is not counted as sent.
 *
 * Accuracy check: GET /admin/v1/notify/catalogue returns `emitted_in` for each
 * event, so a reviewer can open the file that sends it.
 */
const fs = require("fs");
const path = require("path");

const SRC = path.resolve(__dirname, "..", "..");     // api/src
const SKIP_DIRS = new Set(["node_modules", "qa", "repair", "data", "_test-evidence"]);
const SKIP_FILES = [
  /^test-/, /^migrate-/, /^seed/, /^_test/, /^fix-/, /^import-/, /^verify-/, /^repair-/,
];
const SKIP_PATHS = new Set([
  path.join("services", "notify", "catalogue.js"),
  path.join("services", "notify", "templates-default.js"),
  path.join("services", "notify", "premium-bridge.js"),
  path.join("services", "notify", "producers.js"),
  path.join("services", "tenant-onboard.js"),
  path.join("routes", "notify.js"),
  "modules.js",
  "registry.js",
]);

const KEY_RE = /["'`]((?:fleet|corp|gov|etms|rental|core|rider|auth)\.[a-z0-9_]+)["'`]/g;
const CALL_RE = /\b(?:emit|fire|journey|email)\s*\(/g;

function walk(dir, rel = "", out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const r = rel ? path.join(rel, e.name) : e.name;
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name) || e.name.startsWith(".")) continue;
      walk(path.join(dir, e.name), r, out);
    } else if (e.isFile() && e.name.endsWith(".js")) {
      if (SKIP_PATHS.has(r)) continue;
      if (!rel && SKIP_FILES.some((re) => re.test(e.name))) continue;
      out.push(r);
    }
  }
  return out;
}

/** Strip // and block comments so a key in a comment is not a producer. */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

/**
 * The first two top-level arguments of a call (the key is always one of them),
 * with nested (), {} and [] kept whole. An object literal argument (a ctx like
 * { tenantId }) is dropped, so a payload never counts as a key.
 */
function firstArgs(src, from) {
  const args = [];
  let depth = 0, start = from, quote = null;
  for (let i = from; i < src.length && i < from + 600; i++) {
    const c = src[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") {
      if (depth === 0) { args.push(src.slice(start, i)); break; }
      depth--;
    } else if (c === "," && depth === 0) {
      args.push(src.slice(start, i)); start = i + 1;
      if (args.length >= 2) break;
    }
  }
  return args.slice(0, 2).map((a) => a.trim()).filter((a) => a && !a.startsWith("{"));
}

let cached = null;

/** → Map<eventKey, string[] files> */
function scan({ fresh = false } = {}) {
  if (cached && !fresh) return cached;
  const found = new Map();
  const add = (key, file) => {
    if (!found.has(key)) found.set(key, new Set());
    found.get(key).add(file.split(path.sep).join("/"));
  };
  for (const rel of walk(SRC)) {
    let src;
    try { src = stripComments(fs.readFileSync(path.join(SRC, rel), "utf8")); } catch { continue; }
    if (!/\b(?:emit|fire|journey|email)\s*\(/.test(src)) continue;
    CALL_RE.lastIndex = 0;
    let m;
    while ((m = CALL_RE.exec(src))) {
      const args = firstArgs(src, m.index + m[0].length);
      let k, any = false;
      for (const a of args) {
        KEY_RE.lastIndex = 0;
        while ((k = KEY_RE.exec(a))) { add(k[1], rel); any = true; }
      }
      if (any) continue;
      // emit(t, step, ...): resolve the identifier from its assignment.
      const ident = args.find((s) => /^[A-Za-z_$][\w$]*$/.test(s) && !/^(req|t|tenantId|ctx|tid|rider|booking|eventKey|key)$/.test(s));
      if (!ident) continue;
      const asg = new RegExp(`\\b(?:const|let|var)\\s+${ident}\\s*=([^;]+);`).exec(src);
      if (!asg) continue;
      KEY_RE.lastIndex = 0;
      while ((k = KEY_RE.exec(asg[1]))) add(k[1], rel);
    }
  }
  cached = new Map([...found.entries()].map(([k, v]) => [k, [...v].sort()]));
  return cached;
}

/** Is there code that emits this key? */
const isEmitted = (key) => scan().has(key);
const emittedIn = (key) => scan().get(key) || [];
const emittedKeys = () => [...scan().keys()].sort();

module.exports = { scan, isEmitted, emittedIn, emittedKeys };
