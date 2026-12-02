import React, { useState, Suspense, lazy } from "react";

const EtmsSos = lazy(() => import("./EtmsSos.jsx"));
const EtmsEscortDesk = lazy(() => import("./EtmsEscortDesk.jsx"));

export default function EtmsSafetyHub() {
  const [tab, setTab] = useState("sos");

  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: "calc(100vh - 56px)" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "10px 20px 0",
          borderBottom: "1px solid var(--line, #E2E8F0)",
          background: "var(--surface, #FFFFFF)",
        }}
      >
        {[
          { id: "sos", label: "SOS & Incident Desk" },
          { id: "escort", label: "Escort Guard Desk" },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            style={{
              padding: "8px 14px",
              fontSize: 13,
              fontWeight: 700,
              border: "none",
              borderBottom: tab === t.id ? "2px solid var(--accent, #2563EB)" : "2px solid transparent",
              background: "transparent",
              color: tab === t.id ? "var(--accent, #2563EB)" : "var(--ink-2, #64748B)",
              cursor: "pointer",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <Suspense fallback={<div style={{ padding: 24, fontSize: 13, color: "#64748B" }}>Loading...</div>}>
        {tab === "sos" ? <EtmsSos /> : <EtmsEscortDesk />}
      </Suspense>
    </div>
  );
}
