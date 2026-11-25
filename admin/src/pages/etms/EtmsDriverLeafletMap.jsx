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

const getEmpName = (s) =>
  s?.etms_employee?.name ||
  s?.employee_name ||
  s?.passenger_name ||
  (s?.employee_id ? `Passenger #${s.employee_id}` : "Passenger");

export default function EtmsDriverLeafletMap({
  stops = [],
  currentStop = null,
  trip = null,
  site = null,
  driverGps = null,
  height = 200,
  onStopSelect = () => {},
}) {
  const [snappedPath, setSnappedPath] = useState(null);
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layerGroupRef = useRef(null);
  const hasFittedRef = useRef(false);
  const userInteractedRef = useRef(false);

  // Pre-fetch snapped road route
  useEffect(() => {
    let cancel = false;
    const loadRoadRoute = async () => {
      const sortedStops = [...stops].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
      const rawPoints = [];
      sortedStops.forEach((s) => {
        if (s.lat && s.lng) rawPoints.push([Number(s.lat), Number(s.lng)]);
      });
      const hubLat = site?.lat ? Number(site.lat) : 23.1864;
      const hubLng = site?.lng ? Number(site.lng) : 72.6178;
      if (trip?.direction !== "logout" && hubLat && hubLng) {
        rawPoints.push([hubLat, hubLng]);
      } else if (trip?.direction === "logout" && hubLat && hubLng) {
        rawPoints.unshift([hubLat, hubLng]);
      }

      if (rawPoints.length >= 2) {
        const snapped = await getSnappedRoadRoute(rawPoints);
        if (!cancel && snapped && snapped.length > 2) {
          setSnappedPath(snapped);
        }
      }
    };
    loadRoadRoute();
    return () => {
      cancel = true;
    };
  }, [stops, trip, site]);

  // 1. Initialize Leaflet map instance once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const validStops = stops.filter((s) => s.lat != null && s.lng != null);
    const initialCenter = validStops.length > 0
      ? [Number(validStops[0].lat), Number(validStops[0].lng)]
      : [23.1952, 72.6178];

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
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
    map.on("dragstart", () => {
      userInteractedRef.current = true;
    });
    map.on("zoomstart", () => {
      userInteractedRef.current = true;
    });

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

  // 2. Render stops, vehicle position, campus hub, and directional polylines
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = layerGroupRef.current;
    if (!map || !layerGroup) return;

    layerGroup.clearLayers();
    const allBounds = [];

    const sortedStops = [...stops]
      .filter((s) => s.lat != null && s.lng != null)
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

    // A. Campus Hub Marker (Office Destination / Origin)
    const hubLat = site?.lat ? Number(site.lat) : (trip?.etms_site?.lat ? Number(trip.etms_site.lat) : 23.1864);
    const hubLng = site?.lng ? Number(site.lng) : (trip?.etms_site?.lng ? Number(trip.etms_site.lng) : 72.6178);
    const hubName = site?.name || trip?.etms_site?.name || "Capitol Icon Campus";
    const hubShortName = hubName.split("-")[0]?.trim() || "Capitol Icon";

    allBounds.push([hubLat, hubLng]);

    const hubIcon = L.divIcon({
      className: "etms-driver-hub-marker",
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
            font-size: 16px;
            box-shadow: 0 3px 10px rgba(0,0,0,0.3);
          ">
            🏢
          </div>
          <div style="
            background: #0f172a;
            border: 1px solid #22c55e;
            color: #22c55e;
            font-size: 9px;
            font-weight: 800;
            padding: 1px 6px;
            border-radius: 4px;
            margin-top: 2px;
            white-space: nowrap;
          ">
            ${hubShortName}
          </div>
        </div>
      `,
      iconSize: [80, 50],
      iconAnchor: [40, 16],
    });

    L.marker([hubLat, hubLng], { icon: hubIcon, zIndexOffset: 700 })
      .bindTooltip(`<strong>${hubName}</strong><br/>Central Destination Campus`, { direction: "top", offset: [0, -10] })
      .addTo(layerGroup);

    // Geofence circle around Campus
    L.circle([hubLat, hubLng], {
      radius: 180,
      color: "#22c55e",
      fillColor: "#22c55e",
      fillOpacity: 0.08,
      weight: 1.5,
      dashArray: "4, 4",
    }).addTo(layerGroup);

    // B. Sequential Ordered Coordinates Path
    const pathPoints = [];
    sortedStops.forEach((s) => {
      const pt = [Number(s.lat), Number(s.lng)];
      pathPoints.push(pt);
      allBounds.push(pt);
    });

    if (trip?.direction !== "logout") {
      pathPoints.push([hubLat, hubLng]);
    } else {
      pathPoints.unshift([hubLat, hubLng]);
    }

    // C. Route Polyline (Road-Snapped)
    const finalPath = snappedPath || pathPoints;
    if (finalPath.length >= 2) {
      // Background glow line
      L.polyline(finalPath, {
        color: "#ea580c",
        weight: 6,
        opacity: 0.25,
        lineCap: "round",
      }).addTo(layerGroup);

      // Main dashed line
      L.polyline(finalPath, {
        color: "#ea580c",
        weight: 3.5,
        opacity: 0.95,
        dashArray: "6, 6",
        lineCap: "round",
      }).addTo(layerGroup);

      // Directional Chevrons
      for (let i = 0; i < pathPoints.length - 1; i++) {
        const p1 = pathPoints[i];
        const p2 = pathPoints[i + 1];
        const bearing = calculateBearing(p1[0], p1[1], p2[0], p2[1]);
        const midPt = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];

        const arrowIcon = L.divIcon({
          className: "etms-driver-arrow-marker",
          html: `
            <div style="
              border: 1px solid #ea580c;
              background: #ffffff;
              box-shadow: 0 1px 4px rgba(0,0,0,0.2);
              width: 14px;
              height: 14px;
              border-radius: 50%;
              display: flex;
              align-items: center;
              justify-content: center;
            ">
              <svg width="8" height="8" viewBox="0 0 24 24" style="transform: rotate(${bearing}deg); display: block;">
                <path d="M12 2L4 20l8-4 8 4L12 2z" fill="#ea580c" />
              </svg>
            </div>
          `,
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });

        L.marker(midPt, { icon: arrowIcon, zIndexOffset: 200 }).addTo(layerGroup);
      }
    }

    // D. Stop Markers
    sortedStops.forEach((s, idx) => {
      const lat = Number(s.lat);
      const lng = Number(s.lng);
      const name = getEmpName(s);
      const status = s.boarding_status || "pending";
      const isCurrent = currentStop?.id === s.id;
      const isBoarded = status === "boarded";
      const isDropped = status === "dropped";
      const isNoShow = status === "no_show";
      const isMidRoute = isDropped && Boolean(s.is_mid_route || (s.no_show_reason && String(s.no_show_reason).toLowerCase().includes("mid-route")));

      let bg = "#3b82f6";
      let border = "#1d4ed8";
      let iconText = `${s.seq || idx + 1}`;
      let statusLabel = "Pending";

      if (isMidRoute) {
        bg = "#f59e0b";
        border = "#d97706";
        iconText = "⚠️";
        statusLabel = "Mid-Route Drop";
      } else if (isDropped) {
        bg = "#10b981";
        border = "#047857";
        iconText = "✓";
        statusLabel = "Dropped";
      } else if (isBoarded) {
        bg = "#10b981";
        border = "#047857";
        iconText = "✓";
        statusLabel = "Boarded";
      } else if (isNoShow) {
        bg = "#ef4444";
        border = "#b91c1c";
        iconText = "✕";
        statusLabel = "No-Show";
      } else if (isCurrent) {
        bg = "#f59e0b";
        border = "#b45309";
        iconText = "🎯";
        statusLabel = "NEXT TARGET";
      }

      const stopIcon = L.divIcon({
        className: "etms-driver-stop-marker",
        html: `
          <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
            <div style="
              width: ${isCurrent ? "32px" : "26px"};
              height: ${isCurrent ? "32px" : "26px"};
              border-radius: 50%;
              background: ${bg};
              border: 2px solid ${border};
              color: #ffffff;
              display: flex;
              align-items: center;
              justify-content: center;
              font-size: ${isCurrent ? "14px" : "11px"};
              font-weight: 800;
              box-shadow: 0 3px 8px rgba(0,0,0,0.3);
              ${isCurrent ? "animation: pulse 1.8s infinite;" : ""}
            ">
              ${iconText}
            </div>
            <div style="
              background: #0f172a;
              color: ${isMidRoute ? "#fbbf24" : isCurrent ? "#fbbf24" : isNoShow ? "#f87171" : isBoarded || isDropped ? "#4ade80" : "#ffffff"};
              font-size: 9px;
              font-weight: 700;
              padding: 1px 5px;
              border-radius: 4px;
              border: 1px solid ${border};
              margin-top: 2px;
              white-space: nowrap;
              box-shadow: 0 1px 4px rgba(0,0,0,0.2);
            ">
              #${s.seq || idx + 1} ${name.split(" ")[0]} (${statusLabel})
            </div>
          </div>
        `,
        iconSize: [110, 48],
        iconAnchor: [55, isCurrent ? 16 : 13],
      });

      const m = L.marker([lat, lng], { icon: stopIcon, zIndexOffset: isCurrent ? 850 : isMidRoute ? 700 : 500 })
        .bindTooltip(
          isMidRoute
            ? `<strong>Stop #${s.seq || idx + 1}: ${name}</strong><br/><span style="color:#d97706;font-weight:bold;">⚠️ Deboarded Mid-Route (Did not reach Campus)</span><br/>Reason: ${s.no_show_reason || "Mid-route emergency drop"}<br/>${s.point_addr || ""}`
            : `<strong>Stop #${s.seq || idx + 1}: ${name}</strong><br/>Status: ${statusLabel}<br/>${s.point_addr || ""}`,
          { direction: "top", offset: [0, -10] }
        )
        .addTo(layerGroup);

      m.on("click", () => onStopSelect(s));
    });

    // E. Live Cab Marker
    const cabLat = driverGps?.lat != null
      ? Number(driverGps.lat)
      : sortedStops.length > 0
      ? Number(sortedStops[0].lat) - 0.005
      : 23.1952;
    const cabLng = driverGps?.lng != null
      ? Number(driverGps.lng)
      : sortedStops.length > 0
      ? Number(sortedStops[0].lng) - 0.005
      : 72.6178;
    const regNo = trip?.fleet_vehicle?.registration_number || trip?.vehicle?.registration_number || "Cab";
    const driverName = trip?.driver?.name || "Driver";
    const speed = driverGps?.speed_kmh != null ? Math.round(Number(driverGps.speed_kmh)) : 0;
    const isMoving = speed > 0;
    const badgeBg = isMoving ? "#059669" : "#475569";
    const badgeText = isMoving ? `${regNo} · ${speed} km/h` : `${regNo} · ⏹️ Stopped`;
    const pulseStyle = isMoving ? "animation: pulse 1.8s infinite;" : "";
    const tooltipText = isMoving
      ? `<strong>${driverName} (${regNo})</strong><br/>🟢 Live Speed: ${speed} km/h`
      : `<strong>${driverName} (${regNo})</strong><br/>⏹️ Cab Stopped (0 km/h)`;

    allBounds.push([cabLat, cabLng]);

    const cabIcon = L.divIcon({
      className: "etms-driver-cab-marker",
      html: `
        <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
          <div style="
            width: 36px;
            height: 36px;
            border-radius: 50%;
            background: ${badgeBg};
            border: 2px solid #ffffff;
            box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 18px;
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
            margin-top: 2px;
            white-space: nowrap;
          ">
            ${badgeText}
          </div>
        </div>
      `,
      iconSize: [120, 52],
      iconAnchor: [60, 18],
    });

    L.marker([cabLat, cabLng], { icon: cabIcon, zIndexOffset: 950 })
      .bindTooltip(tooltipText, { direction: "top", offset: [0, -12] })
      .addTo(layerGroup);

    // Fit Bounds once on initial load (preserving user's manual zoom & pan on telemetry updates)
    if (allBounds.length > 0 && !hasFittedRef.current && !userInteractedRef.current) {
      try {
        map.fitBounds(allBounds, { padding: [25, 25], maxZoom: 15 });
        hasFittedRef.current = true;
      } catch (_) {}
    }
  }, [stops, currentStop, trip, site, driverGps, snappedPath]);

  const handleCenterNext = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    userInteractedRef.current = false;
    if (currentStop?.lat && currentStop?.lng) {
      map.setView([Number(currentStop.lat), Number(currentStop.lng)], 15, { animate: true });
    } else if (stops.length > 0 && stops[0].lat && stops[0].lng) {
      map.setView([Number(stops[0].lat), Number(stops[0].lng)], 14, { animate: true });
    }
  };

  const handleFitAll = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    userInteractedRef.current = false;
    const b = [];
    stops.forEach((s) => {
      if (s.lat && s.lng) b.push([Number(s.lat), Number(s.lng)]);
    });
    if (site?.lat && site?.lng) b.push([Number(site.lat), Number(site.lng)]);
    if (b.length > 0) {
      map.fitBounds(b, { padding: [25, 25], maxZoom: 15 });
    }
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

      {/* Floating HUD controls */}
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
          <span>Real OpenStreetMap Route</span>
        </div>

        <div style={{ display: "flex", gap: 6, pointerEvents: "auto" }}>
          {currentStop && (
            <button
              onClick={handleCenterNext}
              style={{
                background: "#ea580c",
                color: "#ffffff",
                border: "none",
                borderRadius: 6,
                padding: "4px 8px",
                fontSize: 10,
                fontWeight: 800,
                cursor: "pointer",
                boxShadow: "0 2px 6px rgba(0,0,0,0.25)",
              }}
            >
              🎯 Center Next Stop
            </button>
          )}
          <button
            onClick={handleFitAll}
            title="Recenter & frame the entire commute route"
            style={{
              background: "rgba(15, 23, 42, 0.88)",
              color: "#ffffff",
              border: "1px solid rgba(255,255,255,0.25)",
              borderRadius: 6,
              padding: "4px 8px",
              fontSize: 10,
              fontWeight: 800,
              cursor: "pointer",
              boxShadow: "0 2px 6px rgba(0,0,0,0.25)",
              backdropFilter: "blur(4px)",
            }}
          >
            🗺️ Fit Route
          </button>
        </div>
      </div>
    </div>
  );
}
