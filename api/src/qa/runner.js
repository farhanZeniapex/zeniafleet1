"use strict";
/**
 * The QA harness.
 *
 * Every check is a numbered CASE with a stated expectation, so a run produces a
 * document somebody can sign rather than a wall of console output. Cases carry
 * their evidence, the actual value that decided the verdict, because "PASS"
 * with nothing behind it is not a test result, it is a claim.
 *
 * Verdicts:
 *   PASS  the expectation held, and the evidence shows why
 *   FAIL  the expectation did not hold: a real defect
 *   WARN  it works, but something about the data or setup is not right
 *   SKIP  could not be run here (no credential, no live host)
 *
 * A SKIP is never quietly folded into a pass. If the suite could not check
 * something, the report says so on its own line.
 */
const fs = require("fs");
const path = require("path");

const results = [];
let current = null;

const C = {
  pass: "\x1b[32m", fail: "\x1b[31m", warn: "\x1b[33m", skip: "\x1b[90m",
  dim: "\x1b[90m", bold: "\x1b[1m", off: "\x1b[0m",
};

/** Declare a case and run it. `fn` returns evidence, or throws to fail. */
async function testCase({ id, area, title, expected, steps = [] }, fn) {
  current = { id, area, title, expected, steps, verdict: "PASS", actual: "", evidence: null, ms: 0 };
  const t0 = Date.now();
  try {
    const out = await fn(current);
    if (current.verdict === "PASS") {
      current.actual = current.actual || (typeof out === "string" ? out : "as expected");
      if (out && typeof out === "object") current.evidence = out;
    }
  } catch (err) {
    current.verdict = "FAIL";
    current.actual = err.message;
    if (err.evidence) current.evidence = err.evidence;
  }
  current.ms = Date.now() - t0;
  results.push(current);
  const tone = { PASS: C.pass, FAIL: C.fail, WARN: C.warn, SKIP: C.skip }[current.verdict];
  console.log(`  ${tone}${current.verdict.padEnd(4)}${C.off} ${C.dim}${id}${C.off} ${title}`);
  if (current.verdict !== "PASS") console.log(`       ${C.dim}→ ${current.actual}${C.off}`);
  const c = current;
  current = null;
  return c;
}

/** Mark the running case as a warning or a skip without failing the run. */
const warn = (c, why) => { c.verdict = "WARN"; c.actual = why; };
const skip = (c, why) => { c.verdict = "SKIP"; c.actual = why; };

/** Assertions that carry their evidence into the report. */
function expect(cond, message, evidence) {
  if (!cond) {
    const e = new Error(message);
    e.evidence = evidence;
    throw e;
  }
}
const eq = (got, want, what) =>
  expect(String(got) === String(want), `${what}: expected ${want}, got ${got}`, { got, want });

function section(name) {
  console.log(`\n${C.bold}${name}${C.off}`);
}

function summary() {
  const by = (v) => results.filter((r) => r.verdict === v).length;
  const areas = [...new Set(results.map((r) => r.area))];
  return {
    total: results.length,
    pass: by("PASS"), fail: by("FAIL"), warn: by("WARN"), skip: by("SKIP"),
    areas: areas.map((a) => ({
      area: a,
      total: results.filter((r) => r.area === a).length,
      fail: results.filter((r) => r.area === a && r.verdict === "FAIL").length,
      warn: results.filter((r) => r.area === a && r.verdict === "WARN").length,
      skip: results.filter((r) => r.area === a && r.verdict === "SKIP").length,
    })),
  };
}

/**
 * Written to disk in two shapes: JSON for anything that wants to process it
 * (a PDF generator, a dashboard), and Markdown for a human to read today.
 */
function report(meta = {}) {
  const s = summary();
  const stamp = meta.runAt || new Date().toISOString();
  const dir = path.join(__dirname, "..", "..", "qa-reports");
  fs.mkdirSync(dir, { recursive: true });
  const slug = stamp.slice(0, 19).replace(/[:T]/g, "-");

  fs.writeFileSync(
    path.join(dir, `qa-${slug}.json`),
    JSON.stringify({ meta: { ...meta, runAt: stamp }, summary: s, cases: results }, null, 2)
  );

  const md = [];
  md.push(`# Zenia Fleets: QA run`, "");
  md.push(`**Run at** ${stamp}  `);
  md.push(`**Target** ${meta.target || "local"}  `);
  md.push(`**Build** ${meta.build || "working tree"}`, "");
  md.push(`## Result`, "");
  md.push(`| Total | Pass | Fail | Warn | Skip |`, `|---|---|---|---|---|`);
  md.push(`| ${s.total} | ${s.pass} | ${s.fail} | ${s.warn} | ${s.skip} |`, "");
  md.push(`## By area`, "");
  md.push(`| Area | Cases | Fail | Warn | Skip |`, `|---|---|---|---|---|`);
  for (const a of s.areas) md.push(`| ${a.area} | ${a.total} | ${a.fail} | ${a.warn} | ${a.skip} |`);
  md.push("", `## Cases`, "");
  let area = null;
  for (const r of results) {
    if (r.area !== area) { area = r.area; md.push(`### ${area}`, ""); }
    md.push(`#### ${r.id}: ${r.title}`, "");
    md.push(`- **Verdict:** ${r.verdict}`);
    md.push(`- **Expected:** ${r.expected}`);
    md.push(`- **Actual:** ${r.actual || "as expected"}`);
    if (r.steps.length) md.push(`- **Steps:** ${r.steps.map((x, i) => `${i + 1}. ${x}`).join(" ")}`);
    if (r.evidence) md.push("", "```json", JSON.stringify(r.evidence, null, 2).slice(0, 1500), "```");
    md.push("");
  }
  const mdPath = path.join(dir, `qa-${slug}.md`);
  fs.writeFileSync(mdPath, md.join("\n"));

  console.log(
    `\n${C.bold}${s.total} cases${C.off}  ` +
    `${C.pass}${s.pass} pass${C.off}  ${s.fail ? C.fail : C.dim}${s.fail} fail${C.off}  ` +
    `${s.warn ? C.warn : C.dim}${s.warn} warn${C.off}  ${C.dim}${s.skip} skip${C.off}`
  );
  console.log(`${C.dim}report: ${mdPath}${C.off}`);
  return s;
}

module.exports = { testCase, expect, eq, warn, skip, section, report, summary, results };
