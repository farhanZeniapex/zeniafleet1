"use strict";
/**
 * A5 regression rows (T01-T14, T17-T22, T28) on the QA-TEST tenant.
 *   node a5-regress.js <base-url> <api-dir (repo or baseline)> <label>
 * HTTP tests hit <base-url>; engine tests run in-process from <api-dir>/src.
 * Local only: providers stay mock / dry_run except where noted, all numbers
 * are QA numbers, and nothing leaves the machine.
 */
const fs = require("fs");
const path = require("path");
const BASE = process.argv[2] + "/admin/v1";
const APIDIR = process.argv[3];
const LABEL = process.argv[4] || "run";
const DIR = __dirname;
const OWNER = fs.readFileSync(process.env.QA_OWNER_TOKEN_FILE || path.join(DIR, "owner-token.txt"), "utf8").trim();
const TID = 999989;
process.chdir(APIDIR);
require(path.join(APIDIR, "src/env"));
const { models, sequelize } = require(path.join(APIDIR, "src/db"));
const notify = require(path.join(APIDIR, "src/services/notify"));
const renderer = require(path.join(APIDIR, "src/services/notify/render"));

async function api(p, { method = "GET", body } = {}) {
  const r = await fetch(BASE + p, { method, headers: { authorization: `Bearer ${OWNER}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch { j = null; }
  return { code: r.status, ...(j || {}) };
}
const out = {};
const rec = (k, pass, v) => { out[k] = { pass, ...v }; console.log(`${k} ${pass ? "PASS" : "FAIL"} ${JSON.stringify(v).slice(0, 260)}`); };
const stamp = Date.now().toString().slice(-6);

(async () => {
  try {
    // T01 / T02: secret never returned; sealed at rest
    const SECRET = `QA-TEST-secret-${stamp}`;
    await api("/notify/providers/sms", { method: "PUT", body: { driver: "http_template", mode: "dry_run", config: { url: "http://127.0.0.1:9/x" }, secret: SECRET } });
    let r = await api("/notify/providers");
    const raw = JSON.stringify(r);
    const sms = (r.providers || []).find((p) => p.channel === "sms");
    rec("T01", !raw.includes(SECRET) && sms && sms.secret_set === true, { secret_in_response: raw.includes(SECRET), secret_set: sms && sms.secret_set, source: sms && sms.secret_source });
    const row = await models.notif_providers.findOne({ where: { tenant_id: TID, channel: "sms" } });
    rec("T02", String(row.secret_enc).startsWith("v1.") && !String(row.secret_enc).includes(SECRET), { prefix: String(row.secret_enc).slice(0, 3) });
    await api("/notify/providers/sms", { method: "PUT", body: { driver: "mock", mode: "dry_run", config: {}, clear_secret: true } });

    // T03: env-secret abuse
    const a = await api("/notify/providers/email", { method: "PUT", body: { secret_env: "JWT_SECRET" } });
    const b = await api("/notify/providers/email", { method: "PUT", body: { secret_env: "DB_PASS" } });
    rec("T03", a.code === 400 && b.code === 400, { jwt: [a.code, a.message], db: [b.code] });

    // T04: go-live guard
    r = await api("/notify/providers/whatsapp", { method: "PUT", body: { driver: "zeniachat", mode: "live" } });
    rec("T04", r.code === 400, { code: r.code, msg: r.message });

    // T05: tenant isolation (rows of tenant 1)
    const other = await models.notif_templates.findOne({ where: { tenant_id: 1 } });
    const otherRow = await models.notif_outbox.findOne({ where: { tenant_id: 1 }, order: [["id", "DESC"]] });
    const p1 = await api(`/notify/templates/${other.id}`, { method: "PATCH", body: { name: "QA-TEST hijack" } });
    const g1 = await api(`/notify/outbox/${otherRow.id}`);
    const c1 = await api(`/notify/outbox/${otherRow.id}/cancel`, { method: "POST" });
    const rel = await api(`/notify/outbox/${otherRow.id}/release`, { method: "POST" });
    const fresh = await models.notif_templates.findByPk(other.id);
    rec("T05", p1.code === 404 && g1.code === 404 && c1.code === 404 && [404].includes(rel.code) && fresh.name !== "QA-TEST hijack",
      { patch: p1.code, get: g1.code, cancel: c1.code, release: rel.code });

    // T06: tenant isolation in emit (a tenant-1 customer id)
    const foreign = await models.customers.findOne({ where: { tenant_id: 1 } });
    r = await notify.emit(TID, "core.customer_created", { entity: { type: "qa_test", id: 1 }, hints: { customer_id: foreign.id }, vars: { customer_name: "QA-TEST" } });
    const r6 = await models.notif_outbox.findAll({ where: { id: r.rows || [] } });
    rec("T06", r6.length > 0 && r6.filter((x) => x.recipient_role === "customer").every((x) => x.status === "skipped_no_contact"), { statuses: r6.map((x) => `${x.recipient_role}:${x.status}`) });

    // T07: unknown variable refused
    r = await api("/notify/templates", { method: "POST", body: { event_key: "fleet.driver_assigned", channel: "whatsapp", name: `QA-TEST bad ${stamp}`, body: "Hi {{drivr_name}} {{nonexistent_var}}" } });
    rec("T07", r.code === 400 && (r.unknown || []).includes("drivr_name"), { code: r.code, unknown: r.unknown });

    // T08: missing variables render blank, reported
    r = await api("/notify/templates/preview", { method: "POST", body: { event_key: "core.customer_created", body: "Hi {{customer_name}} portal: [{{portal_link}}] seg {{segment}} {{oops_var}} bad", vars: { portal_link: "", segment: null } } });
    rec("T08", r.code === 200 && !String(r.body).includes("undefined") && (r.missing || []).includes("portal_link"), { body: r.body, missing: r.missing });

    // T09: positional hygiene
    const pos = renderer.positional({ body: "{{a}} {{b}}", variable_map: '["a","b"]' }, { a: "line1\nline2", b: "" });
    rec("T09", pos[0] === "line1 line2" && pos[1] === "-", { pos });

    // T10: unknown event / no tenant
    const u = await notify.emit(TID, "qa.nonexistent", {});
    const n = await notify.emit(null, "core.customer_created", {});
    rec("T10", u.reason === "unknown_event" && n.reason === "no_tenant", { unknown: u.reason, none: n.reason });

    // T11: enabled rule, no template -> skipped_no_template (core.service_due has none)
    await api("/notify/rules/core.service_due", { method: "PATCH", body: { enabled: false } });   // keep it off for the tenant afterwards
    await models.notif_rules.update({ enabled: true }, { where: { tenant_id: TID, event_key: "core.service_due" } });
    r = await notify.emit(TID, "core.service_due", { entity: { type: "qa_test", id: 11 }, roles: ["ops"], direct: { ops: { name: "QA-TEST ops", phone: "9000000011", email: "qa-ops@example.com" } }, vars: { vehicle_number: "QA01" } });
    const r11 = await models.notif_outbox.findAll({ where: { id: r.rows || [] } });
    await models.notif_rules.update({ enabled: false }, { where: { tenant_id: TID, event_key: "core.service_due" } });
    rec("T11", r11.length > 0 && r11.every((x) => x.status === "skipped_no_template"), { statuses: r11.map((x) => x.status), error: r11[0] && r11[0].error });

    // T12: business action -> rows per role x channel
    r = await api("/core/customers", { method: "POST", body: { name: `QA-TEST Regress Customer ${stamp}`, phone: `900000${stamp.slice(-3)}2`, email: `qa-cust-${stamp}@example.com`, segment: "corporate" } });
    const cid = r.customer && r.customer.id;
    const r12 = await models.notif_outbox.findAll({ where: { tenant_id: TID, entity_type: "customer", entity_id: cid } });
    rec("T12", r12.length >= 2, { rows: r12.map((x) => `${x.recipient_role}/${x.channel}/${x.status}`) });

    // T13: rule disabled -> zero rows
    await api("/notify/rules/core.customer_created", { method: "PATCH", body: { enabled: false } });
    r = await api("/core/customers", { method: "POST", body: { name: `QA-TEST Regress Customer off ${stamp}`, phone: `900000${stamp.slice(-3)}3`, segment: "corporate" } });
    const r13 = await models.notif_outbox.count({ where: { tenant_id: TID, entity_type: "customer", entity_id: r.customer && r.customer.id } });
    await api("/notify/rules/core.customer_created", { method: "PATCH", body: { enabled: true } });
    rec("T13", r.code === 200 && r13 === 0, { code: r.code, rows: r13 });

    // T14: rule validation
    const x1 = await api("/notify/rules/qa.nonexistent", { method: "PATCH", body: { enabled: true } });
    const x2 = await api("/notify/rules/core.customer_created", { method: "PATCH", body: { channels: ["pigeon"] } });
    rec("T14", x1.code === 404 && x2.code === 400, { unknown: [x1.code, x1.message], channel: [x2.code, x2.message] });

    // T17: held -> /communications/:id/send reaches the adapter
    await models.notif_outbox.update({ status: "cancelled" }, { where: { tenant_id: TID, status: "held" } });
    const heldRow = await models.notif_outbox.create({ tenant_id: TID, event_key: "core.customer_created", channel: "whatsapp", recipient_role: "customer", recipient_name: "QA-TEST held", recipient_contact: "919000000017", body: "QA-TEST", status: "held", created_at: new Date(), updated_at: new Date() });
    r = await api(`/communications/${heldRow.id}/send`, { method: "POST" });
    rec("T17", r.code === 200 && r.status && r.status !== "held", { code: r.code, status: r.status, error: r.error });

    // T18: dedupe window
    await api("/notify/rules/core.customer_created", { method: "PATCH", body: { dedupe_window_minutes: 60 } });
    const e1 = await notify.emit(TID, "core.customer_created", { entity: { type: "qa_test", id: 18 + Number(stamp) }, roles: ["customer"], direct: { customer: { name: "QA-TEST dedupe", phone: "9000000018" } }, vars: { customer_name: "QA-TEST" } });
    const e2 = await notify.emit(TID, "core.customer_created", { entity: { type: "qa_test", id: 18 + Number(stamp) }, roles: ["customer"], direct: { customer: { name: "QA-TEST dedupe", phone: "9000000018" } }, vars: { customer_name: "QA-TEST" } });
    await api("/notify/rules/core.customer_created", { method: "PATCH", body: { dedupe_window_minutes: 0 } });
    const d2 = await models.notif_outbox.findAll({ where: { id: e2.rows || [] } });
    // a channel with no contact (no email given) is skipped before dedupe: that is correct
    rec("T18", d2.some((x) => x.status === "skipped_dedupe") && d2.every((x) => ["skipped_dedupe", "skipped_no_contact"].includes(x.status)), { first: e1.counts, second: d2.map((x) => x.status) });

    // T19: opt-out honoured
    const oo = await api("/notify/optouts", { method: "POST", body: { channel: "whatsapp", contact: "9000000019", note: "QA-TEST" } });
    const e19 = await notify.emit(TID, "core.customer_created", { entity: { type: "qa_test", id: 19 }, roles: ["customer"], direct: { customer: { name: "QA-TEST optout", phone: "9000000019" } }, vars: { customer_name: "QA-TEST" } });
    const o19 = await models.notif_outbox.findAll({ where: { id: e19.rows || [] } });
    if (oo.optout) await api(`/notify/optouts/${oo.optout.id}`, { method: "DELETE" });
    rec("T19", o19.some((x) => x.channel === "whatsapp" && x.status === "skipped_optout"), { statuses: o19.map((x) => `${x.channel}:${x.status}`) });

    // T20: quiet hours
    const t1 = notify.inQuietHours(1290, 480, new Date("2026-11-10T17:50:00Z"));  // 23:20 IST
    const t2 = notify.inQuietHours(1290, 480, new Date("2026-11-10T04:30:00Z"));  // 10:00 IST
    const nx = notify.nextIst(480, new Date("2026-11-10T17:50:00Z")).toISOString();
    rec("T20", t1 === true && t2 === false && nx.endsWith("02:30:00.000Z"), { t1, t2, next: nx });

    // T21: test-send on a dry-run provider is logged, not sent
    const wa = (await api("/notify/templates?channel=whatsapp")).templates[0];
    r = await api("/notify/test-send", { method: "POST", body: { template_id: wa.id, to: "9000000021" } });
    rec("T21", r.message && r.message.status === "dry_run" && /dry-run/.test(r.note || ""), { status: r.message && r.message.status, note: r.note });

    // T22: phone hygiene
    const h1 = await api("/notify/test-send", { method: "POST", body: { template_id: wa.id, to: "12345" } });
    const h2 = await api("/notify/test-send", { method: "POST", body: { template_id: wa.id, to: "5550000123" } });
    rec("T22", h1.code === 400 && h2.code === 400, { short: h1.code, demo: h2.code });

    // T28: every api() path in Notifications.jsx maps to a notify route
    const jsx = fs.readFileSync(path.join(APIDIR, "../admin/src/pages/core/Notifications.jsx"), "utf8");
    // QA-2026-11b: keep path parameters ("/events/${key}" -> "/events/:x"), drop query builders ("/inbox${q}")
    const calls = [...new Set([...jsx.matchAll(/api\(\s*[`"]\/notify((?:\/[^`"?$]*|\$\{[^}]*\})*)/g)].map((m) => m[1]
      .replace(/\/\$\{[^}]*\}/g, "/:x").replace(/\$\{[^}]*\}/g, "").replace(/\/$/, "")))];
    const router = require(path.join(APIDIR, "src/routes/notify"));
    const routes = router.stack.filter((l) => l.route).map((l) => l.route.path);
    const norm = (p) => p.replace(/\$\{[^}]+\}/g, ":x");
    const matches = (c) => routes.some((rp) => {
      const a = rp.split("/"), bb = norm(c).split("/");
      return a.length === bb.length && a.every((seg, i) => seg.startsWith(":") || bb[i] === ":x" || seg === bb[i]);
    });
    const missing = calls.filter((c) => !matches(c));
    rec("T28", missing.length === 0, { calls: calls.length, missing });
  } catch (e) {
    console.error("ERROR", e.stack);
  } finally {
    fs.writeFileSync(path.join(require("os").tmpdir(), `zf-notify-regress-${LABEL}.json`), JSON.stringify(out, null, 2));
    await sequelize.close().catch(() => undefined);
  }
})();
