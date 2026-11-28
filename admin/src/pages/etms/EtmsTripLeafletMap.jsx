import React, { useState, useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { getSnappedRoadRoute, haversineDistanceM } from "./etmsRouting.js";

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

// Format raw ISO date or time string into clean short HH:MM (e.g. "16:34")
function formatTimeShort(val) {
  if (!val) return "";
  const s = String(val).trim();
  if (s.includes("T") || (s.includes("-") && s.includes(":"))) {
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
    }
  }
  if (s.includes("AM") || s.includes("PM")) {
    return s.replace(":00 ", " ");
  }
  if (s.length >= 4 && s.includes(":")) {
    const parts = s.split(":");
    let h = parseInt(parts[0], 10);
    const m = parts[1].slice(0, 2);
    if (!isNaN(h)) {
      const ampm = h >= 12 ? "PM" : "AM";
      h = h % 12 || 12;
      return `${h < 10 ? "0" + h : h}:${m} ${ampm}`;
    }
  }
  return s;
}

export default function EtmsTripLeafletMap({
  detail,
  site = null,
  height = 260,
  onStopClick = () => {},
  compactHud = false,
}) {
  const [snappedPath, setSnappedPath] = useState(null);
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layerGroupRef = useRef(null);
  const hasFittedRef = useRef(false);
  const userInteractedRef = useRef(false);

  // Pre-fetch real asphalt road route
  useEffect(() => {
    let cancel = false;
    const loadRoadRoute = async () => {
      const rawPoints = [];
      const stops = [...(detail?.etms_trip_stops || [])].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
      stops.forEach((s) => {
        if (s.lat && s.lng) rawPoints.push([Number(s.lat), Number(s.lng)]);
      });
      const hubLat = site?.lat ? Number(site.lat) : 23.1864;
      const hubLng = site?.lng ? Number(site.lng) : 72.6178;
      if (detail?.direction === "login" && hubLat && hubLng) {
        rawPoints.push([hubLat, hubLng]);
      } else if (detail?.direction === "logout" && hubLat && hubLng) {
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
  }, [detail, site, snappedPath]);

  // 1. Initialize map once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const stops = (detail?.etms_trip_stops || []).filter((s) => s.lat != null && s.lng != null);
    const initialCenter = stops.length > 0
      ? [Number(stops[0].lat), Number(stops[0].lng)]
      : site?.lat && site?.lng
      ? [Number(site.lat), Number(site.lng)]
      : [23.195, 72.61];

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

    // Real OpenStreetMap high-quality street tiles
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      subdomains: ["a", "b", "c"],
    }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    layerGroupRef.current = layerGroup;

    // Detect user manual pan & zoom so background polls never snap view back
    map.on("dragstart zoomstart", () => {
      userInteractedRef.current = true;
    });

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
    if (!map || !layerGroup || !detail) return;

    layerGroup.clearLayers();
    const allBounds = [];

    const stops = (detail.etms_trip_stops || [])
      .filter((s) => s.lat != null && s.lng != null)
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

    // A. Campus Hub Marker (Office Destination / Origin)
    const hubLat = site?.lat ? Number(site.lat) : (detail.etms_site?.lat ? Number(detail.etms_site.lat) : 23.1864);
    const hubLng = site?.lng ? Number(site.lng) : (detail.etms_site?.lng ? Number(detail.etms_site.lng) : 72.6178);
    const hubName = site?.name || detail.etms_site?.name || "Capitol Icon Campus";
    const hubShortName = hubName.split("-")[0]?.trim() || "Capitol Icon";

    if (hubLat && hubLng) {
      allBounds.push([hubLat, hubLng]);

      const hubIcon = L.divIcon({
        className: "etms-leaflet-hub-marker",
        html: `
          <div style="display: flex; flex-direction: column; align-items: center; cursor: pointer;">
            <div style="
              width: 34px;
              height: 34px;
              border-radius: 50%;
              background: #0f172a;
              border: 2px solid #22c55e;
              color: #ffffff;
              display: flex;
              align-items: center;
              justify-content: center;
              font-size: 17px;
              box-shadow: 0 3px 10px rgba(0,0,0,0.3);
            ">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 22h16"/><path d="M4 2v20"/><path d="M20 2v20"/><path d="M18 2H6a2 2 0 0 0-2 2v18h16V4a2 2 0 0 0-2-2z"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/></svg>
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
              letter-spacing: 0.02em;
            ">
              ${hubShortName}
            </div>
          </div>
        `,
        iconSize: [80, 50],
        iconAnchor: [40, 17],
      });

      L.marker([hubLat, hubLng], { icon: hubIcon, zIndexOffset: 900 })
        .bindTooltip(`<strong>${hubName}</strong><br/>Central Destination Campus`, { direction: "top", offset: [0, -10] })
        .addTo(layerGroup);

      // Geofence circle around Campus
      L.circle([hubLat, hubLng], {
        radius: 200,
        color: "#22c55e",
        fillColor: "#22c55e",
        fillOpacity: 0.08,
        weight: 1.5,
        dashArray: "4, 4",
      }).addTo(layerGroup);
    }

    // B. Sequential Ordered Coordinates Path
    const pathPoints = [];
    stops.forEach((s) => {
      const pt = [Number(s.lat), Number(s.lng)];
      pathPoints.push(pt);
      allBounds.push(pt);
    });

    if (detail.direction === "login" && hubLat && hubLng) {
      pathPoints.push([hubLat, hubLng]);
    } else if (detail.direction === "logout" && hubLat && hubLng) {
      pathPoints.unshift([hubLat, hubLng]);
    }

    // C. Draw Route Polyline with Glow (Road-Snapped)
    const finalPolyline = snappedPath || pathPoints;
    if (finalPolyline.length >= 2) {
      // Glow background line
      L.polyline(finalPolyline, {
        color: "#ea580c",
        weight: 8,
        opacity: 0.2,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(layerGroup);

      // Main dashed line
      L.polyline(finalPolyline, {
        color: "#ea580c",
        weight: 4,
        opacity: 0.95,
        dashArray: "6, 8",
        lineCap: "round",
        lineJoin: "round",
      }).addTo(layerGroup);

      // D. Directional Chevrons along each road segment
      for (let i = 0; i < pathPoints.length - 1; i++) {
        const p1 = pathPoints[i];
        const p2 = pathPoints[i + 1];
        const bearing = calculateBearing(p1[0], p1[1], p2[0], p2[1]);
        const midPt = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];

        const arrowIcon = L.divIcon({
          className: "etms-leaflet-arrow-marker",
          html: `
            <div class="etms-route-arrow-pill" style="
              border-color: #ea580c;
              background: #ffffff;
              box-shadow: 0 1px 4px rgba(0,0,0,0.2);
              width: 16px;
              height: 16px;
            ">
              <svg width="10" height="10" viewBox="0 0 24 24" style="transform: rotate(${bearing}deg); display: block;">
                <path d="M12 2L4 20l8-4 8 4L12 2z" fill="#ea580c" />
              </svg>
            </div>
          `,
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        });

        L.marker(midPt, { icon: arrowIcon, zIndexOffset: 200 })
          .bindTooltip(`Direction of Travel ➔`, { direction: "top", offset: [0, -5] })
          .addTo(layerGroup);
      }
    }

    // E. Sequential Passenger Stop Markers (COMPACT & COLLISION-FREE)
    const nextPendingStop = stops.find((s) => s.boarding_status === "pending") || stops[stops.length - 1];

    stops.forEach((s) => {
      const isMidRoute = (s.boarding_status === "dropped" || s.boarding_status === "boarded") && Boolean(s.is_mid_route || (s.no_show_reason && String(s.no_show_reason).toLowerCase().includes("mid-route")));
      const isBoarded = (s.boarding_status === "boarded" || s.boarding_status === "dropped") && !isMidRoute;
      const isNoShow = s.boarding_status === "no_show";
      const isNext = nextPendingStop?.id === s.id && !isBoarded && !isNoShow && !isMidRoute;
      const isFemale = s.is_female || s.etms_employee?.gender === "F";

      const pinBg = isMidRoute ? "#ea580c" : isBoarded ? "#16a34a" : isNoShow ? "#dc2626" : isNext ? "#f59e0b" : "#475569";
      const firstName = (s.etms_employee?.name || s.name || "Stop").split(" ")[0];
      const cleanTime = formatTimeShort(s.eta);

      const stopIcon = L.divIcon({
        className: "etms-leaflet-stop-marker",
        html: `
          <div style="display: flex; flex-direction: column; align-items: center; position: relative; cursor: pointer;">
            <div style="
              width: 24px;
              height: 24px;
              border-radius: 50%;
              background: ${pinBg};
              border: 2px solid ${isFemale ? "#ec4899" : "#ffffff"};
              color: #ffffff;
              display: flex;
              align-items: center;
              justify-content: center;
              font-size: 11px;
              font-weight: 800;
              box-shadow: 0 2px 8px rgba(0,0,0,0.3);
              position: relative;
            ">
              ${isMidRoute ? "!" : isBoarded ? "✓" : s.seq}
              ${isFemale ? `<span style="position: absolute; top: -7px; right: -7px; background: #7e22ce; color: #ffffff; border-radius: 50%; width: 13px; height: 13px; display: flex; align-items: center; justify-content: center; font-size: 8px; font-weight: 800;">F</span>` : ""}
            </div>
            <div style="
              background: #ffffff;
              border: 1px solid ${isMidRoute ? "#ea580c" : isNext ? "#f59e0b" : "#cbd5e1"};
              color: #0f172a;
              font-size: 9.5px;
              font-weight: 700;
              padding: 1px 5px;
              border-radius: 4px;
              margin-top: 2px;
              white-space: nowrap;
              box-shadow: 0 1px 4px rgba(0,0,0,0.12);
              display: flex;
              gap: 3px;
              align-items: center;
            ">
              <span>${firstName}</span>
              ${isMidRoute ? `<span style="color: #ea580c; font-size: 8.5px;">[Mid-Drop]</span>` : isBoarded ? `<span style="color: #16a34a; font-size: 8.5px;">✓</span>` : cleanTime ? `<span style="color: #0284c7; font-size: 8.5px;">${cleanTime}</span>` : ""}
            </div>
          </div>
        `,
        iconSize: [60, 44],
        iconAnchor: [30, 12],
      });

      const marker = L.marker([Number(s.lat), Number(s.lng)], {
        icon: stopIcon,
        zIndexOffset: isNext ? 1200 : isMidRoute ? 800 : isBoarded ? 500 : 700,
      }).addTo(layerGroup);

      marker.bindTooltip(
        `
        <div style="font-family: system-ui, sans-serif; font-size: 11px; line-height: 1.45; min-width: 170px;">
          <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; margin-bottom: 3px;">
            <strong style="color: ${pinBg}; font-size: 11.5px;">Stop #${s.seq} · ${isMidRoute ? "[Mid-Route Drop]" : isBoarded ? "Boarded" : isNoShow ? "No-Show" : isNext ? "Next Target" : "Pending"}</strong>
            <span style="background: #f1f5f9; padding: 1px 5px; border-radius: 3px; font-weight: 700;">${cleanTime}</span>
          </div>
          <div style="font-weight: 800; font-size: 12.5px;">${s.etms_employee?.name || "Passenger"} (${s.etms_employee?.emp_code || ""})</div>
          <div style="color: #64748b; font-size: 10px; margin-top: 1px;">${s.point_addr || s.address}</div>
          ${isMidRoute ? `<div style="margin-top: 4px; color: #b45309; background: #fef3c7; padding: 2px 6px; border-radius: 4px; font-weight: 700; font-size: 10px;">[Deboarded En-Route]: ${s.no_show_reason || "Emergency drop"}</div>` : ""}
          <div style="margin-top: 3px; font-weight: 700; color: #0284c7; font-size: 10px;">
            OTP: <code>${s.otp_code || s.demo_otp || "N/A"}</code>
          </div>
          ${isFemale ? `<div style="color: #be185d; font-weight: 700; font-size: 9.5px; margin-top: 3px;">[ESCORT] Female Passenger (Night Escort Guarded)</div>` : ""}
        </div>
        `,
        { direction: "top", offset: [0, -14] }
      );

      marker.on("click", () => onStopClick(s));
    });

    // F. Live Moving Cab Marker (Offset cleanly to avoid sitting on top of stop)
    if (detail.status === "on_trip" || detail.status === "dispatched" || detail.status === "arriving") {
      const nextTarget = nextPendingStop;
      // Position cab approaching the target stop with a distinct offset
      const cabLat = nextTarget?.lat ? Number(nextTarget.lat) - 0.0035 : (stops[0]?.lat ? Number(stops[0].lat) : 23.195);
      const cabLng = nextTarget?.lng ? Number(nextTarget.lng) - 0.0035 : (stops[0]?.lng ? Number(stops[0].lng) : 72.61);

      allBounds.push([cabLat, cabLng]);

      const vehReg = detail.fleet_vehicle?.registration_number || detail.vehicle_label || "GJ18AB5678";
      const drvName = detail.driver?.name || "Gopal Bhai";
      const liveSpeed = detail.live_telemetry?.speed_kmh != null
        ? Math.round(Number(detail.live_telemetry.speed_kmh))
        : (detail.speed_kmh != null ? Math.round(Number(detail.speed_kmh)) : 0);
      const isMoving = liveSpeed > 0 && detail.status !== "arriving";
      const badgeBg = isMoving ? "#059669" : "#64748b";
      const speedBadge = isMoving ? `${liveSpeed} km/h` : "Stopped";
      const speedStatusText = isMoving
        ? `Moving at ${liveSpeed} km/h · Target: Stop #${nextTarget?.seq || 1}`
        : `Stationary / Stopped (0 km/h) · Stop #${nextTarget?.seq || 1}`;

      const cabIcon = L.divIcon({
        className: "etms-leaflet-cab-marker",
        html: `
          <div style="
            width: 36px;
            height: 36px;
            border-radius: 50%;
            background: #ffffff;
            border: 2.5px solid ${badgeBg};
            display: flex;
            align-items: center;
            justify-content: center;
            box-shadow: 0 4px 12px rgba(0,0,0,0.3);
            position: relative;
          ">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${badgeBg}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.5 2.8C2.1 10.9 2 11.2 2 11.5V16c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>
            <div style="
              position: absolute;
              bottom: -14px;
              left: 50%;
              transform: translateX(-50%);
              background: ${badgeBg};
              color: #ffffff;
              font-size: 8.5px;
              font-weight: 800;
              padding: 1px 5px;
              border-radius: 8px;
              white-space: nowrap;
            ">
              ${speedBadge}
            </div>
          </div>
        `,
        iconSize: [40, 48],
        iconAnchor: [20, 18],
      });

      const cabMarker = L.marker([cabLat, cabLng], { icon: cabIcon, zIndexOffset: 2500 }).addTo(layerGroup);

      cabMarker.bindTooltip(
        `
        <div style="font-family: system-ui, sans-serif; font-size: 11px; line-height: 1.4;">
          <div style="font-weight: 800; color: ${badgeBg};">Live Cab · ${vehReg}</div>
          <div>Chauffeur: <strong>${drvName}</strong> (${detail.driver?.phone_number || ""})</div>
          <div style="color: ${isMoving ? "#16a34a" : "#64748b"}; font-weight: 700; margin-top: 2px;">${speedStatusText}</div>
        </div>
        `,
        { direction: "top", offset: [0, -18] }
      );
    }

    // F. Corridor Passenger Cluster Zone Circle (Round Geofence)
    if (stops.length >= 2) {
      const cLat = stops.reduce((sum, s) => sum + Number(s.lat), 0) / stops.length;
      const cLng = stops.reduce((sum, s) => sum + Number(s.lng), 0) / stops.length;
      let maxDistM = 0;
      stops.forEach((s) => {
        const d = haversineDistanceM(cLat, cLng, Number(s.lat), Number(s.lng));
        if (d > maxDistM) maxDistM = d;
      });
      const clusterRadiusM = Math.max(800, Math.round(maxDistM + 350));
      L.circle([cLat, cLng], {
        radius: clusterRadiusM,
        color: "#0284c7",
        fillColor: "#0284c7",
        fillOpacity: 0.05,
        weight: 1.5,
        dashArray: "5, 5",
      }).addTo(layerGroup);

      const badgeLat = cLat + (clusterRadiusM / 111320);
      const clusterBadgeIcon = L.divIcon({
        className: "etms-cluster-badge-marker",
        html: `
          <div style="
            display: inline-flex;
            align-items: center;
            gap: 4px;
            background: rgba(15, 23, 42, 0.85);
            border: 1px solid #38bdf8;
            color: #ffffff;
            padding: 2px 7px;
            border-radius: 9999px;
            font-size: 9.5px;
            font-weight: 700;
            white-space: nowrap;
            box-shadow: 0 2px 8px rgba(0,0,0,0.25);
          ">
            <span style="width: 6px; height: 6px; border-radius: 50%; background: #38bdf8;"></span>
            <span>Corridor Cluster Zone · ${stops.length} Pax</span>
          </div>
        `,
        iconSize: [160, 22],
        iconAnchor: [80, 11],
      });
      L.marker([badgeLat, cLng], { icon: clusterBadgeIcon, zIndexOffset: 150 }).addTo(layerGroup);
    }

    // Auto-fit bounds smoothly ONCE on initial load (preserving manual zoom & pan)
    if (allBounds.length > 0 && !hasFittedRef.current && !userInteractedRef.current) {
      try {
        map.fitBounds(allBounds, { padding: [45, 45], maxZoom: 15 });
        hasFittedRef.current = true;
      } catch (e) {
        // ignore bounds fit error
      }
    }
  }, [detail, site, snappedPath]);

  // Recenter helper
  const handleRecenter = () => {
    const map = mapInstanceRef.current;
    if (!map || !detail) return;
    userInteractedRef.current = false;
    const allBounds = [];
    const stops = (detail.etms_trip_stops || []).filter((s) => s.lat != null && s.lng != null);
    stops.forEach((s) => allBounds.push([Number(s.lat), Number(s.lng)]));
    if (site?.lat && site?.lng) allBounds.push([Number(site.lat), Number(site.lng)]);
    if (allBounds.length > 0) {
      map.fitBounds(allBounds, { padding: [45, 45], maxZoom: 15 });
    }
  };

  const stops = (detail?.etms_trip_stops || []).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const vehReg = detail?.fleet_vehicle?.registration_number || detail?.vehicle_label || "Cab";
  const drvName = detail?.driver?.name || "Driver";

  return (
    <div
      style={{
        position: "relative",
        zIndex: 1,
        isolation: "isolate", // CRITICAL: creates stacking context so Leaflet z-indexes NEVER leak above modals!
        width: "100%",
        borderRadius: 10,
        overflow: "hidden",
        border: "1px solid var(--line)",
        marginTop: 14,
      }}
    >
      {/* 1. FLOATING LIVE RADAR HUD (Breadcrumbs & Live Car) - Hidden in compact split view */}
      {!compactHud && height >= 260 && (
        <div
          style={{
            position: "absolute",
            top: 8,
            left: 8,
            right: 8,
            zIndex: 500, // Kept below modal
            background: "rgba(15, 23, 42, 0.92)",
            backdropFilter: "blur(10px)",
            WebkitBackdropFilter: "blur(10px)",
            color: "#ffffff",
            borderRadius: 6,
            padding: "6px 10px",
            boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span
              style={{
                background: detail?.status === "on_trip" ? "#16a34a" : "#ea580c",
                color: "#ffffff",
                fontWeight: 800,
                fontSize: 9.5,
                padding: "1px 6px",
                borderRadius: 4,
                textTransform: "uppercase",
              }}
            >
              {detail?.status === "on_trip" ? "LIVE" : detail?.status?.toUpperCase()}
            </span>
            <span style={{ fontSize: 11, fontWeight: 700 }}>
              {vehReg} · {drvName}
            </span>
          </div>

          {/* Breadcrumb Trail */}
          <div style={{ display: "flex", alignItems: "center", gap: 3, fontSize: 10, overflowX: "auto" }}>
            {stops.map((s, idx) => {
              const isMidRoute = (s.boarding_status === "dropped" || s.boarding_status === "boarded") && Boolean(s.is_mid_route || (s.no_show_reason && String(s.no_show_reason).toLowerCase().includes("mid-route")));
              const isBoarded = (s.boarding_status === "boarded" || s.boarding_status === "dropped") && !isMidRoute;
              const isNoShow = s.boarding_status === "no_show";
              return (
                <React.Fragment key={idx}>
                  <span
                    style={{
                      background: isMidRoute ? "#ea580c" : isBoarded ? "#16a34a" : isNoShow ? "#dc2626" : "rgba(255,255,255,0.15)",
                      color: "#ffffff",
                      padding: "1px 5px",
                      borderRadius: 3,
                      fontWeight: 700,
                      whiteSpace: "nowrap",
                    }}
                  >
                    #{s.seq} {s.etms_employee?.name?.split(" ")[0]} {isMidRoute ? "(!)" : ""}
                  </span>
                  <span style={{ color: "#38bdf8", fontWeight: 800, fontSize: 9 }}>➔</span>
                </React.Fragment>
              );
            })}
            <span style={{ background: "#22c55e", color: "#0f172a", padding: "1px 5px", borderRadius: 3, fontWeight: 800 }}>
              Campus Hub
            </span>
          </div>
        </div>
      )}

      {/* 2. LEAFLET REAL STREET MAP CONTAINER */}
      <div
        ref={mapContainerRef}
        style={{
          width: "100%",
          height: height || 260,
          background: "#e2e8f0",
        }}
      />

      {/* 3. BOTTOM BAR: LEGEND & RECENTER */}
      <div
        style={{
          position: "absolute",
          bottom: 6,
          left: 8,
          right: 8,
          zIndex: 500, // Kept below modal
          background: "rgba(255, 255, 255, 0.94)",
          backdropFilter: "blur(8px)",
          WebkitBackdropFilter: "blur(8px)",
          borderRadius: 6,
          padding: "4px 8px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          border: "1px solid var(--line)",
          boxShadow: "0 2px 6px rgba(0,0,0,0.08)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 10, color: "var(--text-2)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#16a34a", display: "inline-block" }}></span>
            Boarded
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#ea580c", display: "inline-block" }}></span>
            Mid-Route Drop
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#f59e0b", display: "inline-block" }}></span>
            Next Target
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#475569", display: "inline-block" }}></span>
            Pending
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#dc2626", display: "inline-block" }}></span>
            No-Show
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
            Live Cab
          </span>
        </div>

        <button
          className="btn small"
          style={{
            background: "var(--surface)",
            color: "var(--ink)",
            border: "1px solid var(--line)",
            fontWeight: 700,
            fontSize: 10,
            padding: "2px 7px",
          }}
          onClick={handleRecenter}
        >
          Fit Route
        </button>
      </div>
    </div>
  );
}
