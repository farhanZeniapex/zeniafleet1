import React, { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import { useAsync } from "../components/bits.jsx";
import { THEME_DEFAULT, THEME_FIELDS, THEME_PRESETS, applyTheme, contrast, normHex, resolveTheme, themeVars } from "../theme/brand.js";

/**
 * The SaaS control panel. An operator (e.g. Pulpit) rebrands the app as their
 * own, plugs in their own Google Maps key, and binds their domains. SMS / email
 * / WhatsApp providers are managed in the Notification Center.
 */
export default function SettingsWhiteLabel() {
  const brandQ = useAsync(() => api("/settings/branding"), []);
  const integQ = useAsync(() => api("/settings/integrations"), []);
  const domQ = useAsync(() => api("/settings/domains"), []);
  const payQ = useAsync(() => api("/settings/payments"), []);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const flash = (m) => { setMsg(m); setErr(""); setTimeout(() => setMsg(""), 2500); };

  return (
    <>
      <div className="page-head">
        <div><h1>White-label &amp; SaaS</h1><div className="sub">Your brand · your keys · your domains</div></div>
      </div>
      {err && <div className="error-note">{err}</div>}
      {msg && <div className="pill ok" style={{ marginBottom: 12 }}>{msg}</div>}

      {brandQ.data && <ThemeEditor saved={brandQ.data.branding.theme} legacyPrimary={brandQ.data.branding.primary_color} reload={brandQ.reload} onSaved={flash} setErr={setErr} />}
      {brandQ.data && <Branding data={brandQ.data.branding} reload={brandQ.reload} onSaved={() => flash("Branding saved")} setErr={setErr} />}
      {integQ.data && <Integrations data={integQ.data} reload={integQ.reload} onSaved={() => flash("Integration saved")} setErr={setErr} />}
      {payQ.data?.applies && <Payments data={payQ.data} reload={payQ.reload} onSaved={flash} setErr={setErr} />}
      {domQ.data && <Domains data={domQ.data} reload={domQ.reload} onSaved={() => flash("Domains saved")} setErr={setErr} />}
    </>
  );
}

function Branding({ data, reload, onSaved, setErr }) {
  const [f, setF] = useState({
    product_name: data.product_name || "", primary_color: data.primary_color || "#F94F10",
    accent_color: data.accent_color || "", login_tagline: data.login_tagline || "",
    powered_by: data.powered_by !== false, support_email: data.support_email || "", support_phone: data.support_phone || "",
  });
  const [logo, setLogo] = useState(data.logo || null);
  const up = (k) => (e) => setF({ ...f, [k]: e.target.value });
  // the shell re-reads the branding on this event, so the new colour applies across the console at once
  // colours live in the Theme card above; this card saves names, logo and support details only
  const save = async () => { try { const { primary_color, accent_color, ...body } = f; await api("/settings/branding", { method: "PUT", body }); reload(); onSaved(); window.dispatchEvent(new Event("zenia:branding-changed")); } catch (e) { setErr(e.message); } };
  const pickLogo = (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = "";
    if (/\.svg$/i.test(file.name) || file.type === "image/svg+xml") {
      setErr("SVG logo is not supported. Please upload a PNG, JPG, WebP, or GIF image.");
      return;
    }
    if (!file.type.startsWith("image/")) {
      setErr("Please upload an image file only.");
      return;
    }
    // Normalize common photo formats in the browser. This removes format and
    // size surprises while preserving transparency; SVG stays intentionally
    // blocked because it can contain markup/scripts.
    const src = URL.createObjectURL(file);
    const image = new Image();
    image.onload = async () => {
      URL.revokeObjectURL(src);
      const maxSide = 1600;
      const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const normalized = canvas.toDataURL("image/webp", 0.9);
      try {
        const j = await api("/settings/logo", { method: "POST", body: { image: normalized } });
        setLogo(j.logo); onSaved(); window.dispatchEvent(new Event("zenia:branding-changed"));
      } catch (er) { setErr(er.message); }
    };
    image.onerror = () => { URL.revokeObjectURL(src); setErr("Could not read image. Please try a PNG, JPG, or WebP file."); };
    image.src = src;
  };

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Logo, name and support</h3>
      <div className="chiprow" style={{ gap: 20, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ width: 120, height: 120, border: "1px dashed var(--line-strong,#ccc)", borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", background: "#fff" }}>
            {logo ? <img src={logo} alt="logo" style={{ maxWidth: "100%", maxHeight: "100%" }} /> : <span className="sub">No logo</span>}
          </div>
          <label className="btn small" style={{ marginTop: 8, display: "inline-block", cursor: "pointer" }}>Upload<input type="file" accept="image/*" hidden onChange={pickLogo} /></label>
          <div className="sub" style={{ marginTop: 5, fontSize: 10.5 }}>Photos accepted; SVG is not supported.</div>
        </div>
        <div style={{ flex: 1, minWidth: 260 }}>
          <div className="field-block"><label>Product name (shown in the apps)</label><input className="input" value={f.product_name} onChange={up("product_name")} placeholder="e.g. Acme Commute" /></div>
          <div className="chiprow" style={{ gap: 12 }}>
            <div className="field-block" style={{ flex: 1 }}><label>Login tagline</label><input className="input" value={f.login_tagline} onChange={up("login_tagline")} /></div>
          </div>
          <div className="chiprow" style={{ gap: 12 }}>
            <div className="field-block" style={{ flex: 1 }}><label>Support email</label><input className="input" value={f.support_email} onChange={up("support_email")} /></div>
            <div className="field-block" style={{ flex: 1 }}><label>Support phone</label><input className="input" value={f.support_phone} onChange={up("support_phone")} /></div>
          </div>
          <label className="chiprow" style={{ gap: 8, alignItems: "center", marginTop: 6 }}><input type="checkbox" checked={f.powered_by} onChange={(e) => setF({ ...f, powered_by: e.target.checked })} /> Show "powered by ZeniaFleets"</label>
          <div style={{ marginTop: 10 }}><button className="btn primary" onClick={save}>Save branding</button></div>
        </div>
        <div style={{ width: 240 }}>
          <div className="sub" style={{ marginBottom: 6 }}>Live login preview</div>
          <div style={{ border: "1px solid var(--line)", borderRadius: 16, padding: 22, textAlign: "center", background: "#fff" }}>
            {logo
              ? <img src={logo} style={{ height: 44, objectFit: "contain" }} alt="" />
              : <div style={{ width: 44, height: 44, borderRadius: 12, margin: "0 auto", background: "var(--brand)" }} />}
            <div style={{ fontWeight: 700, marginTop: 12, fontSize: 16 }}>{f.product_name || "ZeniaFleets Commute"}</div>
            {f.login_tagline && <div className="sub" style={{ marginTop: 2 }}>{f.login_tagline}</div>}
            <div style={{ height: 36, borderRadius: 8, border: "1px solid var(--line)", margin: "16px 0 8px" }} />
            <div style={{ height: 40, borderRadius: 8, background: "var(--brand)", color: "var(--on-brand)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, fontSize: 14 }}>Send OTP</div>
            {f.powered_by && <div className="sub" style={{ marginTop: 14, fontSize: 11 }}>powered by ZeniaFleets</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

function Integrations({ data, reload, onSaved, setErr }) {
  const [mode, setMode] = useState(data.maps?.mode || "shared");
  const [key, setKey] = useState("");
  const save = async () => {
    try { await api("/settings/integrations", { method: "PUT", body: { maps_mode: mode, ...(key ? { maps_key: key } : {}) } }); setKey(""); reload(); onSaved(); }
    catch (e) { setErr(e.message); }
  };
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Integrations</h3>
      <div className="field-block" style={{ maxWidth: 420 }}>
        <label>Google Maps key</label>
        <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="shared">Use the ZeniaFleets shared key</option>
          <option value="custom">Use my own key</option>
        </select>
      </div>
      {mode === "custom" && (
        <div className="field-block" style={{ maxWidth: 420 }}>
          <label>Key {data.maps?.key_masked ? `(current: ${data.maps.key_masked})` : ""}</label>
          <input className="input" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Paste your Google Maps API key" />
        </div>
      )}
      <div style={{ marginTop: 8 }}><button className="btn primary" onClick={save}>Save integration</button></div>
      <div className="sub" style={{ marginTop: 14 }}>SMS, email and WhatsApp providers are configured in the <b>Notification Center</b>.</div>
      {(data.providers || []).length > 0 && (
        <div className="table-wrap" style={{ marginTop: 8 }}><table className="table">
          <thead><tr><th>Channel</th><th>Provider</th><th>Mode</th></tr></thead>
          <tbody>{data.providers.map((p, i) => <tr key={i}><td>{p.channel}</td><td>{p.driver}</td><td><span className={`pill ${p.mode === "live" ? "ok" : "muted"}`}>{p.mode}</span></td></tr>)}</tbody>
        </table></div>
      )}
    </div>
  );
}

const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

/**
 * Payment gateway (Razorpay): each company's own keys. Its website checkout,
 * payment confirmation, webhook and refunds use them, so a new company is
 * connected by entering its keys here. Keys are checked with Razorpay before
 * they are saved; secrets are write-only (only the last 4 characters show).
 */
function Payments({ data, reload, onSaved, setErr }) {
  const k = data.keys || {};
  const w = data.webhook || {};
  const ws = w.secret || {};
  const [keyId, setKeyId] = useState(k.source === "console" ? k.key_id : "");
  const [keySecret, setKeySecret] = useState("");
  const [hook, setHook] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState(null); // { ok, text }
  const [copied, setCopied] = useState(false);
  useEffect(() => { setKeyId(k.source === "console" ? k.key_id : ""); }, [k.source, k.key_id]);

  const run = async (what, fn) => {
    setBusy(what); setNote(null);
    try { await fn(); } catch (e) { setNote({ ok: false, text: e.message }); }
    setBusy("");
  };
  const saveKeys = () => run("keys", async () => {
    const r = await api("/settings/payments/keys", { method: "PUT", body: { key_id: keyId.trim(), key_secret: keySecret.trim() } });
    setKeySecret(""); setNote({ ok: true, text: r.message }); reload(); onSaved("Payment keys saved");
  });
  const testKeys = () => run("test", async () => {
    const r = await api("/settings/payments/test", { method: "POST" });
    setNote({ ok: !!r.test?.ok, text: r.test?.message || "" }); reload();
  });
  const removeKeys = () => run("remove", async () => {
    await api("/settings/payments/keys", { method: "DELETE" });
    setKeySecret(""); reload(); onSaved("Payment keys removed");
  });
  const saveHook = (value) => run("hook", async () => {
    await api("/settings/payments/webhook-secret", { method: "PUT", body: { secret: value } });
    setHook(""); reload(); onSaved(value ? "Webhook secret saved" : "Webhook secret removed");
  });
  const copy = async () => {
    try { await navigator.clipboard.writeText(data.webhook_url); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { setErr("Copy failed: select the address and copy it by hand."); }
  };

  const sameKey = k.source === "console" && keyId.trim() === k.key_id;
  const canSave = /^rzp_(live|test)_/.test(keyId.trim()) && (keySecret.trim().length >= 8 || sameKey);
  const status = !k.source
    ? { cls: "muted", text: "Not set up" }
    : k.source === "unreadable" ? { cls: "warn", text: "Saved keys cannot be read: enter them again" }
    : k.mode === "live" ? { cls: "ok", text: "Live" }
    : { cls: "warn", text: "Test mode" };
  const hookLine = ws.source === "console"
    ? `Set, ending ${ws.last4}${ws.updated_at ? ` · saved ${when(ws.updated_at)}` : ""}${ws.updated_by ? ` by ${ws.updated_by}` : ""}`
    : ws.source === "unreadable" ? "Saved secret cannot be read on this server: enter it again"
    : ws.source === "server" ? "Not entered here (an older server setting is in use)"
    : "Not set";

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Payment gateway (Razorpay)</h3>
      <div className="sub" style={{ marginBottom: 10, maxWidth: 680 }}>
        Your website checkout, payment confirmations and refunds use these keys. Payments go straight into your own Razorpay account.
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
        <span className={`pill ${status.cls}`}>{status.text}</span>
        {k.key_id && <span className="sub">Key Id <b>{k.key_id}</b>{k.secret_last4 ? ` · secret ending ${k.secret_last4}` : ""}</span>}
        {k.source === "server" && <span className="sub">(set up on the server; enter your keys below to manage them here)</span>}
      </div>
      {k.source === "console" && k.updated_at && <div className="sub" style={{ marginBottom: 6 }}>Saved {when(k.updated_at)}{k.updated_by ? ` by ${k.updated_by}` : ""}</div>}
      {data.last_test && (
        <div className="sub" style={{ marginBottom: 6, color: data.last_test.ok ? "var(--ok, #1E8E5A)" : "var(--danger, #c0392b)" }}>
          Last check {when(data.last_test.at)}: {data.last_test.message}
        </div>
      )}
      {k.mode === "test" && (
        <div className="error-note" style={{ marginBottom: 10 }}>These are Razorpay TEST keys: real customers cannot pay. Use them only to try the checkout with Razorpay's test cards, then switch to Live keys.</div>
      )}
      {note && <div className={note.ok ? "pill ok" : "error-note"} style={{ marginBottom: 10, display: "inline-block" }}>{note.text}</div>}

      {data.can_edit ? (
        <>
          <ol className="sub" style={{ margin: "6px 0 10px", paddingLeft: 18, lineHeight: 1.7, maxWidth: 680 }}>
            <li>In the Razorpay Dashboard open <b>Account &amp; Settings › API Keys</b> and generate a key (Live mode for real payments).</li>
            <li>Copy the <b>Key Id</b> and <b>Key Secret</b> into the fields below and click <b>Check &amp; save</b>. Razorpay checks them before they are saved.</li>
          </ol>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", maxWidth: 680 }}>
            <div className="field-block" style={{ flex: "1 1 240px", minWidth: 0 }}>
              <label>Key Id</label>
              <input className="input" value={keyId} onChange={(e) => setKeyId(e.target.value)} placeholder="rzp_live_..." autoComplete="off" />
            </div>
            <div className="field-block" style={{ flex: "1 1 240px", minWidth: 0 }}>
              <label>Key Secret</label>
              <input className="input" type="password" autoComplete="new-password" value={keySecret} onChange={(e) => setKeySecret(e.target.value)}
                placeholder={sameKey ? "Leave blank to keep the saved secret" : "Paste the Key Secret"} />
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
            <button className="btn primary" type="button" disabled={!!busy || !canSave} onClick={saveKeys}>{busy === "keys" ? "Checking…" : "Check & save"}</button>
            {k.source && k.source !== "unreadable" && <button className="btn ghost" type="button" disabled={!!busy} onClick={testKeys}>{busy === "test" ? "Testing…" : "Test current keys"}</button>}
            {(k.source === "console" || k.source === "unreadable") && <button className="btn ghost" type="button" disabled={!!busy} onClick={removeKeys}>Remove keys</button>}
          </div>
        </>
      ) : (
        <div className="sub" style={{ marginBottom: 14 }}>Only an admin can change payment keys.</div>
      )}

      <h4 style={{ margin: "6px 0 4px" }}>Webhook</h4>
      <div className="sub" style={{ marginBottom: 8, maxWidth: 680 }}>
        Lets Razorpay confirm a payment to us directly, so a customer who pays and then closes the page still gets their booking.
        In Razorpay open <b>Account &amp; Settings › Webhooks</b>, add the address below, type a secret of your choice, tick <b>{data.webhook_event}</b>, save, then paste the same secret here.
      </div>
      {data.webhook_url ? (
        <div className="field-block" style={{ maxWidth: 680 }}>
          <label>Webhook URL</label>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="input" readOnly value={data.webhook_url} onFocus={(e) => e.target.select()} style={{ flex: 1, minWidth: 0 }} />
            <button className="btn ghost" type="button" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
          </div>
        </div>
      ) : (
        <div className="sub" style={{ marginBottom: 8 }}>The webhook address is not available for this company yet.</div>
      )}
      <div className="field-block" style={{ maxWidth: 680 }}>
        <label>Webhook secret <span className="sub">({hookLine})</span></label>
        {data.can_edit && (
          <div style={{ display: "flex", gap: 8 }}>
            <input className="input" type="password" autoComplete="new-password" value={hook} onChange={(e) => setHook(e.target.value)} placeholder="Paste the secret you entered in Razorpay" style={{ flex: 1, minWidth: 0 }} />
            <button className="btn primary" type="button" disabled={!!busy || hook.trim().length < 8} onClick={() => saveHook(hook)}>Save secret</button>
          </div>
        )}
        {data.can_edit && ws.source === "console" && (
          <button className="btn ghost small" type="button" style={{ marginTop: 6 }} disabled={!!busy} onClick={() => saveHook("")}>Remove saved secret</button>
        )}
      </div>
      <div className="sub" style={{ marginTop: 4 }}>
        {w.last_ok ? <>Last webhook received: <b>{when(w.last_ok.at)}</b>{w.last_ok.event ? ` (${w.last_ok.event})` : ""}. </> : "No webhook received yet. "}
        {w.last_bad && (!w.last_ok || w.last_bad.at > w.last_ok.at) && (
          <span style={{ color: "var(--danger, #c0392b)" }}>A webhook was refused at {when(w.last_bad.at)} because the secret did not match: check it is the same in both places.</span>
        )}
      </div>
    </div>
  );
}

function Domains({ data, reload, onSaved, setErr }) {
  const [primary, setPrimary] = useState(data.primary_domain || "");
  const [extra, setExtra] = useState((data.domains || []).join("\n"));
  const save = async () => {
    try {
      await api("/settings/domains", { method: "PUT", body: { primary_domain: primary, domains: extra.split(/\s+/).filter(Boolean) } });
      reload(); onSaved();
    } catch (e) { setErr(e.message); }
  };
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Domains</h3>
      <div className="field-block" style={{ maxWidth: 420 }}><label>Primary domain</label><input className="input" value={primary} onChange={(e) => setPrimary(e.target.value)} placeholder="commute.yourcompany.com" /></div>
      <div className="field-block" style={{ maxWidth: 420 }}><label>Additional domains (one per line)</label><textarea className="input" style={{ minHeight: 80 }} value={extra} onChange={(e) => setExtra(e.target.value)} /></div>
      <div className="sub" style={{ marginBottom: 8 }}>Point the DNS (CNAME) at the ZeniaFleets host; the app themes itself from the domain before login.</div>
      <button className="btn" style={{ background: "var(--indigo)" }} onClick={save}>Save domains</button>
    </div>
  );
}

/* ============================================================================
   Theme: the tenant's colour palette. Defaults to the ZeniaFleets logo colours;
   every colour is a #RRGGBB the operator picks or types. The preview on the
   right is scoped; "Try on the console" paints the whole app until saved or
   discarded. Lighter and darker steps are derived in theme/brand.js.
   ========================================================================== */
const SIDEBARS = [
  { id: "light", label: "Light band" },
  { id: "dark", label: "Dark (secondary)" },
  { id: "tint", label: "Brand tint" },
];

function ThemeEditor({ saved, legacyPrimary, reload, onSaved, setErr }) {
  const savedTheme = useMemo(() => resolveTheme(saved || (legacyPrimary ? { primary: legacyPrimary } : null)), [saved, legacyPrimary]);
  const [draft, setDraft] = useState(savedTheme);
  const [text, setText] = useState(() => ({ ...savedTheme }));
  const [trying, setTrying] = useState(false);
  const [busy, setBusy] = useState(false);
  const tryingRef = useRef(false);
  tryingRef.current = trying;

  useEffect(() => { setDraft(savedTheme); setText({ ...savedTheme }); }, [savedTheme]);
  // leaving the page without saving puts the saved palette back
  useEffect(() => () => { if (tryingRef.current) applyTheme(savedTheme); }, [savedTheme]);
  useEffect(() => { if (trying) applyTheme(draft); }, [draft, trying]);

  const dirty = THEME_FIELDS.some((f) => draft[f.key] !== savedTheme[f.key]) || draft.sidebar !== savedTheme.sidebar;
  const isDefault = THEME_FIELDS.every((f) => draft[f.key] === THEME_DEFAULT[f.key]) && draft.sidebar === THEME_DEFAULT.sidebar;
  const vars = useMemo(() => themeVars(draft), [draft]);

  const setColour = (key, raw) => {
    setText((t) => ({ ...t, [key]: raw }));
    const h = normHex(raw);
    if (h) setDraft((d) => ({ ...d, [key]: h }));
  };
  const loadPreset = (p) => { const t = resolveTheme(p.theme); setDraft(t); setText({ ...t }); };
  const discard = () => { setDraft(savedTheme); setText({ ...savedTheme }); if (trying) applyTheme(savedTheme); setTrying(false); };
  const put = async (theme, msg) => {
    setBusy(true);
    try {
      await api("/settings/branding", { method: "PUT", body: { theme } });
      const applied = theme ? resolveTheme(theme) : THEME_DEFAULT;
      applyTheme(applied);
      try { localStorage.setItem("zf_theme", JSON.stringify(applied)); } catch {}
      setTrying(false); reload(); onSaved(msg);
      window.dispatchEvent(new Event("zenia:branding-changed"));
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const save = () => put(isDefault ? null : draft, "Theme saved for everyone in this company");
  const reset = () => { setDraft(THEME_DEFAULT); setText({ ...THEME_DEFAULT }); put(null, "Theme reset to the ZeniaFleets colours"); };
  const copy = () => {
    const lines = THEME_FIELDS.map((f) => `${f.label}: ${draft[f.key]}`).concat(`Sidebar: ${draft.sidebar}`).join("\n");
    navigator.clipboard?.writeText(lines).then(() => onSaved("Hex codes copied")).catch(() => {});
  };

  // the checks that matter for reading: button text, body text, supporting text
  const checks = [
    { label: "Text on the primary button", ratio: contrast(vars["--brand"], vars["--on-brand"]), min: 3 },
    { label: "Text on cards", ratio: contrast(draft.text, draft.surface), min: 4.5 },
    { label: "Text on the page background", ratio: contrast(draft.text, draft.canvas), min: 4.5 },
    { label: "Supporting text on cards", ratio: contrast(vars["--text-3"], draft.surface), min: 4.5 },
    { label: "Menu text", ratio: contrast(vars["--side-fg"], vars["--side-bg"]), min: 4.5 },
  ];

  return (
    <div className="card theme-ed" style={{ marginBottom: 16 }}>
      <div className="theme-ed__head">
        <div>
          <h3 style={{ margin: 0 }}>Theme</h3>
          <div className="sub">The colours everyone in this company sees. Defaults to the ZeniaFleets logo: orange, charcoal, off-white and stone. Type a hex code or pick a colour.</div>
        </div>
        <div className="theme-ed__actions">
          {dirty && <span className="pill warn">Unsaved changes</span>}
          <button className="btn ghost small" type="button" onClick={copy}>Copy hex codes</button>
          <button className="btn ghost small" type="button" onClick={() => setTrying((v) => { const n = !v; applyTheme(n ? draft : savedTheme); return n; })}>{trying ? "Stop trying" : "Try on the console"}</button>
        </div>
      </div>

      <div className="theme-ed__presets" role="list" aria-label="Preset palettes">
        {THEME_PRESETS.map((p) => {
          const t = resolveTheme(p.theme);
          const on = THEME_FIELDS.every((f) => t[f.key] === draft[f.key]) && t.sidebar === draft.sidebar;
          return (
            <button key={p.id} type="button" role="listitem" className={`theme-preset${on ? " on" : ""}`} onClick={() => loadPreset(p)}>
              <span className="theme-preset__sw">
                <i style={{ background: t.primary }} /><i style={{ background: t.secondary }} /><i style={{ background: t.band }} /><i style={{ background: t.canvas }} />
              </span>
              <span className="theme-preset__name">{p.name}</span>
            </button>
          );
        })}
      </div>

      <div className="theme-ed__grid">
        <div className="theme-ed__fields">
          {THEME_FIELDS.map((f) => {
            const ok = !!normHex(text[f.key]);
            return (
              <div key={f.key} className={`theme-field${ok ? "" : " bad"}`}>
                <label className="theme-field__sw" title={`Pick ${f.label.toLowerCase()}`}>
                  <input type="color" value={draft[f.key]} onChange={(e) => setColour(f.key, e.target.value.toUpperCase())} aria-label={`${f.label} colour picker`} />
                  <span style={{ background: draft[f.key] }} />
                </label>
                <div className="theme-field__txt">
                  <b>{f.label}</b>
                  <span>{ok ? f.hint : "Use six hex digits, like #F94F10"}</span>
                </div>
                <input className="input theme-field__hex" value={text[f.key] ?? ""} spellCheck={false} maxLength={7}
                  onChange={(e) => setColour(f.key, e.target.value)}
                  onBlur={() => setText((t) => ({ ...t, [f.key]: draft[f.key] }))}
                  aria-label={`${f.label} hex code`} aria-invalid={!ok} />
                {draft[f.key] !== THEME_DEFAULT[f.key] && <button type="button" className="theme-field__undo" title="Back to the ZeniaFleets colour" onClick={() => setColour(f.key, THEME_DEFAULT[f.key])}>Reset</button>}
              </div>
            );
          })}
          <div className="theme-field theme-field--seg">
            <div className="theme-field__txt"><b>Sidebar style</b><span>Light band, the secondary colour, or a soft tint of the primary</span></div>
            <div className="seg">
              {SIDEBARS.map((o) => <button key={o.id} type="button" className={`seg__btn${draft.sidebar === o.id ? " on" : ""}`} onClick={() => setDraft((d) => ({ ...d, sidebar: o.id }))}>{o.label}</button>)}
            </div>
          </div>
        </div>

        <div className="theme-ed__side">
          <div className="sub" style={{ marginBottom: 6 }}>Live preview</div>
          <ThemePreview vars={vars} sidebar={draft.sidebar} />
          <div className="theme-checks">
            {checks.map((c) => (
              <div key={c.label} className="theme-check">
                <span className={`pill ${c.ratio >= c.min ? "ok" : "warn"}`}>{c.ratio >= c.min ? "Readable" : "Low contrast"}</span>
                <span className="theme-check__l">{c.label}</span>
                <span className="theme-check__r">{c.ratio.toFixed(1)}:1</span>
              </div>
            ))}
            <div className="sub" style={{ fontSize: 11.5 }}>Body text needs 4.5:1 and button text 3:1 (WCAG AA). Low contrast still saves; it only warns.</div>
          </div>
        </div>
      </div>

      <div className="theme-ed__foot">
        <button className="btn ghost" type="button" disabled={busy || isDefault && !saved} onClick={reset}>Reset to ZeniaFleets colours</button>
        <span style={{ flex: 1 }} />
        <button className="btn ghost" type="button" disabled={!dirty || busy} onClick={discard}>Discard</button>
        <button className="btn primary" type="button" disabled={!dirty || busy} onClick={save}>{busy ? "Saving…" : "Save theme"}</button>
      </div>
    </div>
  );
}

/** A miniature console painted only with the draft palette (scoped CSS variables). */
function ThemePreview({ vars, sidebar }) {
  return (
    <div className="tprev" style={vars} data-sidebar={sidebar}>
      <div className="tprev__side">
        <div className="tprev__brand"><span className="tprev__logo">Z</span><b>Zenia Mobility</b></div>
        <div className="tprev__link on"><i />Command Center<em>14</em></div>
        <div className="tprev__link"><i />Vehicles</div>
        <div className="tprev__link"><i />Drivers</div>
        <div className="tprev__link"><i />Bookings<em className="soft">5</em></div>
      </div>
      <div className="tprev__main">
        <div className="tprev__top"><b>Vehicles</b><span className="tprev__btn">Add vehicle</span></div>
        <div className="tprev__chips"><span className="on">Available 41</span><span>On trip 14</span><span>Blocked 3</span></div>
        <div className="tprev__tbl">
          <div className="tprev__th"><span>Vehicle</span><span>Driver</span><span>Status</span></div>
          <div className="tprev__tr"><span className="m">GJ01AB1234</span><span>Rahul K.</span><span className="tprev__pill"><i style={{ background: "var(--ok)" }} />On trip</span></div>
          <div className="tprev__tr"><span className="m">GJ05CD9981</span><span>none</span><span className="tprev__pill"><i style={{ background: "var(--warn)" }} />Expiring</span></div>
          <div className="tprev__tr"><span className="m">GJ01NP3301</span><span>none</span><span className="tprev__pill"><i style={{ background: "var(--bad)" }} />Overdue</span></div>
        </div>
        <div className="tprev__toast"><i style={{ background: "var(--ok)" }}>✓</i>Driver assigned to TRP-7104<span>Undo</span></div>
      </div>
    </div>
  );
}
