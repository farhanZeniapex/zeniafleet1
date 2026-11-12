import React from "react";
import "./allot.css";

/**
 * Where a booking is in its life, one step after another: what is done (with
 * when and by whom), the step it is waiting on, and what is still ahead.
 * steps: [{ key, label, done, at, by, note }]; `stop` marks a cancelled booking.
 */
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

export default function Lifecycle({ steps, stop }) {
  const nowIdx = stop ? -1 : steps.findIndex((s) => !s.done);
  return (
    <ol className="lc" aria-label="Booking lifecycle">
      {steps.map((s, i) => {
        const state = s.done ? "done" : i === nowIdx ? "now" : "todo";
        return (
          <li key={s.key} className={`lc-step ${state}`}>
            <span className="lc-dot" aria-hidden="true">{s.done ? "✓" : i + 1}</span>
            <div className="lc-body">
              <div className="lc-label">{s.label}</div>
              {s.done && (s.at || s.by) && <div className="lc-meta">{[when(s.at), s.by].filter(Boolean).join(" · ")}</div>}
              {s.note && <div className="lc-meta">{s.note}</div>}
              {state === "now" && <div className="lc-next">Next step</div>}
            </div>
          </li>
        );
      })}
      {stop && (
        <li className="lc-step stop">
          <span className="lc-dot" aria-hidden="true">×</span>
          <div className="lc-body"><div className="lc-label">{stop.label}</div>{stop.note && <div className="lc-meta">{stop.note}</div>}</div>
        </li>
      )}
    </ol>
  );
}
