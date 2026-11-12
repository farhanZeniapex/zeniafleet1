import React, { useState } from "react";
import { api, inr } from "../api.js";
import { Modal, useAsync } from "../components/bits.jsx";

/**
 * Promo Code Builder.
 *
 * Build a code once and it works on the live site the instant it is saved: the
 * website's public /apply_coupon reads exactly these rows. Two shapes:
 *   · Fixed     : a flat ₹ amount off.
 *   · Percentage: a % off, optionally capped in rupees ("10% up to ₹200").
 * The per-rider carousel codes (PULPIT…) show here too, marked Auto, with their
 * issued → redeemed funnel so you can read whether the WhatsApp offer converts.
 */

const CATS = [
  { v: "ALL", label: "Any trip" },
  { v: "OutStation", label: "Outstation" },
  { v: "Rental", label: "Rental" },
  { v: "Local", label: "Local" },
];
const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const BLANK = {
  code: "", label: "", discount_type: "percent", discount: "", max_discount: "",
  coupon_for: "ALL", start_date: today(), end_date: plusDays(30), usage_limit: "", status: 1,
};

// What the customer will actually get: shown live in the builder and the table.
function offerText(p) {
  if (String(p.discount_type) === "percent") {
    return `${Number(p.discount) || 0}% off${Number(p.max_discount) > 0 ? ` up to ₹${Number(p.max_discount)}` : ""}`;
  }
  return `₹${Number(p.discount) || 0} off`;
}

export default function Promos() {
  const { loading, data, error, reload } = useAsync(() => api("/promos"), []);
  const [edit, setEdit] = useState(null); // BLANK-shaped object, or null
  const [copied, setCopied] = useState("");
  const [busyId, setBusyId] = useState(null);

  const promos = data?.promos || [];
  const s = data?.summary || {};

  const copy = (code) => {
    try { navigator.clipboard?.writeText(code); } catch { /* clipboard blocked */ }
    setCopied(code);
    setTimeout(() => setCopied(""), 1500);
  };

  const toggle = async (p) => {
    setBusyId(p.id);
    try {
      await api(`/promos/${p.id}`, { method: "PATCH", body: { status: p.status ? 0 : 1 } });
      reload();
    } finally { setBusyId(null); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Promo Codes</h1>
          <div className="sub">Build a code, share it, and it works on the live site the moment you save.</div>
        </div>
        <button className="btn" onClick={() => setEdit({ ...BLANK })}>+ New promo code</button>
      </div>

      {error && <div className="error-note">{error}</div>}

      <div className="stat-row" style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
        <Stat label="Total codes" value={s.total ?? "-"} />
        <Stat label="Active now" value={s.active ?? "-"} tone="ok" />
        <Stat label="Auto (WhatsApp)" value={s.auto ?? "-"} />
        <Stat label="Personal codes sent" value={s.issued ?? "-"} />
        <Stat label="Redeemed" value={s.redeemed ?? "-"} tone="accent" />
      </div>

      {loading && !promos.length ? (
        <div className="empty">Loading…</div>
      ) : !promos.length ? (
        <div className="empty">No promo codes yet. Click <b>New promo code</b> to build your first one.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Offer</th>
                <th>Applies to</th>
                <th>Validity</th>
                <th>Usage</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {promos.map((p) => (
                <tr key={p.id}>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <code style={{ fontWeight: 700, letterSpacing: 0.5 }}>{p.code}</code>
                      <button className="btn ghost small" title="Copy code" onClick={() => copy(p.code)}>
                        {copied === p.code ? "Copied" : "Copy"}
                      </button>
                      {p.auto && <span className="pill" title="Auto-generated for a rider by the WhatsApp carousel">Auto</span>}
                    </div>
                    {p.label && <div className="cmut" style={{ fontSize: 12, marginTop: 2 }}>{p.label}</div>}
                  </td>
                  <td>{offerText(p)}</td>
                  <td>{CATS.find((c) => c.v === p.coupon_for)?.label || p.coupon_for}</td>
                  <td style={{ whiteSpace: "nowrap", fontSize: 13 }}>
                    {String(p.start_date)}<br />→ {String(p.end_date)}
                  </td>
                  <td style={{ fontSize: 13 }}>
                    {p.auto
                      ? <span title="sent → redeemed">{p.issued ?? 0} sent · {p.redeemed ?? 0} used</span>
                      : <span>{p.used_count || 0}{p.usage_limit ? ` / ${p.usage_limit}` : " used"}</span>}
                  </td>
                  <td>
                    <span className={`pill ${p.live ? "ok" : p.status ? "warn" : "bad"}`}>
                      {p.live ? "Live" : p.status ? "Scheduled/expired" : "Off"}
                    </span>
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="btn ghost small" onClick={() => setEdit(toForm(p))}>Edit</button>{" "}
                    <button className="btn ghost small" disabled={busyId === p.id} onClick={() => toggle(p)}>
                      {p.status ? "Turn off" : "Turn on"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {edit && <Builder init={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function Stat({ label, value, tone }) {
  return (
    <div className="card" style={{ padding: "12px 16px", minWidth: 130 }}>
      <div className="cmut" style={{ fontSize: 12 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 700, color: tone === "ok" ? "#21a5a0" : tone === "accent" ? "#c98a2b" : "inherit" }}>{value}</div>
    </div>
  );
}

// Map a list row back into the editable form shape.
function toForm(p) {
  return {
    id: p.id,
    code: p.code,
    label: p.label || "",
    discount_type: p.discount_type === "percent" ? "percent" : "flat",
    discount: p.discount ?? "",
    max_discount: p.max_discount ?? "",
    coupon_for: p.coupon_for || "ALL",
    start_date: String(p.start_date || today()).slice(0, 10),
    end_date: String(p.end_date || plusDays(30)).slice(0, 10),
    usage_limit: p.usage_limit ?? "",
    status: p.status ? 1 : 0,
  };
}

function Builder({ init, onClose, onSaved }) {
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const editing = !!init.id;
  const set = (patch) => setF((s) => ({ ...s, ...patch }));
  const isPct = f.discount_type === "percent";

  const submit = async () => {
    setErr("");
    setBusy(true);
    try {
      const body = {
        code: f.code, label: f.label, coupon_for: f.coupon_for,
        discount_type: f.discount_type, discount: Number(f.discount),
        start_date: f.start_date, end_date: f.end_date,
        usage_limit: f.usage_limit === "" ? null : Number(f.usage_limit),
        status: f.status ? 1 : 0,
      };
      if (isPct) body.max_discount = f.max_discount === "" ? null : Number(f.max_discount);
      if (editing) await api(`/promos/${init.id}`, { method: "PATCH", body });
      else await api("/promos", { method: "POST", body });
      onSaved();
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };

  const codeClean = String(f.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

  return (
    <Modal
      title={editing ? `Edit ${init.code}` : "New promo code"}
      onClose={onClose}
      actions={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" onClick={submit} disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Create code"}</button>
        </>
      }
    >
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}

      <div className="form-grid">
        <div>
          <label className="field">Code {codeClean && <span className="cmut">· customers type {codeClean}</span>}</label>
          <input className="input" placeholder="e.g. DIWALI20" value={f.code}
            disabled={editing}
            onChange={(e) => set({ code: e.target.value })} style={{ textTransform: "uppercase", fontWeight: 700 }} />
        </div>
        <div>
          <label className="field">Name <span className="cmut">· internal, optional</span></label>
          <input className="input" placeholder="e.g. Diwali Sale" value={f.label} onChange={(e) => set({ label: e.target.value })} />
        </div>
      </div>

      {/* Fixed vs percentage: the core choice */}
      <div style={{ margin: "6px 0 10px" }}>
        <label className="field">Discount type</label>
        <div style={{ display: "inline-flex", border: "1px solid #d6dee6", borderRadius: 8, overflow: "hidden" }}>
          {[["percent", "Percentage %"], ["flat", "Fixed ₹"]].map(([v, lbl]) => (
            <button key={v} type="button" onClick={() => set({ discount_type: v })}
              style={{
                padding: "8px 16px", border: "none", cursor: "pointer", fontWeight: 600,
                background: f.discount_type === v ? "#21a5a0" : "#fff",
                color: f.discount_type === v ? "#fff" : "#5a6a79",
              }}>{lbl}</button>
          ))}
        </div>
      </div>

      <div className="form-grid">
        <div>
          <label className="field">{isPct ? "Percentage off" : "Amount off (₹)"}</label>
          <input className="input" type="number" min="1" step={isPct ? "1" : "0.01"} max={isPct ? "100" : undefined}
            placeholder={isPct ? "e.g. 10" : "e.g. 200"} value={f.discount} onChange={(e) => set({ discount: e.target.value })} />
        </div>
        {isPct && (
          <div>
            <label className="field">Max discount (₹) <span className="cmut">· cap, optional</span></label>
            <input className="input" type="number" min="0" step="1" placeholder="e.g. 200: blank = no cap"
              value={f.max_discount} onChange={(e) => set({ max_discount: e.target.value })} />
          </div>
        )}
        <div>
          <label className="field">Applies to</label>
          <select className="input" value={f.coupon_for} onChange={(e) => set({ coupon_for: e.target.value })}>
            {CATS.map((c) => <option key={c.v} value={c.v}>{c.label}</option>)}
          </select>
        </div>
      </div>

      <div className="form-grid">
        <div>
          <label className="field">Starts</label>
          <input className="input" type="date" value={f.start_date} onChange={(e) => set({ start_date: e.target.value })} />
        </div>
        <div>
          <label className="field">Expires</label>
          <input className="input" type="date" value={f.end_date} onChange={(e) => set({ end_date: e.target.value })} />
        </div>
        <div>
          <label className="field">Usage limit <span className="cmut">· blank = unlimited</span></label>
          <input className="input" type="number" min="1" step="1" placeholder="e.g. 100" value={f.usage_limit} onChange={(e) => set({ usage_limit: e.target.value })} />
        </div>
      </div>

      <label className="field" style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", marginTop: 4 }}>
        <input type="checkbox" checked={!!f.status} onChange={(e) => set({ status: e.target.checked ? 1 : 0 })} />
        Active (customers can use it right away)
      </label>

      {/* Live preview so the builder is self-explanatory */}
      <div className="cmut" style={{ marginTop: 12, padding: "10px 12px", background: "#f4f8f8", borderRadius: 8 }}>
        Customer sees: <b style={{ color: "#21a5a0" }}>{offerText(f)}</b>
        {" · "}{CATS.find((c) => c.v === f.coupon_for)?.label}
        {f.usage_limit ? ` · first ${f.usage_limit} customers` : ""}
      </div>
    </Modal>
  );
}
