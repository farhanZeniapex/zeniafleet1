import React from "react";

// Enterprise-Core status tones (design tokens) → [bg, color]
export const TONE = {
  ok: ["#f0fbf1", "#16a34a"],
  warn: ["#fef6ec", "#d97706"],
  bad: ["#fef2f4", "#e11d48"],
  info: ["#eef4ff", "#2563eb"],
  mut: ["#f4f6f9", "#64748b"],
  muted: ["#f4f6f9", "#64748b"],
  teal: ["#effcf9", "#0d9488"],
  violet: ["#f4f0ff", "#7c3aed"],
  navy: ["#eef2ff", "#1e3a8a"],
  orange: ["#fff7ed", "#ea580c"],
};

// workspace pills: the "used across workspaces" language
export const WS = {
  fleet: ["#effcf9", "#0d9488", "Fleet Ops"],
  corporate: ["#f4f0ff", "#7c3aed", "Corporate"],
  gov: ["#eef2ff", "#1e3a8a", "Government"],
  rental: ["#fff7ed", "#ea580c", "Rental"],
  core: ["#f4f6f9", "#475569", "Core"],
};

export function Pill({ tone = "mut", children }) {
  const [bg, color] = TONE[tone] || TONE.mut;
  return <span className="cpill" style={{ background: bg, color }}>{children}</span>;
}

export function WsPill({ ws }) {
  const m = WS[ws] || WS.core;
  return <span className="cpill" style={{ background: m[0], color: m[1] }}>{m[2]}</span>;
}

// render one API cell: {t,s} plain · {pill,tone} status · {ws} workspace
export function Cell({ c }) {
  if (!c) return <span className="cmut">-</span>;
  if (c.ws) return <WsPill ws={c.ws} />;
  if (c.pill !== undefined) return <Pill tone={c.tone}>{c.pill}</Pill>;
  return (
    <span className="ccell">
      <span className="ccell__t">{c.t}</span>
      {c.s ? <span className="ccell__s">{c.s}</span> : null}
    </span>
  );
}

export function Kpi({ t, v, s, accent }) {
  return (
    <div className="ckpi">
      <div className="ckpi__t">{t}</div>
      <div className="ckpi__v" style={accent ? { color: accent } : undefined}>{v}</div>
      {s ? <div className="ckpi__s">{s}</div> : null}
    </div>
  );
}

export function Bars({ block }) {
  return (
    <div className="cbars">
      <div className="cbars__title">{block.title}</div>
      {block.items.map((it, i) => (
        <div key={i} className="cbar">
          <div className="cbar__label">{it.label}</div>
          <div className="cbar__track"><span style={{ width: it.w, background: it.color }} /></div>
          <div className="cbar__amt">{it.amt}</div>
        </div>
      ))}
    </div>
  );
}

export function CoreTable({ table }) {
  return (
    <div className="ccard">
      <div className="ccard__head">
        <div className="ccard__title">{table.title}</div>
        {table.sub ? <div className="ccard__sub">{table.sub}</div> : null}
      </div>
      <div className="table-wrap">
        <table className="ctable">
          <thead><tr>{table.cols.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>
            {!table.rows.length && table.empty ? <tr><td colSpan={table.cols.length} className="cmut">{table.empty}</td></tr> : null}
            {table.rows.map((row, ri) => (
              <tr key={ri}>{row.map((c, ci) => <td key={ci}><Cell c={c} /></td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
