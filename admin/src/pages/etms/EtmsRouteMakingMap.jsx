import React, { useEffect, useRef, useState, useCallback } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// Tile layer providers: 100% Free, Zero API Keys, Reliable High-Speed CDN
const TILE_PROVIDERS = {
  street: {
    name: "Street",
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    options: {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    },
  },
  dark: {
    name: "Dark Radar",
    url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    options: {
      attribution: '&copy; CartoDB &copy; OpenStreetMap',
      maxZoom: 19,
      subdomains: "abcd",
    },
  },
  satellite: {
    name: "Satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    options: {
      attribution: '&copy; Esri World Imagery',
      maxZoom: 19,
    },
  },
};

// In-memory cache for OSRM real road geometries
const osrmCache = new Map();

async function fetchOsrmRoadSnapped(waypoints) {
  if (!waypoints || waypoints.length < 2) return null;
  const cacheKey = waypoints.map((p) => `${Number(p[0]).toFixed(4)},${Number(p[1]).toFixed(4)}`).join(";");
  if (osrmCache.has(cacheKey)) return osrmCache.get(cacheKey);

  try {
    const coordsStr = waypoints.map((p) => `${Number(p[1])},${Number(p[0])}`).join(";");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${coordsStr}?overview=full&geometries=geojson`, {
      signal: ctrl.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (data.code === "Ok" && data.routes?.[0]?.geometry?.coordinates) {
        const snapped = data.routes[0].geometry.coordinates.map((c) => [
          Math.round(c[1] * 1e6) / 1e6,
          Math.round(c[0] * 1e6) / 1e6,
        ]);
        if (snapped.length > 2) {
          if (osrmCache.size > 200) osrmCache.clear();
          osrmCache.set(cacheKey, snapped);
          return snapped;
        }
      }
    }
  } catch (err) {
    console.warn("OSRM road snapping fetch fallback:", err);
  }
  return null;
}

// Minimal Map Icons for Studio
const createStopIcon = (seq, isFirst, isLast, isFemale, isCampus = false) => {
  if (isCampus) {
    return L.divIcon({
      className: "zf-master-hub-pin",
      html: `
        <div style="
          width: 38px; height: 38px; border-radius: 9px;
          background: #0f172a; border: 2.5px solid #38bdf8;
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          color: #38bdf8; font-weight: 900; font-size: 10px;
          box-shadow: 0 4px 16px rgba(0,0,0,0.5);
          letter-spacing: 0.5px;
        ">
          <span>HUB</span>
        </div>
      `,
      iconSize: [38, 38],
      iconAnchor: [19, 19],
    });
  }

  const bg = isFemale ? "#7c3aed" : isFirst ? "#059669" : isLast ? "#ea580c" : "#0f172a";
  const border = isFemale ? "#ddd6fe" : "#ffffff";

  return L.divIcon({
    className: "zf-master-stop-pin",
    html: `
      <div style="
        width: 28px; height: 28px; border-radius: 50%;
        background: ${bg}; border: 2.5px solid ${border};
        display: flex; align-items: center; justify-content: center;
        color: #ffffff; font-weight: 800; font-size: 11.5px;
        box-shadow: 0 3px 10px rgba(0,0,0,0.35);
        cursor: grab;
      ">
        ${seq}
      </div>
    `,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
};

export default function EtmsRouteMakingMap({
  corridor,
  hubCoord = [23.185768, 72.618352],
  onStopDragEnd,
  selectedStopId,
  onSelectStop,
  aiSuggestion = null,
  onApplyAiSuggestion,
  isFullscreen = false,
  leftPanelOpen = true,
  rightPanelOpen = true,
  onToggleLeftPanel,
  onToggleRightPanel,
}) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const tileLayerRef = useRef(null);
  const routeLayerGroupRef = useRef(null);
  const polylineLayerRef = useRef(null);
  const animatedPolylineRef = useRef(null);
  const avoidanceLayerGroupRef = useRef(null);

  const [activeLayer, setActiveLayer] = useState("street");
  const [avoidanceMode, setAvoidanceMode] = useState(false);
  const [avoidanceZones, setAvoidanceZones] = useState([]);
  const [dismissedAiPill, setDismissedAiPill] = useState(false);

  // Reset dismissed pill whenever active corridor or AI suggestion changes
  useEffect(() => {
    setDismissedAiPill(false);
  }, [corridor?.id, aiSuggestion?.message]);

  // Invalidate map size when fullscreen or panels toggle
  useEffect(() => {
    const timer = setTimeout(() => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.invalidateSize();
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [isFullscreen, leftPanelOpen, rightPanelOpen]);

  // Initialize Map
  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      const map = L.map(mapContainerRef.current, {
        center: hubCoord,
        zoom: 12,
        zoomControl: false,
        preferCanvas: true,
      });

      L.control.zoom({ position: "bottomright" }).addTo(map);

      // Default Layer (Street OSM)
      const initialLayer = L.tileLayer(TILE_PROVIDERS.street.url, TILE_PROVIDERS.street.options).addTo(map);
      tileLayerRef.current = initialLayer;

      routeLayerGroupRef.current = L.layerGroup().addTo(map);
      avoidanceLayerGroupRef.current = L.layerGroup().addTo(map);

      mapInstanceRef.current = map;
    }

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // Handle Layer Switching (Street / Dark Radar / Satellite)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const provider = TILE_PROVIDERS[activeLayer] || TILE_PROVIDERS.street;
    tileLayerRef.current = L.tileLayer(provider.url, provider.options).addTo(map);
  }, [activeLayer]);

  // Handle Avoidance Zone Click Drawing
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const onMapClick = (e) => {
      if (!avoidanceMode) return;
      const newZone = {
        id: Date.now(),
        lat: e.latlng.lat,
        lng: e.latlng.lng,
        radius: 1200, // 1.2 km exclusion circle
      };
      setAvoidanceZones((prev) => [...prev, newZone]);
      setAvoidanceMode(false);
    };

    map.on("click", onMapClick);
    return () => {
      map.off("click", onMapClick);
    };
  }, [avoidanceMode]);

  // Render Avoidance Zones
  useEffect(() => {
    const layer = avoidanceLayerGroupRef.current;
    if (!layer) return;
    layer.clearLayers();

    avoidanceZones.forEach((z) => {
      const circle = L.circle([z.lat, z.lng], {
        radius: z.radius,
        color: "#dc2626",
        weight: 2,
        dashArray: "6, 6",
        fillColor: "#ef4444",
        fillOpacity: 0.25,
      }).addTo(layer);

      circle.bindTooltip(
        `<strong style="color:#b91c1c;">Traffic Avoidance Zone</strong><br/><span style="font-size:10px;color:#64748b;">1.2 km No-Go Corridor</span>`,
        { direction: "center" }
      );
    });
  }, [avoidanceZones]);

  // Helper to draw the road polyline with animated forward flow
  const drawRoadPolyline = useCallback((map, layerGroup, coords) => {
    if (!coords || coords.length < 2) return;

    // Clear previous line layers if any
    if (polylineLayerRef.current) {
      layerGroup.removeLayer(polylineLayerRef.current);
      polylineLayerRef.current = null;
    }
    if (animatedPolylineRef.current) {
      layerGroup.removeLayer(animatedPolylineRef.current);
      animatedPolylineRef.current = null;
    }

    // 1. Base Road Ribbon
    const baseLine = L.polyline(coords, {
      color: "#ea580c",
      weight: 5.5,
      opacity: 0.9,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(layerGroup);
    polylineLayerRef.current = baseLine;

    // 2. Forward Water-Flow SVG Animation
    const svgRenderer = map._zfSvgRenderer || (map._zfSvgRenderer = L.svg().addTo(map));
    const animLine = L.polyline(coords, {
      renderer: svgRenderer,
      color: "#ffffff",
      weight: 2.5,
      opacity: 0.95,
      dashArray: "8, 16",
      className: "zf-tv-flow-line",
    }).addTo(layerGroup);
    animatedPolylineRef.current = animLine;

    // Fit Bounds
    try {
      const bounds = L.latLngBounds(coords);
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    } catch (_) {}
  }, []);

  // Render Corridor Route & Interactive Draggable Markers with Real OSRM Road Snapping
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = routeLayerGroupRef.current;
    if (!map || !layerGroup) return;

    layerGroup.clearLayers();

    if (!corridor) return;

    const stops = [...(corridor.stops || [])].sort(
      (a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0)
    );
    const isDrop = (corridor.direction || "logout").toLowerCase() === "logout";

    // 1. Plot Campus Hub
    const hubLat = Number(corridor?.site?.lat || (Array.isArray(hubCoord) ? hubCoord[0] : null) || 23.185768);
    const hubLng = Number(corridor?.site?.lng || (Array.isArray(hubCoord) ? hubCoord[1] : null) || 72.618352);
    if (!Number.isNaN(hubLat) && !Number.isNaN(hubLng)) {
      const hubMarker = L.marker([hubLat, hubLng], {
        icon: createStopIcon(0, false, false, false, true),
        zIndexOffset: 1000,
      }).addTo(layerGroup);

      hubMarker.bindTooltip(
        `<strong>${corridor?.site?.name || "Corporate Campus Hub"}</strong><br/><span style="color:#64748b;font-size:10px;">HQ Departure & Arrival Point</span>`,
        { direction: "top", offset: [0, -20] }
      );
    }

    // 2. Plot Stops & Make Them Draggable for Location Fine-Tuning
    const validStopCoords = [];
    stops.forEach((s, idx) => {
      const lat = Number(s.lat);
      const lng = Number(s.lng);
      if (!lat || !lng || Number.isNaN(lat) || Number.isNaN(lng)) return;

      validStopCoords.push([lat, lng]);
      const isSelected = selectedStopId === s.id;
      const isFemale = s.is_female || s.gender === "F";

      const marker = L.marker([lat, lng], {
        icon: createStopIcon(s.seq || idx + 1, idx === 0, idx === stops.length - 1, isFemale),
        draggable: true,
        zIndexOffset: isSelected ? 500 : 100,
      }).addTo(layerGroup);

      marker.bindTooltip(
        `<div style="font-size:11px;font-weight:700;color:#0f172a;">Stop #${s.seq || idx + 1}: ${s.point_addr || s.name || "Stop"}</div>
         <div style="font-size:10px;color:#64748b;">${s.passenger_name || s.name} · ${s.eta || "-"}</div>
         <div style="font-size:9.5px;color:#ea580c;margin-top:2px;">Drag pin to fine-tune location</div>`,
        { direction: "top", offset: [0, -14] }
      );

      marker.on("click", () => {
        if (onSelectStop) onSelectStop(s.id);
      });

      marker.on("dragend", (e) => {
        const newPos = e.target.getLatLng();
        if (onStopDragEnd) {
          onStopDragEnd(s, newPos.lat, newPos.lng);
        }
      });
    });

    // 3. Render Snapped Road Polyline with Real Highway / Street Curves
    let existingCoords = [];
    if (corridor.planned_geometry) {
      try {
        const parsed = JSON.parse(corridor.planned_geometry);
        if (Array.isArray(parsed) && parsed.length > 8) {
          existingCoords = parsed
            .filter((p) => Array.isArray(p) && p.length >= 2 && p[0] != null && p[1] != null && !Number.isNaN(Number(p[0])) && !Number.isNaN(Number(p[1])))
            .map((p) => [Number(p[0]), Number(p[1])]);
        }
      } catch (_) {}
    }

    const waypoints = isDrop
      ? [[hubLat, hubLng], ...validStopCoords]
      : [...validStopCoords, [hubLat, hubLng]];

    if (existingCoords.length > 8) {
      // Use existing rich curve-snapped road geometry
      drawRoadPolyline(map, layerGroup, existingCoords);
    } else if (waypoints.length >= 2) {
      // Draw initial fallback straight line first so there is zero delay
      drawRoadPolyline(map, layerGroup, waypoints);

      // Immediately fetch 100% realistic OSRM road geometry
      fetchOsrmRoadSnapped(waypoints).then((snapped) => {
        if (snapped && snapped.length > 5) {
          drawRoadPolyline(map, layerGroup, snapped);
        }
      });
    }
  }, [corridor, hubCoord, selectedStopId, drawRoadPolyline]);

  // Reset View Handler
  const handleResetView = () => {
    const map = mapInstanceRef.current;
    if (!map || !corridor) return;
    const stops = (corridor.stops || []).filter((s) => s.lat && s.lng);
    const hubLat = Number(corridor?.site?.lat || hubCoord[0]);
    const hubLng = Number(corridor?.site?.lng || hubCoord[1]);
    const pts = [[hubLat, hubLng], ...stops.map((s) => [Number(s.lat), Number(s.lng)])];
    try {
      map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 15 });
    } catch (_) {}
  };

  // Check if AI Pill should be shown (Only when there is an active actionable suggestion that is NOT already optimal)
  const showAiActionPill = aiSuggestion && !aiSuggestion.isOptimal && !dismissedAiPill && aiSuggestion.savedKm > 0;

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", background: "#0f172a" }}>
      {/* Map DOM Canvas */}
      <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />

      {/* TOP-LEFT TOOLBAR: Street | Dark Radar | Satellite */}
      <div
        style={{
          position: "absolute",
          top: 12,
          left: 12,
          zIndex: 1000,
          display: "flex",
          background: "rgba(15, 23, 42, 0.9)",
          backdropFilter: "blur(8px)",
          border: "1px solid rgba(255, 255, 255, 0.15)",
          borderRadius: 8,
          padding: 3,
          boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
        }}
      >
        {Object.entries(TILE_PROVIDERS).map(([key, provider]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveLayer(key)}
            style={{
              border: "none",
              background: activeLayer === key ? "#ea580c" : "transparent",
              color: activeLayer === key ? "#ffffff" : "#94a3b8",
              fontSize: 10.5,
              fontWeight: 700,
              padding: "5px 10px",
              borderRadius: 6,
              cursor: "pointer",
              transition: "all 0.15s ease",
            }}
          >
            {provider.name}
          </button>
        ))}
      </div>

      {/* TOP-RIGHT TOOLBAR: Avoidance Zone, Reset, and Panel Toggles in Fullscreen */}
      <div
        style={{
          position: "absolute",
          top: 12,
          right: 12,
          zIndex: 1000,
          display: "flex",
          gap: 6,
          alignItems: "center",
        }}
      >
        {/* Fullscreen Panel Toggles */}
        {isFullscreen && onToggleLeftPanel && (
          <button
            type="button"
            onClick={onToggleLeftPanel}
            style={{
              border: "1px solid rgba(255, 255, 255, 0.2)",
              background: leftPanelOpen ? "rgba(15, 23, 42, 0.88)" : "#ea580c",
              backdropFilter: "blur(8px)",
              color: "#ffffff",
              fontSize: 10.5,
              fontWeight: 700,
              padding: "5px 10px",
              borderRadius: 6,
              cursor: "pointer",
            }}
          >
            {leftPanelOpen ? "◀ Hide Pool" : "▶ Show Pool"}
          </button>
        )}

        {isFullscreen && onToggleRightPanel && (
          <button
            type="button"
            onClick={onToggleRightPanel}
            style={{
              border: "1px solid rgba(255, 255, 255, 0.2)",
              background: rightPanelOpen ? "rgba(15, 23, 42, 0.88)" : "#ea580c",
              backdropFilter: "blur(8px)",
              color: "#ffffff",
              fontSize: 10.5,
              fontWeight: 700,
              padding: "5px 10px",
              borderRadius: 6,
              cursor: "pointer",
            }}
          >
            {rightPanelOpen ? "Hide Dock ▶" : "◀ Show Dock"}
          </button>
        )}

        <button
          type="button"
          onClick={() => setAvoidanceMode(!avoidanceMode)}
          style={{
            border: avoidanceMode ? "1px solid #ef4444" : "1px solid rgba(255, 255, 255, 0.2)",
            background: avoidanceMode ? "#ef4444" : "rgba(15, 23, 42, 0.88)",
            backdropFilter: "blur(8px)",
            color: "#ffffff",
            fontSize: 10.5,
            fontWeight: 700,
            padding: "5px 12px",
            borderRadius: 6,
            cursor: "pointer",
            boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
            display: "flex",
            alignItems: "center",
            gap: 5,
          }}
        >
          <span>✏️</span>
          <span>{avoidanceMode ? "Click Map to Mark Zone" : "Draw Avoidance Zone"}</span>
        </button>

        {avoidanceZones.length > 0 && (
          <button
            type="button"
            onClick={() => setAvoidanceZones([])}
            style={{
              border: "1px solid rgba(255, 255, 255, 0.2)",
              background: "rgba(15, 23, 42, 0.88)",
              backdropFilter: "blur(8px)",
              color: "#f87171",
              fontSize: 10.5,
              fontWeight: 700,
              padding: "5px 10px",
              borderRadius: 6,
              cursor: "pointer",
            }}
          >
            Clear Zones ({avoidanceZones.length})
          </button>
        )}

        <button
          type="button"
          onClick={handleResetView}
          title="Reset to Active Corridor"
          style={{
            border: "1px solid rgba(255, 255, 255, 0.2)",
            background: "rgba(15, 23, 42, 0.88)",
            backdropFilter: "blur(8px)",
            color: "#ffffff",
            fontSize: 11,
            fontWeight: 700,
            padding: "5px 10px",
            borderRadius: 6,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: 4,
          }}
        >
          <span>⟲</span>
          <span>Reset</span>
        </button>
      </div>

      {/* FLOATING ACTIONABLE AI RECOMMENDATION PILL (Dismissible with ✕) */}
      {showAiActionPill && (
        <div
          style={{
            position: "absolute",
            bottom: 38,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1000,
            background: "rgba(15, 23, 42, 0.95)",
            backdropFilter: "blur(12px)",
            border: "1.5px solid #38bdf8",
            borderRadius: 24,
            padding: "8px 14px 8px 16px",
            display: "flex",
            alignItems: "center",
            gap: 12,
            boxShadow: "0 8px 24px rgba(0,0,0,0.55)",
            maxWidth: "85%",
            width: "max-content",
            animation: "fadeIn 0.2s ease-in-out",
          }}
        >
          <span style={{ fontSize: 13, flexShrink: 0 }}>💡</span>
          <span style={{ fontSize: 11, color: "#e2e8f0", fontWeight: 600 }}>
            {aiSuggestion.message}
          </span>

          <button
            type="button"
            onClick={onApplyAiSuggestion}
            style={{
              border: "none",
              background: "#38bdf8",
              color: "#0f172a",
              fontWeight: 800,
              fontSize: 10.5,
              padding: "4px 12px",
              borderRadius: 16,
              cursor: "pointer",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            Apply Optimization
          </button>

          {/* Dismiss ✕ Button */}
          <button
            type="button"
            onClick={() => setDismissedAiPill(true)}
            title="Dismiss notification"
            style={{
              border: "none",
              background: "transparent",
              color: "#94a3b8",
              fontSize: 14,
              cursor: "pointer",
              padding: "0 4px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* BOTTOM LEGEND */}
      <div
        style={{
          position: "absolute",
          bottom: 10,
          left: 12,
          background: "rgba(15, 23, 42, 0.88)",
          backdropFilter: "blur(6px)",
          color: "#ffffff",
          padding: "5px 10px",
          borderRadius: 6,
          fontSize: 10,
          fontWeight: 600,
          zIndex: 999,
          display: "flex",
          gap: 10,
          alignItems: "center",
          border: "1px solid rgba(255,255,255,0.1)",
        }}
      >
        <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#059669" }} />
          First Stop
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#ea580c" }} />
          Last Stop
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#7c3aed" }} />
          Escort Mandate
        </span>
        <span style={{ color: "#94a3b8" }}>· Rubber-band: Drag pin to re-locate</span>
      </div>
    </div>
  );
}
