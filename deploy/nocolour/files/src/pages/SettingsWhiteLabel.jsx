import React, { useState } from "react";
import { api } from "../api.js";
import { useAsync } from "../components/bits.jsx";

/**
 * The SaaS control panel. An operator (e.g. Pulpit) rebrands the app as their
 * own, plugs in their own Google Maps key, and binds their domains. SMS / email
 * / WhatsApp providers are managed in the Notification Center.
 */
export default function SettingsWhiteLabel() {
  const brandQ = useAsync(() => api("/settings/branding"), []);
  const integQ = useAsync(() => api("/settings/integrations"), []);
  const domQ = useAsync(() => api("/settings/domains"), []);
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

      {brandQ.data && <Branding data={brandQ.data.branding} reload={brandQ.reload} onSaved={() => flash("Branding saved")} setErr={setErr} />}
      {integQ.data && <Integrations data={integQ.data} reload={integQ.reload} onSaved={() => flash("Integration saved")} setErr={setErr} />}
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
  const save = async () => { try { await api("/settings/branding", { method: "PUT", body: f }); reload(); onSaved(); } catch (e) { setErr(e.message); } };
  const pickLogo = (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    const r = new FileReader();
    r.onload = async () => { try { const j = await api("/settings/logo", { method: "POST", body: { image: r.result } }); setLogo(j.logo); onSaved(); } catch (er) { setErr(er.message); } };
    r.readAsDataURL(file);
  };

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Branding</h3>
      <div className="chiprow" style={{ gap: 20, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ width: 120, height: 120, border: "1px dashed var(--line-strong,#ccc)", borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", background: "#fff" }}>
            {logo ? <img src={logo} alt="logo" style={{ maxWidth: "100%", maxHeight: "100%" }} /> : <span className="sub">No logo</span>}
          </div>
          <label className="btn small" style={{ marginTop: 8, display: "inline-block", cursor: "pointer" }}>Upload<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={pickLogo} /></label>
        </div>
        <div style={{ flex: 1, minWidth: 260 }}>
          <div className="field-block"><label>Product name (shown in the apps)</label><input className="input" value={f.product_name} onChange={up("product_name")} placeholder="e.g. Acme Commute" /></div>
          <div className="chiprow" style={{ gap: 12 }}>
            <div className="field-block"><label>Primary colour</label><input className="input" type="color" value={f.primary_color} onChange={up("primary_color")} style={{ height: 40, padding: 4 }} /></div>
            <div className="field-block" style={{ flex: 1 }}><label>Login tagline</label><input className="input" value={f.login_tagline} onChange={up("login_tagline")} /></div>
          </div>
          <div className="chiprow" style={{ gap: 12 }}>
            <div className="field-block" style={{ flex: 1 }}><label>Support email</label><input className="input" value={f.support_email} onChange={up("support_email")} /></div>
            <div className="field-block" style={{ flex: 1 }}><label>Support phone</label><input className="input" value={f.support_phone} onChange={up("support_phone")} /></div>
          </div>
          <label className="chiprow" style={{ gap: 8, alignItems: "center", marginTop: 6 }}><input type="checkbox" checked={f.powered_by} onChange={(e) => setF({ ...f, powered_by: e.target.checked })} /> Show "powered by ZeniaFleets"</label>
          <div style={{ marginTop: 10 }}><button className="btn" style={{ background: "var(--indigo)" }} onClick={save}>Save branding</button></div>
        </div>
        <div style={{ width: 240 }}>
          <div className="sub" style={{ marginBottom: 6 }}>Live login preview</div>
          <div style={{ border: "1px solid var(--line)", borderRadius: 16, padding: 22, textAlign: "center", background: "#fff" }}>
            {logo
              ? <img src={logo} style={{ height: 44, objectFit: "contain" }} alt="" />
              : <div style={{ width: 44, height: 44, borderRadius: 12, margin: "0 auto", background: f.primary_color }} />}
            <div style={{ fontWeight: 700, marginTop: 12, fontSize: 16 }}>{f.product_name || "ZeniaFleets Commute"}</div>
            {f.login_tagline && <div className="sub" style={{ marginTop: 2 }}>{f.login_tagline}</div>}
            <div style={{ height: 36, borderRadius: 8, border: "1px solid var(--line)", margin: "16px 0 8px" }} />
            <div style={{ height: 40, borderRadius: 8, background: f.primary_color, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, fontSize: 14 }}>Send OTP</div>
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
      <div style={{ marginTop: 8 }}><button className="btn" style={{ background: "var(--indigo)" }} onClick={save}>Save integration</button></div>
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
