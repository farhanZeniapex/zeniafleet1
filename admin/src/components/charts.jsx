import React from "react";

/**
 * Charts: dependency-free SVG, themed from the design tokens.
 * Reusable across every module: dashboards, finance, vendors, tracking.
 *
 *   <Sparkline data={[3,5,4,8]} />
 *   <BarChart data={[{ label: "Mon", value: 12 }]} format={(v) => v + " cars"} />
 *   <DonutChart segments={[{ label: "Available", value: 8, color: "var(--ok)" }]} centerLabel="Fleet" />
 *   <LineChart series={[{ name: "Revenue", data: [...], color: "var(--c1)" }]} labels={[...]} />
 *   <HBarList items={[{ label: "GJ01YT0001", value: 42000 }]} format={rupees} />
 */

const PALETTE = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)"];
export const chartColor = (i) => PALETTE[i % PALETTE.length];

function niceMax(v) {
  if (!v || v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * p;
}

/** Tiny trend line for stat cards. Fills under the curve softly. */
export function Sparkline({ data = [], color = "var(--brand)", width = 160, height = 34, fill = true, strokeWidth = 2, stretch = true }) {
  const pts = (data || []).map(Number).filter((n) => !Number.isNaN(n));
  const id = React.useId();
  if (pts.length < 2) return <svg width={stretch ? "100%" : width} height={height} aria-hidden="true" />;
  const max = Math.max(...pts), min = Math.min(...pts);
  const span = max - min || 1;
  const step = width / (pts.length - 1);
  const xy = pts.map((v, i) => [i * step, height - 4 - ((v - min) / span) * (height - 8)]);
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const area = `${d} L${width} ${height} L0 ${height} Z`;
  // `stretch` lets the line fill whatever width the card gives it; the stroke
  // stays crisp thanks to non-scaling-stroke.
  return (
    <svg width={stretch ? "100%" : width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio={stretch ? "none" : "xMidYMid meet"} aria-hidden="true" style={{ overflow: "visible", display: "block" }}>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity=".26" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <path d={area} fill={`url(#${id})`} />}
      <path d={d} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {!stretch && <circle cx={xy[xy.length - 1][0]} cy={xy[xy.length - 1][1]} r="2.6" fill={color} stroke="#fff" strokeWidth="1.5" />}
    </svg>
  );
}

/** Vertical bars with a light grid, hover tooltip and optional per-bar colours. */
export function BarChart({ data = [], height = 200, format = (v) => v, color = "var(--brand)", radius = 6, showValues = false, maxTicks = 4, barWidthRatio = .62 }) {
  const [tip, setTip] = React.useState(null);
  const W = 600, H = height, padL = 34, padR = 8, padT = 10, padB = 26;
  const values = data.map((d) => Number(d.value) || 0);
  const max = niceMax(Math.max(...values, 0));
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const slot = data.length ? innerW / data.length : innerW;
  const bw = Math.max(6, Math.min(44, slot * barWidthRatio));
  const y = (v) => padT + innerH - (v / max) * innerH;
  const ticks = Array.from({ length: maxTicks + 1 }, (_, i) => (max / maxTicks) * i);
  const labelEvery = Math.max(1, Math.ceil(data.length / 12));
  return (
    <div className="chart" onMouseLeave={() => setTip(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height }}>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--c-grid)" strokeDasharray={i === 0 ? "" : "3 4"} />
            <text x={padL - 8} y={y(t) + 3.5} textAnchor="end" className="chart__axis">{format(t, true)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const v = Number(d.value) || 0;
          const x = padL + i * slot + (slot - bw) / 2;
          const h = Math.max(v > 0 ? 2 : 0, innerH - (y(v) - padT));
          return (
            <g key={i}>
              <rect x={padL + i * slot} y={padT} width={slot} height={innerH} fill="transparent"
                onMouseEnter={(e) => setTip({ i, x: ((x + bw / 2) / W) * 100, y: ((y(v)) / H) * 100 })} />
              <rect className="chart__bar" x={x} y={y(v)} width={bw} height={h} rx={Math.min(radius, bw / 2)} fill={d.color || color} style={{ animationDelay: `${i * 18}ms` }} />
              {showValues && v > 0 && <text x={x + bw / 2} y={y(v) - 5} textAnchor="middle" className="chart__axis" style={{ fill: "var(--text-3)", fontWeight: 600 }}>{format(v, true)}</text>}
              {i % labelEvery === 0 && <text x={padL + i * slot + slot / 2} y={H - 8} textAnchor="middle" className="chart__axis">{d.label}</text>}
            </g>
          );
        })}
      </svg>
      {tip != null && data[tip.i] && (
        <div className="chart__tip" style={{ left: `${tip.x}%`, top: `${tip.y}%` }}>
          {data[tip.i].tip || data[tip.i].label}<b>{format(Number(data[tip.i].value) || 0)}</b>
        </div>
      )}
    </div>
  );
}

/** Smooth multi-series line/area chart. */
export function LineChart({ series = [], labels = [], height = 200, format = (v) => v, area = true, maxTicks = 4 }) {
  const [hi, setHi] = React.useState(null);
  const W = 600, H = height, padL = 36, padR = 10, padT = 10, padB = 26;
  const all = series.flatMap((s) => s.data.map(Number));
  const max = niceMax(Math.max(...all, 0));
  const n = Math.max(...series.map((s) => s.data.length), labels.length, 2);
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const x = (i) => padL + (i / (n - 1)) * innerW;
  const y = (v) => padT + innerH - ((Number(v) || 0) / max) * innerH;
  const ticks = Array.from({ length: maxTicks + 1 }, (_, i) => (max / maxTicks) * i);
  const path = (data) => {
    const pts = data.map((v, i) => [x(i), y(v)]);
    if (pts.length < 2) return "";
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      const cx = (x0 + x1) / 2;
      d += ` C${cx} ${y0}, ${cx} ${y1}, ${x1} ${y1}`;
    }
    return d;
  };
  const uid = React.useId();
  const labelEvery = Math.max(1, Math.ceil(n / 10));
  return (
    <div className="chart" onMouseLeave={() => setHi(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height }}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; const i = Math.round(((px - padL) / innerW) * (n - 1)); setHi(Math.max(0, Math.min(n - 1, i))); }}>
        <defs>
          {series.map((s, si) => (
            <linearGradient key={si} id={`${uid}-${si}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={s.color || chartColor(si)} stopOpacity=".22" />
              <stop offset="100%" stopColor={s.color || chartColor(si)} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--c-grid)" strokeDasharray={i === 0 ? "" : "3 4"} />
            <text x={padL - 8} y={y(t) + 3.5} textAnchor="end" className="chart__axis">{format(t, true)}</text>
          </g>
        ))}
        {labels.map((l, i) => (i % labelEvery === 0 ? <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="chart__axis">{l}</text> : null))}
        {series.map((s, si) => {
          const d = path(s.data);
          const c = s.color || chartColor(si);
          return (
            <g key={si}>
              {area && d && <path d={`${d} L${x(s.data.length - 1)} ${padT + innerH} L${x(0)} ${padT + innerH} Z`} fill={`url(#${uid}-${si})`} />}
              <path d={d} className="chart__line" stroke={c} style={{ strokeDasharray: 2000, strokeDashoffset: 2000, animation: "ds-dash 1.4s var(--ease-out) forwards" }} />
              {hi != null && s.data[hi] != null && <circle className="chart__dot" cx={x(hi)} cy={y(s.data[hi])} r="4.5" fill={c} stroke="#fff" strokeWidth="2" />}
            </g>
          );
        })}
        {hi != null && <line x1={x(hi)} x2={x(hi)} y1={padT} y2={padT + innerH} stroke="var(--line-strong)" strokeDasharray="3 3" />}
      </svg>
      {hi != null && (
        <div className="chart__tip" style={{ left: `${(x(hi) / W) * 100}%`, top: `${(padT / H) * 100}%` }}>
          {labels[hi]}{series.map((s, si) => <span key={si} style={{ marginLeft: 6 }}>{series.length > 1 ? s.name + ":" : ""}<b>{format(Number(s.data[hi]) || 0)}</b></span>)}
        </div>
      )}
    </div>
  );
}

/** Donut with a centre label and an inline legend. */
export function DonutChart({ segments = [], size = 160, thickness = 18, centerValue, centerLabel, legend = true, format = (v) => v }) {
  const sum = segments.reduce((s, x) => s + (Number(x.value) || 0), 0);
  const total = sum || 1; // divisor only; an empty chart still shows 0 in the middle
  const r = (size - thickness) / 2, c = size / 2, circ = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="u-flex" style={{ gap: 18, alignItems: "center", flexWrap: "wrap" }}>
      <div className="chart" style={{ width: size, height: size, flex: "0 0 auto" }}>
        <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
          <circle cx={c} cy={c} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={thickness} />
          {segments.map((s, i) => {
            const v = Number(s.value) || 0;
            const len = (v / total) * circ;
            const el = (
              <circle key={i} cx={c} cy={c} r={r} fill="none" stroke={s.color || chartColor(i)} strokeWidth={thickness}
                strokeDasharray={`${Math.max(0, len - 2)} ${circ}`} strokeDashoffset={-acc} strokeLinecap="round"
                transform={`rotate(-90 ${c} ${c})`} style={{ transition: "stroke-dasharray .6s var(--ease-out)" }} />
            );
            acc += len;
            return el;
          })}
        </svg>
        <div className="donut__center">
          <b>{centerValue != null ? centerValue : format(sum)}</b>
          {centerLabel && <span>{centerLabel}</span>}
        </div>
      </div>
      {legend && (
        <div className="chart__legend" style={{ flexDirection: "column", gap: 8, marginTop: 0 }}>
          {segments.map((s, i) => (
            <div key={i}><i style={{ background: s.color || chartColor(i) }} />{s.label}<b>{format(Number(s.value) || 0)}</b><span style={{ color: "var(--text-4)", marginLeft: 6 }}>{Math.round(((Number(s.value) || 0) / total) * 100)}%</span></div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Ranked horizontal bars (top vehicles, top vendors). */
export function HBarList({ items = [], format = (v) => v, color = "var(--brand)", max: maxProp }) {
  const max = maxProp || Math.max(...items.map((i) => Number(i.value) || 0), 1);
  return (
    <div className="list list--tight">
      {items.map((it, i) => (
        <div key={i} className="list__row" style={{ display: "grid", gridTemplateColumns: "auto minmax(0,1fr) auto", gap: 12, alignItems: "center" }}>
          <span className={`rank ${i === 0 ? "rank--1" : ""}`}>{i + 1}</span>
          <div style={{ minWidth: 0 }}>
            <div className="u-between" style={{ gap: 10 }}>
              <b className="u-ellipsis" style={{ fontSize: 13 }}>{it.label}</b>
              <span className="num" style={{ fontSize: 12.5, fontWeight: 650, color: "var(--text-1)" }}>{format(Number(it.value) || 0)}</span>
            </div>
            {it.sub && <small className="sub" style={{ fontSize: 11.5 }}>{it.sub}</small>}
            <div className="progress" style={{ marginTop: 6, height: 6 }}><span style={{ width: `${Math.round(((Number(it.value) || 0) / max) * 100)}%`, background: it.color || color }} /></div>
          </div>
          <span />
        </div>
      ))}
    </div>
  );
}
