import React from "react";
import { useNavigate } from "react-router-dom";

/**
 * Shared Government Contracts UI primitives.
 * Navy accent (#1e3a8a) per the design tokens; pill palette lifted from
 * GovEngine.pill() so every status reads the same as the handoff.
 */
export const PILL = {
  Running: ["#dcfce7", "#15803d"], Paid: ["#dcfce7", "#15803d"], Won: ["#dcfce7", "#15803d"],
  Active: ["#dcfce7", "#15803d"], Matched: ["#dcfce7", "#15803d"], Complete: ["#dcfce7", "#15803d"],
  "Signed ✓": ["#dcfce7", "#15803d"], Available: ["#dcfce7", "#15803d"],
  Completed: ["#e2e8f0", "#475569"], Released: ["#e2e8f0", "#475569"],
  Found: ["#f1f5f9", "#64748b"], Draft: ["#f1f5f9", "#64748b"], Dropped: ["#f1f5f9", "#94a3b8"],
  "Not Started": ["#f1f5f9", "#94a3b8"],
  Submitted: ["#dbeafe", "#1d4ed8"], "On Trip": ["#dbeafe", "#1d4ed8"],
  "Under Process": ["#e0e7ff", "#4338ca"], Ready: ["#cffafe", "#0e7490"],
  "Pending Approval": ["#fef3c7", "#b45309"], Pending: ["#fef3c7", "#b45309"],
  Due: ["#fef3c7", "#b45309"], "Sign pending": ["#fef3c7", "#b45309"],
  "Under Preparation": ["#fef9c3", "#a16207"],
  "Partly Paid": ["#ffedd5", "#c2410c"], Expiring: ["#ffedd5", "#c2410c"], Partial: ["#ffedd5", "#c2410c"],
  "Expiring Documents": ["#ffedd5", "#c2410c"],
  Lost: ["#fee2e2", "#b91c1c"], Missing: ["#fee2e2", "#b91c1c"], Rejected: ["#fee2e2", "#b91c1c"],
  Expired: ["#fee2e2", "#b91c1c"], Blocked: ["#fee2e2", "#b91c1c"], Overdue: ["#fee2e2", "#b91c1c"],
  "Under Maintenance": ["#fee2e2", "#b91c1c"],
};

export function Pill({ children }) {
  const [bg, color] = PILL[children] || ["#f1f5f9", "#64748b"];
  return <span className="gpill" style={{ background: bg, color }}>{children}</span>;
}

export const inr = (n) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");
export const inrShort = (n) => {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 100000) return "₹" + (v / 100000).toFixed(2).replace(/\.00$/, "") + "L";
  return inr(v);
};
export const dmy = (d) => {
  if (!d) return "—";
  const x = new Date(d);
  if (isNaN(x)) return String(d);
  return `${String(x.getDate()).padStart(2, "0")} ${x.toLocaleString("en-GB", { month: "short" })} ${String(x.getFullYear()).slice(2)}`;
};

/** KPI strip. A tile with `to` or `onPick` becomes a real click-through. */
export function GovKpis({ items = [], onPick }) {
  const nav = useNavigate();
  return (
    <div className="gkpis">
      {items.map((k, i) => {
        const clickable = !!(k.to || onPick);
        const value = k.money ? inrShort(k.val) : k.val;
        return (
          <button
            key={i}
            className={`gkpi${clickable ? " gkpi--go" : ""}`}
            style={{ borderTopColor: k.accent || "#1e3a8a" }}
            disabled={!clickable}
            onClick={() => (k.to ? nav(k.to) : onPick && onPick(k))}
          >
            <span className="gkpi__label">{k.label}</span>
            <span className="gkpi__val" style={{ color: k.accent || "#0f172a" }}>{value}</span>
            <span className="gkpi__sub">{k.sub}</span>
          </button>
        );
      })}
    </div>
  );
}

export function GovHead({ crumb, title, sub, actions, onBack }) {
  return (
    <div className="ghead">
      {crumb && <div className="gcrumb">{crumb}</div>}
      <div className="ghead__row">
        <div>
          {onBack && <button className="btn ghost small" style={{ marginBottom: 8 }} onClick={onBack}>‹ Back</button>}
          <h1>{title}</h1>
          {sub && <div className="sub">{sub}</div>}
        </div>
        {actions && <div className="ghead__actions">{actions}</div>}
      </div>
    </div>
  );
}

export function GovCard({ title, sub, right, children, pad }) {
  return (
    <div className="gcard">
      {(title || right) && (
        <div className="gcard__head">
          <div>
            <div className="gcard__title">{title}</div>
            {sub && <div className="gcard__sub">{sub}</div>}
          </div>
          {right}
        </div>
      )}
      <div style={pad ? { padding: "0 18px 16px" } : undefined}>{children}</div>
    </div>
  );
}

/** Table where a row can be clicked to drill in. */
export function GovTable({ cols, rows, onRow, empty = "Nothing here yet." }) {
  return (
    <div className="gtable-wrap">
      <table className="gtable">
        <thead><tr>{cols.map((c, i) => <th key={i} className={c.num ? "num" : ""}>{c.label || c}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={onRow ? "gtable__row--go" : ""} onClick={onRow ? () => onRow(r.__row ?? i) : undefined}>
              {r.cells.map((c, j) => <td key={j} className={cols[j] && cols[j].num ? "num" : ""}>{c}</td>)}
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={cols.length} className="empty">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function Tabs({ items, value, onPick }) {
  return (
    <div className="gtabs">
      {items.map((t) => {
        const label = t.label || t;
        return (
          <button key={label} className={`gtab${label === value ? " gtab--on" : ""}`} onClick={() => onPick(label)}>
            {label}{t.count != null && <span className="gtab__n">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function InfoGrid({ items }) {
  return (
    <div className="ginfo">
      {items.map((it, i) => (
        <div key={i} className="ginfo__row">
          <span className="ginfo__k">{it.k}</span>
          <span className={`ginfo__v${it.mono ? " mono" : ""}`}>{it.v}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Link out to the Enterprise Core master that owns this record.
 *
 * Since Phase B the Government screens are consumer views: identity and
 * statutory dates are rendered here but edited in the master, so there is
 * exactly one place a correction can be made.
 */
export function MasterLink({ to, children = "Open in Master" }) {
  // Master screens opened from here carry ?ws=gov_contracts, so the shell stays
  // in Government Contracts (guest view) instead of flipping to Enterprise Core.
  const href = to && to.startsWith("/core") && !to.includes("ws=")
    ? `${to}${to.includes("?") ? "&" : "?"}ws=gov_contracts`
    : to;
  return <a className="gmasterlink" href={href} onClick={(e) => { e.stopPropagation(); }}>{children} ↗</a>;
}

/** KM / completion meter — amber at 80%, red at 100%. */
export function Meter({ pct }) {
  const p = Math.min(100, Math.max(0, Number(pct) || 0));
  const color = p >= 100 ? "#dc2626" : p >= 80 ? "#d97706" : "#1e3a8a";
  return (
    <div className="gmeter"><div className="gmeter__fill" style={{ width: `${p}%`, background: color }} /></div>
  );
}

/**
 * ADD A MASTER ROW WITHOUT LEAVING GOVERNMENT.
 *
 * Since Phase B these screens read the Enterprise Core masters, and the design
 * note in this doc's screenshots is exactly that: "We can Add vehicle from
 * here, data goes to Master only but we can show the form here."
 *
 * So the form lives here and the POST goes to the master endpoint — one
 * registry, no second copy of a vendor or a cab that Government alone can see.
 */
export function GovAddModal({ title, sub, fields, initial, endpoint, onClose, onSaved }) {
  const [f, setF] = React.useState(() => ({ ...initial }));
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");

  // A <select> with an empty value RENDERS its first option but SAVES nothing —
  // which is how a cab reached the master with no category at all. Options
  // often arrive a tick after the modal opens, so adopt the first one as soon
  // as it exists, unless the list offers a real blank ("— none —").
  React.useEffect(() => {
    setF((s) => {
      let next = s;
      for (const [k, , type, , opts] of fields) {
        if (type !== "select" || !opts || !opts.length) continue;
        if (s[k] !== "" && s[k] != null) continue;
        const first = opts[0];
        const val = Array.isArray(first) ? first[0] : first;
        if (val === "") continue;               // the list has its own blank — leave it
        if (next === s) next = { ...s };
        next[k] = val;
      }
      return next;
    });
  }, [fields]);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const digits10 = (s) => String(s ?? "").replace(/\D+/g, "").slice(0, 10);
  const required = fields.filter(([, , , req]) => req).map(([k]) => k);
  const phoneBad = fields.some(([k, , type]) => type === "mobile" && f[k] && digits10(f[k]).length !== 10);
  const ready = required.every((k) => String(f[k] || "").trim()) && !phoneBad;

  const save = async () => {
    setBusy(true); setErr("");
    try { await onSaved(f); } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {sub && <div className="gmodal__sub">{sub}</div>}
        <div className="gform">
          {fields.map(([k, label, type, req, opts]) => (
            <label key={k} style={type === "wide" ? { gridColumn: "1 / -1" } : undefined}>
              {label}{req ? " *" : ""}
              {type === "select" ? (
                <select className="input" value={f[k] ?? ""} onChange={(e) => set(k, e.target.value)}>
                  {(opts || []).map((o) => Array.isArray(o)
                    ? <option key={o[0]} value={o[0]}>{o[1]}</option>
                    : <option key={o} value={o}>{o}</option>)}
                </select>
              ) : type === "mobile" ? (
                <input className="input" inputMode="numeric" maxLength={10} placeholder="10-digit mobile"
                  value={f[k] ?? ""} onChange={(e) => set(k, digits10(e.target.value))} />
              ) : (
                <input className="input" type={type === "date" ? "date" : "text"} value={f[k] ?? ""} onChange={(e) => set(k, e.target.value)} />
              )}
            </label>
          ))}
        </div>
        {phoneBad && <div className="gnote gnote--warn">Mobile number needs 10 digits.</div>}
        {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}
        <div className="gmodal__foot">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={!ready || busy} onClick={save}>{busy ? "Saving…" : "Save to master"}</button>
        </div>
      </div>
    </div>
  );
}
