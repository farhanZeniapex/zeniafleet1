import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import Icon from "../../icons.jsx";
import { explain, initials } from "./model.js";

/**
 * Control Center primitives. Everything here is scoped by the zc- class prefix
 * and styled in control.css; nothing reads or writes the tenant theme.
 */

// ── data loading ────────────────────────────────────────────────────────────
/**
 * Loads once per deps change. Keeps the last good data on screen while a
 * reload runs or fails, so a dropped request never blanks a page mid-call.
 */
export function useLoad(fn, deps) {
  const [s, setS] = useState({ loading: true, data: null, error: "" });
  const gen = useRef(0);
  const reload = useCallback(() => {
    const mine = ++gen.current;
    setS((p) => ({ ...p, loading: true, error: "" }));
    return fn()
      .then((data) => {
        if (mine === gen.current) setS({ loading: false, data, error: "" });
        return data;
      })
      .catch((e) => {
        if (mine === gen.current) setS((p) => ({ loading: false, data: p.data, error: e.message || "Request failed" }));
        return null;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  const setData = useCallback((upd) => setS((p) => ({ ...p, data: typeof upd === "function" ? upd(p.data) : upd })), []);
  return { ...s, reload, setData };
}

// ── states ──────────────────────────────────────────────────────────────────
export function Loading({ label = "Loading", compact }) {
  return (
    <div className={`zc-state${compact ? " zc-state--compact" : ""}`} role="status" aria-live="polite">
      <span className="zc-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function Empty({ title, children, action, compact }) {
  return (
    <div className={`zc-state${compact ? " zc-state--compact" : ""}`}>
      {title && <h3>{title}</h3>}
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ what, error, onRetry, compact }) {
  return (
    <div className={`zc-state zc-state--error${compact ? " zc-state--compact" : ""}`} role="alert">
      <Status tone="bad">Could not load {what}</Status>
      <p>{explain(error)}</p>
      {/^Request failed|\(\d{3}\)/.test(String(error)) && <p className="zc-small zc-mut">Server said: {error}</p>}
      {onRetry && <button type="button" className="zc-btn zc-btn--sm" onClick={onRetry}><Icon name="refresh" size={14} />Try again</button>}
    </div>
  );
}

export function Alert({ tone = "info", children, icon }) {
  return (
    <div className={`zc-alert zc-alert--${tone}`} role={tone === "bad" ? "alert" : undefined}>
      <Icon name={icon || (tone === "ok" ? "check" : tone === "info" ? "info" : "alert")} size={15} />
      <div>{children}</div>
    </div>
  );
}

// ── status, tags, avatar, progress ──────────────────────────────────────────
export function Status({ tone = "neutral", children }) {
  return (
    <span className={`zc-status zc-status--${tone}`}>
      <span className="zc-status__dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export function Avatar({ who, large }) {
  if (!who) return <span className={`zc-avatar${large ? " zc-avatar--lg" : ""}`} title="No owner" aria-label="No owner">?</span>;
  return <span className={`zc-avatar${large ? " zc-avatar--lg" : ""}`} title={who} aria-label={`Owner ${who}`}>{initials(who)}</span>;
}

export function Progress({ value, label, large }) {
  const v = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  return (
    <div className={`zc-progress${large ? " zc-progress--lg" : ""}`} role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} aria-label={label || "Progress"}>
      <span className={v >= 100 ? "done" : ""} style={{ width: v + "%" }} />
    </div>
  );
}

// ── form bits ───────────────────────────────────────────────────────────────
export function Field({ label, hint, error, children, full }) {
  const id = useId();
  const hid = `${id}-h`;
  const child = React.isValidElement(children)
    ? React.cloneElement(children, {
        id: children.props.id || id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": hint || error ? hid : undefined,
      })
    : children;
  const forId = React.isValidElement(children) ? children.props.id || id : undefined;
  return (
    <div className={`zc-field${full ? " zc-field--full" : ""}`}>
      <label className="zc-label" htmlFor={forId}>{label}</label>
      {child}
      {(error || hint) && <span id={hid} className={error ? "zc-field__err" : "zc-field__hint"}>{error || hint}</span>}
    </div>
  );
}

export function Segmented({ value, onChange, options, label }) {
  return (
    <div className="zc-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value}
          className={`zc-seg__b${value === o.value ? " on" : ""}`} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count != null && <span className="zc-seg__n">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return (
    <label className="zc-switch">
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="zc-switch__track" aria-hidden="true" />
      <span>{label}</span>
    </label>
  );
}

/** Toggle chips for picking several workspaces. */
export function ChipPicker({ options, value, onChange, label }) {
  const set = new Set(value || []);
  return (
    <div className="zc-chips" role="group" aria-label={label}>
      {options.map((o) => (
        <label key={o.key} className={`zc-chip${set.has(o.key) ? " on" : ""}`}>
          <input type="checkbox" checked={set.has(o.key)} onChange={() => {
            const next = new Set(set);
            next.has(o.key) ? next.delete(o.key) : next.add(o.key);
            onChange(options.map((x) => x.key).filter((k) => next.has(k)));
          }} />
          {set.has(o.key) && <Icon name="check" size={13} />}
          {o.label}
        </label>
      ))}
    </div>
  );
}

// ── clipboard ───────────────────────────────────────────────────────────────
export async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** A value shown as selectable text, with a Copy button that never depends on links. */
export function CopyText({ value, label, multiline, big }) {
  const [note, setNote] = useState("");
  const copy = async () => {
    const ok = await copyToClipboard(String(value ?? ""));
    setNote(ok ? "Copied" : "Select the text and copy it");
    setTimeout(() => setNote(""), 2200);
  };
  return (
    <div className={`zc-copy${multiline ? " zc-copy--multi" : ""}${big ? " zc-copy--big" : ""}`}>
      {multiline
        ? <pre className="zc-copy__val" tabIndex={0} aria-label={label}>{value}</pre>
        : <code className="zc-copy__val" aria-label={label}>{value}</code>}
      <button type="button" className="zc-btn zc-btn--sm" onClick={copy} aria-label={label ? `Copy ${label}` : "Copy"}>
        <Icon name={note === "Copied" ? "check" : "copy"} size={14} />
        {note || "Copy"}
      </button>
    </div>
  );
}

// ── focus trap, sheets, dialogs ─────────────────────────────────────────────
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keeps Tab inside the panel, closes on Esc, and hands focus back on close. */
export function useFocusTrap(ref, onClose) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const prev = document.activeElement;
    const list = () => [...node.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetWidth || el.offsetHeight || el === document.activeElement);
    const first = node.querySelector("[data-autofocus]") || list()[0];
    (first || node).focus();
    // Esc is heard at document level so it works even when focus has drifted to
    // the page body; only the topmost open panel reacts.
    const onDocKey = (e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const open = document.querySelectorAll("[aria-modal='true']");
      if (open[open.length - 1] !== node) return;
      e.preventDefault();
      if (closeRef.current) closeRef.current();
    };
    document.addEventListener("keydown", onDocKey);
    const onKey = (e) => {
      if (e.key !== "Tab") return;
      e.stopPropagation();
      const f = list();
      if (!f.length) { e.preventDefault(); return; }
      const a = f[0];
      const z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    node.addEventListener("keydown", onKey);
    return () => {
      node.removeEventListener("keydown", onKey);
      document.removeEventListener("keydown", onDocKey);
      if (prev && typeof prev.focus === "function" && document.contains(prev)) prev.focus();
    };
  }, [ref]);
}

/** Right side sheet (Dock pattern). Esc, the close button and the backdrop all close it. */
export function Sheet({ title, sub, onClose, children, footer, wide }) {
  const ref = useRef(null);
  const id = useId();
  useFocusTrap(ref, onClose);
  return (
    <div className="zc-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <aside ref={ref} className={`zc-sheet${wide ? " zc-sheet--wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <header className="zc-sheet__head">
          <div>
            <h2 id={id}>{title}</h2>
            {sub && <p>{sub}</p>}
          </div>
          <button type="button" className="zc-iconbtn" aria-label="Close" title="Close (Esc)" onClick={() => onClose?.()}>
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="zc-sheet__body">{children}</div>
        {footer && <footer className="zc-sheet__foot">{footer}</footer>}
      </aside>
    </div>
  );
}

/**
 * Centred dialog. `onClose` may be omitted while a result must stay on screen
 * (the one-time password), in which case Esc and the backdrop do nothing.
 */
export function Dialog({ title, sub, onClose, children, footer, wide }) {
  const ref = useRef(null);
  const id = useId();
  useFocusTrap(ref, onClose);
  return (
    <div className="zc-overlay zc-overlay--center" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div ref={ref} className={`zc-dialog${wide ? " zc-dialog--wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <header className="zc-dialog__head">
          <div>
            <h2 id={id}>{title}</h2>
            {sub && <p>{sub}</p>}
          </div>
          {onClose && (
            <button type="button" className="zc-iconbtn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
              <Icon name="x" size={16} />
            </button>
          )}
        </header>
        <div className="zc-dialog__body">{children}</div>
        {footer && <footer className="zc-dialog__foot">{footer}</footer>}
      </div>
    </div>
  );
}

// ── small menu ──────────────────────────────────────────────────────────────
export function Menu({ label, buttonLabel, items, up, small = true }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); ref.current?.querySelector("button")?.focus(); } };
    document.addEventListener("mousedown", off);
    ref.current?.addEventListener("keydown", esc);
    const node = ref.current;
    node?.querySelector(".zc-menu__item")?.focus();
    return () => { document.removeEventListener("mousedown", off); node?.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="zc-menu" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={`zc-btn zc-btn--ghost${small ? " zc-btn--sm" : ""}`} aria-haspopup="menu" aria-expanded={open}
        aria-label={buttonLabel} onClick={() => setOpen((v) => !v)}>
        {label}
      </button>
      {open && (
        <div className={`zc-menu__pop${up ? " zc-menu__pop--up" : ""}`} role="menu">
          {items.map((it, i) =>
            it.heading ? <div key={i} className="zc-menu__label">{it.heading}</div> : (
              <button key={it.key || i} type="button" role="menuitem" className="zc-menu__item"
                onClick={() => { setOpen(false); it.onSelect(); }}>
                {it.label}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

// ── toasts ──────────────────────────────────────────────────────────────────
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const say = useCallback((text, tone = "ok") => {
    const id = Math.random().toString(36).slice(2);
    setItems((v) => [...v, { id, text, tone }]);
    setTimeout(() => setItems((v) => v.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={say}>
      {children}
      <div className="zc-toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`zc-toast zc-toast--${t.tone}`}>
            <span className="zc-status__dot" aria-hidden="true" />
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Sortable table header cell. */
export function SortTh({ k, sort, setSort, children, right }) {
  const on = sort.key === k;
  return (
    <th className={right ? "zc-r" : undefined} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className="zc-sortbtn" data-on={on ? "1" : "0"}
        onClick={() => setSort({ key: k, dir: on && sort.dir === "asc" ? "desc" : "asc" })}>
        {children}
        <span aria-hidden="true">{on ? (sort.dir === "asc" ? "↑" : "↓") : ""}</span>
      </button>
    </th>
  );
}

export function sortRows(rows, sort, get) {
  const dir = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = get(a, sort.key);
    const y = get(b, sort.key);
    if (x == null && y == null) return 0;
    if (x == null || x === "") return 1;
    if (y == null || y === "") return -1;
    if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
    return String(x).localeCompare(String(y), "en-IN", { numeric: true }) * dir;
  });
}
