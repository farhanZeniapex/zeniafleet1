// Tiny HTTP helper for the regression scripts. Target and token come from the
// environment: QA_BASE (default http://localhost:5055), QA_TOKEN_FILE.
const fs = require("fs");
const T = fs.readFileSync(process.env.QA_TOKEN_FILE || "/tmp/zf-qa-token.txt", "utf8").trim();
const BASE = process.env.QA_BASE || "http://localhost:5055";
async function call(method, path, body, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.auth === false ? {} : { Authorization: "Bearer " + (opts.token || T) }), ...(opts.headers || {}) };
  const r = await fetch(BASE + (path.startsWith("/") ? path : "/admin/v1/" + path), { method, headers, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (_) {}
  return { s: r.status, j };
}
const results = [];
function rec(id, expected, r, pass, note = "") {
  const msg = r && r.j ? (r.j.code ? r.j.code + ": " : "") + (r.j.message || "") : "";
  results.push({ id, expected, actual: `${r ? r.s : "-"} ${msg}`.trim().slice(0, 140), result: pass ? "PASS" : "FAIL", note });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} | exp ${expected} | got ${r ? r.s : "-"} ${msg.slice(0, 120)} ${note}`);
}
module.exports = { call, rec, results };
