import React from "react";
import { createPortal } from "react-dom";
import { BOOKING_STATUS, CONTACT_STATUS, TRIP_TYPES, inr, readEpoch } from "../api.js";

export function BookingStatusPill({ status }) {
  const s = BOOKING_STATUS[status] || { label: `Status ${status}`, tone: "muted" };
  return <span className={`pill ${s.tone}`}>{s.label}</span>;
}

export function ContactStatusPill({ status }) {
  const s = CONTACT_STATUS[status] || { label: "New", tone: "muted" };
  return <span className={`pill ${s.tone}`}>{s.label}</span>;
}

export function PaymentPill({ status }) {
  const tone = status === "PAID" ? "ok" : status === "FAILED" ? "bad" : "muted";
  return <span className={`pill ${tone}`}>{status || "-"}</span>;
}

export function TripTypePill({ type }) {
  return <span className="pill muted">{TRIP_TYPES[type] || type}</span>;
}

export function Money({ v }) {
  return <span style={{ fontVariantNumeric: "tabular-nums" }}>{inr(v)}</span>;
}

/**
 * WhatsApp glyph. The real mark, not a green circle emoji - an emoji renders
 * differently on every OS and reads as decoration, whereas this is a control the
 * operator is meant to recognise instantly in a dense table.
 */
export function WaIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.71.306 1.263.489 1.694.625.712.227 1.36.195 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
    </svg>
  );
}

/**
 * One-tap WhatsApp. `label` is omitted in dense tables - the mark alone is the
 * control there, and the title carries the number for anyone who needs it.
 */
export function WaLink({ phone, text, label, title }) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return null;
  const ten = digits.length > 10 ? digits.slice(-10) : digits;
  const e164 = ten.length === 10 ? `91${ten}` : digits.length >= 11 ? digits : null;
  if (!e164) return null;
  return (
    <a
      className={`wa-link${label ? "" : " wa-link--icon"}`}
      href={`https://wa.me/${e164}${text ? `?text=${encodeURIComponent(text)}` : ""}`}
      target="_blank" rel="noreferrer"
      title={title || `WhatsApp +${e164}`}
      aria-label={title || `WhatsApp +${e164}`}
    >
      <WaIcon />{label ? <span>{label}</span> : null}
    </a>
  );
}

/**
 * A PROPER search picker - replaces native <datalist>, whose popup is an
 * unstyled browser list that sprawls over the page. Type to filter, arrow
 * keys or click to pick; free text stays allowed (the sheet has informal
 * names, and refusing them would block real entries).
 *
 * `options` are the short list shown straight away (the records already in
 * use). `search(q)`, when given, looks further as the user types (2+ letters,
 * debounced) and returns more options of the same shape, so a master with
 * thousands of rows never has to be sent to the browser. `onPick(option)`
 * receives the whole picked option (with its id), not just the label.
 */
export function SearchSelect({ value, onChange, options, placeholder, autoFocus, search, onPick }) {
  const [open, setOpen] = React.useState(false);
  const [hi, setHi] = React.useState(0);
  const [remote, setRemote] = React.useState([]);
  const [looking, setLooking] = React.useState(false);
  const q = String(value || "").toLowerCase();
  // callers pass `search` inline, so it is a new function every render: read it
  // through a ref, and search again only when the typed text changes
  const searchRef = React.useRef(search);
  searchRef.current = search;
  const canSearch = !!search;
  React.useEffect(() => {
    if (!canSearch || !open || q.trim().length < 2) { setRemote([]); return undefined; }
    let live = true;
    const t = setTimeout(async () => {
      setLooking(true);
      try { const r = await searchRef.current(q.trim()); if (live) setRemote(Array.isArray(r) ? r : []); }
      catch { if (live) setRemote([]); }
      if (live) setLooking(false);
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, open, canSearch]);
  const local = (options || [])
    .filter((o) => !q || o.label.toLowerCase().includes(q) || (o.sub || "").toLowerCase().includes(q));
  const seen = new Set(local.map((o) => o.label));
  const filtered = [...local, ...remote.filter((o) => !seen.has(o.label))].slice(0, 24);
  const pick = (o) => { onChange(o.label); onPick?.(o); setOpen(false); };
  return (
    <div className="sselect">
      <input
        className="input" placeholder={placeholder} value={value} autoFocus={autoFocus}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setHi(0); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 160)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setHi((h) => Math.min(h + 1, filtered.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === "Enter" && open && filtered[hi]) { e.preventDefault(); pick(filtered[hi]); }
          else if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && search && looking && filtered.length === 0 && (
        <div className="sselect__pop" role="status"><div className="sselect__opt"><span className="sselect__s">Searching…</span></div></div>
      )}
      {open && filtered.length > 0 && (
        <div className="sselect__pop" role="listbox">
          {filtered.map((o, i) => (
            <div key={`${o.label}|${i}`} role="option" aria-selected={i === hi}
              className={`sselect__opt${i === hi ? " hi" : ""}`}
              onMouseDown={(e) => { e.preventDefault(); pick(o); }}
              onMouseEnter={() => setHi(i)}>
              <span className="sselect__l">{o.label}</span>
              {o.sub && <span className="sselect__s">{o.sub}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Modal({ title, onClose, children, actions, wide, maxWidth, style }) {
  // Three ways out, always: the ✕, the Escape key, and a click on the
  // backdrop. A modal whose only exit is an invisible backdrop click reads
  // as "can't close" the moment it grows taller than the screen.
  React.useEffect(() => {
    const esc = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const modalStyle = {
    width: "100%",
    maxWidth: wide
      ? "min(920px, calc(100vw - 32px))"
      : maxWidth
      ? (typeof maxWidth === "number" ? `min(${maxWidth}px, calc(100vw - 32px))` : maxWidth)
      : "min(560px, calc(100vw - 32px))",
    boxSizing: "border-box",
    overflowX: "hidden",
    ...style,
  };

  const content = (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" role="dialog" aria-modal="true" style={modalStyle}>
        <button type="button" className="modal__close" aria-label="Close" title="Close (Esc)" onClick={() => onClose?.()}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
        {title && <h2>{title}</h2>}
        {children}
        {actions && <div className="actions">{actions}</div>}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}

/**
 * Read cache behind useAsync - stale-while-revalidate.
 *
 * The console is one request per screen and the requests are fast; what made
 * moving between workspaces feel slow was that every screen threw its content
 * away and rendered "Loading…" for the whole round trip. Painting the last known
 * answer immediately and refreshing underneath removes that gap entirely, and on
 * a 200 ms link it is the difference between a flash of white and no flash.
 *
 * Correctness rules, in order of importance:
 *  · any write bumps `readEpoch()` and every older entry is discarded (api.js)
 *  · entries expire after MAX_AGE regardless, so a screen left open overnight
 *    never paints yesterday's numbers even for an instant
 *  · a failed refresh keeps the last good data on screen AND shows the error -
 *    a dropped connection should not blank a desk mid-call
 */
const CACHE = new Map();
const MAX_AGE = 60_000;
const MAX_ENTRIES = 60;

/**
 * Identity of a request = the source of the function that makes it, plus its
 * deps. Two call sites with identical source and identical deps genuinely fetch
 * the same thing, so sharing an entry between them is correct rather than lucky.
 */
function cacheKey(fn, deps) {
  const src = String(fn);
  let h = 0;
  for (let i = 0; i < src.length; i++) h = (h * 31 + src.charCodeAt(i)) | 0;
  try { return `${h}|${JSON.stringify(deps)}`; } catch { return `${h}|?`; }
}

function readCache(key) {
  const hit = CACHE.get(key);
  if (!hit) return null;
  if (hit.epoch !== readEpoch() || Date.now() - hit.at > MAX_AGE) { CACHE.delete(key); return null; }
  return hit;
}

function writeCache(key, data) {
  if (CACHE.size >= MAX_ENTRIES) CACHE.delete(CACHE.keys().next().value); // oldest out
  CACHE.set(key, { data, at: Date.now(), epoch: readEpoch() });
}

export function useAsync(fn, deps) {
  const key = cacheKey(fn, deps);
  const cached = readCache(key);
  const [state, setState] = React.useState(
    cached ? { loading: false, data: cached.data, error: "", stale: true } : { loading: true, data: null, error: "", stale: false }
  );
  // Guards a late response from a superseded request overwriting a newer one -
  // type fast in a search box and the answers come back out of order otherwise.
  const gen = React.useRef(0);

  const reload = React.useCallback(() => {
    const mine = ++gen.current;
    const hit = readCache(key);
    // Only blank the screen when there is genuinely nothing to show.
    setState((s) => (hit || s.data
      ? { loading: false, data: hit ? hit.data : s.data, error: "", stale: true }
      : { loading: true, data: null, error: "", stale: false }));
    fn()
      .then((data) => {
        if (mine !== gen.current) return;
        writeCache(key, data);
        setState({ loading: false, data, error: "", stale: false });
      })
      .catch((err) => {
        if (mine !== gen.current) return;
        setState((s) => ({ loading: false, data: s.data, error: err.message, stale: false }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  React.useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
}

/**
 * MOBILE NUMBER - one field, one rule, every module.
 *
 * Dispatch WhatsApps and calls the number that gets typed here, so the rule is
 * stated on the label rather than discovered on save: ten digits, nothing else.
 * The input refuses anything that isn't a digit and stops at ten, so a pasted
 * "+91 98980 12345" lands as 9898012345 instead of being rejected - the API
 * normalises the same way, and neither side accepts a number that is short.
 */
export const MOBILE_LABEL = "Mobile No · 10 DIGIT only";
export const only10 = (s) => String(s ?? "").replace(/\D+/g, "").replace(/^91(?=\d{10}$)/, "").slice(0, 10);
export const mobileIncomplete = (s) => (s ? only10(s).length !== 10 : false);

/**
 * @param strict  true  - an Indian 10-digit mobile, clamped as you type. This is
 *                        right for anyone WE call: drivers, vendors, the travel
 *                        desk. Dispatch has to be able to ring them.
 *                false - take the number as given. A corporate GUEST can be a
 *                        visitor from abroad or reachable on a landline at the
 *                        plant; refusing their real number teaches the desk to
 *                        type a fake one, and a fake number is worse than an
 *                        unusual one.
 */
export function MobileField({ label, value, onChange, required, placeholder, className = "input", style, strict = true }) {
  const bad = strict && mobileIncomplete(value);
  // Loose mode keeps x / ext / # too: a travel desk is "079-26851234 x204",
  // and dropping the extension leaves a number that rings the switchboard.
  const clean = (s) => (strict ? only10(s) : String(s ?? "").replace(/[^\d+\-() #,xXeEtT]/g, "").slice(0, 24));
  return (
    <>
      <label className="field">
        {label || (strict ? MOBILE_LABEL : "Mobile No")}{required ? <span style={{ color: "var(--bad)" }}> *</span> : null}
      </label>
      <input className={className} style={style} inputMode={strict ? "numeric" : "tel"}
        maxLength={strict ? 10 : 20} placeholder={placeholder || (strict ? "10-digit mobile" : "mobile or landline, any format")}
        value={value ?? ""} onChange={(e) => onChange(clean(e.target.value))} />
      {bad && <div className="fieldwarn">Mobile number needs 10 digits</div>}
    </>
  );
}
