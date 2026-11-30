import React, { useState, useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { getSnappedRoadRoute, haversineDistanceM } from "./etmsRouting.js";
import { cleanCorridorName } from "./_shared.jsx";

function formatShortLocation(address = "", city = "") {
  const target = (address || city || "").trim();
  if (!target) return "Gandhinagar / Ahmedabad";

  if (/adalaj/i.test(target)) return "Adalaj, Gandhinagar";
  if (/sargasan/i.test(target)) return "Sargasan, Gandhinagar";
  if (/infocity/i.test(target)) return "Infocity, Gandhinagar";
  if (/capitol/i.test(target)) return "Sargasan, Gandhinagar";
  if (/sg highway|s\.g\. highway/i.test(target)) return "SG Highway, Ahmedabad";

  const parts = target
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length <= 2) return target;

  const clean = parts.filter(
    (p) =>
      !/^(plot|flat|survey|block|shop|room|no\.?|opp\.?|near)?\s*\d+/i.test(p) &&
      !/\b\d{6}\b/.test(p) &&
      !/^gujarat$/i.test(p)
  );

  if (clean.length >= 2) {
    return clean.slice(-2).join(", ");
  }
  if (clean.length === 1) return clean[0];
  return parts.slice(-2).join(", ");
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

// Calculate bearing angle between two lat/lng coordinates (in degrees 0-360)
function calculateBearing(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;

  const phi1 = toRad(Number(lat1));
  const phi2 = toRad(Number(lat2));
  const deltaLam = toRad(Number(lon2) - Number(lon1));

  const y = Math.sin(deltaLam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLam);
  const theta = Math.atan2(y, x);

  return (toDeg(theta) + 360) % 360;
}

// Calculate intermediate point at fraction t (0 to 1) along segment
function getInterpolatedPoint(lat1, lon1, lat2, lon2, t = 0.5) {
  return [
    Number(lat1) + (Number(lat2) - Number(lat1)) * t,
    Number(lon1) + (Number(lon2) - Number(lon1)) * t,
  ];
}

// Find index of the point on snapped polyline closest to target lat/lng
function findClosestRoadPointIndex(points, targetLat, targetLng) {
  if (!points || !points.length) return 0;
  let closestIdx = 0;
  let minDist = Infinity;
  for (let idx = 0; idx < points.length; idx++) {
    const d = haversineDistanceM(points[idx][0], points[idx][1], Number(targetLat), Number(targetLng));
    if (d < minDist) {
      minDist = d;
      closestIdx = idx;
    }
  }
  return closestIdx;
}

function fmtEtaShort(eta) {
  if (!eta) return "-";
  const str = String(eta).trim();
  if (/^\d{1,2}:\d{2}(\s?[AP]M)?$/i.test(str)) return str;
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
}

const ROUTE_PALETTE = [
  { stroke: "#ea580c", bg: "#fff7ed", border: "#fdba74", name: "Corridor 1" }, // Orange
  { stroke: "#2563eb", bg: "#eff6ff", border: "#93c5fd", name: "Corridor 2" }, // Royal Blue
  { stroke: "#16a34a", bg: "#f0fdf4", border: "#86efac", name: "Corridor 3" }, // Emerald
  { stroke: "#9333ea", bg: "#faf5ff", border: "#d8b4fe", name: "Corridor 4" }, // Purple
  { stroke: "#0891b2", bg: "#ecfeff", border: "#67e8f9", name: "Corridor 5" }, // Cyan
];

export default function EtmsRouteLeafletMap({
  plan,
  selectedRouteIdx = 0,
  onSelectRoute = () => {},
  hoveredStop = null,
  onHoverStop = () => {},
  focusedStop = null,
}) {
  const [snappedRoutes, setSnappedRoutes] = useState({});
  const [showClusterZones, setShowClusterZones] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const rootRef = useRef(null);
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layerGroupRef = useRef(null);
  const lastSelectedRouteIdxRef = useRef(null);
  const userInteractedRef = useRef(false);
  const hasFittedRef = useRef(false);

  // Recenter & fit corridor with optimal city-level zoom & comfortable padding (center view)
  const fitCorridorInCenter = (isFs = isFullscreen) => {
    const map = mapInstanceRef.current;
    if (!map || !plan) return;

    userInteractedRef.current = false;
    const routes = plan.routes || [];
    const activeRoute = routes[selectedRouteIdx] || routes[0];
    const points = [];

    // Always include campus hub
    if (plan?.site?.lat && plan?.site?.lng) {
      points.push([Number(plan.site.lat), Number(plan.site.lng)]);
    }

    // Include stops of active corridor
    if (activeRoute?.stops) {
      activeRoute.stops.forEach((s) => {
        if (s.lat && s.lng) {
          points.push([Number(s.lat), Number(s.lng)]);
        }
      });
    }

    if (points.length === 0) return;

    try {
      // 135px top padding clears top floating HUD (leaves 55px buffer below HUD)
      // 95px bottom padding clears bottom control bar (leaves 45px buffer above bar)
      // 90px side padding keeps left and right stops away from edges
      // maxZoom: 13 ensures we don't over-zoom into single streets, keeping full city corridor in center
      map.fitBounds(points, {
        paddingTopLeft: isFs ? [135, 90] : [75, 45],
        paddingBottomRight: isFs ? [95, 90] : [65, 45],
        maxZoom: isFs ? 13 : 13.5,
        animate: true,
      });
      hasFittedRef.current = true;
    } catch (e) {}
  };

  // Toggle true native browser fullscreen
  const handleToggleFullscreen = async () => {
    const el = rootRef.current;
    if (!el) return;

    const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
    if (!isFs) {
      try {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        }
      } catch (err) {}
      setIsFullscreen(true);
    } else {
      try {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (document.webkitExitFullscreen) {
          await document.webkitExitFullscreen();
        }
      } catch (err) {}
      setIsFullscreen(false);
    }
  };

  // Listen to browser fullscreen change event (handles Esc key automatically)
  useEffect(() => {
    const onFsChange = () => {
      const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
      setIsFullscreen(isFs);
      if (mapInstanceRef.current) {
        setTimeout(() => {
          mapInstanceRef.current?.invalidateSize();
          fitCorridorInCenter(isFs);
        }, 150);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange);
    };
  }, [plan, selectedRouteIdx]);

  // Resize Leaflet viewport on Fullscreen toggle
  useEffect(() => {
    if (mapInstanceRef.current) {
      const t1 = setTimeout(() => mapInstanceRef.current?.invalidateSize(), 50);
      const t2 = setTimeout(() => {
        mapInstanceRef.current?.invalidateSize();
        fitCorridorInCenter(isFullscreen);
      }, 180);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
  }, [isFullscreen]);

  // Handle ESC key to exit fullscreen
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && isFullscreen) {
        handleToggleFullscreen();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isFullscreen]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !focusedStop?.lat || !focusedStop?.lng) return;
    map.flyTo([Number(focusedStop.lat), Number(focusedStop.lng)], 15, { duration: 0.7 });
  }, [focusedStop]);

  // Pre-fetch snapped road geometry for each generated route
  useEffect(() => {
    let cancel = false;
    const loadRoadRoutes = async () => {
      const routes = plan?.routes || [];
      const site = plan?.site;
      const hubPt = site?.lat && site?.lng ? [Number(site.lat), Number(site.lng)] : null;
      const updates = {};
      for (let rIdx = 0; rIdx < routes.length; rIdx++) {
        const route = routes[rIdx];
        const stops = route.stops || [];
        const isLogout = String(route.direction || plan?.direction || "").toLowerCase() === "logout" || String(route.direction || plan?.direction || "").toLowerCase() === "drop";
        
        const rawPoints = [];
        // If logout/drop: starts from Campus Hub
        if (hubPt && isLogout) {
          rawPoints.push(hubPt);
        }
        stops.forEach((s) => {
          if (s.lat && s.lng && s.kind !== "site_drop" && s.kind !== "site_pickup") {
            rawPoints.push([Number(s.lat), Number(s.lng)]);
          }
        });
        // If login/pickup: terminates at Campus Hub
        if (hubPt && !isLogout) {
          rawPoints.push(hubPt);
        }

        if (rawPoints.length >= 2) {
          const snapped = await getSnappedRoadRoute(rawPoints);
          if (snapped && snapped.length > 2) {
            updates[rIdx] = snapped;
          }
        }
      }
      if (!cancel && Object.keys(updates).length > 0) {
        setSnappedRoutes((prev) => ({ ...prev, ...updates }));
      }
    };
    loadRoadRoutes();
    return () => {
      cancel = true;
    };
  }, [plan]);

  // 1. Initialize Leaflet map once & monitor container resize
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    // Centered around Gandhinagar Sargasan Capitol Icon corridor
    const defaultCenter = plan?.site?.lat && plan?.site?.lng
      ? [Number(plan.site.lat), Number(plan.site.lng)]
      : [23.1864, 72.6178];

    const map = L.map(mapContainerRef.current, {
      center: defaultCenter,
      zoom: 13,
      minZoom: 10,
      maxZoom: 19,
      zoomControl: true,
      attributionControl: false,
      preferCanvas: true,
      renderer: L.canvas({ padding: 0.5 }),
    });

    // Real OpenStreetMap high-quality street tiles (shows roads, sectors, buildings)
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      subdomains: ["a", "b", "c"],
    }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    layerGroupRef.current = layerGroup;

    // Detect user manual pan & zoom so background updates never snap map view back
    map.on("dragstart zoomstart", () => {
      userInteractedRef.current = true;
    });

    // Invalidate size after layout settles to guarantee tiles render even in nested grids/split views
    const timer = setTimeout(() => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.invalidateSize();
        fitCorridorInCenter();
      }
    }, 120);

    // Auto-adapt whenever container dimensions change (e.g. switching between Map, Split, Fullscreen)
    let ro = null;
    if (typeof ResizeObserver !== "undefined" && mapContainerRef.current) {
      ro = new ResizeObserver(() => {
        if (mapInstanceRef.current) {
          mapInstanceRef.current.invalidateSize();
        }
      });
      ro.observe(mapContainerRef.current);
    }

    return () => {
      clearTimeout(timer);
      if (ro) ro.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // 2. Render route polylines, direction arrows, and stop pins
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = layerGroupRef.current;
    if (!map || !layerGroup || !plan) return;

    layerGroup.clearLayers();
    const allBounds = [];
    const activeRouteBounds = [];

    const site = plan?.site;
    const routes = plan.routes || [];
    const activeRouteForDir = routes[selectedRouteIdx] || routes[0];
    const direction = activeRouteForDir?.direction || plan.direction || "login";

    // A. Corporate Campus Hub Pin
    if (site && site.lat && site.lng) {
      const siteLat = Number(site.lat);
      const siteLng = Number(site.lng);
      allBounds.push([siteLat, siteLng]);

      const shortSiteLabel = formatShortHubLabel(site.name);
      const isZenia = (site.name || "").toLowerCase().includes("zenia");
      const highlightColor = isZenia ? "#0284c7" : "#ea580c";

      const hubIcon = L.divIcon({
        className: "etms-leaflet-hub-marker",
        html: `
          <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
            <div class="etms-hub-circle" style="background: ${highlightColor}; border: 2.5px solid #ffffff; box-shadow: 0 0 14px ${highlightColor}99, 0 3px 8px rgba(0,0,0,0.35); display: flex; align-items: center; justify-content: center;">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01M16 6h.01M8 10h.01M16 10h.01M8 14h.01M16 14h.01"/></svg>
            </div>
            <div class="etms-hub-label" style="background: rgba(15, 23, 42, 0.94); border: 1.5px solid ${highlightColor}; color: #ffffff; font-weight: 700; font-size: 10px; padding: 2px 8px; border-radius: 12px; box-shadow: 0 2px 6px rgba(0,0,0,0.35); white-space: nowrap; margin-top: 3px; letter-spacing: 0.02em; display: inline-flex; align-items: center; gap: 4px;">
              <span style="width: 5px; height: 5px; border-radius: 50%; background: ${highlightColor}; flex-shrink: 0;"></span>
              <span>${shortSiteLabel}</span>
            </div>
          </div>
        `,
        iconSize: [140, 70],
        iconAnchor: [70, 21],
      });

      const { comp, camp } = splitHubName(site.name);
      const shortLoc = formatShortLocation(site.address, site.city);
      L.marker([siteLat, siteLng], { icon: hubIcon, zIndexOffset: 1000 })
        .bindTooltip(
          `
          <div style="font-family: inherit; line-height: 1.4; width: max-content; min-width: 190px; max-width: 250px;">
            <div style="font-weight: 800; font-size: 12px; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
              ${comp}
            </div>
            ${camp ? `
            <div style="font-weight: 600; font-size: 11px; color: #475569; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 2px;">
              ${camp}
            </div>` : ''}
            <div style="font-size: 11px; color: #64748b; display: flex; align-items: center; gap: 4px; margin: 4px 0 6px; font-weight: 500; white-space: nowrap;">
              <span>📍</span> <span>${shortLoc}</span>
            </div>
            <div style="display: inline-flex; align-items: center; gap: 4px; font-size: 10px; font-weight: 700; color: ${highlightColor}; background: ${highlightColor}18; padding: 2px 8px; border-radius: 4px; border: 1px solid ${highlightColor}33;">
              <span>🛡️</span> Geofence: ${site.geofence_radius_m || 200}m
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

      // Geofence circle around Campus (Exact 200m)
      const hubRadius = Number(site.geofence_radius_m) || 200;
      L.circle([siteLat, siteLng], {
        radius: hubRadius,
        color: "#22c55e",
        fillColor: "#22c55e",
        fillOpacity: 0.12,
        weight: 1.5,
        dashArray: "4, 4",
      }).addTo(layerGroup);
    }

    // B. Plot each Route Corridor
    routes.forEach((route, rIdx) => {
      const isSelected = selectedRouteIdx === rIdx;
      const palette = ROUTE_PALETTE[rIdx % ROUTE_PALETTE.length];
      const routeColor = palette.stroke;
      const stops = route.stops || [];
      const isLogout = String(route.direction || plan?.direction || "").toLowerCase() === "logout" || String(route.direction || plan?.direction || "").toLowerCase() === "drop";
      const hubPt = site?.lat && site?.lng ? [Number(site.lat), Number(site.lng)] : null;

      // Complete sequence of stops connecting home and office
      const orderedStops = [];
      if (hubPt && isLogout) {
        orderedStops.push({ name: site.name || "Campus Hub", lat: Number(site.lat), lng: Number(site.lng), kind: "site_pickup" });
      }
      stops.forEach((s) => {
        if (s.lat && s.lng && s.kind !== "site_drop" && s.kind !== "site_pickup") {
          orderedStops.push(s);
        }
      });
      if (hubPt && !isLogout) {
        orderedStops.push({ name: site.name || "Campus Hub", lat: Number(site.lat), lng: Number(site.lng), kind: "site_drop" });
      }

      // Extract points in chronological order
      const latLngPoints = [];
      orderedStops.forEach((s) => {
        const pt = [Number(s.lat), Number(s.lng)];
        latLngPoints.push(pt);
        allBounds.push(pt);
        if (isSelected) activeRouteBounds.push(pt);
      });

      const finalPoints = snappedRoutes[rIdx] || latLngPoints;
      if (finalPoints.length >= 2) {
        // Glowing underlay polyline
        L.polyline(finalPoints, {
          color: routeColor,
          weight: isSelected ? 10 : 6,
          opacity: isSelected ? 0.35 : 0.15,
          lineCap: "round",
          lineJoin: "round",
          interactive: false,
        }).addTo(layerGroup);

        // Main Route Polyline (Road-Snapped with Animated Water Flow; SVG renderer for CSS flow)
        const svgRenderer = map._zfSvgRenderer || (map._zfSvgRenderer = L.svg({ padding: 0.5 }).addTo(map));
        const polyline = L.polyline(finalPoints, {
          renderer: svgRenderer,
          color: routeColor,
          weight: isSelected ? 5.5 : 3.5,
          opacity: isSelected ? 0.95 : 0.65,
          dashArray: "8, 14",
          className: isSelected ? "zf-tv-flow-line-fast" : "zf-tv-flow-line",
          lineCap: "round",
          lineJoin: "round",
        }).addTo(layerGroup);

        polyline.bindTooltip(
          `<strong>${route.route_name}</strong><br/>Distance: ${route.distance_km} km · Est: ${route.est_duration_mins} mins<br/>Assigned: ${route.seats_assigned}/${route.seats_capacity} Seats`,
          { sticky: true }
        );

        polyline.on("click", () => onSelectRoute(rIdx));

        // C. DIRECTIONAL ARROWS STRICTLY ON ROAD POLYLINE
        // Place directional arrowheads strictly on the road geometry coordinates
        for (let i = 0; i < orderedStops.length - 1; i++) {
          const fromStop = orderedStops[i];
          const toStop = orderedStops[i + 1];
          if (!fromStop?.lat || !fromStop?.lng || !toStop?.lat || !toStop?.lng) continue;

          let midPt;
          let bearing;

          if (finalPoints && finalPoints.length > orderedStops.length) {
            const idx1 = findClosestRoadPointIndex(finalPoints, fromStop.lat, fromStop.lng);
            const idx2 = findClosestRoadPointIndex(finalPoints, toStop.lat, toStop.lng);
            const startIdx = Math.min(idx1, idx2);
            const endIdx = Math.max(idx1, idx2);

            if (endIdx > startIdx) {
              const roadMidIdx = Math.floor((startIdx + endIdx) / 2);
              midPt = finalPoints[roadMidIdx];
              const forward = idx2 >= idx1;
              const aheadIdx = forward
                ? Math.min(roadMidIdx + 2, endIdx)
                : Math.max(roadMidIdx - 2, startIdx);
              bearing = forward
                ? calculateBearing(midPt[0], midPt[1], finalPoints[aheadIdx][0], finalPoints[aheadIdx][1])
                : calculateBearing(finalPoints[aheadIdx][0], finalPoints[aheadIdx][1], midPt[0], midPt[1]);
            } else {
              midPt = getInterpolatedPoint(fromStop.lat, fromStop.lng, toStop.lat, toStop.lng, 0.5);
              bearing = calculateBearing(fromStop.lat, fromStop.lng, toStop.lat, toStop.lng);
            }
          } else {
            midPt = getInterpolatedPoint(fromStop.lat, fromStop.lng, toStop.lat, toStop.lng, 0.5);
            bearing = calculateBearing(fromStop.lat, fromStop.lng, toStop.lat, toStop.lng);
          }

          const arrowIcon = L.divIcon({
            className: "etms-leaflet-arrow-marker",
            html: `
              <div class="etms-route-arrow-pill" style="
                border-color: ${routeColor};
                background: ${isSelected ? "#ffffff" : "rgba(255,255,255,0.9)"};
                box-shadow: 0 2px 8px ${isSelected ? "rgba(0,0,0,0.3)" : "rgba(0,0,0,0.15)"};
                opacity: ${isSelected ? 1 : 0.65};
              ">
                <svg width="14" height="14" viewBox="0 0 24 24" style="transform: rotate(${bearing}deg); display: block;">
                  <path d="M12 2L4 20l8-4 8 4L12 2z" fill="${routeColor}" />
                </svg>
              </div>
            `,
            iconSize: [22, 22],
            iconAnchor: [11, 11],
          });

          const arrowMarker = L.marker(midPt, { icon: arrowIcon, zIndexOffset: isSelected ? 400 : 100 })
            .bindTooltip(
              `<strong>Corridor Direction ➔</strong><br/>From: ${fromStop?.name || "Hub"}<br/>To: ${toStop?.name || "Next Stop"}`,
              { direction: "top", offset: [0, -8] }
            )
            .addTo(layerGroup);

          arrowMarker.on("click", () => onSelectRoute(rIdx));
        }
      }

      // D. Sequential Stop Markers (Numbered 1, 2, 3...)
      // Calculate micro-offset for identical coordinates so multiple stops in same building/locality don't hide each other
      const coordCounts = {};
      stops.forEach((s) => {
        if (!s.lat || !s.lng || s.kind === "site_drop" || s.kind === "site_pickup") return;
        const key = `${Number(s.lat).toFixed(5)},${Number(s.lng).toFixed(5)}`;
        coordCounts[key] = (coordCounts[key] || 0) + 1;
      });

      const coordIndices = {};
      let passSeq = 0;
      stops.forEach((s) => {
        if (!s.lat || !s.lng) return;
        if (s.kind === "site_drop" || s.kind === "site_pickup") return; // Hub is drawn separately
        passSeq++;
        const displaySeq = passSeq;

        const rawLat = Number(s.lat);
        const rawLng = Number(s.lng);
        const key = `${rawLat.toFixed(5)},${rawLng.toFixed(5)}`;
        const totalDupes = coordCounts[key] || 1;
        const dupeIndex = coordIndices[key] || 0;
        coordIndices[key] = dupeIndex + 1;

        let lat = rawLat;
        let lng = rawLng;
        if (totalDupes > 1) {
          const angle = (2 * Math.PI * dupeIndex) / totalDupes;
          const radiusDeg = 0.00045; // ~45 meters offset so stop numbers don't overlap
          lat = rawLat + radiusDeg * Math.cos(angle);
          lng = rawLng + (radiusDeg * Math.sin(angle)) / Math.cos((rawLat * Math.PI) / 180);
        }

        const isHovered = hoveredStop?.employee_id === s.employee_id;
        const isFemale = s.is_female || s.gender === "F";

        const stopIcon = L.divIcon({
          className: "etms-leaflet-stop-marker",
          html: `
            <div class="etms-route-stop-wrapper ${isHovered ? "hovered" : ""}">
              <div class="etms-route-stop-circle" style="
                background: ${routeColor};
                border: 2px solid #ffffff;
                box-shadow: 0 3px 10px rgba(0,0,0,0.35);
                display: flex;
                align-items: center;
                justify-content: center;
                position: relative;
                width: 26px;
                height: 26px;
                border-radius: 50%;
                color: #ffffff;
                font-weight: 800;
                font-size: 11px;
                cursor: pointer;
              ">
                ${displaySeq}
                ${isFemale ? `<span class="etms-route-female-shield" title="Protected Female Passenger" style="position:absolute;top:-4px;right:-4px;background:#7e22ce;border-radius:50%;width:13px;height:13px;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,0.4);border:1px solid #ffffff;"><svg width="7.5" height="7.5" viewBox="0 0 24 24" fill="#ffffff" stroke="none"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></span>` : ""}
              </div>
            </div>
          `,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        });

        const stopMarker = L.marker([lat, lng], {
          icon: stopIcon,
          zIndexOffset: isHovered ? 2000 : isSelected ? 800 : 300,
        }).addTo(layerGroup);

        stopMarker.bindTooltip(
          `
          <div style="font-family: system-ui, -apple-system, sans-serif; font-size: 11px; line-height: 1.45; min-width: 180px; padding: 2px;">
            <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 4px;">
              <strong style="color: ${routeColor}; font-size: 11.5px;">Stop #${displaySeq} · ${cleanCorridorName(route.route_name)}</strong>
              <span style="background: #f1f5f9; padding: 1px 6px; border-radius: 4px; font-weight: 750; color: #0f172a; font-family: monospace;">${fmtEtaShort(s.eta)}</span>
            </div>
            <div style="font-weight: 800; font-size: 12.5px; color: #0f172a;">${s.name} ${s.emp_code ? `(${s.emp_code})` : ""}</div>
            <div style="color: #64748b; font-size: 10.5px; margin-top: 2px;">${s.address || s.point_addr || "Pickup Point"}</div>
            ${isFemale ? `<div style="color: #7e22ce; font-weight: 700; font-size: 10px; margin-top: 4px; display: flex; align-items: center; gap: 4px;"><svg width="10" height="10" viewBox="0 0 24 24" fill="#7e22ce"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>Escort Guard Protected</div>` : ""}
            <div style="margin-top: 5px; font-size: 10px; color: #0284c7; font-weight: 600;">
              ➔ Flow: ${String(direction).toLowerCase() === "login" ? "Pickup Point ➔ Campus Hub" : "Campus Hub ➔ Drop Point"}
            </div>
          </div>
          `,
          { direction: "top", offset: [0, -14] }
        );

        stopMarker.on("click", () => onSelectRoute(rIdx));
        stopMarker.on("mouseover", () => onHoverStop(s));
        stopMarker.on("mouseout", () => onHoverStop(null));
      });

      // E. AREA CLUSTER ZONE / CORRIDOR BUBBLE (Round geofence enclosing passenger stops)
      const passengerStops = stops.filter(
        (s) => s.lat && s.lng && s.kind !== "site_drop" && s.kind !== "site_pickup"
      );

      if (showClusterZones && passengerStops.length >= 2) {
        const cLat = passengerStops.reduce((sum, s) => sum + Number(s.lat), 0) / passengerStops.length;
        const cLng = passengerStops.reduce((sum, s) => sum + Number(s.lng), 0) / passengerStops.length;

        let maxDistM = 0;
        passengerStops.forEach((s) => {
          const d = haversineDistanceM(cLat, cLng, Number(s.lat), Number(s.lng));
          if (d > maxDistM) maxDistM = d;
        });
        const clusterRadiusM = Math.max(900, Math.round(maxDistM + 450));

        // Translucent glowing cluster circle
        const clusterCircle = L.circle([cLat, cLng], {
          radius: clusterRadiusM,
          color: routeColor,
          fillColor: routeColor,
          fillOpacity: isSelected ? 0.08 : 0.03,
          weight: isSelected ? 2 : 1.2,
          dashArray: isSelected ? "6, 6" : "4, 6",
        }).addTo(layerGroup);

        clusterCircle.on("click", () => onSelectRoute(rIdx));

        // Floating Area Zone Pill Badge
        const badgeLat = cLat + (clusterRadiusM / 111320);
        const clusterTitle = route.route_name.includes("Gandhinagar")
          ? "Gandhinagar Zone"
          : route.route_name.includes("Ahmedabad")
          ? "Ahmedabad Zone"
          : `Corridor Zone #${rIdx + 1}`;

        const clusterIcon = L.divIcon({
          className: "etms-cluster-badge-marker",
          html: `
            <div style="
              display: inline-flex;
              align-items: center;
              gap: 5px;
              background: ${isSelected ? "#0f172a" : "rgba(15, 23, 42, 0.88)"};
              border: 1.5px solid ${routeColor};
              color: #ffffff;
              padding: 3px 8px;
              border-radius: 9999px;
              font-size: 10px;
              font-weight: 700;
              white-space: nowrap;
              box-shadow: 0 4px 12px rgba(0,0,0,0.25);
              cursor: pointer;
            ">
              <span style="width: 7px; height: 7px; border-radius: 50%; background: ${routeColor}; display: inline-block;"></span>
              <span>${clusterTitle}</span>
              <span style="background: rgba(255,255,255,0.2); padding: 1px 5px; border-radius: 4px; font-size: 9px; font-family: monospace;">
                ${passengerStops.length} Pax · ${(clusterRadiusM / 1000).toFixed(1)}km
              </span>
            </div>
          `,
          iconSize: [180, 26],
          iconAnchor: [90, 13],
        });

        const clusterMarker = L.marker([badgeLat, cLng], { icon: clusterIcon, zIndexOffset: isSelected ? 350 : 150 })
          .bindTooltip(
            `<strong>${route.route_name}</strong><br/>Geographic Cluster: ${(clusterRadiusM / 1000).toFixed(1)} km radius<br/>Pickups: ${passengerStops.length} Employees<br/>Click to inspect corridor`,
            { direction: "top", offset: [0, -8] }
          )
          .addTo(layerGroup);

        clusterMarker.on("click", () => onSelectRoute(rIdx));
      }

      // F. LIVE CAR / FLEET VEHICLE MARKER ON ROUTE CORRIDOR
      // Display small prominent vehicle icon along with cab label & plate on the active or corridor route
      if (orderedStops.length >= 2) {
        // Position car at mid-point along the route flow (or close to start of trip)
        let carPt;
        let carBearing = 0;
        if (finalPoints && finalPoints.length >= 2) {
          const midIdx = Math.floor(finalPoints.length * 0.35); // 35% along the route
          carPt = finalPoints[midIdx];
          const nextPt = finalPoints[Math.min(midIdx + 1, finalPoints.length - 1)];
          carBearing = calculateBearing(carPt[0], carPt[1], nextPt[0], nextPt[1]);
        } else {
          carPt = getInterpolatedPoint(orderedStops[0].lat, orderedStops[0].lng, orderedStops[1].lat, orderedStops[1].lng, 0.4);
          carBearing = calculateBearing(orderedStops[0].lat, orderedStops[0].lng, orderedStops[1].lat, orderedStops[1].lng);
        }

        const vehReg = route.suggested_vehicle?.registration_number || "";
        const vehBrand = route.suggested_vehicle?.brand_model || (route.seats_capacity >= 8 ? "8S MPV" : route.seats_capacity === 7 ? "7S MUV" : "6S Cab");
        // Extract Car Code if present in route_name e.g. [Car A23]
        const carCodeMatch = (route.route_name || "").match(/\[(Car\s+A\d+)\]/i);
        const carCode = carCodeMatch ? carCodeMatch[1] : (vehReg || `Cab #${rIdx + 1}`);

        const carIcon = L.divIcon({
          className: "etms-leaflet-car-marker",
          html: `
            <div style="
              display: inline-flex;
              align-items: center;
              gap: 4px;
              background: #0f172a;
              color: #ffffff;
              padding: 2.5px 7px 2.5px 5px;
              border-radius: 20px;
              border: 1.5px solid ${routeColor};
              box-shadow: 0 3px 10px rgba(0,0,0,0.4);
              cursor: pointer;
              transform: translate(-50%, -50%);
              white-space: nowrap;
              font-family: system-ui, -apple-system, sans-serif;
            ">
              <div style="
                width: 18px;
                height: 18px;
                border-radius: 50%;
                background: ${routeColor};
                display: flex;
                align-items: center;
                justify-content: center;
                flex-shrink: 0;
              ">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2" />
                  <circle cx="7" cy="17" r="2" />
                  <path d="M9 17h6" />
                  <circle cx="17" cy="17" r="2" />
                </svg>
              </div>
              <span style="font-weight: 800; font-size: 10px; letter-spacing: 0.02em;">${carCode}</span>
            </div>
          `,
          iconSize: [80, 26],
          iconAnchor: [40, 13],
        });

        const carMarker = L.marker(carPt, {
          icon: carIcon,
          zIndexOffset: isSelected ? 1500 : 500,
        }).addTo(layerGroup);

        carMarker.bindTooltip(
          `
          <div style="font-family: inherit; font-size: 11px; line-height: 1.4; padding: 2px;">
            <div style="font-weight: 800; color: #0f172a; font-size: 12px; margin-bottom: 2px;">
              🚕 ${carCode} · ${vehBrand}
            </div>
            <div style="color: #64748b; font-size: 10.5px;">Plate: <strong>${vehReg || "Assigned"}</strong></div>
            <div style="color: ${routeColor}; font-weight: 700; margin-top: 3px;">${route.route_name}</div>
            <div style="color: #0284c7; font-size: 10px; margin-top: 2px;">Driver: ${route.suggested_driver?.name || "Assigned Chauffeur"}</div>
          </div>
          `,
          { direction: "top", offset: [0, -12] }
        );

        carMarker.on("click", () => onSelectRoute(rIdx));
      }
    });

    // Fit map bounds ONLY when route selection changes or on initial load (never on polling/hover)
    const isNewRoute = selectedRouteIdx !== lastSelectedRouteIdxRef.current;
    if (isNewRoute || (!hasFittedRef.current && !userInteractedRef.current)) {
      lastSelectedRouteIdxRef.current = selectedRouteIdx;
      fitCorridorInCenter(isFullscreen);
    }
  }, [plan, selectedRouteIdx, hoveredStop, snappedRoutes, showClusterZones]);

  // Recenter helper
  const handleRecenter = () => {
    fitCorridorInCenter(isFullscreen);
  };

  const [isFlowCollapsed, setIsFlowCollapsed] = useState(true);

  const activeRoute = plan?.routes?.[selectedRouteIdx] || plan?.routes?.[0];
  const direction = activeRoute?.direction || plan?.direction || "login";

  return (
    <div
      ref={rootRef}
      className={`etms-route-map-wrapper ${isFullscreen ? "is-fullscreen" : ""}`}
      style={{
        position: isFullscreen ? "fixed" : "relative",
        top: isFullscreen ? 0 : undefined,
        left: isFullscreen ? 0 : undefined,
        right: isFullscreen ? 0 : undefined,
        bottom: isFullscreen ? 0 : undefined,
        width: isFullscreen ? "100vw" : "100%",
        maxWidth: "100%",
        height: isFullscreen ? "100vh" : undefined,
        zIndex: isFullscreen ? 2147483647 : 1,
        borderRadius: isFullscreen ? 0 : 12,
        overflow: "hidden",
        border: isFullscreen ? "none" : "1px solid var(--line)",
        background: "#0f172a",
        boxSizing: "border-box",
      }}
    >
      {/* 1. FLOATING DIRECTION FLOW HUD (Collapsible overlay to prevent blocking map) */}
      <div
        style={{
          position: "absolute",
          top: 8,
          left: 8,
          right: 8,
          maxWidth: "calc(100% - 16px)",
          boxSizing: "border-box",
          zIndex: 1000,
          background: "rgba(15, 23, 42, 0.94)",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
          color: "#ffffff",
          borderRadius: 8,
          padding: isFlowCollapsed ? "5px 10px" : "7px 10px",
          boxShadow: "0 6px 20px rgba(0,0,0,0.35)",
          display: "flex",
          flexDirection: "column",
          gap: 5,
          border: "1px solid rgba(255,255,255,0.15)",
          transition: "padding 0.15s ease",
        }}
      >
        {/* Row 1: Corridor Identity (Left) & Controls (Right) */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            width: "100%",
            gap: 6,
            flexWrap: "wrap",
            minWidth: 0,
          }}
        >
          {/* Left: Direction Badge, Corridor Name, Stops & Pax Counts */}
          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, overflow: "hidden" }}>
            {(() => {
              const dir = String(direction || "").toLowerCase();
              const isDrop = dir === "logout" || dir === "drop" || dir === "out";
              return (
                <span
                  style={{
                    background: isDrop ? "rgba(245, 158, 11, 0.2)" : "rgba(234, 88, 12, 0.22)",
                    color: isDrop ? "#fde68a" : "#fed7aa",
                    border: isDrop ? "1px solid rgba(245, 158, 11, 0.4)" : "1px solid rgba(234, 88, 12, 0.4)",
                    fontWeight: 750,
                    fontSize: 10,
                    padding: "2px 7px",
                    borderRadius: 4,
                    textTransform: "uppercase",
                    letterSpacing: "0.03em",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                >
                  {isDrop ? "Office ➔ Drop" : "Pickup ➔ Office"}
                </span>
              );
            })()}
            <span
              style={{
                fontSize: 12,
                fontWeight: 750,
                color: "#f8fafc",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
              title={activeRoute ? cleanCorridorName(activeRoute.route_name) : "Corridor Overview"}
            >
              {activeRoute ? cleanCorridorName(activeRoute.route_name) : "Corridor Overview"}
            </span>
            {activeRoute && (
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 650,
                  color: "#94a3b8",
                  background: "rgba(255,255,255,0.08)",
                  padding: "1px 5px",
                  borderRadius: 8,
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
              >
                {activeRoute.stops?.length || 0} Stops · {activeRoute.distance_km || 0} km
              </span>
            )}
          </div>

          {/* Right: Map Actions (Fit Route, Clusters, Fullscreen, Collapse/Close HUD) */}
          <div style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
            <button
              type="button"
              onClick={handleRecenter}
              style={{
                background: "rgba(255,255,255,0.12)",
                color: "#ffffff",
                border: "1px solid rgba(255,255,255,0.2)",
                borderRadius: 4,
                padding: "2.5px 7px",
                fontSize: 10.5,
                fontWeight: 650,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                whiteSpace: "nowrap",
              }}
              title="Fit map viewport to corridor stops in center"
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>
              <span>Fit</span>
            </button>

            <button
              type="button"
              onClick={() => setShowClusterZones((prev) => !prev)}
              style={{
                background: showClusterZones ? "rgba(234, 88, 12, 0.25)" : "rgba(255,255,255,0.08)",
                color: showClusterZones ? "#fdba74" : "#cbd5e1",
                border: showClusterZones ? "1px solid rgba(234, 88, 12, 0.5)" : "1px solid rgba(255,255,255,0.2)",
                borderRadius: 4,
                padding: "2.5px 7px",
                fontSize: 10.5,
                fontWeight: 650,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                whiteSpace: "nowrap",
              }}
              title="Toggle Regional Area Cluster Circles"
            >
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/></svg>
              <span>Clusters</span>
            </button>

            <button
              type="button"
              onClick={handleToggleFullscreen}
              style={{
                background: isFullscreen ? "#dc2626" : "var(--brand, #0284c7)",
                color: "#ffffff",
                border: isFullscreen ? "1px solid #ef4444" : "none",
                borderRadius: 4,
                padding: "3px 8px",
                fontSize: 10.5,
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                boxShadow: "0 1px 3px rgba(0,0,0,0.2)",
                whiteSpace: "nowrap",
              }}
              title={isFullscreen ? "Exit Fullscreen (Esc)" : "Expand Map to Fullscreen"}
            >
              {isFullscreen ? (
                <>
                  <span style={{ fontSize: 11, lineHeight: 1 }}>✕</span>
                  <span>Exit</span>
                </>
              ) : (
                <>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M15 3h6v6m-6 5v6h6M9 21H3v-6M3 9V3h6"/></svg>
                  <span>Fullscreen</span>
                </>
              )}
            </button>

            {/* Collapse/Expand Stops Overlay Toggle Button */}
            {activeRoute?.stops && activeRoute.stops.length > 0 && (
              <button
                type="button"
                onClick={() => setIsFlowCollapsed((prev) => !prev)}
                style={{
                  background: isFlowCollapsed ? "rgba(56, 189, 248, 0.2)" : "rgba(255,255,255,0.12)",
                  color: isFlowCollapsed ? "#38bdf8" : "#ffffff",
                  border: isFlowCollapsed ? "1px solid rgba(56, 189, 248, 0.5)" : "1px solid rgba(255,255,255,0.25)",
                  borderRadius: 4,
                  padding: "2.5px 7px",
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                  whiteSpace: "nowrap",
                }}
                title={isFlowCollapsed ? "Expand stops sequence flow" : "Collapse stops sequence flow to reveal full map"}
              >
                <span>{isFlowCollapsed ? "▾ Stops" : "▴ Close"}</span>
              </button>
            )}
          </div>
        </div>

        {/* Row 2: Clean Sequential Stop Stepper Trail (Collapsible) */}
        {!isFlowCollapsed && activeRoute?.stops && activeRoute.stops.length > 0 && (() => {
          const isLogout = String(activeRoute.direction || direction || "").toLowerCase() === "logout" || String(activeRoute.direction || direction || "").toLowerCase() === "drop";
          return (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                overflowX: "auto",
                paddingTop: 5,
                borderTop: "1px solid rgba(255,255,255,0.1)",
                scrollbarWidth: "none",
              }}
            >
              {isLogout && (
                <span
                  style={{
                    background: "rgba(245, 158, 11, 0.2)",
                    color: "#fcd34d",
                    border: "1px solid rgba(245, 158, 11, 0.4)",
                    padding: "2px 7px",
                    borderRadius: 4,
                    fontSize: 9.5,
                    fontWeight: 750,
                    whiteSpace: "nowrap",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 3,
                  }}
                >
                  🏢 Campus Hub (Origin)
                </span>
              )}
              {activeRoute.stops.map((s, idx) => {
                if (s.kind === "site_drop" || s.kind === "site_pickup") return null;
                const isFemale = s.gender === "F" || s.is_female;
                const isStopHov = hoveredStop?.employee_id === s.employee_id;
                return (
                  <React.Fragment key={idx}>
                    {(idx > 0 || isLogout) && (
                      <span style={{ color: "rgba(255,255,255,0.3)", fontSize: 8.5 }}>➔</span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (s.lat && s.lng) {
                          mapInstanceRef.current?.flyTo([Number(s.lat), Number(s.lng)], 16, { duration: 0.8 });
                        }
                      }}
                      onMouseEnter={() => onHoverStop(s)}
                      onMouseLeave={() => onHoverStop(null)}
                      style={{
                        background: isStopHov ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.08)",
                        border: isStopHov ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.15)",
                        color: "#ffffff",
                        padding: "2px 7px",
                        borderRadius: 4,
                        fontSize: 10,
                        fontWeight: 650,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        whiteSpace: "nowrap",
                        transition: "all 0.15s ease",
                      }}
                      title={`Focus ${s.name} on map`}
                    >
                      <span>#{idx + 1} {s.name?.split(" ")[0]}</span>
                      {isFemale && <span style={{ color: "#c084fc", fontSize: 9, fontWeight: 700 }}>F</span>}
                      <span style={{ color: "#38bdf8", fontFamily: "'IBM Plex Mono', monospace", fontSize: 9 }}>({fmtEtaShort(s.eta)})</span>
                    </button>
                  </React.Fragment>
                );
              })}
              {!isLogout && (
                <>
                  <span style={{ color: "rgba(255,255,255,0.3)", fontSize: 8.5 }}>➔</span>
                  <span
                    style={{
                      background: "rgba(34, 197, 94, 0.2)",
                      color: "#86efac",
                      border: "1px solid rgba(34, 197, 94, 0.4)",
                      padding: "2px 7px",
                      borderRadius: 4,
                      fontSize: 9.5,
                      fontWeight: 750,
                      whiteSpace: "nowrap",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 3,
                    }}
                  >
                    🏢 Campus Hub (Office)
                  </span>
                </>
              )}
            </div>
          );
        })()}
      </div>

      {/* 2. LEAFLET REAL STREET MAP CONTAINER (Compact 390px to avoid whole page vertical scrolling) */}
      <div
        ref={mapContainerRef}
        style={{
          width: "100%",
          height: isFullscreen ? "100vh" : 390,
          background: "#e2e8f0",
        }}
      />

      {/* 3. MINIMAL BOTTOM LEGEND (NO DUPLICATE BUTTONS) */}
      <div
        style={{
          position: "absolute",
          bottom: 10,
          left: 10,
          zIndex: 1000,
          background: "rgba(255, 255, 255, 0.94)",
          backdropFilter: "blur(8px)",
          WebkitBackdropFilter: "blur(8px)",
          borderRadius: 6,
          padding: "4px 10px",
          display: "flex",
          alignItems: "center",
          gap: 10,
          fontSize: 10.5,
          color: "var(--text-2)",
          border: "1px solid var(--line)",
          boxShadow: "0 2px 8px rgba(0,0,0,0.08)",
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#22c55e", display: "inline-block" }}></span>
          Campus Hub
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#ea580c", display: "inline-block" }}></span>
          Numbered Stops (1➔2➔3)
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          <svg width="10" height="10" viewBox="0 0 24 24"><path d="M12 2L4 20l8-4 8 4L12 2z" fill="#ea580c"/></svg>
          Travel Direction
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#a855f7", display: "inline-block" }}></span>
          Escort Protected
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2" />
            <circle cx="7" cy="17" r="2" />
            <path d="M9 17h6" />
            <circle cx="17" cy="17" r="2" />
          </svg>
          Assigned Cab Flow
        </span>
      </div>
    </div>
  );
}
