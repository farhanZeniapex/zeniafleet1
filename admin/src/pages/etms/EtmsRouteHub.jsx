import React, { useState } from "react";
import EtmsRoutePlanning from "./EtmsRoutePlanning";
import EtmsRouteMaking from "./EtmsRouteMaking";

export default function EtmsRouteHub() {
  const [mode, setMode] = useState("ai");

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 10 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 14px",
          background: "var(--surface, #fff)",
          border: "1px solid var(--border, #e5e7eb)",
          borderRadius: 10,
        }}
      >
        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text, #111827)" }}>
          Route Planning &amp; Studio
        </div>
        <div
          style={{
            display: "inline-flex",
            background: "var(--bg-subtle, #f3f4f6)",
            padding: 3,
            borderRadius: 8,
            gap: 4,
          }}
        >
          <button
            type="button"
            onClick={() => setMode("ai")}
            style={{
              padding: "5px 14px",
              borderRadius: 6,
              border: "none",
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 700,
              background: mode === "ai" ? "#111827" : "transparent",
              color: mode === "ai" ? "#ffffff" : "#4b5563",
            }}
          >
            Auto-Route (AI)
          </button>
          <button
            type="button"
            onClick={() => setMode("studio")}
            style={{
              padding: "5px 14px",
              borderRadius: 6,
              border: "none",
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 700,
              background: mode === "studio" ? "#111827" : "transparent",
              color: mode === "studio" ? "#ffffff" : "#4b5563",
            }}
          >
            Manual Route Studio
          </button>
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0 }}>
        {mode === "ai" ? <EtmsRoutePlanning /> : <EtmsRouteMaking />}
      </div>
    </div>
  );
}
