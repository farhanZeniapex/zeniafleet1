import React, { useState, useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { getSnappedRoadRoute } from "./etmsRouting.js";

function calculateBearing(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const phi1 = toRad(Number(lat1));
  const phi2 = toRad(Number(lat2));
  const deltaLam = toRad(Number(lon2) - Number(lon1));
  const y = Math.sin(deltaLam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLam);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export default function EtmsEmployeeLeafletMap({
  employeeStop,
  stops = [],
  driverGps,
  trip,
  site,
  height = 200,
  isAllView = false,
  onStopSelect,
  onExpand,
}) {
  const [snappedRoute, setSnappedRoute] = useState(null);
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layerGroupRef = useRef(null);
  const hasFittedRef = useRef(false);
  const userInteractedRef = useRef(false);

  // Pre-fetch snapped road geometry for commute corridor
  useEffect(() => {
    let cancel = false;
    const loadRoadRoute = async () => {
      const sortedStops = [...stops].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
      const validStopCoords = sortedStops
        .filter((s) => s.lat && s.lng)
        .map((s) => [Number(s.lat), Number(s.lng)]);
      const cabLat = driverGps?.lat ? Number(driverGps.lat) : sortedStops[0]?.lat ? Number(sortedStops[0].lat) : 23.1952;
      const cabLng = driverGps?.lng ? Number(driverGps.lng) : sortedStops[0]?.lng ? Number(sortedStops[0].lng) : 72.6178;
      const hubLat = site?.lat ? Number(site.lat) : 23.1864;
      const hubLng = site?.lng ? Number(site.lng) : 72.6178;

      const rawWaypoints = [[cabLat, cabLng], ...validStopCoords, [hubLat, hubLng]];
      if (rawWaypoints.length >= 2) {
        const snapped = await getSnappedRoadRoute(rawWaypoints);
        if (!cancel && snapped && snapped.length > 2) {
          setSnappedRoute(snapped);
        }
      }
    };
    loadRoadRoute();
    return () => {
      cancel = true;
    };
  }, [stops, driverGps, site]);

  // Initialize Leaflet map instance once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const stopLat = employeeStop?.lat ? Number(employeeStop.lat) : 23.1952;
    const stopLng = employeeStop?.lng ? Number(employeeStop.lng) : 72.6178;

    const map = L.map(mapContainerRef.current, {
      center: [stopLat, stopLng],
      zoom: 13,
      minZoom: 10,
      maxZoom: 19,
      zoomControl: true,
      attributionControl: false,
      preferCanvas: true,
      renderer: L.canvas({ padding: 0.5 }),
    });

    // Real OpenStreetMap street tiles
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      subdomains: ["a", "b", "c"],
    }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    layerGroupRef.current = layerGroup;

    // Detect user manual pan & zoom so background polls never reset view
    map.on("dragstart zoomstart", () => {
      userInteractedRef.current = true;
    });

    // Invalidate size once DOM layout settles
    setTimeout(() => {
      try {
        map.invalidateSize();
      } catch (_) {}
    }, 250);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Update markers, route and bounds when data changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = layerGroupRef.current;
    if (!map || !layerGroup) return;

    layerGroup.clearLayers();
    const bounds = [];

    // 1. All Passenger Stops or Selected Employee Stop
    const activeStops = (stops && stops.length > 0)
      ? stops
      : (employeeStop?.lat ? [employeeStop] : []);

    const sortedStops = [...activeStops].sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));

    sortedStops.forEach((s, idx) => {
      const sLat = Number(s.lat || 23.1952);
      const sLng = Number(s.lng || 72.6178);
      const sSeq = s.seq || idx + 1;
      const sName = s.passenger_name || s.name || (s.employee_id ? `Passenger #${s.employee_id}` : `Stop #${sSeq}`);
      const sAddr = s.point_addr || s.address || "Designated Safe Stop";
      const sStatus = s.boarding_status || "pending";
      const isNoShow = sStatus === "no_show";
      const isBoarded = sStatus === "boarded";
      const isDropped = sStatus === "dropped";
      const isMidRoute = isDropped && Boolean(s.is_mid_route || (s.no_show_reason && String(s.no_show_reason).toLowerCase().includes("mid-route")));
      const isCurrent = !isAllView && employeeStop && (s.id === employeeStop.id || s.employee_id === employeeStop.employee_id);

      bounds.push([sLat, sLng]);

      const pickupColor = isNoShow ? "#ef4444" : isMidRoute ? "#f59e0b" : isBoarded || isDropped ? "#10b981" : isCurrent ? "#ea580c" : "#2563eb";
      const iconSymbol = isNoShow ? "❌" : isMidRoute ? "⚠️" : isBoarded ? "✅" : isCurrent ? "⭐" : `#${sSeq}`;
      const badgeLabel = isCurrent ? `⭐ You (#${sSeq} · ${sName.split(" ")[0]})` : `#${sSeq} · ${sName.split(" ")[0]}`;

      const pickupIcon = L.divIcon({
        className: "etms-emp-pickup-marker",
        html: `
          <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
            <div style="
              width: ${isCurrent ? "34px" : "28px"};
              height: ${isCurrent ? "34px" : "28px"};
              border-radius: 50%;
              background: #ffffff;
              border: 3px solid ${pickupColor};
              box-shadow: 0 4px 12px rgba(0,0,0,0.3);
              display: flex;
              align-items: center;
              justify-content: center;
              font-size: ${isCurrent ? "14px" : "11px"};
              font-weight: 800;
              color: ${pickupColor};
            ">
              ${iconSymbol}
            </div>
            <div style="
              background: #0f172a;
              color: #ffffff;
              font-size: 9.5px;
              font-weight: 700;
              padding: 2px 6px;
              border-radius: 4px;
              border: 1px solid ${pickupColor};
              margin-top: 3px;
              white-space: nowrap;
              box-shadow: 0 2px 6px rgba(0,0,0,0.25);
            ">
              ${badgeLabel}
            </div>
          </div>
        `,
        iconSize: [120, 52],
        iconAnchor: [60, 16],
      });

      const marker = L.marker([sLat, sLng], { icon: pickupIcon, zIndexOffset: isCurrent ? 880 : 800 })
        .bindTooltip(
          `<strong>Stop #${sSeq} · ${sName}</strong><br/>Status: <strong>${sStatus.toUpperCase()}</strong><br/>📍 ${sAddr}`,
          { direction: "top", offset: [0, -10] }
        )
        .addTo(layerGroup);

      if (onStopSelect) {
        marker.on("click", () => onStopSelect(s));
      }

      // Geofence radius circle for current passenger or all in full view
      if (isCurrent || isAllView) {
        L.circle([sLat, sLng], {
          radius: 120,
          color: pickupColor,
          fillColor: pickupColor,
          fillOpacity: isCurrent ? 0.16 : 0.08,
          weight: isCurrent ? 2 : 1,
          dashArray: "3, 4",
        }).addTo(layerGroup);
      }
    });

    // 2. Driver / Cab Live Position
    const firstStopLat = sortedStops[0]?.lat ? Number(sortedStops[0].lat) : 23.1952;
    const firstStopLng = sortedStops[0]?.lng ? Number(sortedStops[0].lng) : 72.6178;
    const cabLat = driverGps?.lat ? Number(driverGps.lat) : firstStopLat - 0.005;
    const cabLng = driverGps?.lng ? Number(driverGps.lng) : firstStopLng - 0.005;
    const driverName = trip?.driver?.name || "Gopal Bhai";
    const regNo = trip?.vehicle?.registration_number || trip?.fleet_vehicle?.registration_number || "Cab";
    const speed = driverGps?.speed_kmh != null ? Math.round(Number(driverGps.speed_kmh)) : 0;
    const isMoving = speed > 0;
    const badgeBg = isMoving ? "#059669" : "#64748b";
    const badgeText = isMoving ? `${regNo} · ${speed} km/h` : `${regNo} · ⏹️ Stopped`;
    const pulseStyle = isMoving ? "animation: pulse 1.8s infinite;" : "";
    const tooltipText = isMoving
      ? `<strong>${driverName} (${regNo})</strong><br/>🟢 Live Speed: ${speed} km/h · ETA: ~${driverGps?.eta_minutes || 8} min`
      : `<strong>${driverName} (${regNo})</strong><br/>⏹️ Cab Stopped (0 km/h) · ETA: ~${driverGps?.eta_minutes || 8} min`;

    bounds.push([cabLat, cabLng]);

    const cabIcon = L.divIcon({
      className: "etms-emp-cab-marker",
      html: `
        <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
          <div style="
            width: 38px;
            height: 38px;
            border-radius: 50%;
            background: ${badgeBg};
            border: 3px solid #ffffff;
            box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 19px;
            ${pulseStyle}
          ">
            🚕
          </div>
          <div style="
            background: ${badgeBg};
            color: #ffffff;
            font-size: 9px;
            font-weight: 800;
            padding: 1px 6px;
            border-radius: 4px;
            margin-top: 3px;
            white-space: nowrap;
            letter-spacing: 0.02em;
            box-shadow: 0 2px 6px rgba(0,0,0,0.25);
          ">
            ${badgeText}
          </div>
        </div>
      `,
      iconSize: [120, 56],
      iconAnchor: [60, 19],
    });

    L.marker([cabLat, cabLng], { icon: cabIcon, zIndexOffset: 950 })
      .bindTooltip(tooltipText, { direction: "top", offset: [0, -12] })
      .addTo(layerGroup);

    // 3. Campus Hub Destination
    const hubLat = site?.lat ? Number(site.lat) : 23.1864;
    const hubLng = site?.lng ? Number(site.lng) : 72.6178;
    const hubName = site?.name?.split("-")[0]?.trim() || "Campus Hub";

    bounds.push([hubLat, hubLng]);

    const hubIcon = L.divIcon({
      className: "etms-emp-hub-marker",
      html: `
        <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
          <div style="
            width: 32px;
            height: 32px;
            border-radius: 50%;
            background: #0f172a;
            border: 2px solid #22c55e;
            color: #ffffff;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 15px;
            box-shadow: 0 3px 8px rgba(0,0,0,0.25);
          ">
            🏢
          </div>
          <div style="
            background: #0f172a;
            color: #22c55e;
            font-size: 9px;
            font-weight: 800;
            padding: 1px 5px;
            border-radius: 4px;
            border: 1px solid #22c55e;
            margin-top: 2px;
            white-space: nowrap;
          ">
            ${hubName}
          </div>
        </div>
      `,
      iconSize: [90, 48],
      iconAnchor: [45, 16],
    });

    L.marker([hubLat, hubLng], { icon: hubIcon, zIndexOffset: 750 })
      .bindTooltip(`<strong>${site?.name || "Corporate Campus Hub"}</strong><br/>Destination`, { direction: "top", offset: [0, -10] })
      .addTo(layerGroup);

    // 4. Directional Polyline Connection (Connecting Cab -> All Stops -> Campus Hub - Road-Snapped)
    const validStopCoords = sortedStops
      .filter((s) => s.lat && s.lng)
      .map((s) => [Number(s.lat), Number(s.lng)]);

    const routeCoords = [
      [cabLat, cabLng],
      ...validStopCoords,
      [hubLat, hubLng],
    ];
    const finalRoute = snappedRoute || routeCoords;

    // Glow background line
    L.polyline(finalRoute, {
      color: "#ea580c",
      weight: 7,
      opacity: 0.25,
      lineCap: "round",
    }).addTo(layerGroup);

    // Main dashed trajectory
    L.polyline(finalRoute, {
      color: "#ea580c",
      weight: 3.5,
      dashArray: "6, 6",
      opacity: 0.95,
      lineCap: "round",
    }).addTo(layerGroup);

    // Bearing Chevrons
    for (let i = 0; i < routeCoords.length - 1; i++) {
      const p1 = routeCoords[i];
      const p2 = routeCoords[i + 1];
      const bearing = calculateBearing(p1[0], p1[1], p2[0], p2[1]);
      const mid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];

      const chevron = L.divIcon({
        className: "etms-emp-arrow",
        html: `
          <div style="
            width: 16px;
            height: 16px;
            border-radius: 50%;
            background: #ffffff;
            border: 1px solid #ea580c;
            box-shadow: 0 1px 4px rgba(0,0,0,0.25);
            display: flex;
            align-items: center;
            justify-content: center;
          ">
            <svg width="9" height="9" viewBox="0 0 24 24" style="transform: rotate(${bearing}deg); display: block;">
              <path d="M12 2L4 20l8-4 8 4L12 2z" fill="#ea580c" />
            </svg>
          </div>
        `,
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      });

      L.marker(mid, { icon: chevron, zIndexOffset: 300 }).addTo(layerGroup);
    }

    // Fit map bounds once on initial load (preserving user zoom & pan on live telemetry updates)
    if (bounds.length > 0 && !hasFittedRef.current && !userInteractedRef.current) {
      try {
        map.fitBounds(bounds, { padding: [25, 25], maxZoom: 15 });
        hasFittedRef.current = true;
      } catch (_) {}
    }
  }, [employeeStop, stops, isAllView, driverGps, trip, site, snappedRoute]);

  const handleCenter = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    userInteractedRef.current = false;
    const userLat = employeeStop?.lat ? Number(employeeStop.lat) : 23.1952;
    const userLng = employeeStop?.lng ? Number(employeeStop.lng) : 72.6178;
    map.setView([userLat, userLng], 14, { animate: true });
  };

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height,
        borderRadius: 12,
        overflow: "hidden",
        border: "1px solid var(--line)",
        isolation: "isolate",
        zIndex: 1,
      }}
    >
      <div
        ref={mapContainerRef}
        style={{
          width: "100%",
          height: "100%",
          background: "#e5e7eb",
        }}
      />

      {/* Floating HUD Pill inside Map */}
      <div
        style={{
          position: "absolute",
          top: 8,
          left: 8,
          right: 8,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          zIndex: 500,
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            background: "rgba(15, 23, 42, 0.88)",
            color: "#ffffff",
            padding: "4px 8px",
            borderRadius: 6,
            fontSize: 10,
            fontWeight: 700,
            display: "flex",
            alignItems: "center",
            gap: 5,
            backdropFilter: "blur(4px)",
            boxShadow: "0 2px 6px rgba(0,0,0,0.25)",
            pointerEvents: "auto",
          }}
        >
          <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#22c55e", display: "inline-block", animation: "ping 1.5s infinite" }} />
          <span>Real OpenStreetMap GPS Radar</span>
        </div>

        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          {onExpand && (
            <button
              type="button"
              onClick={onExpand}
              style={{
                background: "#2563eb",
                color: "#ffffff",
                border: "none",
                borderRadius: 6,
                padding: "4px 8px",
                fontSize: 10,
                fontWeight: 800,
                cursor: "pointer",
                boxShadow: "0 2px 6px rgba(37,99,235,0.35)",
                pointerEvents: "auto",
                display: "flex",
                alignItems: "center",
                gap: 4,
              }}
              title="Open map in fullscreen view"
            >
              <span>⛶</span> Fullscreen
            </button>
          )}

          <button
            type="button"
            onClick={handleCenter}
            style={{
              background: "#ffffff",
              color: "#0f172a",
              border: "1px solid var(--line)",
              borderRadius: 6,
              padding: "4px 8px",
              fontSize: 10,
              fontWeight: 800,
              cursor: "pointer",
              boxShadow: "0 2px 6px rgba(0,0,0,0.15)",
              pointerEvents: "auto",
            }}
          >
            🎯 My Spot
          </button>
        </div>
      </div>
    </div>
  );
}
