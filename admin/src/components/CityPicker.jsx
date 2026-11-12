import React from "react";
import { api } from "../api.js";

/**
 * City picker backed by Google Places, through the API (the key stays on the
 * server). Typing shows city suggestions for India; picking one stores the
 * canonical locality name (e.g. "Gandhinagar", never "gandhinagar " or
 * "Gandhinagr"), which is what the website's searches are matched on. Free
 * text is still accepted so an unusual place name cannot block an entry, but
 * it is marked so the desk knows it was not verified.
 *
 * onPick receives { name, state_code, state, lat, lng, place_id } for a picked
 * suggestion, or null when the text was typed by hand.
 */
export function CityPicker({ value, onChange, onPick, placeholder, autoFocus }) {
  const [open, setOpen] = React.useState(false);
  const [opts, setOpts] = React.useState([]);
  const [hi, setHi] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [verified, setVerified] = React.useState(!!value);
  const [note, setNote] = React.useState("");
  const timer = React.useRef(null);
  const seq = React.useRef(0);

  const search = (q) => {
    clearTimeout(timer.current);
    if (!q || q.trim().length < 2) { setOpts([]); return; }
    timer.current = setTimeout(async () => {
      const mine = ++seq.current;
      setBusy(true);
      try {
        const r = await api(`/places/cities?q=${encodeURIComponent(q.trim())}`);
        if (mine === seq.current) { setOpts(r.cities || []); setNote(""); }
      } catch (err) {
        // No key on the server, or Google down: say so, and let the name be typed.
        if (mine === seq.current) { setOpts([]); setNote(err?.message || "City lookup unavailable; type the name exactly as customers' searches show it"); }
      }
      finally { if (mine === seq.current) setBusy(false); }
    }, 220);
  };

  const pick = async (o) => {
    setOpen(false); setOpts([]);
    onChange(o.name);
    setVerified(true);
    if (!onPick) return;
    try {
      const r = await api(`/places/city?place_id=${encodeURIComponent(o.place_id)}`);
      onPick(r.city || { name: o.name, place_id: o.place_id });
    } catch { onPick({ name: o.name, place_id: o.place_id }); }
  };

  return (
    <div className="sselect cpick">
      <input
        className="input" placeholder={placeholder} value={value} autoFocus={autoFocus}
        onChange={(e) => { onChange(e.target.value); setVerified(false); onPick?.(null); setOpen(true); setHi(0); search(e.target.value); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 160)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setHi((h) => Math.min(h + 1, opts.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === "Enter" && open && opts[hi]) { e.preventDefault(); pick(opts[hi]); }
          else if (e.key === "Escape") setOpen(false);
        }}
      />
      <span className={`cpick__mark ${verified ? "ok" : value ? "free" : ""}`} title={verified ? "Google-verified city" : value ? "Typed by hand, not verified" : ""}>
        {busy ? "…" : verified ? "✓" : value ? "?" : ""}
      </span>
      {note && <div className="cpick__note">{note}</div>}
      {open && opts.length > 0 && (
        <div className="sselect__pop" role="listbox">
          {opts.map((o, i) => (
            <div key={o.place_id} role="option" aria-selected={i === hi}
              className={`sselect__opt${i === hi ? " hi" : ""}`}
              onMouseDown={(e) => { e.preventDefault(); pick(o); }}
              onMouseEnter={() => setHi(i)}>
              <span className="sselect__l">{o.name}</span>
              {o.sub && <span className="sselect__s">{o.sub}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
