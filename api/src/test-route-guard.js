"use strict";
/**
 * SEC-2 guard test. The admin guard refuses any route with no rule in
 * modules.js ROUTE_MAP (fail closed), so a new route without a rule would be
 * unreachable. This test reads every router mounted under /admin/v1 and fails
 * if any route resolves to no rule, or to a module key that does not exist.
 *
 * Run: node src/test-route-guard.js   (no database needed)
 */
const fs = require("fs");
const path = require("path");
const { moduleForPath, BY_KEY } = require("./modules");

// router file -> mount prefix under /admin/v1 (see routes/admin.js router.use lines)
const MOUNTS = [
  ["routes/admin.js", ""], ["routes/corporate.js", "/corporate"], ["routes/etms.js", "/etms"],
  ["routes/settings.js", "/settings"], ["routes/rental.js", "/rental"], ["routes/admin-riders.js", "/riders"],
  ["routes/core.js", "/core"], ["routes/finance.js", "/finance"], ["routes/settlement.js", "/finance"],
  ["routes/money.js", "/finance"], ["routes/gov.js", "/gov"], ["routes/docs.js", "/docs"],
  ["routes/zoho.js", "/zoho"], ["routes/notify.js", "/notify"], ["routes/platform.js", "/platform"],
  ["routes/platform-control.js", "/platform"],
  ["routes/platform-infra.js", "/platform/infra"],
  ["routes/invoices.js", "/invoices"], ["routes/dispatch.js", "/dispatch"],
];
// public routes registered before sign-in; the guard never sees them
const PUBLIC = new Set(["POST /auth/login", "POST /auth/platform_login"]);

const valid = (rule) => {
  if (rule === "@open" || rule === "@admin") return true;
  const keys = rule.startsWith("@any:") ? rule.slice(5).split(",") : [rule];
  return keys.every((k) => BY_KEY[k]);
};

let checked = 0;
const problems = [];
for (const [file, prefix] of MOUNTS) {
  const full = path.join(__dirname, file);
  if (!fs.existsSync(full)) continue;
  const src = fs.readFileSync(full, "utf8");
  const re = /router\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)["'`]/g;
  let m;
  while ((m = re.exec(src))) {
    const verb = m[1].toUpperCase();
    const p = prefix + (m[2] === "/" ? "" : m[2]);
    if (PUBLIC.has(`${verb} ${p}`)) continue;
    // fill route params with a plausible value; ":key" style params on module
    // pages get a real module key so the URL-carried key resolves
    const probe = p.replace(/\/modules\/:key/, "/modules/core_acc").replace(/:[a-zA-Z_]+/g, "1") || "/";
    const rule = moduleForPath(probe, verb);
    checked++;
    const line = src.slice(0, m.index).split("\n").length;
    if (!rule) problems.push(`UNMAPPED  ${verb} ${p}  (${path.basename(file)}:${line})`);
    else if (!valid(rule)) problems.push(`BAD RULE  ${verb} ${p} -> ${rule}  (${path.basename(file)}:${line})`);
  }
}
// crud() sub-routers mounted in routes/admin.js
for (const p of ["/drivers", "/vehicle-vendors"]) for (const verb of ["GET", "POST", "PATCH", "DELETE"]) {
  checked++;
  const rule = moduleForPath(p, verb);
  if (!rule || !valid(rule)) problems.push(`UNMAPPED  ${verb} ${p}  (crud)`);
}

if (problems.length) {
  console.log(problems.join("\n"));
  console.log(`\n[test-route-guard] ${problems.length} problem(s) in ${checked} routes`);
  process.exit(1);
}
console.log(`[test-route-guard] ok: all ${checked} admin routes resolve to a valid permission rule`);
