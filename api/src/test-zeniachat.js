"use strict";
/**
 * End-to-end proof that the Zenia Fleets `zeniachat` driver talks to a REAL
 * ZeniaChat instance (the local dev stack on :4000), so the production go-live
 * is a credential swap, not a leap of faith.
 *
 * The API key is minted on the local instance, used in-process, and NEVER
 * printed: only a fingerprint and outcomes are shown.
 */
const ZC = "http://localhost:4000/api/v1";      // local ZeniaChat
const FO = "http://localhost:5055/admin/v1";     // local Zenia Fleets
const fp = (s) => (s ? `${String(s).slice(0, 5)}…${String(s).slice(-4)}` : "none");
let pass = 0, fail = 0;
const ok = (n, c, d = "") => { c ? (pass++, console.log(`  ✓ ${n}${d ? ": " + d : ""}`)) : (fail++, console.log(`  ✗ ${n}${d ? ": " + d : ""}`)); };

async function j(url, { method = "GET", headers = {}, body } = {}) {
  const res = await fetch(url, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

(async () => {
  console.log("\n══ ZeniaChat side (local :4000) ══");
  // 1: super admin login
  // The workspace + its WABA belong to the demo OWNER, not the super admin
  // (who has no workspace membership). OWNER can grant every scope and seed.
  const login = await j(`${ZC}/auth/login`, { method: "POST", body: { email: "demo@zenia.local", password: "Demo@1234" } });
  const tok = login.data?.accessToken;
  const ws = (login.data?.workspaces || [])[0];
  ok("admin login", !!tok, login.data?.user?.email);
  ok("has a workspace", !!ws, ws?.name || ws?.id);
  const wsId = ws?.id;
  const H = { authorization: `Bearer ${tok}`, "x-workspace-id": wsId };

  // 2: sample data → an APPROVED template + a sample phone/WABA to send from
  const seed = await j(`${ZC}/sample-data`, { method: "POST", headers: H });
  ok("sample data seeded", seed.status === 200 || seed.status === 201, `status ${seed.status}`);

  // 3: approved templates
  const tpls = await j(`${ZC}/templates?status=APPROVED`, { headers: H });
  const list = Array.isArray(tpls.data) ? tpls.data : (tpls.data?.templates || tpls.data?.data || []);
  ok("has ≥1 approved template", list.length > 0, list.map((t) => t.name).join(", "));
  const approved = list.find((t) => t.name === "sample_welcome_offer") || list[0];

  // 4: mint an API key with exactly the three go-live scopes
  const mk = await j(`${ZC}/api-keys`, { method: "POST", headers: H, body: { name: `fleet-ops proof ${Date.now() % 100000}`, scopes: ["messages:read", "messages:send", "templates:read"] } });
  const KEY = mk.data?.apiKey;
  ok("API key minted with the 3 scopes", !!KEY, `key ${fp(KEY)} · scopes ${(mk.data?.scopes || []).join(",")}`);

  // 4b: the key resolves the workspace on its own (no x-workspace-id), as the driver relies on
  const asKey = await j(`${ZC}/templates?status=APPROVED`, { headers: { "x-api-key": KEY } });
  const keyList = Array.isArray(asKey.data) ? asKey.data : (asKey.data?.templates || asKey.data?.data || []);
  ok("x-api-key alone resolves the workspace", asKey.status === 200 && keyList.length >= 0, `templates:read via key → ${keyList.length}`);

  console.log("\n══ Zenia Fleets side (local :5055) ══");
  const flog = await j(`${FO}/auth/login`, { method: "POST", body: { email: "admin@pulpitcabs.local", password: "FleetOps@2026" } });
  const FT = flog.data?.token;
  ok("fleet-ops login", !!FT, flog.data?.user?.name);
  const FH = { authorization: `Bearer ${FT}` };

  // 5: point the WhatsApp provider at LOCAL ZeniaChat and store the key (sealed)
  const put = await j(`${FO}/notify/providers/whatsapp`, {
    method: "PUT", headers: FH,
    body: { driver: "zeniachat", config: { base_url: "http://localhost:4000" }, secret: KEY, mode: "dry_run" },
  });
  ok("provider configured + key sealed", put.status === 200, `driver ${put.data?.provider?.driver} · secret_set ${put.data?.provider?.secret_set}`);
  ok("sealed key is never returned", put.data?.provider && !("secret" in put.data.provider) && !("secret_enc" in put.data.provider));

  // 6: connection check: proves auth + templates:read scope + workspace, WITHOUT messaging anyone
  const chk = await j(`${FO}/notify/providers/whatsapp/check`, { method: "POST", headers: FH });
  ok("connection check succeeds against real ZeniaChat", chk.data?.check?.ok === true, chk.data?.check?.detail);
  ok("check reports the approved templates", (chk.data?.check?.templates || []).length > 0, `${(chk.data?.check?.templates || []).length} template(s)`);

  // 7: the bindable list the UI uses
  const zt = await j(`${FO}/notify/providers/whatsapp/zenia_templates`, { headers: FH });
  ok("fleet-ops can list ZeniaChat templates to bind", zt.status === 200 && (zt.data?.templates || []).length > 0, (zt.data?.templates || []).map((t) => t.name).join(", "));

  // 8: bind a fleet-ops WhatsApp template to the approved ZeniaChat template
  const tlist = await j(`${FO}/notify/templates?channel=whatsapp`, { headers: FH });
  const foTpl = (tlist.data?.templates || []).find((t) => t.event_key === "fleet.driver_assigned");
  const bind = await j(`${FO}/notify/templates/${foTpl.id}`, {
    method: "PATCH", headers: FH,
    body: { provider_template_id: String(approved.id), provider_template_name: approved.name },
  });
  ok("template bound to the approved ZeniaChat one", bind.data?.template?.provider_template_id === String(approved.id), `${foTpl.event_key} → ${approved.name}`);

  // 9: go live on WhatsApp (refuses without a credential; we have one)
  const live = await j(`${FO}/notify/providers/whatsapp`, { method: "PUT", headers: FH, body: { mode: "live" } });
  ok("WhatsApp switched to live", live.data?.provider?.mode === "live", `mode ${live.data?.provider?.mode}`);

  // 10: a REAL send through the driver to ZeniaChat. The sample contact is a
  // seeded fake 9198… number; local ZeniaChat has no real Meta token, so this
  // proves the driver→ZeniaChat HTTP contract whether it ends in a wamid or a
  // truthful Meta error: either way the message left the driver correctly.
  const ts = await j(`${FO}/notify/test-send`, { method: "POST", headers: FH, body: { template_id: foTpl.id, to: "919812300001" } });
  ok("test-send accepted", ts.status === 200, `outbox #${ts.data?.message?.id}`);
  const m = ts.data?.message;
  const reached = m && (m.provider_message_id || (m.status === "failed" && /meta|whatsapp|template|phone|number|token|graph/i.test(m.error || "")));
  ok("driver REACHED ZeniaChat (wamid or a real provider error)", !!reached,
    m?.provider_message_id ? `wamid ${m.provider_message_id}` : `${m?.status}: ${m?.error}`);
  ok("outbox recorded provider = zeniachat", m?.provider === "zeniachat", m?.provider);

  // 11: status round-trip if we got a wamid
  if (m?.provider_message_id) {
    const st = await j(`${ZC}/messages/${encodeURIComponent(m.provider_message_id)}`, { headers: { "x-api-key": KEY } });
    ok("status lookup by wamid works", st.status === 200, `status ${st.data?.status || st.data?.message?.status}`);
  } else {
    console.log("  · no wamid (Meta not reachable locally): status round-trip skipped, expected");
  }

  // 12: put the provider BACK to dry_run so nothing local is left armed
  const off = await j(`${FO}/notify/providers/whatsapp`, { method: "PUT", headers: FH, body: { mode: "dry_run" } });
  ok("provider returned to dry_run (left safe)", off.data?.provider?.mode === "dry_run");

  console.log(`\n${"─".repeat(58)}\n  ${pass} passed, ${fail} failed  ·  key used: ${fp(KEY)} (never stored in chat)\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL", e.message); process.exit(1); });
