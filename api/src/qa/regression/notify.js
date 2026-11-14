"use strict";
/**
 * A5 re-run harness (QA-TEST). Talks only to a local API and a local sink on
 * 127.0.0.1:5199. Every number is in the QA block 90000000xx. Nothing leaves
 * the machine.
 *   node a5-tests.js <base> <label>
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const BASE = (process.argv[2] || (process.env.QA_BASE || "http://localhost:5055")) + "/admin/v1";
const LABEL = process.argv[3] || "run";
const DIR = __dirname;
const OWNER = fs.readFileSync(process.env.QA_OWNER_TOKEN_FILE || path.join(DIR, "owner-token.txt"), "utf8").trim();
const MAIN = fs.readFileSync(process.env.QA_TOKEN_FILE || "/tmp/zf-qa-token.txt", "utf8").trim();
const SINK_PORT = 5199;
const sink = [];
let sinkN = 0;

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    sinkN++;
    sink.push({ path: req.url, method: req.method, authkey: req.headers.authkey ? "set" : null, body });
    if (req.url.startsWith("/bad")) { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ message: "QA sink refuses: template not approved" })); }
    if (req.url.includes("/api/v5/flow")) { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ type: "success", message: `qa-req-${sinkN}` })); }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: `sink-${sinkN}` }));
  });
});

async function api(p, { method = "GET", body, token = OWNER } = {}) {
  const r = await fetch(BASE + p, {
    method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = null; try { j = await r.json(); } catch { j = null; }
  return { code: r.status, ...(j || {}) };
}
const mins = (d) => (d ? Math.round((new Date(d).getTime() - Date.now()) / 60000) : null);
const out = {};
const rec = (k, v) => { out[k] = v; console.log(k, JSON.stringify(v)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SINK = `http://127.0.0.1:${SINK_PORT}`;

async function rowsFor(entity_type, entity_id) {
  const r = await api(`/notify/outbox?entity_type=${entity_type}&entity_id=${entity_id}&limit=50`);
  return (r.messages || []).map((m) => ({ id: m.id, ch: m.channel, role: m.recipient_role, status: m.status, ref: m.recipient_ref, error: (m.error || "").slice(0, 120) }));
}

(async () => {
  await new Promise((r) => server.listen(SINK_PORT, "127.0.0.1", r));
  const stamp = Date.now().toString().slice(-6);
  try {
    // ---------------------------------------------------------------- T15/T16
    let r = await api("/notify/providers/sms", { method: "PUT", body: { driver: "http_template", mode: "live", config: { url: "http://127.0.0.1:9/qa-test-sink" }, secret: "QA-TEST-dummy-secret", rate_per_minute: 0 } });
    rec("setup.sms_refused_sink", { code: r.code, msg: r.message });
    r = await api("/notify/templates", { method: "POST", body: { event_key: "core.customer_created", channel: "sms", name: `QA-TEST sms ${stamp}`, body: "QA-TEST {{tenant_name}}: welcome {{customer_name}}. Support {{support_phone}}", recipient_roles: ["customer"] } });
    const tpl = r.template;
    rec("setup.sms_template", { code: r.code, id: tpl && tpl.id });
    r = await api("/notify/test-send", { method: "POST", body: { template_id: tpl.id, to: "9000000001" } });
    const m15 = r.message || {};
    rec("T15", { code: r.code, status: m15.status, error: m15.error, attempts: m15.attempts, note: r.note });
    rec("T16.first_wait_min", mins(m15.next_attempt_at));
    r = await api(`/notify/outbox/${m15.id}/retry`, { method: "POST" });
    rec("T16.retry", { status: r.message && r.message.status, attempts: r.message && r.message.attempts, next_wait_min: mins(r.message && r.message.next_attempt_at) });

    // -------------------------------------------------------------------- T23
    r = await api("/notify/providers/sms/check", { method: "POST" });
    rec("T23", { check_ok: r.check && r.check.ok, detail: r.check && r.check.detail, last_check_ok: r.provider && r.provider.last_check_ok });

    // -------------------------------------------------------------------- T29
    r = await api(`/notify/templates/${tpl.id}`, { method: "PATCH", body: { provider_template_id: "1207161234567890123", provider_phone_id: "ZENIAF" } });
    rec("T29.bind", { code: r.code, provider_template_id: r.template && r.template.provider_template_id, provider_phone_id: r.template && r.template.provider_phone_id, msg: r.message });
    r = await api("/notify/providers/sms", { method: "PUT", body: { driver: "http_template", mode: "live", config: { url: `${SINK}/ok`, body_template: '{"tid":"{{template_id}}","from":"{{sender}}","to":"{{to}}","v1":"{{var1}}","v2":"{{var2}}"}' } } });
    let before = sink.length;
    r = await api("/notify/test-send", { method: "POST", body: { template_id: tpl.id, to: "9000000001" } });
    rec("T29.http_template_ctx", { status: r.message && r.message.status, sink: sink.slice(before).map((s) => s.body) });
    r = await api("/notify/providers/sms", { method: "PUT", body: { driver: "msg91", mode: "live", config: { sender_id: "ZENIAF", base_url: `${SINK}/msg91` }, secret: "QA-TEST-msg91-authkey" } });
    rec("T29.msg91_provider", { code: r.code, driver: r.provider && r.provider.driver, msg: r.message });
    before = sink.length;
    r = await api("/notify/test-send", { method: "POST", body: { template_id: tpl.id, to: "9000000001" } });
    rec("T29.msg91_send", { code: r.code, status: r.message && r.message.status, provider_message_id: r.message && r.message.provider_message_id, note: r.note, sink: sink.slice(before).map((s) => ({ path: s.path, authkey: s.authkey, body: s.body })) });
    r = await api("/notify/providers/sms/check", { method: "POST" });
    rec("T29.msg91_check", { ok: r.check && r.check.ok, detail: r.check && r.check.detail });

    // -------------------------------------------------------------------- T25
    r = await api("/notify/providers/sms", { method: "PUT", body: { driver: "http_template", mode: "live", config: { url: `${SINK}/ok` }, rate_per_minute: 2 } });
    rec("T25.setup", { code: r.code, rate_per_minute: r.provider && r.provider.rate_per_minute, msg: r.message });
    await sleep(61_000);    // a fresh window for this provider (earlier sends counted)
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      r = await api("/notify/test-send", { method: "POST", body: { template_id: tpl.id, to: "9000000001" } });
      statuses.push(r.message && r.message.status);
    }
    rec("T25", { statuses, last_error: r.message && r.message.error });
    await api("/notify/providers/sms", { method: "PUT", body: { rate_per_minute: 0 } });

    // ---------------------------------------------------------- T24 fallback
    r = await api("/notify/rules/core.customer_created", { method: "PATCH", body: { channels: ["whatsapp"], fallback_channel: "sms", recipient_roles: ["customer"] } });
    rec("T24.rule", { code: r.code, fallback_channel: r.rule && r.rule.fallback_channel, roles: r.rule && r.rule.recipient_roles, msg: r.message });
    r = await api("/notify/providers/whatsapp", { method: "PUT", body: { driver: "http_template", mode: "live", config: { url: `${SINK}/bad` }, secret: "QA-TEST-wa" } });
    await api("/notify/settings", { method: "PUT", body: { manual_approval: false } });
    before = sink.length;
    r = await api("/core/customers", { method: "POST", body: { name: `QA-TEST Notify Fallback ${stamp}`, phone: "9000000004", segment: "retail" } });
    const cf = r.customer && r.customer.id;
    await sleep(500);
    rec("T24", { customer: cf, rows: await rowsFor("customer", cf), sink_paths: sink.slice(before).map((s) => s.path) });

    // --------------------------------------------------- held gate + release
    r = await api("/notify/settings", { method: "PUT", body: { manual_approval: true } });
    rec("HOLD.settings_on", { code: r.code, on: r.settings && r.settings.manual_approval, note: r.note, msg: r.message });
    r = await api("/core/customers", { method: "POST", body: { name: `QA-TEST Notify Held ${stamp}`, phone: "9000000005", segment: "retail" } });
    const ch = r.customer && r.customer.id;
    let rows = await rowsFor("customer", ch);
    rec("HOLD.created", rows);
    const heldRow = rows.find((x) => x.status === "held");
    r = await api("/notify/outbox?status=held&limit=1");
    rec("HOLD.filter", { code: r.code, total: r.total });
    r = await api(`/notify/outbox/${heldRow ? heldRow.id : 0}/release`, { method: "POST" });
    rec("HOLD.release_one", { code: r.code, status: r.message && r.message.status, note: r.note, msg: r.message && !r.message.id ? r.message : undefined });
    r = await api("/core/customers", { method: "POST", body: { name: `QA-TEST Notify Held B ${stamp}`, phone: "9000000006", segment: "retail" } });
    const ch2 = r.customer && r.customer.id;
    const heldB = (await rowsFor("customer", ch2)).find((x) => x.status === "held");
    r = await api(`/notify/outbox/${heldB ? heldB.id : 0}/retry`, { method: "POST" });
    rec("HOLD.retry_releases", { code: r.code, released: r.released, status: r.message && r.message.status, msg: r.message && !r.message.id ? r.message : undefined });
    r = await api("/core/customers", { method: "POST", body: { name: `QA-TEST Notify Held C ${stamp}`, phone: "9000000007", segment: "retail" } });
    r = await api("/notify/outbox/release-all", { method: "POST", body: {} });
    rec("HOLD.release_all", { code: r.code, released: r.released, by_status: r.by_status, still_held: r.still_held, msg: r.message });
    r = await api("/notify/settings", { method: "PUT", body: { manual_approval: false } });
    r = await api("/core/customers", { method: "POST", body: { name: `QA-TEST Notify Auto ${stamp}`, phone: "9000000008", segment: "retail" } });
    rec("HOLD.default_auto", await rowsFor("customer", r.customer && r.customer.id));
    r = await api("/notify/overview");
    rec("HOLD.overview", { held: r.held, manual_approval: r.manual_approval, source: r.manual_approval_source });

    // -------------------------------------------------------------------- T26
    r = await api("/core/roles", { method: "POST", body: { label: `QA-TEST Notify Operator ${stamp}` } });
    const roleKey = r.role && r.role.key;
    await api(`/core/roles/${roleKey}/grants`, { method: "PATCH", body: { module_key: "core_notif", on: true } });
    const opEmail = `qa-test-notify-op-${stamp}@example.com`;
    const opPw = `QaOp-${stamp}-x9`;
    r = await api("/core/users", { method: "POST", body: { name: `QA-TEST Notify Operator ${stamp}`, email: opEmail, password: opPw, role_key: roleKey } });
    rec("T26.user", { code: r.code, role: roleKey, msg: r.message });
    const lr = await fetch(BASE + "/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: opEmail, password: opPw }) }).then((x) => x.json());
    const opTok = lr.token;
    const put = await api("/notify/providers/sms", { method: "PUT", token: opTok, body: { mode: "dry_run" } });
    const get = await api("/notify/outbox?limit=1", { token: opTok });
    const st = await api("/notify/settings", { method: "PUT", token: opTok, body: { manual_approval: true } });
    rec("T26", { login: !!opTok, put_provider: [put.code, put.message], get_outbox: get.code, put_settings: [st.code, st.message] });

    // -------------------------------------------------------------------- T27
    const tlist = await api("/notify/templates?channel=inapp");
    const itpl = (tlist.templates || [])[0];
    r = await api("/notify/test-send", { method: "POST", body: { template_id: itpl && itpl.id, to: "qa-test-notify-owner@example.com" } });
    rec("T27.test_send", { code: r.code, status: r.message && r.message.status, provider: r.message && r.message.provider, msg: r.code !== 200 ? r.message : undefined });
    r = await api("/notify/inbox");
    rec("T27.inbox", { code: r.code, total: r.total, unread: r.unread, first: r.messages && r.messages[0] && r.messages[0].label });
    if (r.messages && r.messages[0]) {
      const rr = await api(`/notify/inbox/${r.messages[0].id}/read`, { method: "POST" });
      const again = await api("/notify/inbox");
      rec("T27.read", { code: rr.code, unread_after: again.unread });
    }

    // ------------------------------------------------------------ Events tab
    r = await api("/notify/catalogue");
    const ev = r.events || [];
    rec("EVENTS", { total: ev.length, wired: ev.filter((e) => e.producer_wired === true).length, unwired: ev.filter((e) => e.producer_wired === false).length, flag_present: ev.length ? "producer_wired" in ev[0] : false });
    r = await api("/notify/rules/core.panic", { method: "PATCH", body: { enabled: true } });
    rec("EVENTS.enable_unwired", { code: r.code, msg: r.message });
    if (r.code === 200) await api("/notify/rules/core.panic", { method: "PATCH", body: { enabled: false } });

    // --------------------------------------------------------- expired sweep
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const wk = new Date(Date.now() + 330 * 60000 - 7 * 86400000).toISOString().slice(0, 10);
    r = await api("/core/drivers", { method: "POST", body: { name: `QA-TEST Notify Driver ${stamp}`, phone_number: `90000001${stamp.slice(-2)}`, dl_expiry: today, psv_expiry: wk } });
    const did = r.driver && r.driver.id;
    rec("EXPIRED.driver", { code: r.code, id: did, msg: r.message });
    await api("/notify/sweep", { method: "POST", body: { only: ["driver_documents"] } });
    const s1 = (await api(`/notify/outbox?entity_type=driver&entity_id=${did}&limit=50`)).messages || [];
    await api("/notify/sweep", { method: "POST", body: { only: ["driver_documents"] } });
    const s2 = (await api(`/notify/outbox?entity_type=driver&entity_id=${did}&limit=50`)).messages || [];
    rec("EXPIRED", {
      first_sweep: s1.map((m) => `${m.event_key}/${m.channel}/${m.recipient_role}/${m.status}`),
      rows_after_second_sweep: s2.length, rows_after_first: s1.length,
    });

    // ------------------------------------------------------ getting started
    r = await api("/settings/onboarding?fresh=1", { token: MAIN });
    const steps = (r.groups || []).flatMap((g) => g.steps || []);
    rec("ONBOARD.tenant1", { code: r.code, ops_email: steps.find((x) => x.key === "ops_email") || null });
    r = await api("/settings/onboarding?fresh=1");
    rec("ONBOARD.qa_tenant", { code: r.code, ops_email: ((r.groups || []).flatMap((g) => g.steps || [])).find((x) => x.key === "ops_email") || null });
  } catch (e) {
    rec("ERROR", e.stack);
  } finally {
    // restore the QA tenant to safe defaults: nothing live
    await api("/notify/providers/sms", { method: "PUT", body: { driver: "mock", mode: "dry_run", config: {}, clear_secret: true, rate_per_minute: 60 } });
    await api("/notify/providers/whatsapp", { method: "PUT", body: { driver: "zeniachat", mode: "dry_run", config: {}, clear_secret: true } });
    await api("/notify/rules/core.customer_created", { method: "PATCH", body: { channels: null, recipient_roles: null, fallback_channel: null } });
    await api("/notify/settings", { method: "PUT", body: { manual_approval: false } });
    fs.writeFileSync(path.join(require("os").tmpdir(), `zf-notify-result-${LABEL}.json`), JSON.stringify({ out, sink }, null, 2));
    server.close();
  }
})();
