import React, { useState, Suspense, lazy } from "react";
import { WL, IconUndo2 } from "./routeStudioTheme.jsx";

const EtmsRouteMakingMapLazy = lazy(() => import("../EtmsRouteMakingMap.jsx"));

export default React.memo(function RouteStudioMapCanvas({
  corridor,
  allCorridors = [],
  unassignedPool = [],
  site = null,
  onUndo,
  canUndo = false,
  onDropEmployee,
  ...mapProps
}) {
  const [mapLayerMode, setMapLayerMode] = useState("active"); // "active" | "all"
  const hasSiteCoords = Boolean(site?.lat && site?.lng);

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        try {
          const raw = e.dataTransfer.getData("application/json") || e.dataTransfer.getData("text/plain");
          if (!raw) return;
          const emp = JSON.parse(raw);
          let dropCoord = null;
          if (window.__etmsRouteMap) {
            const rect = e.currentTarget.getBoundingClientRect();
            const ll = window.__etmsRouteMap.containerPointToLatLng([e.clientX - rect.left, e.clientY - rect.top]);
            if (ll) dropCoord = { lat: Number(ll.lat.toFixed(6)), lng: Number(ll.lng.toFixed(6)) };
          }
          if (emp && emp.id) onDropEmployee?.(emp, dropCoord);
        } catch (_) {}
      }}
      style={{ flex: 1, position: "relative", minWidth: 0, height: "100%", background: WL.bgBand }}
    >
      <div
        style={{
          position: "absolute",
          top: 10,
          left: 10,
          zIndex: 500,
          display: "flex",
          gap: 6,
          background: WL.bgCard,
          border: `1px solid ${WL.border}`,
          borderRadius: 6,
          padding: 4,
        }}
      >
        <button
          type="button"
          onClick={() => setMapLayerMode((m) => (m === "active" ? "all" : "active"))}
          style={{
            fontSize: 11,
            fontWeight: 700,
            padding: "4px 8px",
            borderRadius: 4,
            border: "none",
            background: WL.bgBand,
            color: WL.text,
            cursor: "pointer",
          }}
        >
          Map Layer: {mapLayerMode === "active" ? "Active Corridor" : "All Corridors"}
        </button>
        {canUndo && (
          <button
            type="button"
            onClick={onUndo}
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: "4px 8px",
              borderRadius: 4,
              border: "none",
              background: WL.bgBand,
              color: WL.text,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <IconUndo2 size={12} />
            <span>Undo</span>
          </button>
        )}
      </div>

      {!hasSiteCoords && (
        <div
          style={{
            position: "absolute",
            bottom: 12,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 500,
            background: WL.bgCard,
            border: `1px solid ${WL.border}`,
            borderRadius: 6,
            padding: "5px 12px",
            fontSize: 11,
            fontWeight: 650,
            color: WL.textMuted,
          }}
        >
          Configure campus coordinates to center map
        </div>
      )}

      <Suspense
        fallback={
          <div style={{ height: "100%", display: "grid", placeItems: "center", color: WL.textMuted, fontSize: 12 }}>
            Loading Route Map...
          </div>
        }
      >
        <EtmsRouteMakingMapLazy
          key={corridor ? "has-corridor" : "no-corridor"}
          corridor={corridor}
          allCorridors={mapLayerMode === "all" ? allCorridors : (corridor ? [corridor] : [])}
          unassignedPool={unassignedPool}
          hubCoord={hasSiteCoords ? [Number(site.lat), Number(site.lng)] : null}
          {...mapProps}
        />
      </Suspense>
    </div>
  );
});
