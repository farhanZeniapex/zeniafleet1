import React from "react";
import { WL, IconPlus, IconSend } from "./routeStudioTheme.jsx";

export default React.memo(function RouteStudioHeader({
  date,
  onDateChange,
  direction,
  onDirectionChange,
  customers = [],
  customerId,
  onCustomerChange,
  sites = [],
  siteId,
  onSiteChange,
  onOpenAdHoc,
  onSaveSync,
  saving = false,
}) {
  return (
    <header
      style={{
        height: 48,
        background: WL.bgCard,
        borderBottom: `1px solid ${WL.border}`,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "0 14px",
        gap: 10,
        flexShrink: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, overflowX: "auto" }}>
        <span style={{ fontSize: 13.5, fontWeight: 800, color: WL.text, whiteSpace: "nowrap" }}>
          Route Studio
        </span>
        <input
          type="date"
          value={date}
          onChange={(e) => onDateChange(e.target.value)}
          style={{ height: 30, fontSize: 11.5, borderRadius: 6, border: `1px solid ${WL.border}`, padding: "0 8px", background: WL.bgBand, color: WL.text }}
        />
        <select
          value={direction}
          onChange={(e) => onDirectionChange(e.target.value)}
          style={{ height: 30, fontSize: 11.5, borderRadius: 6, border: `1px solid ${WL.border}`, padding: "0 8px", background: WL.bgBand, color: WL.text }}
        >
          <option value="login">Pickup (IN)</option>
          <option value="logout">Drop (OUT)</option>
          <option value="ALL">All (IN + OUT)</option>
        </select>
        <select
          value={customerId || ""}
          onChange={(e) => onCustomerChange(Number(e.target.value))}
          style={{ height: 30, fontSize: 11.5, borderRadius: 6, border: `1px solid ${WL.border}`, padding: "0 8px", background: WL.bgBand, color: WL.text, maxWidth: 160 }}
        >
          {customers.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <select
          value={siteId || ""}
          onChange={(e) => onSiteChange(e.target.value ? Number(e.target.value) : null)}
          style={{ height: 30, fontSize: 11.5, borderRadius: 6, border: `1px solid ${WL.border}`, padding: "0 8px", background: WL.bgBand, color: WL.text, maxWidth: 160 }}
        >
          <option value="">All Campuses</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <button
          type="button"
          onClick={() => {
            if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
            else document.exitFullscreen().catch(() => {});
          }}
          title="Toggle Fullscreen"
          style={{
            height: 30,
            padding: "0 8px",
            borderRadius: 6,
            border: `1px solid ${WL.border}`,
            background: WL.bgCard,
            color: WL.text,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
        </button>
        <button
          type="button"
          onClick={onOpenAdHoc}
          style={{
            height: 30,
            padding: "0 10px",
            borderRadius: 6,
            border: `1px solid ${WL.border}`,
            background: WL.bgCard,
            color: WL.text,
            fontSize: 11.5,
            fontWeight: 700,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
          }}
        >
          <IconPlus size={13} />
          <span>VIP / Ad-Hoc Trip</span>
        </button>
        <button
          type="button"
          onClick={onSaveSync}
          disabled={saving}
          style={{
            height: 30,
            padding: "0 12px",
            borderRadius: 6,
            border: "none",
            background: WL.primary,
            color: "#FFFFFF",
            fontSize: 11.5,
            fontWeight: 700,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
          }}
        >
          <IconSend size={13} />
          <span>{saving ? "Syncing..." : "Save & Sync"}</span>
        </button>
      </div>
    </header>
  );
});
