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
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    options: {
      attribution: '&copy; Esri &copy; OpenStreetMap contributors',
      maxNativeZoom: 16,
      maxZoom: 19,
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
const createStopIcon = (seq, isFirst, isLast, isFemale, isCampus = false, isOutlier = false) => {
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

  const bg = isOutlier ? "#dc2626" : isFemale ? "#7c3aed" : isFirst ? "#059669" : isLast ? "#ea580c" : "#0f172a";
  const border = isOutlier ? "#fecaca" : isFemale ? "#ddd6fe" : "#ffffff";
  const shadow = isOutlier ? "0 0 0 4px rgba(220, 38, 38, 0.45), 0 4px 12px rgba(0,0,0,0.4)" : "0 3px 10px rgba(0,0,0,0.35)";

  return L.divIcon({
    className: "zf-master-stop-pin",
    html: `
      <div style="
        width: 28px; height: 28px; border-radius: 50%;
        background: ${bg}; border: 2.5px solid ${border};
        display: flex; align-items: center; justify-content: center;
        color: #ffffff; font-weight: 800; font-size: 11.5px;
        box-shadow: ${shadow};
        cursor: grab;
      ">
        ${seq}
      </div>
    `,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
};

// Pencil Custom Waypoint Marker Icon
const createWaypointIcon = (idx, total = 0) => {
  const isA = idx === 1;
  const isLast = idx === total && total >= 2;
  const label = isA ? "A" : isLast ? "B" : idx;
  const bg = isA ? "#059669" : isLast ? "#ea580c" : "#3b82f6";

  return L.divIcon({
    className: "zf-master-waypoint-pin",
    html: `
      <div style="
        width: 26px; height: 26px; border-radius: 6px;
        transform: rotate(45deg);
        background: ${bg}; border: 2.5px solid #ffffff;
        display: flex; align-items: center; justify-content: center;
        box-shadow: 0 3px 10px rgba(0,0,0,0.45);
        cursor: grab;
      ">
        <span style="transform: rotate(-45deg); color: #fff; font-size: 11px; font-weight: 900;">${label}</span>
      </div>
    `,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
};

// Calculate distance in meters between two lat/lng coordinates (Haversine formula)
const geoDistMeters = (p1, p2) => {
  if (!p1 || !p2) return 0;
  const R = 6371000;
  const dLat = ((p2[0] - p1[0]) * Math.PI) / 180;
  const dLng = ((p2[1] - p1[1]) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((p1[0] * Math.PI) / 180) *
      Math.cos((p2[0] * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

// Smart Insertion / Re-sequencing: Inserts point into existing waypoints at optimal position
// to eliminate criss-cross zigzags and maintain progressive flow
const insertWaypointOptimally = (existingWaypoints, newPoint) => {
  if (!existingWaypoints || existingWaypoints.length < 2) {
    return [...(existingWaypoints || []), newPoint];
  }

  const n = existingWaypoints.length;
  let bestIdx = n; // default append at end
  let minAddedDist = Infinity;

  // 1. Check if adding at start (before 0) is optimal
  const distStart = geoDistMeters(newPoint, existingWaypoints[0]);
  if (distStart < minAddedDist) {
    minAddedDist = distStart;
    bestIdx = 0;
  }

  // 2. Check if appending at end (after n-1) is optimal
  const distEnd = geoDistMeters(existingWaypoints[n - 1], newPoint);
  if (distEnd < minAddedDist) {
    minAddedDist = distEnd;
    bestIdx = n;
  }

  // 3. Check every intermediate edge (i to i+1) using Cheapest Insertion:
  // Added Detour = Dist(i -> new) + Dist(new -> i+1) - Dist(i -> i+1)
  for (let i = 0; i < n - 1; i++) {
    const currentSegment = geoDistMeters(existingWaypoints[i], existingWaypoints[i + 1]);
    const detour =
      geoDistMeters(existingWaypoints[i], newPoint) +
      geoDistMeters(newPoint, existingWaypoints[i + 1]) -
      currentSegment;

    if (detour < minAddedDist) {
      minAddedDist = detour;
      bestIdx = i + 1;
    }
  }

  const result = [...existingWaypoints];
  result.splice(bestIdx, 0, newPoint);
  return result;
};

// 2-Opt TSP Post-Pass: Uncrosses any intersecting segments in waypoints
const uncrossWaypoints2Opt = (points) => {
  if (!points || points.length <= 3) return points;
  let pts = [...points];
  let improved = true;
  let iterations = 0;

  const totalDist = (arr) => {
    let d = 0;
    for (let i = 0; i < arr.length - 1; i++) {
      d += geoDistMeters(arr[i], arr[i + 1]);
    }
    return d;
  };

  while (improved && iterations < 20) {
    improved = false;
    iterations++;
    for (let i = 0; i < pts.length - 2; i++) {
      for (let k = i + 1; k < pts.length - 1; k++) {
        // Evaluate segment swap: reverse between i+1 and k
        const d1 = geoDistMeters(pts[i], pts[i + 1]) + geoDistMeters(pts[k], pts[k + 1]);
        const d2 = geoDistMeters(pts[i], pts[k]) + geoDistMeters(pts[i + 1], pts[k + 1]);
        if (d2 < d1 - 10) { // 10 meter improvement threshold
          const reversedSub = pts.slice(i + 1, k + 1).reverse();
          pts = [...pts.slice(0, i + 1), ...reversedSub, ...pts.slice(k + 1)];
          improved = true;
          break;
        }
      }
      if (improved) break;
    }
  }
  return pts;
};

export default function EtmsRouteMakingMap({
  corridor,
  hubCoord = null,
  campusName = "Corporate Campus Hub",
  onStopDragEnd,
  selectedStopId,
  onSelectStop,
  aiSuggestion = null,
  onApplyAiSuggestion,
  onAddCustomWaypoints,
  onResetRouteGeometry,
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
  const waypointLayerGroupRef = useRef(null);
  const currentSnappedPolylineRef = useRef([]);

  const [activeLayer, setActiveLayer] = useState("street");
  const [avoidanceMode, setAvoidanceMode] = useState(false);
  const [drawRouteMode, setDrawRouteMode] = useState(false);
  const [avoidanceZones, setAvoidanceZones] = useState([]);
  const [customWaypoints, setCustomWaypoints] = useState([]);
  const [dismissedAiPill, setDismissedAiPill] = useState(false);
  const [showUnrouted, setShowUnrouted] = useState(false);

  const drawRouteModeRef = useRef(drawRouteMode);
  const avoidanceModeRef = useRef(avoidanceMode);

  useEffect(() => {
    drawRouteModeRef.current = drawRouteMode;
  }, [drawRouteMode]);

  useEffect(() => {
    avoidanceModeRef.current = avoidanceMode;
  }, [avoidanceMode]);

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
      waypointLayerGroupRef.current = L.layerGroup().addTo(map);

      mapInstanceRef.current = map;
      window.__etmsRouteMap = map;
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

  // Handle Map Clicks: Draw Route Mode vs Avoidance Zone Mode
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const onMapClick = (e) => {
      if (avoidanceModeRef.current) {
        const newZone = {
          id: Date.now(),
          lat: e.latlng.lat,
          lng: e.latlng.lng,
          radius: 1200, // 1.2 km exclusion circle
        };
        setAvoidanceZones((prev) => [...prev, newZone]);
        setAvoidanceMode(false);
      } else if (drawRouteModeRef.current) {
        // Smart Waypoint Insertion: Reshuffle and insert at geographically shortest detour (no criss-cross)
        const wp = [Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))];
        setCustomWaypoints((prev) => {
          const inserted = insertWaypointOptimally(prev, wp);
          return uncrossWaypoints2Opt(inserted);
        });
      }
    };

    map.on("click", onMapClick);
    return () => {
      map.off("click", onMapClick);
    };
  }, []);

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
      interactive: false,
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
      interactive: false,
    }).addTo(layerGroup);
    animatedPolylineRef.current = animLine;

    // Fit Bounds
    try {
      const bounds = L.latLngBounds(coords);
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    } catch (_) {}
  }, []);

  // Render Custom Waypoints (Pencil Tool) and dynamically snap road between them
  useEffect(() => {
    const layer = waypointLayerGroupRef.current;
    const map = mapInstanceRef.current;
    if (!layer || !map) return;
    layer.clearLayers();

    if (customWaypoints.length === 0) {
      currentSnappedPolylineRef.current = [];
      return;
    }

    // Plot Waypoint Pins
    customWaypoints.forEach((wp, idx) => {
      const isA = idx === 0;
      const isB = idx === 1 && customWaypoints.length === 2;
      const title = isA ? "Point A (Start / Pickup)" : isB ? "Point B (Destination)" : `Waypoint #${idx + 1}`;
      const marker = L.marker(wp, {
        icon: createWaypointIcon(idx + 1, customWaypoints.length),
        draggable: true,
        zIndexOffset: 2000 + idx * 10,
      })
        .bindTooltip(`<strong>${title}</strong><br/>Drag pin to bend road`, { direction: "top" })
        .addTo(layer);

      marker.on("dragend", (e) => {
        const newPos = e.target.getLatLng();
        setCustomWaypoints((prev) => {
          const next = [...prev];
          next[idx] = [Number(newPos.lat.toFixed(6)), Number(newPos.lng.toFixed(6))];
          return uncrossWaypoints2Opt(next);
        });
      });
    });

    // When 2 or more points are placed, immediately draw the connecting road line
    if (customWaypoints.length >= 2) {
      currentSnappedPolylineRef.current = customWaypoints;
      const tempLine = L.polyline(customWaypoints, {
        color: "#f59e0b",
        weight: 5,
        opacity: 0.9,
        dashArray: "10, 8",
        lineCap: "round",
        lineJoin: "round",
        interactive: false,
      }).addTo(layer);

      fetchOsrmRoadSnapped(customWaypoints).then((snapped) => {
        if (snapped && snapped.length > 5 && layer) {
          layer.removeLayer(tempLine);
          currentSnappedPolylineRef.current = snapped;
          L.polyline(snapped, {
            color: "#ea580c",
            weight: 6,
            opacity: 0.95,
            lineCap: "round",
            lineJoin: "round",
            interactive: false,
          }).addTo(layer);

          const svgRenderer = map._zfSvgRenderer || (map._zfSvgRenderer = L.svg().addTo(map));
          L.polyline(snapped, {
            renderer: svgRenderer,
            color: "#ffffff",
            weight: 3,
            opacity: 0.95,
            dashArray: "8, 16",
            className: "zf-tv-flow-line",
            interactive: false,
          }).addTo(layer);
        }
      });
    }
  }, [customWaypoints]);

  // Center map on hubCoord when campus changes and no active corridor is loaded
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !hubCoord || !Array.isArray(hubCoord)) return;
    const [lat, lng] = hubCoord;
    if (lat && lng && !corridor) {
      map.setView([lat, lng], 13, { animate: true });
    }
  }, [hubCoord?.[0], hubCoord?.[1], corridor?.id]);

  // Render Corridor Route & Interactive Draggable Markers with Real OSRM Road Snapping
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = routeLayerGroupRef.current;
    if (!map || !layerGroup) return;

    layerGroup.clearLayers();

    // 1. ALWAYS Plot Campus Hub (even when 0 corridors exist!)
    const hasValidHub = Boolean((corridor?.site?.lat && corridor?.site?.lng) || (Array.isArray(hubCoord) && hubCoord[0] && hubCoord[1]));
    const hubLat = Number(corridor?.site?.lat || (Array.isArray(hubCoord) ? hubCoord[0] : null) || 22.5);
    const hubLng = Number(corridor?.site?.lng || (Array.isArray(hubCoord) ? hubCoord[1] : null) || 72.9);
    if (!hasValidHub && map) {
      map.setView([22.5, 72.9], 6);
    }
    if (!Number.isNaN(hubLat) && !Number.isNaN(hubLng)) {
      const hubMarker = L.marker([hubLat, hubLng], {
        icon: createStopIcon(0, false, false, false, true),
        zIndexOffset: 1000,
      }).addTo(layerGroup);

      hubMarker.bindTooltip(
        `<strong>${corridor?.site?.name || campusName || "Corporate Campus Hub"}</strong><br/><span style="color:#64748b;font-size:10px;">HQ Departure & Arrival Point</span>`,
        { direction: "top", offset: [0, -20] }
      );

      hubMarker.on("click", (e) => {
        if (drawRouteModeRef.current) {
          L.DomEvent.stopPropagation(e);
          setCustomWaypoints((prev) => [...prev, [hubLat, hubLng]]);
          return;
        }
      });
    }

    if (!corridor) return;

    const stops = [...(corridor.stops || [])].sort(
      (a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0)
    );
    const isDrop = (corridor.direction || "logout").toLowerCase() === "logout";

    // 2. Plot Stops & Make Them Draggable for Location Fine-Tuning
    // Prevent overlapping markers when multiple stops share identical coordinates by applying a micro radial offset
    const coordCounts = {};
    stops.forEach((s) => {
      const lat = Number(s.lat);
      const lng = Number(s.lng);
      if (!lat || !lng || Number.isNaN(lat) || Number.isNaN(lng)) return;
      const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
      coordCounts[key] = (coordCounts[key] || 0) + 1;
    });

    const coordIndices = {};
    const validStopCoords = [];

    stops.forEach((s, idx) => {
      const rawLat = Number(s.lat);
      const rawLng = Number(s.lng);
      if (!rawLat || !rawLng || Number.isNaN(rawLat) || Number.isNaN(rawLng)) return;

      const key = `${rawLat.toFixed(5)},${rawLng.toFixed(5)}`;
      const totalDupes = coordCounts[key] || 1;
      const dupeIndex = coordIndices[key] || 0;
      coordIndices[key] = dupeIndex + 1;

      // If multiple stops share exact same coords, fan them out by ~45m radially so every stop number is clearly visible!
      let lat = rawLat;
      let lng = rawLng;
      if (totalDupes > 1) {
        const angle = (2 * Math.PI * dupeIndex) / totalDupes;
        const radiusDeg = 0.00045; // ~45 meters offset
        lat = rawLat + radiusDeg * Math.cos(angle);
        lng = rawLng + (radiusDeg * Math.sin(angle)) / Math.cos((rawLat * Math.PI) / 180);
      }

      validStopCoords.push([lat, lng]);
      const isSelected = selectedStopId === s.id;
      const isFemale = s.is_female || s.gender === "F";
      const isOutlier = s.is_outlier;

      const marker = L.marker([lat, lng], {
        icon: createStopIcon(s.seq || idx + 1, idx === 0, idx === stops.length - 1, isFemale, false, isOutlier),
        draggable: true,
        zIndexOffset: isSelected ? 500 : isOutlier ? 400 : 100,
      }).addTo(layerGroup);

      marker.bindTooltip(
        `<div style="font-size:11px;font-weight:700;color:#0f172a;">Stop #${s.stop_order || s.seq || idx + 1}: ${s.employee_name || s.etms_employee?.name || s.passenger_name || s.name || "Stop"}</div>
         <div style="font-size:10px;color:#64748b;">${s.address || s.etms_employee?.pickup_point || s.point_addr || "Location"} · ${s.eta || "-"}</div>
         ${isOutlier ? `<div style="font-size:10px;font-weight:800;color:#dc2626;margin-top:2px;">OUTLIER: Located ${s.outlier_km || 50}km from Hub!</div>` : ""}
         <div style="font-size:9.5px;color:#ea580c;margin-top:2px;">Drag pin to update location</div>`,
        { direction: "top", offset: [0, -14] }
      );

      marker.on("click", (e) => {
        if (drawRouteModeRef.current) {
          L.DomEvent.stopPropagation(e);
          setCustomWaypoints((prev) => [...prev, [lat, lng]]);
          return;
        }
        if (onSelectStop) onSelectStop(s.id);
      });

      marker.on("dragend", (e) => {
        const newPos = e.target.getLatLng();
        if (onStopDragEnd) {
          onStopDragEnd(s, newPos.lat, newPos.lng);
        }
      });
    });

    // 3. Render Snapped Road Polyline with Real Highway / Street Curves (only if not drawing custom route)
    if (customWaypoints.length === 0) {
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
        drawRoadPolyline(map, layerGroup, existingCoords);
      } else if (waypoints.length >= 2) {
        drawRoadPolyline(map, layerGroup, waypoints);

        fetchOsrmRoadSnapped(waypoints).then((snapped) => {
          if (snapped && snapped.length > 5) {
            drawRoadPolyline(map, layerGroup, snapped);
          }
        });
      }
    }
  }, [corridor, hubCoord, selectedStopId, customWaypoints.length, drawRoadPolyline]);

  // Reset View Handler
  const handleResetView = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (corridor && (corridor.stops || []).length > 0) {
      const stops = (corridor.stops || []).filter((s) => s.lat && s.lng);
      const hubLat = Number(corridor?.site?.lat || hubCoord[0]);
      const hubLng = Number(corridor?.site?.lng || hubCoord[1]);
      const pts = [[hubLat, hubLng], ...stops.map((s) => [Number(s.lat), Number(s.lng)])];
      try {
        map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 15 });
      } catch (_) {}
    } else {
      const hubLat = Number(corridor?.site?.lat || (Array.isArray(hubCoord) ? hubCoord[0] : 23.185768));
      const hubLng = Number(corridor?.site?.lng || (Array.isArray(hubCoord) ? hubCoord[1] : 72.618352));
      map.setView([hubLat, hubLng], 13, { animate: true });
    }
  };

  // Auto-Load Current Corridor Stops into Pencil Waypoints for Quick Rubber-Band Route Snapping
  const handleLoadStopsToPencil = () => {
    if (!corridor) return;
    const stops = [...(corridor.stops || [])].sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
    const valid = stops.filter((s) => s.lat && s.lng).map((s) => [Number(Number(s.lat).toFixed(6)), Number(Number(s.lng).toFixed(6))]);
    const hubLat = Number(corridor?.site?.lat || (Array.isArray(hubCoord) ? hubCoord[0] : 23.185768));
    const hubLng = Number(corridor?.site?.lng || (Array.isArray(hubCoord) ? hubCoord[1] : 72.618352));
    const isDrop = (corridor.direction || "logout").toLowerCase() === "logout";
    const hubPt = [Number(hubLat.toFixed(6)), Number(hubLng.toFixed(6))];
    const pts = isDrop ? [hubPt, ...valid] : [...valid, hubPt];
    if (pts.length >= 2) {
      setCustomWaypoints(pts);
    }
  };

  // Finish Pencil Drawing
  const handleFinishCustomDrawing = () => {
    if (onAddCustomWaypoints && customWaypoints.length >= 2) {
      onAddCustomWaypoints(customWaypoints, currentSnappedPolylineRef.current);
    }
    setDrawRouteMode(false);
    setCustomWaypoints([]);
  };

  const showAiActionPill = aiSuggestion && !aiSuggestion.isOptimal && !dismissedAiPill && aiSuggestion.savedKm > 0;

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        background: "#0f172a",
        cursor: drawRouteMode ? "crosshair" : "default",
      }}
    >
      {/* Map DOM Canvas */}
      <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />

      {/* BOTTOM-LEFT LAYER TOOLBAR: Street | Dark Radar | Satellite (Stacked neatly above legend) */}
      <div
        style={{
          position: "absolute",
          bottom: 38,
          left: 12,
          zIndex: 999,
          display: "flex",
          background: "rgba(15, 23, 42, 0.92)",
          backdropFilter: "blur(8px)",
          border: "1px solid rgba(255, 255, 255, 0.15)",
          borderRadius: 6,
          padding: 2,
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

      {/* TOP-CENTER FLOATING PILL: Compact Drawing HUD */}
      {drawRouteMode && (
        <div
          style={{
            position: "absolute",
            top: 12,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1001,
            background: "rgba(15, 23, 42, 0.94)",
            backdropFilter: "blur(12px)",
            border: "1px solid rgba(249, 115, 22, 0.6)",
            borderRadius: 20,
            padding: "4px 12px",
            color: "#ffffff",
            display: "flex",
            alignItems: "center",
            gap: 8,
            boxShadow: "0 6px 20px rgba(0,0,0,0.5)",
            boxSizing: "border-box",
            height: 36,
          }}
        >
          <span style={{ fontSize: 13 }}></span>
          <span style={{ fontSize: 11, fontWeight: 800, color: "#f97316", whiteSpace: "nowrap" }}>
            {customWaypoints.length === 0
              ? "Click Map to Start (Point A)"
              : customWaypoints.length === 1
              ? "Click Next Point (Point B)"
              : `Drafting: ${customWaypoints.length} pts`}
          </span>

          <span style={{ color: "#475569" }}>|</span>

          {customWaypoints.length < 2 && corridor?.stops?.length > 0 && (
            <button
              type="button"
              onClick={handleLoadStopsToPencil}
              title="Auto-load all current stops into draggable pins"
              style={{
                border: "1px solid #f97316",
                background: "rgba(249, 115, 22, 0.15)",
                color: "#fdba74",
                fontSize: 10,
                fontWeight: 700,
                padding: "2px 8px",
                borderRadius: 4,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              Load Stops
            </button>
          )}

          {customWaypoints.length > 0 && (
            <button
              type="button"
              onClick={() => setCustomWaypoints((prev) => prev.slice(0, -1))}
              title="Undo last point"
              style={{
                border: "1px solid rgba(255, 255, 255, 0.2)",
                background: "#334155",
                color: "#ffffff",
                fontSize: 10,
                fontWeight: 700,
                padding: "2px 8px",
                borderRadius: 4,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              ↩ Undo
            </button>
          )}

          {customWaypoints.length > 0 && (
            <button
              type="button"
              onClick={() => setCustomWaypoints([])}
              title="Clear all points"
              style={{
                border: "1px solid rgba(255, 255, 255, 0.2)",
                background: "#475569",
                color: "#ffffff",
                fontSize: 10,
                fontWeight: 700,
                padding: "2px 8px",
                borderRadius: 4,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              Clear
            </button>
          )}

          <button
            type="button"
            onClick={handleFinishCustomDrawing}
            disabled={customWaypoints.length < 2}
            title={customWaypoints.length < 2 ? "Click at least 2 points (A and B)" : "Apply drawn road route"}
            style={{
              border: "none",
              background: customWaypoints.length >= 2 ? "#16a34a" : "#475569",
              color: "#ffffff",
              fontSize: 10.5,
              fontWeight: 800,
              padding: "3px 10px",
              borderRadius: 5,
              cursor: customWaypoints.length >= 2 ? "pointer" : "not-allowed",
              opacity: customWaypoints.length >= 2 ? 1 : 0.6,
              display: "flex",
              alignItems: "center",
              gap: 3,
              whiteSpace: "nowrap",
              boxShadow: customWaypoints.length >= 2 ? "0 2px 8px rgba(22, 163, 74, 0.4)" : "none",
            }}
          >
            <span>✓</span>
            <span>Apply Route</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setDrawRouteMode(false);
              setCustomWaypoints([]);
            }}
            title="Cancel drawing"
            style={{
              border: "none",
              background: "transparent",
              color: "#94a3b8",
              fontSize: 13,
              fontWeight: 700,
              cursor: "pointer",
              padding: "0 2px",
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* TOP-RIGHT TOOLBAR: Pencil Route Draw, Avoidance Zone, Reset, and Fullscreen Toggles */}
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

        {/* 1. PENCIL ROUTE DRAWING TOOL */}
        <button
          type="button"
          onClick={() => {
            setDrawRouteMode(!drawRouteMode);
            setAvoidanceMode(false);
          }}
          style={{
            border: drawRouteMode ? "1.5px solid #f97316" : "1px solid rgba(255, 255, 255, 0.2)",
            background: drawRouteMode ? "#ea580c" : "rgba(15, 23, 42, 0.88)",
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
          <span></span>
          <span>{drawRouteMode ? "Drawing Active..." : "Pencil: Draw Route"}</span>
        </button>

        {/* PENCIL: Apply Custom Route button — appears only when user has drawn ≥ 2 waypoints */}
        {drawRouteMode && customWaypoints.length >= 2 && (
          <button
            type="button"
            onClick={handleFinishCustomDrawing}
            style={{
              border: "1.5px solid #22c55e",
              background: "#16a34a",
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
              animation: "pulse 1.5s ease-in-out infinite",
            }}
            title={`Apply custom drawn route (${customWaypoints.length} waypoints) to corridor`}
          >
            <span>✓</span>
            <span>Apply Route ({customWaypoints.length} pts)</span>
          </button>
        )}

        {/* PENCIL: Discard / Cancel drawing */}
        {drawRouteMode && customWaypoints.length > 0 && (
          <button
            type="button"
            onClick={() => { setDrawRouteMode(false); setCustomWaypoints([]); }}
            style={{
              border: "1px solid rgba(239,68,68,0.5)",
              background: "rgba(239,68,68,0.15)",
              backdropFilter: "blur(8px)",
              color: "#f87171",
              fontSize: 10.5,
              fontWeight: 700,
              padding: "5px 10px",
              borderRadius: 6,
              cursor: "pointer",
            }}
          >
            ✕ Discard
          </button>
        )}

        {/* 2. AVOIDANCE / DANGER ZONE TOOL */}
        <button
          type="button"
          onClick={() => {
            setAvoidanceMode(!avoidanceMode);
            setDrawRouteMode(false);
          }}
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
          <span></span>
          <span>{avoidanceMode ? "Click Map to Mark" : "Avoidance Zone"}</span>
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
            Clear ({avoidanceZones.length})
          </button>
        )}

        {/* Reset Custom Road Curvature to Default Shortest Road (only when custom geometry exists!) */}
        {corridor?.planned_geometry && onResetRouteGeometry && (
          <button
            type="button"
            onClick={onResetRouteGeometry}
            title="Reset custom curved road line to standard direct road path"
            style={{
              border: "1px solid rgba(245, 158, 11, 0.4)",
              background: "rgba(245, 158, 11, 0.15)",
              backdropFilter: "blur(8px)",
              color: "#fbbf24",
              fontSize: 10.5,
              fontWeight: 700,
              padding: "5px 10px",
              borderRadius: 6,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <span>↺</span>
            <span>Default Road</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowUnrouted?.((p) => !p)}
          title="Toggle Unrouted Riders on Map"
          style={{
            border: "1px solid rgba(255, 255, 255, 0.2)",
            background: showUnrouted ? "#ea580c" : "rgba(15, 23, 42, 0.88)",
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
          <span>{showUnrouted ? "Hide Unrouted Riders" : "Show Unrouted Riders"}</span>
        </button>

        <button
          type="button"
          onClick={handleResetView}
          title="Recenter & fit map view"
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
          <span>Fit Map</span>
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
          <span style={{ fontSize: 13, flexShrink: 0 }}></span>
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
        <span style={{ color: "#94a3b8" }}>· Drag pin to update location</span>
      </div>
    </div>
  );
}
