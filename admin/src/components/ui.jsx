import React from "react";
import Icon from "../icons.jsx";
import { Sparkline } from "./charts.jsx";

/**
 * ZeniaFleets UI kit: the reusable building blocks every module composes.
 * Pure presentational React over the design-system CSS (theme/components.css).
 *
 *   <PageHeader title="Vendors" sub="..." actions={<Button primary>Onboard</Button>} />
 *   <StatCard label="On trip now" value={7} icon="car" tone="info" delta={+12} spark={[..]} />
 *   <Card title="Fleet status" sub="live" actions={...}>...</Card>
 *   <Segmented value={tab} onChange={setTab} options={[{ value: "a", label: "A", count: 3 }]} />
 *   <Dropdown trigger={<button/>}>...<MenuItem icon="edit">Edit</MenuItem></Dropdown>
 *   <Switch checked onChange /> <Progress value={40} tone="ok" /> <Avatar name="Sai Travels" />
 *   <EmptyState icon="inbox" title="Nothing here" hint="..." action={<Button/>} />
 *   <Skeleton lines={3} /> <Badge tone="ok">Approved</Badge>
 */

export function PageHeader({ title, sub, crumbs, actions, children }) {
  return (
    <div className="page-head">
      <div style={{ minWidth: 0 }}>
        {crumbs && crumbs.length > 0 && (
          <div className="page-crumbs">
            {crumbs.map((c, i) => <React.Fragment key={i}>{i > 0 && <Icon name="chevronRight" size={12} />}{i === crumbs.length - 1 ? <b>{c}</b> : <span>{c}</span>}</React.Fragment>)}
          </div>
        )}
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
        {children}
      </div>
      {actions && <div className="page-head__actions">{actions}</div>}
    </div>
  );
}

export function Card({ title, sub, actions, icon, tone, flush, lift, glass, className = "", style, children, foot }) {
  const cls = ["card", flush ? "card--flush" : "", lift ? "card--lift" : "", glass ? "card--glass" : "", tone ? `card--tone-${tone}` : "", className].filter(Boolean).join(" ");
  return (
    <div className={cls} style={style}>
      {(title || actions) && (
        <div className="card__head" style={flush ? { margin: 0, padding: "16px 20px 12px", borderBottom: "1px solid var(--line-2)" } : undefined}>
          <div style={{ minWidth: 0 }}>
            <div className="card__title">{icon && <span className="sc__icon" style={{ width: 28, height: 28, borderRadius: 8 }}><Icon name={icon} size={15} /></span>}{title}</div>
            {sub && <div className="card__sub">{sub}</div>}
          </div>
          {actions && <div className="card__actions">{actions}</div>}
        </div>
      )}
      {children}
      {foot && <div className="card__foot">{foot}</div>}
    </div>
  );
}

const TONE_ALIAS = { danger: "bad", good: "ok", success: "ok", warning: "warn", error: "bad", brand: "brand" };
const normTone = (t) => (t ? TONE_ALIAS[t] || t : "");

/**
 * The KPI widget. `delta` is a signed percentage (or any number) shown as a
 * green/red pill; `spark` is an array of numbers drawn as a small trend line.
 * Clickable when `to` (router path) or `onClick` is given.
 */
export function StatCard({ label, value, icon, tone, delta, deltaLabel, sub, spark, sparkColor, to, onClick, compact, bar, loading, className = "" }) {
  const t = normTone(tone);
  const cls = ["sc", t ? `sc--${t}` : "", (to || onClick) ? "sc--click" : "", spark ? "sc--spark" : "", compact ? "sc--compact" : "", className].filter(Boolean).join(" ");
  const body = (
    <>
      <div className="sc__top">
        <span className="sc__label">{label}</span>
        {icon && <span className="sc__icon"><Icon name={icon} size={17} /></span>}
      </div>
      {loading ? <div className="skel skel--title" style={{ width: "50%", height: 24 }} /> : <div className={`sc__value ${compact ? "sc__value--sm" : ""}`}>{value ?? "-"}</div>}
      {(delta != null || sub || deltaLabel) && (
        <div className="sc__foot">
          {delta != null && (
            <span className={`sc__delta ${delta > 0 ? "up" : delta < 0 ? "down" : "flat"}`}>
              <Icon name={delta > 0 ? "arrowUpRight" : delta < 0 ? "arrowDownRight" : "minus"} size={11} strokeWidth={2.4} />
              {Math.abs(Number(delta)).toLocaleString("en-IN", { maximumFractionDigits: 1 })}{typeof delta === "number" && Math.abs(delta) <= 100 && !Number.isInteger(delta) ? "%" : typeof delta === "number" ? "%" : ""}
            </span>
          )}
          {(deltaLabel || sub) && <span className="sc__sub">{deltaLabel || sub}</span>}
        </div>
      )}
      {bar != null && <div className="sc__bar"><span style={{ width: `${Math.max(0, Math.min(100, bar))}%` }} /></div>}
      {spark && spark.length > 1 && <div className="sc__spark"><Sparkline data={spark} color={sparkColor || "var(--sc-accent)"} /></div>}
    </>
  );
  if (to) return <a className={cls} href={to} onClick={(e) => { if (onClick) { e.preventDefault(); onClick(e); } }}>{body}</a>;
  if (onClick) return <button type="button" className={cls} onClick={onClick}>{body}</button>;
  return <div className={cls}>{body}</div>;
}

/** `cols` pins the column count (6 → 3 → 2 as the screen narrows); omit for auto-fit. */
export function StatGrid({ children, tight, cols, style }) {
  return <div className={`kpi-row ${tight ? "tight" : ""} ${cols ? `kpi-row--${cols}` : ""}`} style={style}>{children}</div>;
}

export function Badge({ tone = "muted", dot, live, tiny, children, style }) {
  return <span className={`pill ${normTone(tone)} ${dot ? "dot" : ""} ${live ? "live" : ""} ${tiny ? "tiny" : ""}`} style={style}>{children}</span>;
}

export function Button({ primary, ghost, soft, danger, ink, link, plain, small, tiny, lg, icon, iconRight, block, busy, className = "", children, ...rest }) {
  const cls = ["btn", primary ? "primary" : "", ghost ? "ghost" : "", soft ? "soft" : "", danger ? "danger" : "", ink ? "ink" : "", link ? "link" : "", plain ? "plain" : "",
    small ? "small" : "", tiny ? "tiny" : "", lg ? "lg" : "", block ? "block" : "", !children && icon ? "icon" : "", className].filter(Boolean).join(" ");
  return (
    <button type="button" className={cls} disabled={rest.disabled || busy} {...rest}>
      {busy ? <span className="spin" /> : icon ? <Icon name={icon} size={small || tiny ? 14 : 16} /> : null}
      {children}
      {iconRight && <Icon name={iconRight} size={small || tiny ? 14 : 16} />}
    </button>
  );
}

export function IconButton({ icon, label, small, tiny, className = "", ...rest }) {
  return <button type="button" className={`btn icon ${small ? "small" : ""} ${tiny ? "tiny" : ""} ${className}`} aria-label={label} title={label} {...rest}><Icon name={icon} size={small || tiny ? 14 : 16} /></button>;
}

/** Segmented control: `options` = [{ value, label, count?, icon? }]. */
export function Segmented({ value, onChange, options, small, className = "" }) {
  return (
    <div className={`seg ${small ? "seg--sm" : ""} ${className}`} role="tablist">
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={value === o.value} className={`seg__btn ${value === o.value ? "on" : ""}`} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={14} />}
          {o.label}
          {o.count != null && <span className="pill tiny" style={{ marginLeft: 2, background: value === o.value ? "var(--brand-50)" : "var(--surface)", color: value === o.value ? "var(--brand-700)" : "var(--text-3)" }}>{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Tabs as used by the rental screens: `.tabs` container + `.ph-chip` buttons. */
export function Tabs({ value, onChange, options }) {
  return (
    <div className="tabs" role="tablist">
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={value === o.value} className={`ph-chip ${value === o.value ? "on" : ""}`} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={14} />}{o.label}{o.count != null && <span className="n">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Click-outside + Escape aware dropdown. `trigger` receives {open}. */
export function Dropdown({ trigger, children, align = "right", wide, className = "", onOpenChange }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef(null);
  React.useEffect(() => {
    if (!open) return;
    const down = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", esc); };
  }, [open]);
  React.useEffect(() => { onOpenChange?.(open); }, [open]); // eslint-disable-line
  return (
    <div className={`dd ${className}`} ref={ref}>
      <div onClick={() => setOpen((o) => !o)} style={{ display: "inline-flex" }}>{typeof trigger === "function" ? trigger({ open }) : trigger}</div>
      {open && (
        <div className={`dd__menu ${align === "left" ? "dd__menu--left" : ""} ${wide ? "dd__menu--wide" : ""}`} onClick={(e) => { if (e.target.closest("[data-close]")) setOpen(false); }}>
          {typeof children === "function" ? children({ close: () => setOpen(false) }) : children}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ icon, danger, sub, onClick, to, children, close = true }) {
  const cls = `dd__item ${danger ? "danger" : ""}`;
  const inner = <>{icon && <Icon name={icon} size={15} />}<span style={{ flex: 1 }}>{children}{sub && <small>{sub}</small>}</span></>;
  if (to) return <a className={cls} href={to} data-close={close ? "1" : undefined} onClick={onClick}>{inner}</a>;
  return <button type="button" className={cls} data-close={close ? "1" : undefined} onClick={onClick}>{inner}</button>;
}

export function Switch({ checked, onChange, disabled, small, label }) {
  const el = (
    <label className={`switch ${small ? "switch--sm" : ""}`}>
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange?.(e.target.checked)} />
      <span />
    </label>
  );
  if (!label) return el;
  return <label className="checkline" style={{ gap: 10 }}>{el}<span>{label}</span></label>;
}

export function SwitchRow({ title, hint, checked, onChange, disabled }) {
  return (
    <div className="switch-row">
      <div><b>{title}</b>{hint && <small>{hint}</small>}</div>
      <Switch checked={checked} onChange={onChange} disabled={disabled} />
    </div>
  );
}

export function Progress({ value = 0, tone, lg, style }) {
  return <div className={`progress ${tone ? `progress--${normTone(tone)}` : ""} ${lg ? "progress--lg" : ""}`} style={style}><span style={{ width: `${Math.max(0, Math.min(100, Number(value) || 0))}%` }} /></div>;
}

export function Avatar({ name, src, size, square, ink, soft, style }) {
  const initials = String(name || "?").trim().split(/\s+/).map((s) => s[0]).slice(0, 2).join("").toUpperCase();
  const cls = `avatar ${size === "sm" ? "avatar--sm" : size === "lg" ? "avatar--lg" : ""} ${square ? "avatar--sq" : ""} ${ink ? "avatar--ink" : ""} ${soft ? "avatar--soft" : ""}`;
  return <span className={cls} style={style} title={name}>{src ? <img src={src} alt="" /> : initials}</span>;
}

export function EmptyState({ icon = "inbox", title, hint, action, compact }) {
  return (
    <div className="empty-state" style={compact ? { padding: "22px 16px" } : undefined}>
      <span className="empty-state__ic"><Icon name={icon} size={24} /></span>
      {title && <b>{title}</b>}
      {hint && <p>{hint}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ lines = 3, card, rows, style }) {
  if (card) return <div className="skel skel--card" style={style} />;
  if (rows) return <div style={style}>{Array.from({ length: rows }).map((_, i) => <div key={i} className="skel skel--row" />)}</div>;
  return (
    <div style={style}>
      <div className="skel skel--title" />
      {Array.from({ length: lines }).map((_, i) => <div key={i} className="skel skel--text" style={{ width: `${92 - i * 14}%` }} />)}
    </div>
  );
}

export function Loading({ label = "Loading…" }) {
  return <div className="loading-row"><span className="spinner" />{label}</div>;
}

export function Callout({ icon = "info", brand, children }) {
  return <div className={`callout ${brand ? "callout--brand" : ""}`}><Icon name={icon} size={16} /><div>{children}</div></div>;
}

export function KV({ items }) {
  return <div className="kv">{items.map(([k, v], i) => <div key={i}><span>{k}</span><b>{v ?? "-"}</b></div>)}</div>;
}

export function SectionHead({ title, sub, actions }) {
  return <div className="section-head"><div><h3>{title}</h3>{sub && <div className="sub">{sub}</div>}</div>{actions}</div>;
}

/** Utility: greeting by local time. */
export function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
