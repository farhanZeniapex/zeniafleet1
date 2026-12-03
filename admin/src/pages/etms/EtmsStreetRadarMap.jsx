import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import FleetConfig from "./FleetConfig";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import { getSnappedRoadRoute, estimateDeadReckoningPosition } from "./etmsRouting.js";

function formatShortLocation(address = "", city = "") {
  const addrStr = String(address || "").trim();
  const cityStr = String(city || "").trim();
  const target =
    addrStr && cityStr && !addrStr.toLowerCase().includes(cityStr.toLowerCase())
      ? `${addrStr}, ${cityStr}`
      : (addrStr || cityStr);
  if (!target) return "Gandhinagar / Ahmedabad";
  const clip = (s) => (s.length > 36 ? `${s.slice(0, 34).trim()}…` : s);

  // Specific locality detection (instant clean recognition)
  if (/adalaj/i.test(target)) return "Adalaj, Gandhinagar";
  if (/sargasan/i.test(target)) return "Sargasan, Gandhinagar";
  if (/kudasan|capitol/i.test(target)) return "Kudasan, Gandhinagar";
  if (/infocity/i.test(target)) return "Infocity, Gandhinagar";
  if (/bhaijipura/i.test(target)) return "Bhaijipura, Gandhinagar";
  if (/prahlad\s*nagar/i.test(target)) return "Prahlad Nagar, Ahmedabad";
  if (/bopal/i.test(target)) return "Bopal, Ahmedabad";
  if (/sg\s*highway|s\.g\.\s*highway/i.test(target)) return "SG Highway, Ahmedabad";
  if (/kalupur/i.test(target)) return "Kalupur, Ahmedabad";
  if (/sector\s*\d+/i.test(target)) {
    const match = target.match(/sector\s*\d+/i);
    return `${match[0]}, Gandhinagar`;
  }

  const parts = target
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length <= 2) return clip(target);

  const clean = parts.filter(
    (p) =>
      !/^(plot|flat|survey|block|shop|room|no\.?|opp\.?|near)?\s*\d+/i.test(p) &&
      !/\b\d{6}\b/.test(p) &&
      !/^(gujarat|india)$/i.test(p)
  );

  if (clean.length >= 2) {
    return clip(clean.slice(-2).join(", "));
  }
  if (clean.length === 1) return clip(clean[0]);
  return clip(parts.slice(-2).join(", "));
}

function formatShortHubLabel(name = "") {
  if (!name || typeof name !== "string") return "Campus";
  if (name.includes(" - ")) {
    const [company, campus] = name.split(" - ");
    const shortComp = company.split(" ")[0];
    const campParts = campus.replace(/corporate|campus/gi, "").trim().split(" ").filter(Boolean);
    const shortCamp = campParts[0] || campus.trim();
    return `${shortComp} · ${shortCamp}`;
  }
  const cleaned = name.replace(/corporate|enterprise|campus/gi, "").trim();
  const words = cleaned.split(" ").filter(Boolean);
  return words.slice(0, 2).join(" ") || name;
}

function splitHubName(name = "") {
  if (!name || typeof name !== "string") {
    return { comp: "Corporate Hub", camp: "" };
  }
  if (name.includes(" - ")) {
    const [comp, camp] = name.split(" - ");
    return { comp: comp.trim(), camp: camp.trim() };
  }
  return { comp: name, camp: "" };
}

export default function EtmsStreetRadarMap({
  corridors = [],
  selectedCorridorId = null,
  onSelectCorridor = () => {},
  tvWallMode = false,
  hub = null,
  hubs = [],
  onSelectHub = null,
  selectedClientId = "all",
  onSelectClient = null,
  clientList = [],
  selectedShiftId = "all",
  onSelectShift = null,
  shiftList = [],
  selectedDirection = "all",
  onSelectDirection = null,
}) {
  const [snappedRoutes, setSnappedRoutes] = useState({});
  // Local fallback selection when parent does not control selectedCorridorId
  const [localSelectedId, setLocalSelectedId] = useState(null);
  // Use prop if supplied, otherwise fall back to local state
  const effectiveSelectedId = selectedCorridorId ?? localSelectedId;
  // Debounce for double‑tap prevention (300 ms)
  const lastTapRef = useRef(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fsCardClosed, setFsCardClosed] = useState(false);
  const routeCacheRef = useRef({});
  const wrapperRef = useRef(null);
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layerGroupRef = useRef(null);
  const stopClusterRef = useRef(null);
  const lastSelectedCorridorRef = useRef(null);

  // On-demand OSRM road snapping when a single corridor is selected
  useEffect(() => {
    if (!effectiveSelectedId || snappedRoutes[effectiveSelectedId]) return;
    const c = (corridors || []).find((x) => x.id === effectiveSelectedId);
    if (!c || (Array.isArray(c.planned_geometry) && c.planned_geometry.length > 2)) return;
    const pts = (c.stops || [])
      .filter((s) => s.lat != null && s.lng != null && Number(s.lat) !== 0 && Number(s.lng) !== 0)
      .map((s) => `${Number(s.lng)},${Number(s.lat)}`);
    if (pts.length < 2) return;
    const ctrl = new AbortController();
    fetch(`https://router.project-osrm.org/route/v1/driving/${pts.join(";")}?overview=full&geometries=geojson`, {
      signal: ctrl.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const coords = data?.routes?.[0]?.geometry?.coordinates;
        if (Array.isArray(coords) && coords.length > 2) {
          const snapped = coords.map((pt) => [pt[1], pt[0]]);
          setSnappedRoutes((prev) => ({ ...prev, [effectiveSelectedId]: snapped }));
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [effectiveSelectedId, corridors, snappedRoutes]);
  const userInteractedRef = useRef(false);
  const hasFittedInitialRef = useRef(false);
  const prevPayloadHashRef = useRef("");

  // Pre-fetch real-road geometries for all corridors
  useEffect(() => {
    let isMounted = true;
    const loadRoutes = async () => {
      const hubLat = hub?.lat || 23.1864;
      const hubLng = hub?.lng || 72.6178;
      let hasNew = false;

      for (const corr of corridors) {
        const key = corr.corridor_id || corr.id || corr.trip_id;
        if (!key) continue;

        if (routeCacheRef.current[key] && routeCacheRef.current[key].length > 2) {
          continue;
        }

        // Prefer backend pre-computed OSRM geometry (eliminates client-side OSRM rate limits)
        const minSnappedPts = Math.max(12, (corr.stops?.length || 0) * 3);
        if (Array.isArray(corr.snapped_polyline) && corr.snapped_polyline.length >= minSnappedPts) {
          routeCacheRef.current[key] = corr.snapped_polyline;
          if (corr.corridor_id) routeCacheRef.current[corr.corridor_id] = corr.snapped_polyline;
          if (corr.id) routeCacheRef.current[corr.id] = corr.snapped_polyline;
          if (corr.trip_id) routeCacheRef.current[corr.trip_id] = corr.snapped_polyline;
          hasNew = true;
          continue;
        }

        // Sort stops sequentially by stop seq so route follows road order
        const sortedStops = [...(corr.stops || [])].sort(
          (a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0)
        );
        const validStops = sortedStops
          .filter((s) => s.lat && s.lng)
          .map((s) => [Number(s.lat), Number(s.lng)]);

        if (validStops.length > 0) {
          const waypoints =
            corr.direction === "logout"
              ? [[Number(hubLat), Number(hubLng)], ...validStops]
              : [...validStops, [Number(hubLat), Number(hubLng)]];

          const snapped = await getSnappedRoadRoute(waypoints);
          if (snapped && snapped.length > 2) {
            routeCacheRef.current[key] = snapped;
            if (corr.corridor_id) routeCacheRef.current[corr.corridor_id] = snapped;
            if (corr.id) routeCacheRef.current[corr.id] = snapped;
            if (corr.trip_id) routeCacheRef.current[corr.trip_id] = snapped;
            hasNew = true;
          }
        }
      }

      if (isMounted && hasNew) {
        setSnappedRoutes({ ...routeCacheRef.current });
      }
    };

    loadRoutes();
    return () => {
      isMounted = false;
    };
  }, [corridors, hub]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    // Centered around Gandhinagar Sargasan Capitol Icon corridor
    const map = L.map(mapContainerRef.current, {
      center: [hub?.lat || 23.1864, hub?.lng || 72.6178],
      zoom: 12,
      minZoom: 4,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
      renderer: L.canvas({ padding: 0.5 }),
    });

    // High quality OpenStreetMap tiles
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      subdomains: ["a", "b", "c"],
    }).addTo(map);

    L.control.zoom({ position: "bottomright" }).addTo(map);

    // Layer group for dynamic corridors, cabs, and hubs
    const layerGroup = L.layerGroup().addTo(map);
    // MarkerCluster group for 1,000+ employee stops (prevents DOM choke at scale)
    const stopCluster = L.markerClusterGroup({
      chunkedLoading: true,
      disableClusteringAtZoom: 15,
      maxClusterRadius: 45,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
    }).addTo(map);

    L.control.zoom({ position: "bottomright" }).addTo(map);
    mapInstanceRef.current = map;
    layerGroupRef.current = layerGroup;
    stopClusterRef.current = stopCluster;

    // Detect user manual zoom & pan so background polls never snap map back
    map.on("dragstart zoomstart", () => {
      userInteractedRef.current = true;
    });

    // Reset selection when clicking on empty map canvas
    map.on("click", (e) => {
      // Clear selection only if clicking blank map (not a feature)
      if (e.originalEvent?.defaultPrevented) return;
      setLocalSelectedId(null);
      onSelectCorridor(null);
    });

    let fsTimer = null;
    requestAnimationFrame(() => {
      fsTimer = setTimeout(() => {
        if (mapInstanceRef.current) {
          mapInstanceRef.current.invalidateSize({ animate: false });
        }
      }, 150);
    });

    return () => {
      if (fsTimer) clearTimeout(fsTimer);
      map.remove();
      mapInstanceRef.current = null;
      layerGroupRef.current = null;
      stopClusterRef.current = null;
      prevPayloadHashRef.current = "";
    };
  }, [isFullscreen]);

  // Update map elements when corridors or selection changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = layerGroupRef.current;
    if (!map || !layerGroup) return;

    // Signature check to prevent unnecessary clearing and redrawing
    const sig = JSON.stringify({
      c: (corridors || []).map((c) => [
        c.corridor_id || c.id,
        c.live_telemetry?.lat,
        c.live_telemetry?.lng,
        c.live_telemetry?.speed_kmh,
        c.status,
        c.vehicle?.seats_occupied,
      ]),
      sel: selectedCorridorId,
      h: (hubs || []).map((h) => [h.id, h.customer_id]),
      dir: selectedDirection,
      sn: Object.keys(snappedRoutes).length,
    });
    if (sig === prevPayloadHashRef.current && hasFittedInitialRef.current) {
      return;
    }
    prevPayloadHashRef.current = sig;

    layerGroup.clearLayers();
    if (stopClusterRef.current) stopClusterRef.current.clearLayers();

    const allBounds = [];

    // 1. Corporate HQ Campus Pins (Supports multiple campuses across all corporate clients!)
    const activeHubs = Array.isArray(hubs) && hubs.length > 0
      ? hubs
      : (hub && hub.lat && hub.lng ? [hub] : []);

    activeHubs.forEach((h) => {
      if (!h || !h.lat || !h.lng) return;
      const hLat = Number(h.lat);
      const hLng = Number(h.lng);
      if (isNaN(hLat) || isNaN(hLng)) return;

      const isSingleSelected = selectedClientId && selectedClientId !== "all" && String(h.customer_id) === String(selectedClientId);
      const isZenia = (h.name || "").toLowerCase().includes("zenia");
      const baseColor = isZenia ? "#0284c7" : "#111827";
      const highlightColor = isSingleSelected ? "#2563eb" : baseColor;

      const shortHubName = formatShortHubLabel(h.name);
      const hubIcon = L.divIcon({
        className: "etms-leaflet-hub-marker",
        html: `
          <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
            <div class="etms-hub-circle" style="background: ${highlightColor}; border: 2.5px solid #ffffff; box-shadow: 0 0 14px ${highlightColor}99, 0 3px 8px rgba(0,0,0,0.35); transform: ${isSingleSelected ? 'scale(1.15)' : 'scale(1)'}; transition: all 0.2s ease; display:flex; align-items:center; justify-content:center;">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01M16 6h.01M8 10h.01M16 10h.01M8 14h.01M16 14h.01"/></svg>
            </div>
            <div class="etms-hub-label" style="background: #ffffff; border: 1.5px solid ${highlightColor}; color: #111827; font-weight: 700; font-size: 10px; padding: 2px 8px; border-radius: 12px; box-shadow: 0 2px 6px rgba(0,0,0,0.35); white-space: nowrap; margin-top: 3px; letter-spacing: 0.02em; display: inline-flex; align-items: center; gap: 4px;">
              <span style="width: 5px; height: 5px; border-radius: 50%; background: ${highlightColor}; flex-shrink: 0;"></span>
              <span>${shortHubName}</span>
            </div>
          </div>
        `,
        iconSize: [140, 70],
        iconAnchor: [70, 21],
      });

      const { comp, camp } = splitHubName(h.name);
      const shortLoc = formatShortLocation(h.address, h.city);
      const m = L.marker([hLat, hLng], { icon: hubIcon, zIndexOffset: isSingleSelected ? 1200 : 400 })
        .bindTooltip(
          `
          <div style="font-family: system-ui, -apple-system, sans-serif; line-height: 1.35; min-width: 170px; max-width: 220px; padding: 2px;">
            <div style="font-weight: 800; font-size: 12px; color: #111827; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
              ${comp}
            </div>
            ${camp ? `
            <div style="font-weight: 600; font-size: 11px; color: #475569; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 2px;">
              ${camp}
            </div>` : ''}
            <div title="${shortLoc}" style="font-size: 11px; color: #0284c7; margin: 4px 0 5px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%;">
              ${shortLoc}
            </div>
            <div style="display: inline-flex; align-items: center; gap: 4px; font-size: 10px; font-weight: 700; color: ${highlightColor}; background: ${highlightColor}14; padding: 2px 7px; border-radius: 4px; border: 1px solid ${highlightColor}33;">
              <span></span> Geofence: ${h.geofence_radius_m || 200}m
            </div>
          </div>
          `,
          {
            direction: "top",
            offset: [0, -18],
            className: "etms-hub-compact-tooltip",
          }
        )
        .addTo(layerGroup);

      m.on("click", () => {
        if (onSelectClient) {
          onSelectClient(String(h.customer_id));
        } else if (onSelectHub) {
          onSelectHub(h);
        }
      });

      // HQ Geofence boundary circle (Exact radius)
      const hubRadius = Number(h.geofence_radius_m) || 200;
      L.circle([hLat, hLng], {
        radius: hubRadius,
        color: highlightColor,
        fillColor: highlightColor,
        fillOpacity: isSingleSelected ? 0.14 : 0.08,
        weight: isSingleSelected ? 2.5 : 1.5,
        dashArray: "4, 4",
      }).addTo(layerGroup);

      allBounds.push([hLat, hLng]);
    });

    const hasFocus = !!effectiveSelectedId;

    corridors.forEach((corr) => {
      const isSelected = String(selectedCorridorId) === String(corr.corridor_id || corr.id);
      const corridorColor = corr.eta_drift_alert ? "#ef4444" : (corr.color || "#2563eb");

      // Subtle, crisp polyline weights (dim non-selected corridors when focused)
      const routeWeight = isSelected ? 4 : (hasFocus ? 2 : 3);
      const glowWeight = isSelected ? 8 : (hasFocus ? 3 : 5);
      const glowOpacity = isSelected ? 0.18 : (hasFocus ? 0.04 : 0.08);
      const lineOpacity = isSelected ? 0.88 : (hasFocus ? 0.18 : 0.68);

      // A. Corridor Polyline Route (Road-Snapped)
      const key = corr.corridor_id || corr.id || corr.trip_id;
      const routeCoords =
        snappedRoutes[key] ||
        snappedRoutes[corr.corridor_id] ||
        snappedRoutes[corr.id] ||
        snappedRoutes[corr.trip_id] ||
        routeCacheRef.current[key] ||
        routeCacheRef.current[corr.corridor_id] ||
        routeCacheRef.current[corr.id] ||
        (corr.polyline && corr.polyline.length >= Math.max(12, (corr.stops?.length || 0) * 3) ? corr.polyline : []);
      if (routeCoords.length > 0) {
        if (!hasFocus || isSelected) {
          routeCoords.forEach((pt) => allBounds.push(pt));
        }

        // Glowing underlay polyline
        L.polyline(routeCoords, {
          color: corridorColor,
          weight: glowWeight,
          opacity: glowOpacity,
          lineJoin: "round",
          lineCap: "round",
          interactive: false,
        }).addTo(layerGroup);

        // Main Route Polyline with Animated Water Flow
        const svgRenderer = map._zfSvgRenderer || (map._zfSvgRenderer = L.svg({ padding: 0.5 }).addTo(map));
        const polyline = L.polyline(routeCoords, {
          renderer: svgRenderer,
          color: corridorColor,
          weight: routeWeight,
          opacity: lineOpacity,
          dashArray: isSelected ? "7, 11" : "6, 12",
          className: "zf-tv-flow-line",
          lineJoin: "round",
          lineCap: "round",
        }).addTo(layerGroup);

        // Road Directional Chevron Arrows (Only prominent when selected or no focus)
        if (routeCoords.length >= 4 && (!hasFocus || isSelected)) {
          const step = Math.max(3, Math.floor(routeCoords.length / 5));
          for (let pIdx = step; pIdx < routeCoords.length - 1; pIdx += step) {
            const p1 = routeCoords[pIdx];
            const p2 = routeCoords[Math.min(pIdx + 1, routeCoords.length - 1)];
            if (!p1 || !p2) continue;
            const dy = p2[0] - p1[0];
            const dx = (p2[1] - p1[1]) * Math.cos((p1[0] * Math.PI) / 180);
            let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
            let cssRotation = 90 - angle;
            if (cssRotation < 0) cssRotation += 360;

            const arrowIcon = L.divIcon({
              className: "zf-corridor-chevron-marker",
              html: `
                <div style="transform: rotate(${Math.round(cssRotation)}deg); color: ${corridorColor}; font-size: 9.5px; font-weight: 700; line-height: 1; text-shadow: 0 1px 2px rgba(0,0,0,0.5); opacity: ${isSelected ? 0.85 : 0.55}; pointer-events: none;">
                  ➤
                </div>
              `,
              iconSize: [14, 14],
              iconAnchor: [7, 7],
            });
            L.marker(p1, { icon: arrowIcon, interactive: false, zIndexOffset: isSelected ? 350 : 200 }).addTo(layerGroup);
          }
        }

        // Hover & Click interaction on polyline
        polyline.on("mouseover", () => {
          polyline.setStyle({ weight: routeWeight + 2, opacity: 1 });
        });
        polyline.on("mouseout", () => {
          polyline.setStyle({ weight: routeWeight, opacity: lineOpacity });
        });
        polyline.on("click", (e) => {
          if (e.originalEvent) {
            e.originalEvent.stopPropagation();
            e.originalEvent.preventDefault();
          }
          const newId = isSelected ? null : (corr.corridor_id || corr.id || corr.trip_id);
          setLocalSelectedId(newId);
          onSelectCorridor(isSelected ? null : corr);
        })


        polyline.bindTooltip(
          `<strong>${corr.name}</strong><br/>${corr.vehicle?.model || "Fleet Cab"} · ${corr.status === "halted" ? "Halted at Stop" : `Speed: ${corr.live_telemetry?.speed_kmh} km/h`}`,
          { sticky: true }
        );
      }

      // B. Sequential Stop Pins
      (corr.stops || []).forEach((stop) => {
        if (!stop.lat || !stop.lng) return;
        if (!hasFocus || isSelected) {
          allBounds.push([stop.lat, stop.lng]);
        }

        const isBoarded = stop.status === "boarded";
        const isDestination = stop.status === "destination";
        if (isDestination) return; // handled by hub marker

        const specialBadge = stop.special_care
          ? `<div class="etms-stop-special-icon" title="${stop.special_care}">${stop.special_care.includes("") ? "" : stop.special_care.includes("") ? "" : ""}</div>`
          : "";

        const stopDimStyle = hasFocus && !isSelected ? "opacity: 0.25; filter: grayscale(80%);" : "";

        const stopIcon = L.divIcon({
          className: "etms-leaflet-stop-marker",
          html: `
            <div class="etms-stop-pill ${isBoarded ? "etms-stop-pill--boarded" : ""}" style="width:20px; height:20px; font-size:10px; font-weight:600; border-width:1.5px; border-color: ${corridorColor}; ${stopDimStyle}">
              ${isBoarded ? "✓" : stop.seq}
              ${specialBadge}
            </div>
          `,
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        });

        const stopTarget = stopClusterRef.current || layerGroup;
        const stopMarker = L.marker([stop.lat, stop.lng], { icon: stopIcon, zIndexOffset: isSelected ? 800 : 300 }).addTo(stopTarget);

        stopMarker.bindTooltip(
          `
          <div style="font-family: system-ui, sans-serif; font-size: 11px; line-height: 1.4;">
            <div style="font-weight: 800; color: ${corridorColor};">Stop ${stop.seq}: ${stop.name}</div>
            <div style="color: #475569;">${stop.society}</div>
            <div style="margin-top: 3px; font-weight: 700;">${stop.passenger_name} (${stop.emp_code || ""})</div>
            <div style="font-size: 10px; color: ${isBoarded ? "var(--ok, #16a34a)" : "var(--warn, #d97706)"}; font-weight: 700;">
              ${isBoarded ? `● Boarded at ${stop.boarded_at}` : `● Pending (ETA ~${stop.eta_minutes} mins)`}
            </div>
            ${stop.special_care ? `<div style="font-size: 10px; color: #7e22ce; font-weight: 700; margin-top: 2px;">${stop.special_care}</div>` : ""}
          </div>
          `,
          { direction: "top", offset: [0, -10] }
        );

        stopMarker.on("click", (e) => {
          if (e.originalEvent) {
            e.originalEvent.stopPropagation();
            e.originalEvent.preventDefault();
          }
          onSelectCorridor(corr.corridor_id || corr.id);
        });
      });

      // C. Live Moving Cab Marker with Directional Heading, Speed Badge & Dead-Reckoning Ghost
      if (corr.live_telemetry?.lat && corr.live_telemetry?.lng) {
        const dr = estimateDeadReckoningPosition(corr.live_telemetry, routeCoords);
        const cabLat = dr.lat ?? corr.live_telemetry.lat;
        const cabLng = dr.lng ?? corr.live_telemetry.lng;
        if (!hasFocus || isSelected) {
          allBounds.push([cabLat, cabLng]);
        }

        const speed = corr.live_telemetry.speed_kmh || 0;
        const heading = corr.live_telemetry.heading || 0;
        const isLive = corr.status === "moving" || corr.status === "in_transit" || corr.status === "halted" || corr.status === "on_trip" || corr.status === "arriving";
        const isHalted = !dr.isEstimated && isLive && (corr.status === "halted" || (corr.live_telemetry?.halt_duration_s || 0) > 180);
        const isMoving = isLive && speed > 0;
        const isStaged = !isLive || corr.status === "staged" || corr.status === "planned" || corr.status === "allocated";

        const badgeText = dr.isEstimated
          ? `~Est ${speed} km/h`
          : isMoving
          ? `${speed} km/h`
          : isHalted
          ? `Halt ${Math.floor((corr.live_telemetry.halt_duration_s || 0) / 60)}m`
          : `STAGED`;

        const badgeClass = isMoving ? "etms-cab-speed-badge etms-cab-moving-badge" : isHalted ? "etms-cab-speed-badge etms-cab-halt-badge" : "etms-cab-speed-badge etms-cab-staged-badge";

        const cabDimStyle = hasFocus && !isSelected ? "opacity: 0.3; filter: grayscale(70%); transform: scale(0.85);" : (isSelected ? "transform: scale(1.18); box-shadow: 0 0 16px rgba(37,99,235,0.6);" : "");

        const cabIcon = L.divIcon({
          className: "etms-leaflet-cab-marker",
          html: `
            <div class="etms-cab-icon-box" style="width:32px; height:32px; border-width:1.5px; border-color: ${corridorColor}; ${dr.isEstimated ? "opacity: 0.65; border-style: dashed;" : ""} ${cabDimStyle}">
              <div class="etms-cab-heading-arrow" style="border-bottom-color: ${corridorColor}; transform: translateX(-50%) rotate(${heading}deg);"></div>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${corridorColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="8" rx="2"/><path d="M5 11l2-5h10l2 5"/><circle cx="7" cy="15" r="1.5"/><circle cx="17" cy="15" r="1.5"/></svg>
              <div class="${badgeClass}" style="font-size:8.5px; font-weight:600; padding:1px 4px;">
                ${badgeText}
              </div>
            </div>
          `,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        });

        const cabMarker = L.marker([cabLat, cabLng], {
          icon: cabIcon,
          zIndexOffset: isSelected ? 1500 : (hasFocus ? 200 : 500),
        }).addTo(layerGroup);

        const dirBadge = (corr.direction || "login").toLowerCase() === "login"
          ? `<span style="background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; padding: 1px 5px; border-radius: 4px; font-weight: 700; font-size: 10px;">Pickup to Office</span>`
          : `<span style="background: #fff7ed; color: #9a3412; border: 1px solid #fed7aa; padding: 1px 5px; border-radius: 4px; font-weight: 700; font-size: 10px;">Drop to Home</span>`;

        const statusBadge = isMoving
          ? `<span style="color: #111827; font-weight: 700;">Moving (${speed} km/h)</span>`
          : isHalted
          ? `<span style="color: #d97706; font-weight: 700;">Stationary Halt (${Math.floor((corr.live_telemetry.halt_duration_s || 0) / 60)}m)</span>`
          : `<span style="color: #475569; font-weight: 700;">Staged (Scheduled for Departure)</span>`;

        cabMarker.bindTooltip(
          `
          <div style="font-family: system-ui, sans-serif; font-size: 11.5px; line-height: 1.45; min-width: 210px; max-width: 280px; padding: 2px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
              <strong style="color: ${corridorColor}; font-size: 12px;">${corr.name}</strong>
            </div>
            <div style="display: flex; gap: 4px; margin-bottom: 6px;">
              ${dirBadge}
              <span style="background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; padding: 1px 5px; border-radius: 4px; font-weight: 600; font-size: 10px;">
                ⏰ ${corr.shift_name || "Shift"} (${corr.shift_window || ""})
              </span>
            </div>
            <div style="border-top: 1px solid #111827; padding-top: 5px; font-size: 11px;">
              <div><strong>Car:</strong> ${corr.vehicle?.model || "Fleet Cab"} · <span style="font-family: monospace; font-weight: 700; color: #111827;">${corr.vehicle?.registration_number || "Unassigned"}</span></div>
              <div style="margin-top: 2px;"><strong>Chauffeur:</strong> ${corr.driver?.name || "Pending Allocation"} ${corr.driver?.phone ? `(${corr.driver.phone})` : ""}</div>
              <div style="margin-top: 4px;"><strong>Status:</strong> ${statusBadge}</div>
              <div style="margin-top: 4px; color: #64748b; font-size: 10.5px;">
                Occupancy: <strong>${corr.vehicle?.seats_occupied || 0}/${corr.vehicle?.seats_total || 4} seats</strong> · <strong>${corr.stops?.length || 0} stops</strong>
              </div>
            </div>
          </div>
          `,
          { direction: "top", offset: [0, -20] }
        );

        cabMarker.on("click", (e) => {
          if (e.originalEvent) {
            e.originalEvent.stopPropagation();
            e.originalEvent.preventDefault();
          }
          onSelectCorridor(corr);
        });
      }
    });

    // Auto-fit bounds ONLY when corridor selection changes or on initial load (never on polling sync)
    if (selectedCorridorId && selectedCorridorId !== lastSelectedCorridorRef.current) {
      lastSelectedCorridorRef.current = selectedCorridorId;
      userInteractedRef.current = false;
      const selected = corridors.find((c) => c.corridor_id === selectedCorridorId || c.id === selectedCorridorId);
      const selCoords = (selected && (snappedRoutes[selected.corridor_id || selected.id] || selected.polyline)) || [];
      if (selCoords.length > 0) {
        map.fitBounds(selCoords, { paddingTopLeft: [60, 90], paddingBottomRight: [60, 70], maxZoom: 14 });
      }
    } else if (!selectedCorridorId && lastSelectedCorridorRef.current) {
      lastSelectedCorridorRef.current = null;
    } else if (!hasFittedInitialRef.current && !userInteractedRef.current && allBounds.length > 0) {
      map.fitBounds(allBounds, { padding: [40, 40], maxZoom: 14 });
      hasFittedInitialRef.current = true;
    }
  }, [corridors, selectedCorridorId, onSelectCorridor, hub, hubs, snappedRoutes]);

  // Handle map center / bounds when user switches corporate client
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (selectedClientId && selectedClientId !== "all") {
      const match = (hubs || []).find((h) => String(h.customer_id) === String(selectedClientId));
      if (match && match.lat && match.lng) {
        map.flyTo([Number(match.lat), Number(match.lng)], 14, { duration: 1.0 });
      }
    } else if (Array.isArray(hubs) && hubs.length > 0) {
      const validPts = hubs.filter((h) => h.lat && h.lng).map((h) => [Number(h.lat), Number(h.lng)]);
      if (validPts.length > 1) {
        map.fitBounds(validPts, { padding: [65, 65], maxZoom: 14 });
      } else if (validPts.length === 1) {
        map.flyTo(validPts[0], 13, { duration: 1.0 });
      }
    }
  }, [selectedClientId, hubs]);

  // Lock body scroll & invalidate map size when fullscreen portal mounts/unmounts
  useEffect(() => {
    if (isFullscreen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      const t1 = setTimeout(() => {
        try { mapInstanceRef.current?.invalidateSize(); } catch (_) {}
      }, 60);
      return () => {
        clearTimeout(t1);
        document.body.style.overflow = prevOverflow;
        setTimeout(() => {
          try { mapInstanceRef.current?.invalidateSize(); } catch (_) {}
        }, 60);
      };
    } else if (mapInstanceRef.current) {
      setTimeout(() => {
        try { mapInstanceRef.current?.invalidateSize(); } catch (_) {}
      }, 150);
    }
  }, [tvWallMode, isFullscreen]);

  // Sync browser fullscreen + Escape key
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) setIsFullscreen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape" && isFullscreen) setIsFullscreen(false);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKey);
    };
  }, [isFullscreen]);

  const toggleFullscreen = () => {
    setIsFullscreen((prev) => !prev);
    setTimeout(() => {
      try {
        mapInstanceRef.current?.invalidateSize();
      } catch (_) {}
    }, 150);
  };

  const handleFitMap = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const pts = [];
    (hubs || []).forEach((h) => h.lat && h.lng && pts.push([Number(h.lat), Number(h.lng)]));
    if (hub?.lat && hub?.lng) pts.push([Number(hub.lat), Number(hub.lng)]);
    (corridors || []).forEach((c) => {
      if (c.live_telemetry?.lat && c.live_telemetry?.lng) pts.push([Number(c.live_telemetry.lat), Number(c.live_telemetry.lng)]);
      (c.stops || []).forEach((s) => s.lat && s.lng && pts.push([Number(s.lat), Number(s.lng)]));
    });
    if (pts.length > 0) {
      userInteractedRef.current = false;
      map.fitBounds(pts, { padding: [55, 55], maxZoom: 14 });
    }
  };

  useEffect(() => { setFsCardClosed(false); }, [selectedCorridorId, localSelectedId]);

  const selectedCorridorObj = (corridors || []).find(
    (c) => (c.corridor_id || c.id || c.trip_id) === effectiveSelectedId
  );

  const mapContent = (
    <div
      ref={wrapperRef}
      style={
        isFullscreen
          ? { position: "fixed", inset: 0, zIndex: 2147483647, width: "100vw", height: "100vh", background: "#f8fafc", overflow: "hidden" }
          : { position: "relative", width: "100%", height: "100%", overflow: "hidden" }
      }
    >
      <div
        ref={mapContainerRef}
        style={{
          width: "100%",
          height: "100%",
          position: "relative",
          zIndex: 1,
          isolation: "isolate",
          background: "#111827",
        }}
      />

      {/* Floating On-Map Filters HUD (Client, Shift, Direction) */}
      <div
        style={{
          position: "absolute",
          top: isFullscreen ? 14 : 10,
          left: isFullscreen ? 54 : 50,
          maxWidth: isFullscreen ? "calc(100% - 420px)" : "calc(100% - 195px)",
          zIndex: 1000,
          display: "flex",
          alignItems: "center",
          gap: 5,
          flexWrap: "wrap",
          pointerEvents: "auto",
        }}
      >
        {/* Client Dropdown Selector */}
        {onSelectClient && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              background: "#ffffff",
              backdropFilter: "blur(10px)",
              border: "1px solid rgba(56, 189, 248, 0.45)",
              borderRadius: 6,
              padding: "4px 10px",
              boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
            }}
          >
            <span style={{ fontSize: 10.5, fontWeight: 800, color: "#111827", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              Client:
            </span>
            <select
              value={selectedClientId || "all"}
              onChange={(e) => onSelectClient(e.target.value)}
              style={{
                background: "transparent",
                border: "none",
                color: "#0F172A",
                fontSize: 10.5,
                maxWidth: 115,
                fontWeight: 700,
                outline: "none",
                cursor: "pointer",
              }}
            >
              <option value="all" style={{ background: "#ffffff", color: "#111827" }}>
                All Corporate Clients ({hubs.length} Campuses)
              </option>
              {clientList.map((c) => (
                <option key={c.id} value={String(c.id)} style={{ background: "#ffffff", color: "#111827" }}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Shift Dropdown Selector */}
        {onSelectShift && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              background: "#ffffff",
              backdropFilter: "blur(10px)",
              border: "1px solid #e5e7eb",
              borderRadius: 6,
              padding: "4px 10px",
              boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
            }}
          >
            <span style={{ fontSize: 10.5, fontWeight: 800, color: "#0F172A", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              Shift:
            </span>
            <select
              value={selectedShiftId || "all"}
              onChange={(e) => onSelectShift(e.target.value)}
              style={{
                background: "transparent",
                border: "none",
                color: "#0F172A",
                fontSize: 10.5,
                maxWidth: 115,
                fontWeight: 700,
                outline: "none",
                cursor: "pointer",
              }}
            >
              <option value="all" style={{ background: "#ffffff", color: "#111827" }}>
                All Shifts
              </option>
              {shiftList.map((s) => (
                <option key={s.id} value={String(s.id)} style={{ background: "#ffffff", color: "#111827" }}>
                  {s.name || `Shift #${s.id}`} ({String(s.login_time || '').slice(0, 5)} - {String(s.logout_time || '').slice(0, 5)})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* 3-Way Direction Segmented Selector (Login / Logout / All) */}
        {onSelectDirection && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              background: "#ffffff",
              backdropFilter: "blur(10px)",
              border: "1px solid #e5e7eb",
              borderRadius: 6,
              padding: "2px",
              boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
              gap: 2,
            }}
          >
            <button
              type="button"
              onClick={() => onSelectDirection("login")}
              style={{
                background: selectedDirection === "login" ? "#111827" : "transparent",
                color: selectedDirection === "login" ? "#ffffff" : "#94a3b8",
                border: "none",
                borderRadius: 4,
                padding: "3px 8px",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                transition: "all 0.15s ease",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
              }}
              title="Filter to Login / Pickup Commute to Office"
            >
              <span></span> Pickup
            </button>
            <button
              type="button"
              onClick={() => onSelectDirection("logout")}
              style={{
                background: selectedDirection === "logout" ? "#111827" : "transparent",
                color: selectedDirection === "logout" ? "#ffffff" : "#94a3b8",
                border: "none",
                borderRadius: 4,
                padding: "3px 8px",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                transition: "all 0.15s ease",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
              }}
              title="Filter to Logout / Drop Commute to Home"
            >
              <span></span> Drop
            </button>
            <button
              type="button"
              onClick={() => onSelectDirection("all")}
              style={{
                background: selectedDirection === "all" ? "#334155" : "transparent",
                color: selectedDirection === "all" ? "#ffffff" : "#94a3b8",
                border: "none",
                borderRadius: 4,
                padding: "3px 8px",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                transition: "all 0.15s ease",
              }}
              title="Show Both Directions"
            >
              All
            </button>
          </div>
        )}
      </div>

      {/* Top-Right Floating Fit + Fullscreen Controls */}
      <div
        style={{
          position: "absolute",
          top: isFullscreen ? 14 : 10,
          right: isFullscreen ? 14 : 10,
          zIndex: 100000,
          display: "flex",
          alignItems: "center",
          gap: 6,
          pointerEvents: "auto",
        }}
      >
        {isFullscreen && (
          <select
            value={effectiveSelectedId || ""}
            onChange={(e) => {
              const val = e.target.value || null;
              setLocalSelectedId(val);
              onSelectCorridor(val);
            }}
            style={{
              background: "#ffffff",
              color: "#111827",
              border: "1px solid #e5e7eb",
              borderRadius: 6,
              padding: "5px 8px",
              fontSize: 11,
              fontWeight: 700,
              maxWidth: 190,
              cursor: "pointer",
              boxShadow: "0 4px 12px rgba(0,0,0,0.12)",
            }}
          >
            <option value="">All Corridors ({(corridors || []).length})</option>
            {(corridors || []).map((c) => {
              const cid = c.corridor_id || c.id || c.trip_id;
              return (
                <option key={cid} value={cid}>
                  {c.name || `Corridor #${cid}`}
                </option>
              );
            })}
          </select>
        )}
        <button
          type="button"
          onClick={handleFitMap}
          style={{
            background: "#ffffff",
            color: "#111827",
            border: "1px solid #e5e7eb",
            borderRadius: 6,
            padding: "5px 9px",
            fontSize: 11,
            fontWeight: 700,
            cursor: "pointer",
            boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
          }}
          title="Fit all active corridors & hubs in view"
        >
          Fit Map
        </button>
        <button
          type="button"
          onClick={toggleFullscreen}
          style={{
            background: isFullscreen ? "#dc2626" : "#111827",
            color: "#ffffff",
            border: "none",
            borderRadius: 6,
            padding: "5px 10px",
            fontSize: 11,
            fontWeight: 800,
            cursor: "pointer",
            boxShadow: "0 4px 12px rgba(0,0,0,0.25)",
          }}
          title={isFullscreen ? "Exit Fullscreen (Esc)" : "Expand Radar Map to Fullscreen"}
        >
          {isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen"}
        </button>
      </div>

      {/* Smart Interactive Ride Detail Card in Fullscreen */}
      {isFullscreen && !fsCardClosed && selectedCorridorObj && (
        <div
          style={{
            position: "absolute",
            top: 66,
            right: 14,
            width: 340,
            maxHeight: "calc(100vh - 96px)",
            zIndex: 100000,
            background: "#ffffff",
            border: "1px solid #e5e7eb",
            borderRadius: 12,
            boxShadow: "0 12px 32px rgba(15, 23, 42, 0.18)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            pointerEvents: "auto",
          }}
        >
          <div style={{ padding: "12px 14px", borderBottom: "1px solid #e5e7eb", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 800, color: "#111827" }}>
                {selectedCorridorObj.name || `Corridor #${selectedCorridorObj.id}`}
              </div>
              <div style={{ fontSize: 11, color: "#64748b", marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
                {selectedCorridorObj.vehicle?.registration_number || "Cab"} · {selectedCorridorObj.seats_filled || selectedCorridorObj.stops?.length || 0}/{selectedCorridorObj.seats_capacity || 6} Seats · {selectedCorridorObj.distance_km ? `${Number(selectedCorridorObj.distance_km).toFixed(1)} km` : "Route"}
              </div>
              {selectedCorridorObj.driver?.name && (
                <div style={{ fontSize: 11, color: "#334155", marginTop: 2 }}>
                  Driver: <strong>{selectedCorridorObj.driver.name}</strong>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setFsCardClosed(true);
              }}
              style={{ border: "1px solid #e5e7eb", background: "#f8fafc", color: "#334155", borderRadius: 6, padding: "2px 8px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
              title="Close detail card"
            >
              ×
            </button>
          </div>
          <div style={{ overflowY: "auto", padding: "10px 14px", display: "flex", flexDirection: "column", gap: 6 }}>
            {(selectedCorridorObj.stops || []).map((st, sIdx) => (
              <div key={st.id || sIdx} style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "6px 8px", borderRadius: 6, background: "#f8fafc", border: "1px solid #f1f5f9", fontSize: 11 }}>
                <span style={{ width: 18, height: 18, borderRadius: "50%", background: "#111827", color: "#fff", fontSize: 10, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                  {sIdx + 1}
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 700, color: "#111827", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {st.employee_name || st.name || "Stop"}
                  </div>
                  <div style={{ color: "#64748b", fontSize: 10.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {st.point_addr || st.address || "Pickup/Drop Point"}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div style={{ padding: "8px 14px", borderTop: "1px solid #e5e7eb", display: "flex", gap: 8, justifyContent: "flex-end", background: "#f8fafc" }}>
            <button
              type="button"
              onClick={() => {
                const map = mapInstanceRef.current;
                const pts = (selectedCorridorObj.stops || [])
                  .filter((s) => s.lat && s.lng)
                  .map((s) => [Number(s.lat), Number(s.lng)]);
                if (map && pts.length > 0) {
                  map.fitBounds(pts, { paddingTopLeft: [60, 90], paddingBottomRight: [380, 70], maxZoom: 15 });
                }
              }}
              style={{ border: "1px solid #ea580c", background: "#ea580c", color: "#ffffff", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
            >
              Zoom to Route
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return isFullscreen && typeof document !== "undefined" ? createPortal(mapContent, document.body) : mapContent;
}
