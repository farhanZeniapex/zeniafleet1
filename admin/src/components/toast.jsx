import React from "react";
import Icon from "../icons.jsx";

/**
 * Toasts: the console's one way to say "done" or "that failed" without a
 * blocking alert(). Any module calls toast("Saved", { tone: "ok" }) from
 * anywhere (no context plumbing needed); <Toaster /> lives once in the shell.
 *
 *   toast("Settlement complete", { tone: "ok", detail: "3 vendors paid" })
 *   toast.ok("Saved")  toast.bad("Could not save")  toast.warn(...)  toast.info(...)
 */
const EVT = "zf:toast";
let seq = 0;

export function toast(title, opts = {}) {
  if (typeof window === "undefined") return;
  const t = { id: ++seq, title: String(title || ""), tone: opts.tone || "info", detail: opts.detail || "", ttl: opts.ttl ?? 4200 };
  window.dispatchEvent(new CustomEvent(EVT, { detail: t }));
  return t.id;
}
toast.ok = (title, detail) => toast(title, { tone: "ok", detail });
toast.bad = (title, detail) => toast(title, { tone: "bad", detail, ttl: 6500 });
toast.warn = (title, detail) => toast(title, { tone: "warn", detail });
toast.info = (title, detail) => toast(title, { tone: "info", detail });

const ICON = { ok: "checkSmall", bad: "alert", warn: "alertCircle", info: "info" };

export function Toaster() {
  const [items, setItems] = React.useState([]);
  React.useEffect(() => {
    const on = (e) => {
      const t = e.detail;
      setItems((s) => [...s.slice(-4), t]);
      setTimeout(() => setItems((s) => s.filter((x) => x.id !== t.id)), t.ttl);
    };
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  if (!items.length) return null;
  return (
    <div className="toaster" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast toast--${t.tone}`}>
          <span className="toast__ic"><Icon name={ICON[t.tone] || "info"} size={13} strokeWidth={2.4} /></span>
          <div className="toast__body">
            <b>{t.title}</b>
            {t.detail ? <span>{t.detail}</span> : null}
          </div>
          <button className="toast__x" aria-label="Dismiss" onClick={() => setItems((s) => s.filter((x) => x.id !== t.id))}><Icon name="x" size={14} /></button>
        </div>
      ))}
    </div>
  );
}
