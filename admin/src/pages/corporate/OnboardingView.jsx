import React from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";

/**
 * Shared SaaS onboarding view for any workspace: a live setup checklist (every
 * step's done-state is computed server-side from the real account) plus a
 * "how it works" reference. Set the workspace up, then learn the engine
 * behind it.
 *
 * These pages left the workspace menus: the console's one Getting started
 * page (pages/GettingStarted.jsx) combines every workspace's checklist and
 * reuses each page's HOW notes. They stay reachable by URL. The "selling a
 * new SaaS account" panel was ZeniaFleets sales material and never belonged
 * in a customer's console; it lives in the Control Center staff guides
 * (pages/control/docs-content.js, Onboarding playbook).
 *
 * Each workspace supplies its own copy through props; the layout is one place.
 *   endpoint  - GET path returning { steps, progress, tenant }
 *   title/sub - page head
 *   how       - [{ icon, title, body: [str | [str,...]] }]
 */
export default function OnboardingView({ title, sub, endpoint, how }) {
  const navigate = useNavigate();
  const { loading, data, error } = useAsync(() => api(endpoint), [endpoint]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <div className="sub">{sub}</div>
        </div>
      </div>

      {loading && <div className="empty">Loading…</div>}
      {error && <div className="error-note">{error}</div>}
      {!loading && !error && data && (
        <>
          {/* ---- progress ---- */}
          <div className="card" style={{ padding: 16, marginBottom: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
              <b style={{ fontSize: 14 }}>Setup progress</b>
              <span style={{ fontWeight: 800, color: "var(--teal-dark)" }}>{data.progress.done}/{data.progress.total} done · {data.progress.pct}%</span>
            </div>
            <div style={{ height: 10, borderRadius: 999, background: "var(--rule)", overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${data.progress.pct}%`, background: "linear-gradient(90deg, var(--teal), var(--teal-dark))", borderRadius: 999, transition: "width 400ms" }} />
            </div>
          </div>

          {/* ---- checklist ---- */}
          <div className="section-title">Setup checklist</div>
          <div className="card" style={{ padding: 0, overflow: "hidden", marginBottom: 20 }}>
            {data.steps.map((s, i) => (
              <div key={s.key} style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 16px", borderTop: i ? "1px solid var(--rule)" : "none" }}>
                <div style={{
                  width: 26, height: 26, borderRadius: "50%", flexShrink: 0, display: "grid", placeItems: "center",
                  fontSize: 14, fontWeight: 800, color: "#fff",
                  background: s.done ? "var(--ok)" : "var(--rule)",
                }}>{s.done ? "✓" : i + 1}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>{s.label}{typeof s.count === "number" && s.count > 0 ? <span className="cb-ref" style={{ marginLeft: 6 }}>· {s.count}</span> : ""}</div>
                  <div className="cb-ref" style={{ fontSize: 12 }}>{s.detail}</div>
                </div>
                <button className={`btn ${s.done ? "ghost" : ""} small`} onClick={() => navigate(s.link)}>
                  {s.done ? "Review" : "Complete →"}
                </button>
              </div>
            ))}
          </div>

          {/* ---- how it works ---- */}
          <div className="section-title">{sub2(title)}</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
            {how.map((h) => (
              <div key={h.title} className="card" style={{ padding: 16 }}>
                <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>{h.icon} {h.title}</div>
                <div style={{ fontSize: 12.5, color: "var(--ink-soft)", lineHeight: 1.6 }}>
                  {h.body.map((p, i) => (
                    typeof p === "string"
                      ? <p key={i} style={{ margin: "0 0 7px" }}>{p}</p>
                      : <ul key={i} style={{ margin: "0 0 7px", paddingLeft: 18 }}>{p.map((li, j) => <li key={j} style={{ marginBottom: 3 }}>{li}</li>)}</ul>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

// "Onboarding · Corporate" → "How the Corporate workspace works"
function sub2(title) {
  const ws = String(title).split("·").pop().trim() || "this";
  return `How the ${ws} workspace works`;
}
