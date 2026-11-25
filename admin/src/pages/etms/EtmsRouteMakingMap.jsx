import React, { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// Minimal Map Icons for Studio
const createStopIcon = (seq, isFirst, isLast, isFemale, isCampus = false) => {
  if (isCampus) {
    return L.divIcon({
      className: "zf-master-hub-pin",
      html: `
        <div style="
          width: 32px; height: 32px; border-radius: 8px;
          background: #0f172a; border: 2px solid #38bdf8;
          display: flex; align-items: center; justify-content: center;
          color: #38bdf8; font-weight: 900; font-size: 11px;
          box-shadow: 0 4px 14px rgba(0,0,0,0.4);
          letter-spacing: 0.5px;
        ">
          HUB
        </div>
      `,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    });
  }

  const bg = isFemale ? "#7c3aed" : isFirst ? "#059669" : isLast ? "#ea580c" : "#0f172a";
  const border = isFemale ? "#c4b5fd" : "#cbd5e1";

  return L.divIcon({
    className: "zf-master-stop-pin",
    html: `
      <div style="
        width: 26px; height: 26px; border-radius: 50%;
        background: ${bg}; border: 2px solid ${border};
        display: flex; align-items: center; justify-content: center;
        color: #ffffff; font-weight: 800; font-size: 11px;
        box-shadow: 0 2px 8px rgba(0,0,0,0.3);
        cursor: grab;
      ">
        ${seq}
      </div>
    `,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
};

export default function EtmsRouteMakingMap({
  corridor,
  hubCoord = [23.185768, 72.618352],
  onStopDragEnd,
  selectedStopId,
  onSelectStop,
}) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const routeLayerGroupRef = useRef(null);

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

      // Standard 100% Free OpenStreetMap Tiles (Zero Watermark, Zero API Key)
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
      }).addTo(map);

      mapInstanceRef.current = map;
      routeLayerGroupRef.current = L.layerGroup().addTo(map);
    }

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // Render Corridor Route & Interactive Draggable Markers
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
    const hubLat = Number(corridor.site?.lat || hubCoord[0]);
    const hubLng = Number(corridor.site?.lng || hubCoord[1]);
    const hubMarker = L.marker([hubLat, hubLng], {
      icon: createStopIcon(0, false, false, false, true),
      zIndexOffset: 1000,
    }).addTo(layerGroup);

    hubMarker.bindTooltip(
      `<strong>${corridor.site?.name || "Corporate Hub"}</strong><br/><span style="color:#64748b;font-size:10px;">Arrival & Departure Campus</span>`,
      { direction: "top", offset: [0, -18] }
    );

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
         <div style="font-size:9.5px;color:#ea580c;margin-top:2px;">Drag pin to update pickup point</div>`,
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

    // 3. Render Snapped Road Polyline with True-Forward Flow
    let polylineCoords = [];
    if (corridor.planned_geometry) {
      try {
        const parsed = JSON.parse(corridor.planned_geometry);
        if (Array.isArray(parsed) && parsed.length > 2) polylineCoords = parsed;
      } catch (_) {}
    }

    if (polylineCoords.length === 0 && validStopCoords.length > 0) {
      polylineCoords = isDrop
        ? [[hubLat, hubLng], ...validStopCoords]
        : [...validStopCoords, [[hubLat, hubLng]]];
    }

    if (polylineCoords.length >= 2) {
      // Base Road Ribbon
      L.polyline(polylineCoords, {
        color: "#ea580c",
        weight: 5,
        opacity: 0.85,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(layerGroup);

      // Forward Water-Flow SVG Animation
      const svgRenderer = map._zfSvgRenderer || (map._zfSvgRenderer = L.svg().addTo(map));
      L.polyline(polylineCoords, {
        renderer: svgRenderer,
        color: "#ffffff",
        weight: 2.5,
        opacity: 0.95,
        dashArray: "8, 16",
        className: "zf-tv-flow-line",
      }).addTo(layerGroup);

      // Fit Bounds
      try {
        const bounds = L.latLngBounds(polylineCoords);
        map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
      } catch (_) {}
    }
  }, [corridor, hubCoord, selectedStopId]);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <div ref={mapContainerRef} style={{ width: "100%", height: "100%", borderRadius: 8 }} />
      <div
        style={{
          position: "absolute",
          bottom: 12,
          left: 12,
          background: "rgba(15, 23, 42, 0.85)",
          backdropFilter: "blur(6px)",
          color: "#ffffff",
          padding: "6px 12px",
          borderRadius: 6,
          fontSize: 10.5,
          fontWeight: 600,
          zIndex: 1000,
          display: "flex",
          gap: 12,
          alignItems: "center",
          border: "1px solid rgba(255,255,255,0.1)",
        }}
      >
        <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#059669" }} />
          First Stop
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#ea580c" }} />
          Last Stop
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#7c3aed" }} />
          Escort Protected
        </span>
        <span style={{ color: "#94a3b8" }}>· Tip: Drag any pin to fine-tune pickup location</span>
      </div>
    </div>
  );
}
