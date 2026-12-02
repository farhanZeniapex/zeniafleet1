import React, { useState } from "react";
import EtmsDriverMobile from "./EtmsDriverMobile";
import EtmsEmployeeTracking from "./EtmsEmployeeTracking";

export default function EtmsMobileApps() {
  const [mode, setMode] = useState("driver");

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 12 }}>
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
          Mobile Apps Preview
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
            onClick={() => setMode("driver")}
            style={{
              padding: "5px 14px",
              borderRadius: 6,
              border: "none",
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 700,
              background: mode === "driver" ? "#111827" : "transparent",
              color: mode === "driver" ? "#ffffff" : "#4b5563",
            }}
          >
            Driver
          </button>
          <button
            type="button"
            onClick={() => setMode("employee")}
            style={{
              padding: "5px 14px",
              borderRadius: 6,
              border: "none",
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 700,
              background: mode === "employee" ? "#111827" : "transparent",
              color: mode === "employee" ? "#ffffff" : "#4b5563",
            }}
          >
            Employee
          </button>
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0 }}>
        {mode === "driver" ? <EtmsDriverMobile /> : <EtmsEmployeeTracking />}
      </div>
    </div>
  );
}
