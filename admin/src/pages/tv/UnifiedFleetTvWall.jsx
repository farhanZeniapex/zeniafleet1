import React, { useState, useEffect, useRef, useMemo } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import { api } from "../../api.js";
import { getSnappedRoadRoute, estimateDeadReckoningPosition } from "../etms/etmsRouting.js";
import { useEtmsWebSocket } from "../etms/useEtmsWebSocket.js";

// Map Tile Providers (100% Free & Zero Watermarks)
const OSM_TILES = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const SATELLITE_TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

function formatShortLocation(address = "", city = "") {
  const target = `${address || ""} ${city || ""}`.trim();
  if (!target) return "Gandhinagar / Ahmedabad";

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

  const parts = target.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length <= 2) return target;
  const clean = parts.filter(
    (p) => !/^(plot|flat|survey|block|shop|room|no\.?|opp\.?|near)?\s*\d+/i.test(p) &&
      !/\b\d{6}\b/.test(p) && !/^(gujarat|india)$/i.test(p)
  );
  if (clean.length >= 2) return clean.slice(-2).join(", ");
  if (clean.length === 1) return clean[0];
  return parts.slice(-2).join(", ");
}

function splitHubName(name = "") {
  if (!name || typeof name !== "string") return { comp: "Corporate Hub", camp: "" };
  if (name.includes(" - ")) {
    const [comp, camp] = name.split(" - ");
    return { comp: comp.trim(), camp: camp.trim() };
  }
  return { comp: name, camp: "" };
}

// Vibrant NOC Palette for Distinct ETMS Corridors
export const TV_ROUTE_PALETTE = [
  { stroke: "#38bdf8", glow: "#0284c7", fill: "rgba(56, 189, 248, 0.12)", text: "#38bdf8", name: "Sky Cyan" },     // Corridor 1: Sky Cyan
  { stroke: "#f97316", glow: "#ea580c", fill: "rgba(249, 115, 22, 0.12)", text: "#f97316", name: "Amber Orange" }, // Corridor 2: Amber Orange
  { stroke: "#10b981", glow: "#059669", fill: "rgba(16, 185, 129, 0.12)", text: "#10b981", name: "Emerald" },      // Corridor 3: Emerald Green
  { stroke: "#a855f7", glow: "#9333ea", fill: "rgba(168, 85, 247, 0.12)", text: "#a855f7", name: "Purple" },       // Corridor 4: Purple
  { stroke: "#ec4899", glow: "#db2777", fill: "rgba(236, 72, 153, 0.12)", text: "#ec4899", name: "Pink" },         // Corridor 5: Pink
  { stroke: "#eab308", glow: "#ca8a04", fill: "rgba(234, 179, 8, 0.12)", text: "#eab308", name: "Yellow" },        // Corridor 6: Gold Yellow
];

// ======================== Sleek Minimal SVG Icons (Zero Consumer Emojis) ========================
const IconRadar = ({ size = 18, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M19.07 4.93a10 10 0 0 0-14.14 0" />
    <path d="M16.24 7.76a6 6 0 0 0-8.48 0" />
    <path d="M13.41 10.59a2 2 0 0 0-2.82 0" />
    <line x1="2" y1="12" x2="22" y2="12" />
    <line x1="12" y1="2" x2="12" y2="22" />
  </svg>
);

const IconClock = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </svg>
);

const IconMaximize = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
  </svg>
);

const IconMinimize = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 14h6m0 0v6m0-6L3 21m17-7h-6m0 0v6m0-6l7 7M10 4v6m0 0H4m6 0L3 3m10 7h6m-6 0V4m0 6l7-7" />
  </svg>
);

const IconClose = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

const IconCrosshair = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <line x1="22" y1="12" x2="18" y2="12" />
    <line x1="6" y1="12" x2="2" y2="12" />
    <line x1="12" y1="6" x2="12" y2="2" />
    <line x1="12" y1="22" x2="12" y2="18" />
  </svg>
);

const IconSearch = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);

// Inline SVG strings for Leaflet Marker HTML
const carSvgStr = (color) =>
  `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9C2.1 11.2 2 11.6 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>`;

const sosSvgStr =
  `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;

const overspeedSvgStr =
  `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;

const parkSvgStr = (color) =>
  `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/></svg>`;

// Clean formatter for stop ETA timestamps
const formatEtaDisplay = (val) => {
  if (!val) return "";
  if (typeof val === "string") {
    if (val.includes("T") || val.includes("-") || val.includes(":")) {
      try {
        const d = new Date(val);
        if (!isNaN(d.getTime())) {
          return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: true });
        }
      } catch (_) {}
    }
    const cleanNum = parseInt(val.replace(/[^\d]/g, ""), 10);
    if (!isNaN(cleanNum) && cleanNum > 0 && cleanNum < 300) {
      return `~${cleanNum}m`;
    }
  }
  const n = parseInt(val, 10);
  if (!isNaN(n) && n > 0 && n < 300) {
    return `~${n}m`;
  }
  return String(val);
};

export default function UnifiedFleetTvWall() {
  const [etmsData, setEtmsData] = useState(null);
  const [rentalLive, setRentalLive] = useState(null);
  const [rentalOps, setRentalOps] = useState(null);
  const [etmsAlerts, setEtmsAlerts] = useState([]);
  const [openSos, setOpenSos] = useState([]);
  const [rentalAlerts, setRentalAlerts] = useState([]);
  const [corporateClients, setCorporateClients] = useState([]);
  const [clientFilter, setClientFilter] = useState("all");
  const [snappedRoutes, setSnappedRoutes] = useState({});
  const routeCacheRef = useRef({});
  const [activeFilter, setActiveFilter] = useState("all"); // "all" | "corporate" | "rental" | "alerts"
  const [autoCycle, setAutoCycle] = useState(false);
  const [cycleSecondsLeft, setCycleSecondsLeft] = useState(30);
  const [selectedVehicleId, setSelectedVehicleId] = useState(null);
  const [isDetailDrawerOpen, setIsDetailDrawerOpen] = useState(true);
  const [activeStopId, setActiveStopId] = useState(null);
  const [selectedVipRoute, setSelectedVipRoute] = useState(null);
  const [vipGeoNames, setVipGeoNames] = useState({});
  useEffect(() => {
    if (!selectedVipRoute?.stops?.length) return;
    selectedVipRoute.stops.forEach((s) => {
      if (!s.lat || !s.lng) return;
      const key = `${Number(s.lat).toFixed(4)},${Number(s.lng).toFixed(4)}`;
      if (vipGeoNames[key]) return;
      fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${s.lat}&lon=${s.lng}`)
        .then((r) => r.json())
        .then((d) => {
          const a = d?.address || {};
          const name = [a.suburb || a.neighbourhood || a.road, a.city || a.town || a.state_district].filter(Boolean).join(", ");
          if (name) setVipGeoNames((prev) => ({ ...prev, [key]: name }));
        })
        .catch(() => {});
    });
  }, [selectedVipRoute]);
  useEffect(() => {
    if (selectedVehicleId) {
      setSelectedVipRoute(null);
      if (window.__tvVipLayer && mapInstanceRef?.current) {
        try { mapInstanceRef.current.removeLayer(window.__tvVipLayer); } catch (_) {}
        window.__tvVipLayer = null;
      }
    }
  }, [selectedVehicleId]);
  const [searchQuery, setSearchQuery] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState(new Date());
  const [activeRightTab, setActiveRightTab] = useState("all"); // "all" | "corporate" | "rental" | "alerts"
  const [mapTheme, setMapTheme] = useState("street"); // "dark_noc" | "satellite" | "street"

  // Commute Direction & Cluster Circle Visibility Controls
  const [showCircles, setShowCircles] = useState(false);
  const [showAllRoutes, setShowAllRoutes] = useState(false);
  const [nocTheme, setNocTheme] = useState(() => {
    try { return localStorage.getItem("zenia_noc_theme") || "dark"; } catch { return "dark"; }
  });
  const isLightNoc = nocTheme === "light";
  const toggleNocTheme = () => {
    const next = isLightNoc ? "dark" : "light";
    setNocTheme(next);
    try { localStorage.setItem("zenia_noc_theme", next); } catch {}
    if (typeof setMapTheme === "function") {
      setMapTheme(next === "light" ? "street" : "dark_noc");
    }
  };
  const [dismissedAlarmIds, setDismissedAlarmIds] = useState(() => new Set());
  const [tickerDismissed, setTickerDismissed] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const lastBeepTsRef = useRef(0);
  const playNocAlertBeep = () => {
    if (!soundEnabled || typeof window === "undefined") return;
    if (Date.now() - lastBeepTsRef.current < 10000) return;
    lastBeepTsRef.current = Date.now();
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch (_) {}
  };
  const getAutoDirection = () => (new Date().getHours() < 14 ? "login" : "logout");
  const [directionFilter, setDirectionFilter] = useState("auto"); // "auto" | "login" | "logout"
  const effectiveDirection = directionFilter === "auto" ? getAutoDirection() : directionFilter;
  const prevPayloadHashRef = useRef("");

  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layerGroupRef = useRef(null);
  const stopClusterRef = useRef(null);
  const tileLayerRef = useRef(null);
  const hasFittedRef = useRef(false);
  const userInteractedRef = useRef(false);

  // Fullscreen state listener
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  // Master fetch function with anti-flicker deep memoization
  const fetchAllFleetData = async () => {
    try {
      const [etmsRes, rentalLiveRes, rentalOpsRes, etmsAlertsRes, sosRes, rentalAlertsRes, clientsRes, sitesRes] =
        await Promise.allSettled([
          api("/etms/tower/live"),
          api("/rental/gps/live"),
          api("/rental/ops-board"),
          api("/etms/tower/alerts?unacked=1"),
          api("/etms/sos?status=raised"),
          api("/rental/alerts?open=1"),
          api("/corporate/clients"),
          api("/etms/sites"),
        ]);

      // Anti-flicker: Compare signature to avoid re-rendering map when data has not moved
      const payloadSig = JSON.stringify({
        e: (etmsRes.value?.corridors || []).map((c) => ({
          id: c.id,
          lat: c.live_telemetry?.lat,
          lng: c.live_telemetry?.lng,
          speed: c.live_telemetry?.speed_kmh,
          stops: c.stops?.map((s) => s.status),
        })),
        r: (rentalLiveRes.value?.vehicles || []).map((v) => ({ id: v.vehicle_id, lat: v.lat, lng: v.lng })),
        sos: sosRes.value?.sos?.length || 0,
      });

      if (prevPayloadHashRef.current === payloadSig && prevPayloadHashRef.current !== "") {
        setLastSyncTime(new Date());
        return;
      }
      prevPayloadHashRef.current = payloadSig;

      if (etmsRes.status === "fulfilled") setEtmsData(etmsRes.value);
      if (rentalLiveRes.status === "fulfilled") setRentalLive(rentalLiveRes.value);
      if (rentalOpsRes.status === "fulfilled") setRentalOps(rentalOpsRes.value);
      if (etmsAlertsRes.status === "fulfilled") setEtmsAlerts(etmsAlertsRes.value?.alerts || []);
      if (sosRes.status === "fulfilled") setOpenSos(sosRes.value?.sos || []);
      if (rentalAlertsRes.status === "fulfilled") setRentalAlerts(rentalAlertsRes.value?.alerts || []);
      if (clientsRes.status === "fulfilled") setCorporateClients(clientsRes.value?.clients || []);
      if (sitesRes.status === "fulfilled" && sitesRes.value?.sites?.length) {
        setEtmsData((prev) => ({ ...(prev || {}), sites: sitesRes.value.sites }));
      }

      setLastSyncTime(new Date());
    } catch (_) {}
  };

  const { wsConnected } = useEtmsWebSocket({
    enabled: true,
    onTelemetry: (msg) => {
      setEtmsData((prev) => {
        if (!prev?.corridors?.length) return prev;
        let updated = false;
        const nextCorridors = prev.corridors.map((c) => {
          if (Number(c.trip_id) !== Number(msg.trip_id)) return c;
          updated = true;
          return {
            ...c,
            status: msg.speed_kmh > 0 ? "in_transit" : "halted",
            live_telemetry: {
              ...(c.live_telemetry || {}),
              lat: msg.lat,
              lng: msg.lng,
              speed_kmh: msg.speed_kmh,
              heading: msg.heading,
              is_halted: msg.speed_kmh === 0,
              last_ping: msg.recorded_at,
            },
          };
        });
        return updated ? { ...prev, corridors: nextCorridors } : prev;
      });
      setLastSyncTime(new Date());
    },
    onEvent: () => {
      fetchAllFleetData();
    },
  });

  // Fallback polling: 60s when WebSocket is connected, 15s when disconnected
  useEffect(() => {
    fetchAllFleetData();
    const interval = setInterval(fetchAllFleetData, wsConnected ? 60000 : 15000);
    return () => clearInterval(interval);
  }, [wsConnected]);

  // Auto-cycle (30s) timer
  useEffect(() => {
    if (!autoCycle) return;
    const t = setInterval(() => {
      setCycleSecondsLeft((prev) => {
        if (prev <= 1) {
          setActiveFilter((cur) => {
            if (cur === "all") return "corporate";
            if (cur === "corporate") return "rental";
            if (cur === "rental") return "alerts";
            return "all";
          });
          return 30;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [autoCycle]);

  // Sync right tab when filter changes
  useEffect(() => {
    setActiveRightTab(activeFilter);
  }, [activeFilter]);

  // All Corporate Company Sites
  const allCompanySites = useMemo(() => {
    const fromApi = etmsData?.sites || [];
    if (fromApi.length > 0) return fromApi;
    const defaultSite = etmsData?.default_hub || etmsData?.corridors?.[0]?.etms_site || null;
    return defaultSite ? [defaultSite] : [];
  }, [etmsData]);

  // Parse Corporate Fleet (filter by selected client if any)
  const corporateCorridors = etmsData?.corridors || [];
  const filteredCorporateCorridors = useMemo(() => {
    if (clientFilter === "all") return corporateCorridors;
    return corporateCorridors.filter((c) => String(c.customer_id) === String(clientFilter));
  }, [corporateCorridors, clientFilter]);

  const corporateVehicles = useMemo(() => {
    return filteredCorporateCorridors.map((c, idx) => {
      const live = c.live_telemetry || {};
      const veh = c.vehicle || {};
      const speed = live.speed_kmh != null ? Math.round(Number(live.speed_kmh)) : 0;
      const isOverspeed = speed > 80;
      const isSos = openSos.some((s) => s.trip_id === c.trip_id);
      const palette = TV_ROUTE_PALETTE[idx % TV_ROUTE_PALETTE.length];
      const rawDir = (c.direction && c.direction !== "all") ? c.direction.toLowerCase() : "logout";
      const tripDir = effectiveDirection;
      const shouldReverse = tripDir !== rawDir;
      const resolvedSite = c.etms_site || c.site || allCompanySites.find((s) => Number(s.id) === Number(c.site_id)) || etmsData?.default_hub || allCompanySites[0] || null;
      const hubLatRef = Number(resolvedSite?.lat || c.hub_lat || 23.185768);
      const hubLngRef = Number(resolvedSite?.lng || c.hub_lng || 72.618352);
      const hubDistSq = (st) => {
        if (!st?.lat || !st?.lng) return null;
        const dLat = Number(st.lat) - hubLatRef;
        const dLng = Number(st.lng) - hubLngRef;
        return dLat * dLat + dLng * dLng;
      };
      const sortedRawStops = [...(c.stops || [])].sort((a, b) => {
        const da = hubDistSq(a);
        const db = hubDistSq(b);
        if (da !== null && db !== null && Math.abs(da - db) > 1e-10) {
          return tripDir === "login" ? db - da : da - db; // IN: farthest first, OUT: nearest first
        }
        return (Number(a.seq) || 0) - (Number(b.seq) || 0);
      });
      const orientedStops = sortedRawStops.map((s, sIdx) => ({
        ...s,
        seq: sIdx + 1,
      }));
      const minSnappedPts = Math.max(12, (c.stops?.length || 0) * 3);
      const orientedSnapped = Array.isArray(c.snapped_polyline) && c.snapped_polyline.length >= minSnappedPts
        ? (shouldReverse ? [...c.snapped_polyline].reverse() : c.snapped_polyline)
        : null;

      return {
        id: `corp-${c.trip_id}`,
        stream: "corporate",
        trip_id: c.trip_id,
        trip_code: c.trip_code,
        direction: tripDir,
        was_reversed: shouldReverse,
        shift_logout_time: c.etms_shift?.logout_time || c.logout_time || "19:00",
        shift_login_time: c.etms_shift?.login_time || c.login_time || "10:00",
        distance_km: c.distance_km || c.ghost_km_shield?.planned_km || 21.5,
        duration_mins: Number(c.duration_mins || c.est_duration_mins || c.estimated_duration_mins) || Math.round((Number(c.distance_km || 20) / 40) * 60 + (orientedStops.length * 1.6)),
        name: c.name || `Trip #${c.trip_id} Corridor`,
        reg_no: veh.registration_number || "ETMS Cab",
        model: veh.model || "Fleet Cab",
        driver_name: c.driver?.name || "Pending Allocation",
        driver_phone: (!c.driver?.name || c.driver?.name === "Pending Allocation") ? "" : (c.driver?.phone || ""),
        is_unallocated: !c.driver?.name || c.driver?.name === "Pending Allocation" || !veh.registration_number || String(veh.registration_number).includes("Seater"),
        passengers_count: orientedStops.length || 4,
        seats_total: veh.seats_total || 6,
        stops: orientedStops,
        polyline: shouldReverse ? [...(c.polyline || [])].reverse() : (c.polyline || []),
        snapped_polyline: orientedSnapped,
        site_id: c.site_id,
        site: c.etms_site || c.site || allCompanySites.find((s) => Number(s.id) === Number(c.site_id)) || etmsData?.default_hub || allCompanySites[0] || null,
        hub_lat: c.hub_lat,
        hub_lng: c.hub_lng,
        lat: Number(live.lat || 23.0338),
        lng: Number(live.lng || 72.5126),
        speed_kmh: speed,
        is_halted: !!live.is_halted || speed === 0,
        halt_duration_s: live.halt_duration_s || 0,
        is_overspeed: isOverspeed,
        is_sos: isSos,
        status: isSos ? "sos" : isOverspeed ? "overspeed" : (!c.driver?.name || c.driver?.name === "Pending Allocation") ? "planned" : live.is_halted ? "halted" : "in_transit",
        status_label: isSos ? "SOS" : isOverspeed ? "OVERSPEED" : (!c.driver?.name || c.driver?.name === "Pending Allocation") ? "PENDING ALLOCATION" : live.is_halted ? "HALTED" : "IN TRANSIT",
        badge_color: isSos ? "#ef4444" : isOverspeed ? "#f59e0b" : palette.stroke,
        palette,
        raw_corridor: c,
      };
    });
  }, [filteredCorporateCorridors, openSos, effectiveDirection, allCompanySites, etmsData]);

  useEffect(() => {
    const hasDrift = corporateVehicles.some((v) => v.raw_corridor?.eta_drift_alert);
    if (openSos.length > 0 || hasDrift) {
      playNocAlertBeep();
    }
  }, [openSos.length, corporateVehicles, soundEnabled]);

  // Pre-fetch snapped road geometries for active corridors
  useEffect(() => {
    let isMounted = true;
    const loadRoutes = async () => {
      const siteObj = etmsData?.default_hub || etmsData?.corridors?.[0]?.etms_site || null;
      const hubLat = Number(siteObj?.lat) || 23.1864;
      const hubLng = Number(siteObj?.lng) || 72.6178;
      let hasNew = false;

      const pendingTrips = [];

      for (const c of corporateVehicles) {
        if (!c.trip_id) continue;
        const cacheKey = `${c.trip_id}-${c.direction}`;
        if (routeCacheRef.current[cacheKey] && routeCacheRef.current[cacheKey].length > 2) {
          continue;
        }

        // Prefer backend pre-computed OSRM geometry only when it has real road density (not raw stop chords)
        const minSnappedPts = Math.max(12, (c.stops?.length || 0) * 3);
        const preSnapped =
          (Array.isArray(c.snapped_polyline) && c.snapped_polyline.length >= minSnappedPts ? c.snapped_polyline : null) ||
          (Array.isArray(c.polyline) && c.polyline.length >= minSnappedPts ? c.polyline : null);
        if (preSnapped) {
          routeCacheRef.current[cacheKey] = preSnapped;
          hasNew = true;
          continue;
        }

        const sortedStops = [...(c.stops || [])].sort(
          (a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0)
        );
        const stopCoords = sortedStops
          .filter((s) => s.lat && s.lng)
          .map((s) => [Number(s.lat), Number(s.lng)]);

        const cSite = c.site || allCompanySites.find((s) => s.id === c.site_id) || etmsData?.default_hub || allCompanySites[0] || null;
        const cHubLat = Number(cSite?.lat) || hubLat;
        const cHubLng = Number(cSite?.lng) || hubLng;

        if (stopCoords.length > 0) {
          const waypoints = (c.direction || "logout") === "logout"
            ? [[cHubLat, cHubLng], ...stopCoords]
            : [...stopCoords, [cHubLat, cHubLng]];
          pendingTrips.push({ trip_id: c.trip_id, cacheKey, waypoints });
        }
      }

      if (isMounted && hasNew) {
        setSnappedRoutes({ ...routeCacheRef.current });
      }

      // Fetch OSRM road-snapped routes in small batches and update map progressively
      const BATCH_SIZE = 4;
      for (let i = 0; i < pendingTrips.length; i += BATCH_SIZE) {
        if (!isMounted) break;
        const batch = pendingTrips.slice(i, i + BATCH_SIZE);
        let batchUpdated = false;
        await Promise.all(
          batch.map(async (item) => {
            const snapped = await getSnappedRoadRoute(item.waypoints);
            if (snapped && snapped.length > 2) {
              routeCacheRef.current[item.cacheKey] = snapped;
              const _keys = Object.keys(routeCacheRef.current);
              if (_keys.length > 150) {
                for (let k = 0; k < _keys.length - 150; k++) delete routeCacheRef.current[_keys[k]];
              }
              batchUpdated = true;
            }
          })
        );
        if (isMounted && batchUpdated) {
          setSnappedRoutes({ ...routeCacheRef.current });
        }
      }
    };

    loadRoutes();
    return () => {
      isMounted = false;
    };
  }, [corporateVehicles, allCompanySites, etmsData, effectiveDirection]);

  // Parse Rental Fleet
  const rentalVehiclesRaw = rentalLive?.vehicles || [];
  const rentalVehicles = useMemo(() => {
    return rentalVehiclesRaw.map((v) => {
      const speed = v.speed_kmph != null ? Math.round(Number(v.speed_kmph)) : 0;
      const isOverspeed = speed > 80;
      const isOnRent = !!v.booking_id || v.rental_status === "on_rent";
      const isAvailable = !isOnRent && v.online;

      return {
        id: `rental-${v.vehicle_id}`,
        stream: "rental",
        vehicle_id: v.vehicle_id,
        reg_no: v.registration_number || `Car #${v.vehicle_id}`,
        model: v.brand_model || "Rental Car",
        booking_no: v.booking_no || (v.booking_id ? `BK-${v.booking_id}` : null),
        booking_id: v.booking_id,
        lat: Number(v.lat || 23.0225),
        lng: Number(v.lng || 72.5714),
        speed_kmh: speed,
        is_halted: speed === 0,
        online: !!v.online,
        rental_status: v.rental_status || "available",
        is_on_rent: isOnRent,
        is_idle: isAvailable,
        is_overspeed: isOverspeed,
        status: isOverspeed ? "overspeed" : isOnRent ? "on_rent" : "idle",
        status_label: isOverspeed ? "OVERSPEED" : isOnRent ? "ON-RENT" : "STANDBY",
        badge_color: isOverspeed ? "#ef4444" : isOnRent ? "#f97316" : "#10b981",
        home_location: v.home_location || "Central Yard",
      };
    });
  }, [rentalVehiclesRaw]);

  // All Tracked Vehicles Unified List
  const allVehicles = useMemo(() => {
    return [...corporateVehicles, ...rentalVehicles];
  }, [corporateVehicles, rentalVehicles]);

  // Selected Active Vehicle / Corridor for Smart Cockpit
  const selectedVehicle = useMemo(() => {
    if (!selectedVehicleId) return null;
    return allVehicles.find((v) => v.id === selectedVehicleId) || null;
  }, [allVehicles, selectedVehicleId]);

  // Active Filtered Vehicles
  const filteredVehicles = useMemo(() => {
    let list = allVehicles;
    if (activeFilter === "corporate") {
      list = corporateVehicles;
    } else if (activeFilter === "rental") {
      list = rentalVehicles;
    } else if (activeFilter === "alerts") {
      list = allVehicles.filter(
        (v) => v.is_overspeed || v.is_sos || (v.is_halted && v.halt_duration_s > 300)
      );
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (v) =>
          v.reg_no.toLowerCase().includes(q) ||
          v.model?.toLowerCase().includes(q) ||
          v.driver_name?.toLowerCase().includes(q) ||
          v.booking_no?.toLowerCase().includes(q)
      );
    }
    return list;
  }, [allVehicles, corporateVehicles, rentalVehicles, activeFilter, searchQuery]);

  // Critical Alerts List (includes SOS, ETA Drift >12m, Overspeed, Halt, ETMS & Rental Alerts)
  const criticalAlertsList = useMemo(() => {
    const list = [];
    openSos.forEach((s) => {
      list.push({
        id: `sos-${s.id}`,
        rawId: s.id,
        kind: "sos",
        title: "SOS Panic Alert",
        desc: s.note || `Emergency signal triggered onboard`,
        time: s.created_at,
        severity: "critical",
      });
    });
    allVehicles.forEach((v) => {
      if (v.stream === "corporate" && v.raw_corridor?.eta_drift_alert) {
        list.push({
          id: `drift-${v.id}`,
          kind: "eta_drift",
          title: `ETA Drift: ${v.reg_no} (+${v.raw_corridor.eta_drift_mins}m)`,
          desc: `${v.driver_name} · Running >12m behind shift schedule`,
          time: new Date().toISOString(),
          severity: "critical",
          vehicle: v,
        });
      }
      if (v.is_overspeed) {
        list.push({
          id: `speed-${v.id}`,
          kind: "overspeed",
          title: `Overspeed: ${v.reg_no} (${v.speed_kmh} km/h)`,
          desc: `Vehicle exceeded 80 km/h limit (${v.stream === "corporate" ? v.driver_name : "Self-Drive"})`,
          time: new Date().toISOString(),
          severity: "high",
          vehicle: v,
        });
      }
      if (v.stream === "corporate" && v.is_halted && v.halt_duration_s > 300) {
        list.push({
          id: `halt-${v.id}`,
          kind: "halt",
          title: `Stationary: ${v.reg_no} (${Math.round(v.halt_duration_s / 60)}m)`,
          desc: `Mid-route stop without boarding event`,
          time: new Date().toISOString(),
          severity: "medium",
          vehicle: v,
        });
      }
    });
    etmsAlerts.slice(0, 8).forEach((a) => {
      list.push({
        id: `etms-${a.id}`,
        rawId: a.id,
        kind: "etms",
        title: a.title || a.kind || "Transport Alert",
        desc: a.message || a.detail || "Operational telemetry deviation",
        time: a.created_at || a.at,
        severity: a.severity === "critical" ? "critical" : "medium",
      });
    });
    rentalAlerts.slice(0, 5).forEach((a) => {
      list.push({
        id: `rent-${a.id}`,
        rawId: a.id,
        kind: "rental",
        title: `Rental: ${a.kind}`,
        desc: a.detail || "Rental vehicle telemetry notification",
        time: a.created_at,
        severity: "medium",
      });
    });
    return list.filter((a) => !dismissedAlarmIds.has(a.id));
  }, [openSos, allVehicles, etmsAlerts, rentalAlerts, dismissedAlarmIds]);

  const handleDismissAlarm = async (alarm) => {
    setDismissedAlarmIds((prev) => {
      const next = new Set(prev);
      next.add(alarm.id);
      return next;
    });
    if (alarm.kind === "etms" && alarm.rawId) {
      api(`/etms/tower/alerts/${alarm.rawId}/ack`, { method: "POST" }).catch(() => {});
    } else if (alarm.kind === "sos" && alarm.rawId) {
      api(`/etms/sos/${alarm.rawId}/ack`, { method: "POST" }).catch(() => {});
    }
  };

  const handleDismissAllAlarms = () => {
    setDismissedAlarmIds((prev) => {
      const next = new Set(prev);
      criticalAlertsList.forEach((a) => next.add(a.id));
      return next;
    });
    api("/etms/tower/alerts/ack-all", { method: "POST" }).catch(() => {});
  };

  // Executive KPI Counters
  const kpiSource = typeof filteredVehicles !== "undefined" ? filteredVehicles : allVehicles;
  const kpiCorpSource = kpiSource.filter((v) => v.category === "corporate" || v.stream === "corporate" || v.isEtms || ((v.passengers_count || v.stops?.length || 0) > 0 && !v.isVip));
  const kpiTotalTracked = kpiSource.length;
  const kpiCorporateTrips = kpiCorpSource.length;
  const kpiCorporateStaff = kpiCorpSource.reduce((acc, v) => acc + (v.passengers_count || v.seats_filled || v.stops?.length || 0), 0);
  const kpiOnRent = rentalVehicles.filter((v) => v.is_on_rent).length;
  const kpiIdleYard = rentalVehicles.filter((v) => v.is_idle).length;
  const kpiCriticalAlerts = criticalAlertsList.length;

  // Initialize Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [23.14, 72.58],
      zoom: 12,
      minZoom: 9,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
      renderer: L.canvas({ padding: 0.5 }),
    });

    const layerGroup = L.layerGroup().addTo(map);
    const stopCluster = L.markerClusterGroup({
      chunkedLoading: true,
      disableClusteringAtZoom: 15,
      maxClusterRadius: 45,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
    }).addTo(map);
    mapInstanceRef.current = map;
    layerGroupRef.current = layerGroup;
    stopClusterRef.current = stopCluster;

    // Detect user manual pan & zoom so background polls never snap map back
    map.on("click", () => {
      setSelectedVehicleId(null);
      setSelectedVipRoute(null);
      setActiveStopId(null);
      setIsDetailDrawerOpen(false);
    });

    map.on("dragstart zoomstart", () => {
      userInteractedRef.current = true;
    });

    setTimeout(() => {
      try {
        map.invalidateSize();
      } catch (_) {}
    }, 200);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      layerGroupRef.current = null;
      stopClusterRef.current = null;
      tileLayerRef.current = null;
    };
  }, []);

  // Synchronize Tile Layer based on mapTheme
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      try {
        map.removeLayer(tileLayerRef.current);
      } catch (_) {}
      tileLayerRef.current = null;
    }

    let url = OSM_TILES;
    let subdomains = ["a", "b", "c"];
    let className = "zf-noc-osm-tiles";
    let maxZoom = 19;

    if (mapTheme === "satellite") {
      url = SATELLITE_TILES;
      subdomains = [];
      className = "zf-tv-satellite-tiles";
      maxZoom = 19;
    } else if (mapTheme === "street") {
      url = OSM_TILES;
      subdomains = ["a", "b", "c"];
      className = "zf-tv-street-tiles";
      maxZoom = 19;
    }

    const tl = L.tileLayer(url, {
      maxZoom,
      subdomains,
      className,
    }).addTo(map);

    tileLayerRef.current = tl;
  }, [mapTheme]);

  // Render Map Markers, Corridors & Bounds
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = layerGroupRef.current;
    if (!map || !layerGroup) return;

    layerGroup.clearLayers();
    if (stopClusterRef.current) stopClusterRef.current.clearLayers();
    const bounds = [];

    // 1. Dynamic Office Campus Hub Markers (Plot ALL corporate company campuses!)
    const displayedSites = clientFilter === "all"
      ? (allCompanySites.length > 0 ? allCompanySites : (etmsData?.default_hub ? [etmsData.default_hub] : []))
      : allCompanySites.filter((s) => String(s.customer_id) === String(clientFilter));

    displayedSites.forEach((siteObj) => {
      const hubLat = Number(siteObj.lat);
      const hubLng = Number(siteObj.lng);
      if (!hubLat || !hubLng) return;
      bounds.push([hubLat, hubLng]);

      const isFocused = clientFilter !== "all" && String(siteObj.customer_id) === String(clientFilter);
      const hubRadius = Number(siteObj.geofence_radius_m) || 200;
      const hubName = siteObj.name || "Corporate Campus";
      const shortHubLabel = hubName.includes(" - ")
        ? `${hubName.split(" - ")[0].split(" ")[0]} · ${hubName.split(" - ")[1].replace(/corporate|campus/gi, "").trim().split(" ")[0] || "Campus"}`
        : hubName.replace(/corporate|enterprise|campus/gi, "").trim();
      const hubAddr = siteObj.city || siteObj.address || "Corporate Campus";
      const campusColor = isFocused ? "#38bdf8" : "#22c55e";

      const hubIcon = L.divIcon({
        className: "zf-tv-hub-marker",
        html: `
          <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
            <div style="
              width: 34px; height: 34px; border-radius: 50%;
              background: #090d16; border: 2px solid ${campusColor};
              box-shadow: 0 0 16px ${campusColor}99;
              display: flex; align-items: center; justify-content: center;
              transition: all 0.2s ease;
            ">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${campusColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01M16 6h.01M8 10h.01M16 10h.01M8 14h.01M16 14h.01"/></svg>
            </div>
            <div style="
              background: rgba(9, 13, 22, 0.95); color: #ffffff; font-size: 9.5px; font-weight: 700;
              padding: 2px 8px; border-radius: 12px; border: 1.5px solid ${campusColor}; margin-top: 3px;
              white-space: nowrap; box-shadow: 0 4px 10px rgba(0,0,0,0.6); letter-spacing: 0.02em;
              display: inline-flex; align-items: center; gap: 4px;
            ">
              <span style="width: 5px; height: 5px; border-radius: 50%; background: ${campusColor}; flex-shrink: 0;"></span>
              <span>${shortHubLabel}</span>
            </div>
          </div>
        `,
        iconSize: [140, 54],
        iconAnchor: [70, 18],
      });

      const { comp, camp } = splitHubName(hubName);
      const shortLoc = formatShortLocation(siteObj.address, siteObj.city);
      const hubMarker = L.marker([hubLat, hubLng], { icon: hubIcon, zIndexOffset: 2500 })
        .bindTooltip(
          `
          <div style="font-family: system-ui, -apple-system, sans-serif; line-height: 1.35; min-width: 170px; max-width: 220px; padding: 2px;">
            <div style="font-weight: 800; font-size: 12px; color: #ffffff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
              ${comp}
            </div>
            ${camp ? `
            <div style="font-weight: 600; font-size: 11px; color: #94a3b8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 2px;">
              ${camp}
            </div>` : ''}
            <div style="font-size: 11px; color: #38bdf8; display: flex; align-items: center; gap: 4px; margin: 4px 0 5px; font-weight: 650; white-space: nowrap;">
              <span>${shortLoc}</span>
            </div>
            <div style="display: inline-flex; align-items: center; gap: 4px; font-size: 10px; font-weight: 700; color: ${campusColor}; background: ${campusColor}20; padding: 2px 7px; border-radius: 4px; border: 1px solid ${campusColor}40;">
              <span>🛡️</span> Geofence: ${hubRadius}m Gate
            </div>
          </div>
          `,
          {
            direction: "top",
            offset: [0, -18],
            className: "zf-tv-compact-hub-tooltip",
          }
        )
        .addTo(layerGroup);

      hubMarker.on("click", () => {
        if (siteObj.customer_id) {
          setClientFilter(String(siteObj.customer_id));
        }
      });

      // Geofence circle around Campus Hub
      if (showCircles) {
        L.circle([hubLat, hubLng], {
          radius: hubRadius,
          color: campusColor,
          fillColor: campusColor,
          fillOpacity: 0.08,
          weight: 1.5,
          dashArray: "4, 4",
        }).addTo(layerGroup);
      }
    });

    // 2. Render Corporate Corridors & Stops with Dynamic Colors & Flow Animation
    if (activeFilter === "all" || activeFilter === "corporate") {
      corporateVehicles.forEach((c, cIdx) => {
        const sortedStops = [...(c.stops || [])].sort(
          (a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0)
        );
        const stopCoords = sortedStops
          .filter((s) => s.lat && s.lng)
          .map((s) => [Number(s.lat), Number(s.lng)]);
        const cSite = c.site || allCompanySites.find((s) => s.id === c.site_id) || etmsData?.default_hub || allCompanySites[0] || null;
        const cHubLat = Number(cSite?.lat) || 23.185768;
        const cHubLng = Number(cSite?.lng) || 72.618352;
        const isLogout = (c.direction || "logout") === "logout";
        const fallbackCoords = stopCoords.length > 0
          ? (isLogout ? [[cHubLat, cHubLng], ...stopCoords] : [...stopCoords, [cHubLat, cHubLng]])
          : [];
        const minSnappedPts = Math.max(12, (c.stops?.length || 0) * 3);
        const precomputed =
          (Array.isArray(c.snapped_polyline) && c.snapped_polyline.length >= minSnappedPts ? c.snapped_polyline : null) ||
          (Array.isArray(c.polyline) && c.polyline.length >= minSnappedPts ? c.polyline : null);
        const snappedForTrip =
          snappedRoutes[`${c.trip_id}-${c.direction}`] ||
          routeCacheRef.current[`${c.trip_id}-${c.direction}`] ||
          precomputed;
        const routeCoords =
          snappedForTrip ||
          (fallbackCoords.length > 1 ? fallbackCoords : []);

        if (routeCoords.length < 2) return;

        const palette = c.palette || TV_ROUTE_PALETTE[cIdx % TV_ROUTE_PALETTE.length];
        const isSelected = selectedVehicleId === c.id;
        if (!showAllRoutes && !isSelected) return;
        const hasSelection = !!selectedVehicleId;
        const isDimmed = hasSelection && !isSelected;

        const mainColor = isDimmed ? "#334155" : c.eta_drift_alert ? "#ef4444" : palette.stroke;
        const glowColor = c.eta_drift_alert ? "#dc2626" : palette.glow;

        // A. Subtle Underlay on Selection
        if (isSelected) {
          L.polyline(routeCoords, {
            color: glowColor,
            weight: 8,
            opacity: 0.18,
            lineCap: "round",
            lineJoin: "round",
            interactive: false,
          }).addTo(layerGroup);
        }

        // B. Base Polyline (Clean road line)
        const baseLine = L.polyline(routeCoords, {
          color: mainColor,
          weight: isSelected ? 4 : isDimmed ? 1.5 : 2.8,
          opacity: isSelected ? 0.9 : isDimmed ? 0.2 : 0.68,
          lineCap: "round",
          lineJoin: "round",
          interactive: true,
        }).addTo(layerGroup);

        baseLine.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          handleFocusVehicle(c);
        });

        // C. Flowing Water Animation Line (only on road-snapped geometry so unsnapped chords aren't dashed)
        if (!isDimmed && snappedForTrip) {
          const svgRenderer = map._zfSvgRenderer || (map._zfSvgRenderer = L.svg({ padding: 0.5 }).addTo(map));
          const isInLeg = String(c.direction || "").toLowerCase() === "login";
          const flowLine = L.polyline(routeCoords, {
            renderer: svgRenderer,
            color: isInLeg ? "#a7f3d0" : "#ffffff",
            weight: isSelected ? 1.8 : 1.2,
            opacity: isSelected ? 0.68 : 0.45,
            dashArray: isInLeg ? "5, 11" : "7, 11",
            className: "zf-tv-flow-line",
            interactive: true,
          }).addTo(layerGroup);

          flowLine.on("click", (e) => {
            L.DomEvent.stopPropagation(e);
            handleFocusVehicle(c);
          });
        }

        // D. Directional Flow Chevrons (Water flow direction indicator)
        if (!isDimmed && routeCoords.length >= 2) {
          const totalPts = routeCoords.length;
          const arrowCount = Math.min(4, Math.max(2, Math.floor(totalPts / 3)));
          const step = Math.max(1, Math.floor(totalPts / (arrowCount + 1)));

          for (let aIdx = 1; aIdx <= arrowCount; aIdx++) {
            const pIdx = aIdx * step;
            const p1 = routeCoords[pIdx - 1];
            const p2 = routeCoords[pIdx];
            if (!p1 || !p2) continue;
            const midLat = (p1[0] + p2[0]) / 2;
            const midLng = (p1[1] + p2[1]) / 2;
            const dLat = p2[0] - p1[0];
            const dLng = p2[1] - p1[1];
            const deg = (Math.atan2(dLat, dLng) * 180) / Math.PI;
            const cssAngle = -deg;

            const arrowIcon = L.divIcon({
              className: "zf-tv-flow-arrow",
              html: `
                <div style="
                  transform: rotate(${cssAngle.toFixed(1)}deg);
                  color: ${isSelected ? "#ffffff" : palette.stroke};
                  font-size: ${isSelected ? "10px" : "8.5px"};
                  line-height: 1;
                  display: flex;
                  align-items: center;
                  justify-content: center;
                  text-shadow: 0 1px 2px rgba(0,0,0,0.6);
                  opacity: ${isSelected ? 0.85 : 0.65};
                  pointer-events: none;
                ">
                  ➤
                </div>
              `,
              iconSize: [16, 16],
              iconAnchor: [8, 8],
            });

            L.marker([midLat, midLng], {
              icon: arrowIcon,
              interactive: false,
              zIndexOffset: isSelected ? 1300 : 700,
            }).addTo(layerGroup);
          }
        }

        // E. Road-Shaped Corridor Ribbon (Replaces giant overlapping circles!)
        if ((isSelected || showCircles) && !isDimmed && routeCoords.length >= 2) {
          L.polyline(routeCoords, {
            color: mainColor,
            weight: isSelected ? 16 : 10,
            opacity: isSelected ? 0.06 : 0.03,
            lineCap: "round",
            lineJoin: "round",
            interactive: false,
          }).addTo(layerGroup);
        }

        // F. Stop Pins + 300m Micro Geofence Rings (with zIndexOffset: 1600 so NEVER occluded)
        c.stops.forEach((s) => {
          if (!s.lat || !s.lng) return;
          const sLat = Number(s.lat);
          const sLng = Number(s.lng);
          bounds.push([sLat, sLng]);

          if (showCircles && isSelected && s.status !== "boarded" && s.status !== "dropped") {
            L.circle([sLat, sLng], {
              radius: 300,
              color: mainColor,
              fillColor: mainColor,
              fillOpacity: 0.08,
              weight: 1.2,
              dashArray: "3, 5",
              interactive: false,
            }).addTo(layerGroup);
          }

          const isBoarded = s.status === "boarded";
          const isNoShow = s.status === "no_show";
          const isMid = s.boarding_status === "dropped" || String(s.status).includes("drop");
          const stopColor = isNoShow ? "#ef4444" : isMid ? "#f59e0b" : isBoarded ? "#10b981" : palette.stroke;

          const stopIcon = L.divIcon({
            className: "zf-tv-stop-marker",
            html: `
              <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
                <div style="
                  width: ${isSelected ? "20px" : "18px"};
                  height: ${isSelected ? "20px" : "18px"};
                  border-radius: 50%;
                  background: #090d16;
                  border: 1.5px solid ${stopColor};
                  color: #ffffff;
                  font-weight: 600;
                  font-size: ${isSelected ? "10px" : "9px"};
                  display: flex;
                  align-items: center;
                  justify-content: center;
                  box-shadow: 0 1px 4px rgba(0,0,0,0.45);
                  transition: all 0.2s ease;
                ">
                  ${isBoarded ? "✓" : isNoShow ? "✕" : isMid ? "•" : s.seq}
                </div>
                ${isSelected ? `
                  <div style="
                    background: rgba(9, 13, 22, 0.9);
                    color: #e2e8f0;
                    font-size: 8px;
                    font-weight: 500;
                    padding: 1px 4px;
                    border-radius: 3px;
                    border: 1px solid ${stopColor};
                    margin-top: 2px;
                    white-space: nowrap;
                    box-shadow: 0 2px 6px rgba(0,0,0,0.6);
                  ">
                    #${s.seq} ${s.passenger_name ? s.passenger_name.split(' ')[0] : ''}
                  </div>
                ` : ''}
              </div>
            `,
            iconSize: isSelected ? [80, 42] : [22, 22],
            iconAnchor: isSelected ? [40, 12] : [11, 11],
          });

          const stopMarker = L.marker([sLat, sLng], {
            icon: stopIcon,
            zIndexOffset: isSelected ? 1750 : 1600, // Always above vehicle markers!
          })
            .bindTooltip(`
              <div style="font-family:Inter,sans-serif; min-width:170px;">
                <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:4px; border-bottom:1px solid rgba(255,255,255,0.1); padding-bottom:3px;">
                  <strong style="color:${palette.stroke}; font-size:11px;">Stop #${s.seq} (${isLogout ? 'Drop' : 'Pickup'})</strong>
                  <span style="font-size:9px; background:${stopColor}20; color:${stopColor}; padding:1px 5px; border-radius:3px; font-weight:800; text-transform:uppercase;">
                    ${s.status || 'pending'}
                  </span>
                </div>
                <div style="font-size:11.5px; font-weight:800; color:#fff;">${s.passenger_name || 'Passenger'}</div>
                <div style="font-size:9.5px; color:#cbd5e1; margin-top:2px;">${s.name || s.society || ''}</div>
                <div style="display:flex; justify-content:space-between; align-items:center; margin-top:4px; font-size:9px;">
                  <span style="color:#64748b;">${s.emp_code || ''}</span>
                  ${s.otp ? `<span style="color:#f59e0b; font-weight:700;">OTP ${s.otp}</span>` : ''}
                </div>
              </div>
            `, { direction: "top" })
            .addTo(stopClusterRef.current || layerGroup);

          stopMarker.on("click", (e) => {
            L.DomEvent.stopPropagation(e);
            handleFocusVehicle(c);
          });
        });
      });
    }

    // 3. Render Vehicle Markers with radial de-collision
    const coordCounts = new Map();

    filteredVehicles.forEach((v) => {
      const coordKey = `${Number(v.lat).toFixed(4)},${Number(v.lng).toFixed(4)}`;
      const cIndex = coordCounts.get(coordKey) || 0;
      coordCounts.set(coordKey, cIndex + 1);

      let markerLat = Number(v.lat);
      let markerLng = Number(v.lng);

      const nearHub = allCompanySites.some(
        (s) => s.lat && s.lng && Math.abs(markerLat - Number(s.lat)) < 0.0009 && Math.abs(markerLng - Number(s.lng)) < 0.0009
      );
      const nearStop = (v.stops || []).some(
        (st) => st.lat && st.lng && Math.abs(markerLat - Number(st.lat)) < 0.0007 && Math.abs(markerLng - Number(st.lng)) < 0.0007
      );
      if ((nearHub || nearStop) && cIndex === 0) {
        markerLat += 0.00055;
        markerLng += 0.00075;
      }

      if (cIndex > 0) {
        const angle = (cIndex * 60 * Math.PI) / 180;
        const radius = 0.0016;
        markerLat += Math.sin(angle) * radius;
        markerLng += Math.cos(angle) * radius;
      }

      bounds.push([markerLat, markerLng]);

      const isCorp = v.stream === "corporate";
      const isOverspeed = v.is_overspeed;
      const isSos = v.is_sos;
      const isSelected = selectedVehicleId === v.id;

      let markerBg = v.badge_color;
      let markerIconSvg = isCorp ? carSvgStr(markerBg) : v.is_on_rent ? carSvgStr(markerBg) : parkSvgStr(markerBg);

      if (isSos) {
        markerBg = "#ef4444";
        markerIconSvg = sosSvgStr;
      } else if (isOverspeed) {
        markerBg = "#f59e0b";
        markerIconSvg = overspeedSvgStr;
      }

      const pulseRing =
        isSos || isOverspeed
          ? `box-shadow: 0 0 20px ${markerBg}, 0 0 8px #ffffff;`
          : isSelected
          ? `box-shadow: 0 0 16px #ffffff, 0 0 8px ${markerBg};`
          : `box-shadow: 0 0 10px ${markerBg}60;`;

      const dr = isCorp
        ? estimateDeadReckoningPosition(
            v.raw?.live_telemetry,
            snappedRoutes[`${v.trip_id}-${v.direction}`] || snappedRoutes[v.trip_id] || v.raw?.polyline
          )
        : null;
      const finalLat = dr?.isEstimated ? dr.lat : markerLat;
      const finalLng = dr?.isEstimated ? dr.lng : markerLng;

      const subLabel = isCorp
        ? `${dr?.isEstimated ? "~Est · " : ""}${v.passengers_count} Staff · ${v.speed_kmh} km/h`
        : v.is_on_rent
        ? `${v.booking_no || "Rental"} · ${v.speed_kmh} km/h`
        : `Standby · 0 km/h`;

      const isActiveMoving = isCorp ? (v.speed_kmh > 0 || v.is_sos || v.raw_corridor?.eta_drift_alert) : v.is_on_rent;
      const vIcon = L.divIcon({
        className: "zf-tv-vehicle-marker",
        html: `
          <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer; position:relative; ${dr?.isEstimated ? "opacity:0.68;" : ""}">
            ${isActiveMoving ? `<div class="zf-tv-radar-ring" style="border-color: ${v.is_sos ? "#ef4444" : markerBg};"></div>` : ""}
            <div style="
              position: relative; z-index: 2;
              width: ${isSelected ? "32px" : "26px"};
              height: ${isSelected ? "32px" : "26px"};
              border-radius: 50%;
              background: #090d16;
              border: 1.5px ${dr?.isEstimated ? "dashed" : "solid"} ${markerBg};
              ${pulseRing}
              display: flex; align-items: center; justify-content: center;
              transition: all 0.2s ease;
            ">
              ${markerIconSvg}
            </div>
            <div style="
              background: rgba(9, 13, 22, 0.9);
              color: #ffffff;
              font-size: 8.5px;
              font-weight: 600;
              padding: 1px 5px;
              border-radius: 3px;
              border: 1px solid ${markerBg};
              margin-top: 2px;
              white-space: nowrap;
              box-shadow: 0 2px 5px rgba(0,0,0,0.45);
              letter-spacing: 0.02em;
            ">
              ${v.reg_no}
            </div>
            <div style="
              color: ${markerBg};
              font-size: 7.5px;
              font-weight: 500;
              margin-top: 1px;
              white-space: nowrap;
              text-shadow: 0 1px 3px rgba(0,0,0,0.9);
            ">
              ${subLabel}
            </div>
          </div>
        `,
        iconSize: [120, 62],
        iconAnchor: [60, 16],
      });

      const marker = L.marker([finalLat, finalLng], {
        icon: vIcon,
        zIndexOffset: isSos ? 990 : isOverspeed ? 950 : isSelected ? 900 : 800,
      }).addTo(layerGroup);

      marker.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        handleFocusVehicle(v);
      });

      marker.bindTooltip(
        `
        <div style="font-family:Inter,sans-serif; min-width:170px;">
          <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid rgba(255,255,255,0.12); padding-bottom:3px; margin-bottom:5px;">
            <strong style="font-size:12px; color:#ffffff;">${v.reg_no}</strong>
            <span style="font-size:9px; background:${markerBg}; color:#fff; padding:1px 5px; border-radius:3px; font-weight:800; text-transform:uppercase;">
              ${v.stream === "corporate" ? "Corporate" : "Rental"}
            </span>
          </div>
          <div style="font-size:10.5px; color:#cbd5e1; line-height:1.4;">
            <div>Model: <strong>${v.model}</strong></div>
            <div>Speed: <strong style="color:${v.speed_kmh > 0 ? "#22c55e" : "#94a3b8"}">${v.speed_kmh} km/h</strong></div>
            ${
              isCorp
                ? `<div>Driver: <strong>${v.driver_name}</strong></div><div>Staff: <strong>${v.passengers_count} Onboard</strong></div>`
                : `<div>Booking: <strong>${v.booking_no || "Idle"}</strong></div><div>Yard: <strong>${v.home_location}</strong></div>`
            }
          </div>
        </div>
      `,
        { direction: "top", offset: [0, -10] }
      );
    });

    if (bounds.length > 0 && !hasFittedRef.current && !userInteractedRef.current) {
      try {
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 14 });
        hasFittedRef.current = true;
      } catch (_) {}
    }
  }, [filteredVehicles, corporateVehicles, activeFilter, clientFilter, allCompanySites, selectedVehicleId, snappedRoutes, showCircles, showAllRoutes, effectiveDirection]);

  // Manual corporate client switch handler (Zoom/Fly ONLY on explicit user click, never on 15s background poll)
  const handleClientFilterChange = (newClientId) => {
    setClientFilter(newClientId);
    userInteractedRef.current = false;
    const map = mapInstanceRef.current;
    if (!map) return;
    if (newClientId === "all") {
      const validPts = allCompanySites.filter((s) => s.lat && s.lng).map((s) => [Number(s.lat), Number(s.lng)]);
      if (validPts.length > 1) {
        map.fitBounds(validPts, { padding: [70, 70], maxZoom: 14 });
      } else if (validPts.length === 1) {
        map.flyTo(validPts[0], 13, { duration: 0.8 });
      }
    } else {
      const match = allCompanySites.find((s) => String(s.customer_id) === String(newClientId));
      if (match && match.lat && match.lng) {
        map.flyTo([Number(match.lat), Number(match.lng)], 14, { duration: 1.0 });
      }
    }
  };

  const handleFocusVehicle = (v) => {
    setSelectedVehicleId(v.id);
    setIsDetailDrawerOpen(true);
    setActiveStopId(null);
    const map = mapInstanceRef.current;
    if (!map) return;

    if (v.stream === "corporate" && (v.stops?.length > 0 || v.polyline?.length > 0)) {
      const stopPts = (v.stops || []).filter((s) => s.lat && s.lng).map((s) => [Number(s.lat), Number(s.lng)]);
      const cSite = v.site || allCompanySites.find((s) => s.id === v.site_id) || etmsData?.default_hub || allCompanySites[0] || null;
      if (cSite && cSite.lat && cSite.lng) {
        stopPts.push([Number(cSite.lat), Number(cSite.lng)]);
      }
      if (stopPts.length > 1) {
        map.fitBounds(stopPts, { padding: [90, 90], maxZoom: 14 });
        return;
      }
    }

    if (v.lat && v.lng) {
      map.flyTo([Number(v.lat), Number(v.lng)], 15, { animate: true });
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "#070b12",
        color: "#e2e8f0",
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        display: "flex",
        flexDirection: "column",
        zIndex: 99999,
        overflow: "hidden",
      }}
    >
      <style>{`
        .zf-noc-osm-tiles .leaflet-tile {
          filter: invert(100%) hue-rotate(180deg) brightness(85%) contrast(125%) saturate(35%) !important;
        }
        .zf-tv-satellite-tiles .leaflet-tile {
          filter: brightness(88%) contrast(115%) !important;
        }
        .zf-tv-street-tiles .leaflet-tile {
          filter: none !important;
        }
        .leaflet-container {
          background: #050811 !important;
        }
        .leaflet-tooltip {
          background: rgba(9, 13, 22, 0.96) !important;
          border: 1px solid rgba(56, 189, 248, 0.35) !important;
          color: #f8fafc !important;
          border-radius: 8px !important;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.65) !important;
          padding: 8px 10px !important;
        }
        .leaflet-tooltip-top::before { border-top-color: rgba(9, 13, 22, 0.96) !important; }
        .leaflet-tooltip-bottom::before { border-bottom-color: rgba(9, 13, 22, 0.96) !important; }
        .leaflet-tooltip-left::before { border-left-color: rgba(9, 13, 22, 0.96) !important; }
        .leaflet-tooltip-right::before { border-right-color: rgba(9, 13, 22, 0.96) !important; }
        @keyframes zfTvFlowForward {
          0% {
            stroke-dashoffset: 0;
          }
          100% {
            stroke-dashoffset: -48;
          }
        }
        .zf-tv-flow-line {
          stroke-dasharray: 8, 16;
          animation: zfTvFlowForward 1.4s linear infinite;
        }
        .zf-tv-flow-line-fast {
          stroke-dasharray: 8, 12;
          animation: zfTvFlowForward 0.8s linear infinite;
        }
        .zf-tv-flow-arrow {
          pointer-events: none;
        }
        @keyframes zfTvFadeIn {
          from { opacity: 0; transform: translateY(6px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes zfTvRadarPulse {
          0% { transform: scale(0.85); opacity: 0.85; }
          100% { transform: scale(2.15); opacity: 0; }
        }
        .zf-tv-radar-ring {
          position: absolute;
          top: -3px;
          width: 38px;
          height: 38px;
          border-radius: 50%;
          border: 2px solid #38bdf8;
          animation: zfTvRadarPulse 1.8s cubic-bezier(0.2, 0.7, 0.3, 1) infinite;
          pointer-events: none;
          z-index: 1;
        }
        @keyframes zfTvAlertPulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.55; }
        }
        .zf-tv-alert-ticker {
          animation: zfTvAlertPulse 1.6s ease-in-out infinite;
        }
      `}</style>

      {/* ===================== 1. TOP EXECUTIVE HEADER & KPI BAR ===================== */}
      <header
        style={{
          height: 52,
          background: isLightNoc ? "#FFFFFF" : "#0B1220",
          borderBottom: isLightNoc ? "1px solid #E2E8F0" : "1px solid rgba(255, 255, 255, 0.08)",
          color: isLightNoc ? "#0F172A" : "#F8FAFC",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 16px",
          gap: 10,
          flexShrink: 0,
          boxShadow: isLightNoc ? "0 1px 4px rgba(15, 23, 42, 0.06)" : "0 4px 18px rgba(0,0,0,0.4)",
          zIndex: 100,
          overflowX: "auto",
          boxSizing: "border-box",
        }}
      >
        {/* Left Title & Status */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 200, flexShrink: 0 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 8,
              background: "linear-gradient(135deg, #1e40af 0%, #0284c7 100%)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 0 12px rgba(2, 132, 199, 0.35)",
              flexShrink: 0,
              color: "#ffffff",
            }}
          >
            <IconRadar size={18} color="#ffffff" />
          </div>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 14, fontWeight: 900, letterSpacing: "0.04em", color: isLightNoc ? "#0F172A" : "#ffffff" }}>
                ZENIA FLEET NOC
              </span>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  background: "rgba(34, 197, 94, 0.12)",
                  border: "1px solid rgba(34, 197, 94, 0.4)",
                  borderRadius: 10,
                  padding: "1px 6px",
                  fontSize: 9,
                  fontWeight: 800,
                  color: "#22c55e",
                  letterSpacing: "0.04em",
                }}
              >
                <span
                  style={{
                    width: 5,
                    height: 5,
                    borderRadius: "50%",
                    background: "#22c55e",
                    boxShadow: "0 0 6px #22c55e",
                  }}
                />
                LIVE
              </span>
            </div>
            <div style={{ fontSize: 10, color: "#64748b", marginTop: 1, letterSpacing: "0.02em" }}>
              Command Tower Radar
            </div>
          </div>
        </div>

        {/* Center: 5 Executive KPI Counters */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 1 }}>
          {/* KPI 1: Total */}
          <div
            style={{
              background: isLightNoc ? "#F1F5F9" : "rgba(255,255,255,0.03)",
              border: isLightNoc ? "1px solid #E2E8F0" : "1px solid rgba(255,255,255,0.08)",
              borderRadius: 7,
              padding: "4px 8px", textAlign: "center", minWidth: 70,
            }}
          >
            <div style={{ fontSize: 17, fontWeight: 900, color: isLightNoc ? "#0F172A" : "#F8FAFC", fontVariantNumeric: "tabular-nums", lineHeight: 1.1 }}>
              {kpiTotalTracked}
            </div>
            <div style={{ fontSize: 8.5, color: isLightNoc ? "#64748B" : "#94a3b8", textTransform: "uppercase", fontWeight: 700, letterSpacing: "0.06em", marginTop: 2 }}>
              TOTAL UNITS
            </div>
          </div>

          {/* KPI 2: Corporate */}
          <div
            style={{
              background: "rgba(6, 182, 212, 0.06)",
              border: "1px solid rgba(6, 182, 212, 0.25)",
              borderRadius: 7,
              padding: "4px 8px", textAlign: "center", minWidth: 95,
            }}
          >
            <div style={{ fontSize: 17, fontWeight: 900, color: "#06b6d4", fontVariantNumeric: "tabular-nums", lineHeight: 1.1 }}>
              {kpiCorporateTrips} <span style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8" }}>({kpiCorporateStaff} Staff)</span>
            </div>
            <div style={{ fontSize: 8.5, color: "#06b6d4", textTransform: "uppercase", fontWeight: 700, letterSpacing: "0.06em", marginTop: 2 }}>
              CORPORATE
            </div>
          </div>

          {/* KPI 3: Alerts */}
          <div
            style={{
              background: kpiCriticalAlerts > 0 ? "rgba(239, 68, 68, 0.12)" : "rgba(255,255,255,0.03)",
              border: `1px solid ${kpiCriticalAlerts > 0 ? "#ef4444" : "rgba(255,255,255,0.08)"}`,
              borderRadius: 7,
              padding: "4px 8px", textAlign: "center", minWidth: 70,
            }}
          >
            <div style={{ fontSize: 17, fontWeight: 900, color: kpiCriticalAlerts > 0 ? "#ef4444" : "#64748b", fontVariantNumeric: "tabular-nums", lineHeight: 1.1 }}>
              {kpiCriticalAlerts}
            </div>
            <div style={{ fontSize: 8.5, color: kpiCriticalAlerts > 0 ? "#ef4444" : "#94a3b8", textTransform: "uppercase", fontWeight: 700, letterSpacing: "0.06em", marginTop: 2 }}>
              ALERTS
            </div>
          </div>
        </div>

        {/* Right: Filter Pills, Theme Toggle, Fullscreen & Exit */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            onClick={toggleNocTheme}
            title={isLightNoc ? "Switch to NOC Dark Mode" : "Switch to Light Mode"}
            style={{
              background: isLightNoc ? "#f1f5f9" : "rgba(255,255,255,0.06)",
              color: isLightNoc ? "#0f172a" : "#e2e8f0",
              border: isLightNoc ? "1px solid #cbd5e1" : "1px solid rgba(255,255,255,0.14)",
              borderRadius: 6,
              padding: "4px 9px",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            {isLightNoc ? (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
            ) : (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>
            )}
            <span>{isLightNoc ? "Dark" : "Light"}</span>
          </button>
          {/* Corporate Client Selector Dropdown */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              background: "rgba(15, 23, 42, 0.9)",
              border: "1px solid rgba(56, 189, 248, 0.35)",
              borderRadius: 6,
              padding: "3px 8px",
              height: 28,
            }}
          >
            <span style={{ fontSize: 10, fontWeight: 800, color: "#38bdf8", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              Client:
            </span>
            <select
              value={clientFilter}
              onChange={(e) => handleClientFilterChange(e.target.value)}
              style={{
                background: "transparent",
                border: "none",
                color: "#ffffff",
                fontSize: 11,
                fontWeight: 700,
                outline: "none",
                cursor: "pointer",
              }}
            >
              <option value="all" style={{ background: "#0b0f19", color: "#38bdf8" }}>
                All Corporate Clients ({allCompanySites.length} Locations)
              </option>
              {corporateClients.map((c) => (
                <option key={c.id} value={c.id} style={{ background: "#0b0f19", color: "#ffffff" }}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Single Segmented Shift Toggle: [ All | Pickup | Drop ] */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              background: isLightNoc ? "#F1F5F9" : "#1E293B",
              border: isLightNoc ? "1px solid #E2E8F0" : "1px solid rgba(255,255,255,0.08)",
              borderRadius: 6,
              padding: 2,
              height: 28,
              boxSizing: "border-box",
            }}
          >
            {[
              { id: "auto", label: "All" },
              { id: "login", label: "Pickup" },
              { id: "logout", label: "Drop" },
            ].map((opt) => {
              const active = directionFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDirectionFilter(opt.id)}
                  style={{
                    background: active ? (isLightNoc ? "#FFFFFF" : "#0F172A") : "transparent",
                    color: active ? (isLightNoc ? "#0F172A" : "#F8FAFC") : (isLightNoc ? "#64748B" : "#94A3B8"),
                    border: active && isLightNoc ? "1px solid #E2E8F0" : "1px solid transparent",
                    borderRadius: 4,
                    padding: "2px 8px",
                    fontSize: 10.5,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Fullscreen Icon Button */}
          <button
            type="button"
            onClick={toggleFullscreen}
            style={{
              background: isLightNoc ? "#F1F5F9" : "#1E293B",
              color: isLightNoc ? "#0F172A" : "#F8FAFC",
              border: isLightNoc ? "1px solid #E2E8F0" : "1px solid rgba(255,255,255,0.08)",
              borderRadius: 6,
              padding: "5px 7px",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
            title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
          >
            {isFullscreen ? <IconMinimize size={13} /> : <IconMaximize size={13} />}
          </button>

          {/* Exit Button */}
          <a
            href="/w/corporate_live/transport-control-tower"
            onClick={(e) => {
              e.preventDefault();
              if (window.history.length > 1) {
                window.history.back();
              } else {
                window.location.href = "/w/corporate_live/transport-control-tower";
              }
            }}
            style={{
              background: isLightNoc ? "#FEF2F2" : "rgba(239, 68, 68, 0.12)",
              color: isLightNoc ? "#DC2626" : "#F87171",
              border: "1px solid rgba(239, 68, 68, 0.3)",
              borderRadius: 6,
              padding: "4px 10px",
              fontSize: 11,
              fontWeight: 700,
              textDecoration: "none",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              flexShrink: 0,
              marginLeft: 6,
              marginRight: 6,
              boxShadow: "0 0 10px rgba(239, 68, 68, 0.35)",
              transition: "all 0.15s ease",
            }}
            title="Exit NOC TV Wall"
          >
            <IconClose size={12} color="#ffffff" />
            <span>Exit</span>
          </a>
        </div>
      </header>

      {/* NOC Live Alert Ticker (scalable for 1 to 50+ delayed cabs without wrapping) */}
      {(() => {
        if (tickerDismissed) return null;
        const driftCabs = corporateVehicles
          .filter((v) => v.raw_corridor?.eta_drift_alert && !dismissedAlarmIds.has(`drift-${v.id}`))
          .sort((a, b) => (b.raw_corridor?.eta_drift_mins || 0) - (a.raw_corridor?.eta_drift_mins || 0));
        const activeSos = openSos.filter((s) => !dismissedAlarmIds.has(`sos-${s.id}`));
        if (activeSos.length === 0 && driftCabs.length === 0) return null;
        const topDrift = driftCabs.slice(0, 3);
        const extraCount = Math.max(0, driftCabs.length - 3);
        return (
          <div
            className="zf-tv-alert-ticker"
            style={{
              background: "linear-gradient(90deg, rgba(185,28,28,0.92), rgba(220,38,38,0.85))",
              color: "#ffffff",
              padding: "4px 16px",
              fontSize: 11,
              fontWeight: 800,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              borderBottom: "1px solid rgba(254,202,202,0.35)",
              zIndex: 25,
              whiteSpace: "nowrap",
              overflow: "hidden",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, overflow: "hidden" }}>
              <span>
                NOC ALERT: {activeSos.length > 0 ? `${activeSos.length} SOS · ` : ""}
                {driftCabs.length > 0 ? `${driftCabs.length} Delayed` : ""}
              </span>
              {topDrift.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => handleFocusVehicle(c)}
                  style={{
                    background: "rgba(9, 13, 22, 0.55)",
                    color: "#fef2f2",
                    border: "1px solid rgba(254,202,202,0.45)",
                    borderRadius: 4,
                    padding: "1px 7px",
                    fontSize: 10,
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                  title="Click to focus delayed cab on map"
                >
                  {c.reg_no} (+{c.raw_corridor?.eta_drift_mins}m)
                </button>
              ))}
              {extraCount > 0 && (
                <span style={{ fontSize: 10, background: "rgba(0,0,0,0.35)", padding: "1px 6px", borderRadius: 4 }}>
                  +{extraCount} more
                </span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => {
                  setActiveFilter("alerts");
                  setActiveRightTab("alerts");
                }}
                style={{
                  background: "rgba(255,255,255,0.16)",
                  color: "#ffffff",
                  border: "1px solid rgba(255,255,255,0.35)",
                  borderRadius: 4,
                  padding: "2px 8px",
                  fontSize: 10,
                  fontWeight: 800,
                  cursor: "pointer",
                }}
              >
                View All ({activeSos.length + driftCabs.length}) ➔
              </button>
              <button
                type="button"
                onClick={() => setTickerDismissed(true)}
                style={{
                  background: "rgba(0,0,0,0.3)",
                  color: "#ffffff",
                  border: "1px solid rgba(255,255,255,0.25)",
                  borderRadius: 4,
                  padding: "2px 6px",
                  fontSize: 10,
                  fontWeight: 800,
                  cursor: "pointer",
                }}
                title="Hide top alert banner (alarms remain in Alarms tab)"
              >
                ✕
              </button>
            </div>
          </div>
        );
      })()}

      {/* ===================== 2. MAIN TV WORKSPACE ===================== */}
      <div style={{ flex: 1, display: "flex", minHeight: 0, position: "relative" }}>
        {/* Left Map Panel (72%) */}
        <div style={{ flex: "0 0 72%", position: "relative", height: "100%", borderRight: "1px solid rgba(255,255,255,0.09)" }}>
          <div ref={mapContainerRef} style={{ width: "100%", height: "100%", background: "#050811" }} />

          {/* ===================== FLOATING SMART DETAILS COCKPIT DRAWER ===================== */}
          {!isDetailDrawerOpen && (selectedVehicle || selectedVipRoute) && (
        <div
          style={{
            position: "absolute",
            top: 76,
            left: 16,
            zIndex: 1100,
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "6px 12px",
            borderRadius: 999,
            background: isLightNoc ? "rgba(255,255,255,0.96)" : "rgba(15, 23, 42, 0.94)",
            color: isLightNoc ? "#0F172A" : "#F8FAFC",
            border: isLightNoc ? "1px solid #E2E8F0" : "1px solid rgba(255,255,255,0.16)",
            boxShadow: "0 8px 24px rgba(0,0,0,0.22)",
            fontSize: 11.5,
            fontWeight: 700,
          }}
        >
          <span>
            {selectedVehicle ? (selectedVehicle.reg_no || selectedVehicle.name) : (selectedVipRoute?.fleet_vehicle?.registration_number || "VIP Route")} · {selectedVehicle ? selectedVehicle.name : (selectedVipRoute?.route_name || "Active Corridor")}
          </span>
          <button
            type="button"
            onClick={() => setIsDetailDrawerOpen(true)}
            style={{ background: "var(--wl-primary, #0284c7)", color: "#fff", border: "none", borderRadius: 6, padding: "3px 8px", fontSize: 10.5, fontWeight: 700, cursor: "pointer" }}
          >
            Open Manifest
          </button>
          <button
            type="button"
            onClick={() => { setSelectedVehicleId(null); setSelectedVipRoute(null); setActiveStopId(null); }}
            style={{ background: "transparent", color: isLightNoc ? "#64748B" : "#94A3B8", border: "none", cursor: "pointer", fontSize: 12, fontWeight: 700 }}
            title="Show All Routes"
          >
            Show All Routes ×
          </button>
        </div>
      )}

      {selectedVehicle && isDetailDrawerOpen && (
            <div
              style={{
                position: "absolute",
                top: 12,
                left: 12,
                bottom: 44,
                width: 380,
                maxWidth: "calc(100% - 24px)",
                background: "rgba(9, 13, 24, 0.96)",
                backdropFilter: "blur(18px)",
                border: `1.5px solid ${selectedVehicle.palette?.stroke || selectedVehicle.badge_color || "#38bdf8"}`,
                borderRadius: 10,
                boxShadow: `0 16px 44px rgba(0,0,0,0.9), 0 0 24px ${(selectedVehicle.palette?.stroke || selectedVehicle.badge_color || "#38bdf8")}40`,
                zIndex: 650,
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
                animation: "zfTvFadeIn 0.2s ease-out",
              }}
            >
              {/* Cockpit Top Bar */}
              <div
                style={{
                  padding: "10px 14px",
                  background: `linear-gradient(90deg, ${(selectedVehicle.palette?.stroke || "#38bdf8")}25, rgba(9, 13, 24, 0.85))`,
                  borderBottom: "1px solid rgba(255,255,255,0.1)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexShrink: 0,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <span
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: "50%",
                      background: selectedVehicle.palette?.stroke || selectedVehicle.badge_color,
                      boxShadow: `0 0 8px ${selectedVehicle.palette?.stroke || selectedVehicle.badge_color}`,
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 900, color: "#ffffff", letterSpacing: "0.04em", textTransform: "uppercase", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {selectedVehicle.stream === "corporate" ? selectedVehicle.name : "Rental Fleet Vehicle"}
                    </div>
                    <div style={{ fontSize: 9.5, color: selectedVehicle.palette?.stroke || "#38bdf8", fontWeight: 700 }}>
                      {selectedVehicle.stream === "corporate"
                        ? ((selectedVehicle.direction || "logout") === "logout" ? "Evening Drop · Campus → Stops" : "Morning Pickup · Stops → Campus")
                        : `Booking ${selectedVehicle.booking_no || "Standby"}`}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsDetailDrawerOpen(false)}
                  style={{
                    background: "rgba(255,255,255,0.06)",
                    border: "1px solid rgba(255,255,255,0.15)",
                    color: "#cbd5e1",
                    borderRadius: 6,
                    width: 26,
                    height: 26,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    fontSize: 13,
                    fontWeight: 800,
                    flexShrink: 0,
                    transition: "all 0.15s ease",
                  }}
                  title="Close Cockpit"
                >
                  ✕
                </button>
              </div>

              {/* Vehicle & Chauffeur Hero Strip */}
              <div
                style={{
                  padding: "10px 14px",
                  background: "rgba(255,255,255,0.02)",
                  borderBottom: "1px solid rgba(255,255,255,0.07)",
                  flexShrink: 0,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 900, color: "#ffffff", letterSpacing: "0.05em" }}>
                      {selectedVehicle.reg_no}
                    </div>
                    {selectedVehicle.model && selectedVehicle.model !== selectedVehicle.reg_no && (
                      <div style={{ fontSize: 10.5, color: "#94a3b8", marginTop: 1 }}>
                        {selectedVehicle.model}
                      </div>
                    )}
                  </div>
                  <span
                    style={{
                      background: `${selectedVehicle.badge_color}25`,
                      color: selectedVehicle.badge_color,
                      border: `1px solid ${selectedVehicle.badge_color}60`,
                      padding: "2px 8px",
                      borderRadius: 5,
                      fontSize: 9.5,
                      fontWeight: 800,
                      letterSpacing: "0.05em",
                      textTransform: "uppercase",
                    }}
                  >
                    {selectedVehicle.status_label}
                  </span>
                </div>

                {selectedVehicle.stream === "corporate" && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.05)" }}>
                    <div>
                      <div style={{ fontSize: 9.5, color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>Chauffeur</div>
                      <div style={{ fontSize: 11.5, color: "#ffffff", fontWeight: 800, marginTop: 1 }}>
                        {selectedVehicle.driver_name}
                      </div>
                      {selectedVehicle.driver_phone && (
                        <div style={{ fontSize: 10, color: "#94a3b8" }}>{selectedVehicle.driver_phone}</div>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: 5 }}>
                      {selectedVehicle.driver_phone && (
                        <a
                          href={`tel:${selectedVehicle.driver_phone}`}
                          style={{
                            background: "rgba(34, 197, 94, 0.15)",
                            border: "1px solid rgba(34, 197, 94, 0.4)",
                            color: "#22c55e",
                            padding: "4px 8px",
                            borderRadius: 5,
                            fontSize: 10,
                            fontWeight: 800,
                            textDecoration: "none",
                            display: "flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg> Call
                        </a>
                      )}
                      <a
                        href={`/w/corporate_live/driver-cockpit?trip_id=${selectedVehicle.trip_id}`}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          background: "rgba(56, 189, 248, 0.15)",
                          border: "1px solid rgba(56, 189, 248, 0.4)",
                          color: "#38bdf8",
                          padding: "4px 8px",
                          borderRadius: 5,
                          fontSize: 10,
                          fontWeight: 800,
                          textDecoration: "none",
                          display: "flex",
                          alignItems: "center",
                          gap: 4,
                        }}
                      >
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ verticalAlign: "-1px", marginRight: 3 }}><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>Cockpit
                      </a>
                    </div>
                  </div>
                )}
              </div>

              {/* SLA & Performance KPIs 4-Box Grid */}
              {selectedVehicle.stream === "corporate" && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(4, 1fr)",
                    gap: 6,
                    padding: "8px 14px",
                    background: "rgba(0,0,0,0.3)",
                    borderBottom: "1px solid rgba(255,255,255,0.07)",
                    flexShrink: 0,
                  }}
                >
                  <div style={{ background: "rgba(255,255,255,0.03)", padding: "6px 8px", borderRadius: 6, textAlign: "center" }}>
                    <div style={{ fontSize: 8.5, color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Distance</div>
                    <div style={{ fontSize: 12, fontWeight: 900, color: "#ffffff", marginTop: 2 }}>
                      {selectedVehicle.distance_km || 21.5} <span style={{ fontSize: 9, color: "#94a3b8" }}>km</span>
                    </div>
                  </div>
                  <div style={{ background: "rgba(255,255,255,0.03)", padding: "6px 8px", borderRadius: 6, textAlign: "center" }}>
                    <div style={{ fontSize: 8.5, color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Run Time</div>
                    <div style={{ fontSize: 12, fontWeight: 900, color: "#38bdf8", marginTop: 2 }}>
                      {(() => { const m = Number(selectedVehicle.duration_mins) || 0; return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; })()}
                    </div>
                  </div>
                  <div style={{ background: "rgba(255,255,255,0.03)", padding: "6px 8px", borderRadius: 6, textAlign: "center" }}>
                    <div style={{ fontSize: 8.5, color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Staff Pax</div>
                    <div style={{ fontSize: 12, fontWeight: 900, color: "#10b981", marginTop: 2 }}>
                      {selectedVehicle.passengers_count}/{selectedVehicle.seats_total || 6}
                    </div>
                  </div>
                  <div style={{ background: "rgba(255,255,255,0.03)", padding: "6px 8px", borderRadius: 6, textAlign: "center" }}>
                    <div style={{ fontSize: 8.5, color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Safety</div>
                    {(() => {
                      const hasEscort = Boolean(selectedVehicle.raw_corridor?.escort_id || selectedVehicle.raw_corridor?.escort_name);
                      const isNight = Boolean(selectedVehicle.raw_corridor?.is_night || selectedVehicle.raw_corridor?.is_night_escort);
                      const label = hasEscort ? "Escort ✓" : isNight ? "Escort Req." : "Daylight";
                      const color = hasEscort ? "#a855f7" : isNight ? "#f59e0b" : "#10b981";
                      return (
                        <div style={{ fontSize: 10, fontWeight: 800, color, marginTop: 3 }}>
                          {label}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* Passenger Stops Manifest Timeline */}
              {selectedVehicle.stream === "corporate" ? (
                <div style={{ flex: 1, overflowY: "auto", padding: "10px 14px", display: "flex", flexDirection: "column", gap: 7 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
                    <div style={{ fontSize: 10, fontWeight: 800, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                      {(selectedVehicle.direction || "logout") === "logout" ? "Drop Manifest (Campus ➔ Drops)" : "Pickup Manifest (Pickups ➔ Campus)"}
                    </div>
                    <span style={{ fontSize: 9.5, color: "#64748b" }}>
                      {selectedVehicle.stops?.length || 0} Scheduled Stops
                    </span>
                  </div>

                  {/* Departure Hub Milestone for Logout Drops */}
                  {(selectedVehicle.direction || "logout") === "logout" && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 9,
                        padding: "7px 9px",
                        background: "rgba(34, 197, 94, 0.08)",
                        border: "1px solid rgba(34, 197, 94, 0.25)",
                        borderRadius: 6,
                      }}
                    >
                      <div
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: "50%",
                          background: "#22c55e",
                          color: "#080c16",
                          fontSize: 10,
                          fontWeight: 900,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        HUB
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 11, fontWeight: 800, color: "#ffffff" }}>
                          {selectedVehicle.site?.name || allCompanySites[0]?.name || "Campus Hub (Origin)"}
                        </div>
                        <div style={{ fontSize: 9.5, color: selectedVehicle.is_unallocated ? "#fcd34d" : "#86efac" }}>
                          {selectedVehicle.is_unallocated ? "Scheduled Departure · Awaiting Cab Allocation" : "Departure Gate · Trip Commenced"}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Live Route Progress Bar */}
                  {(() => {
                    const totalStops = (selectedVehicle.stops || []).length || 1;
                    const doneStops = (selectedVehicle.stops || []).filter((s) => s.status === "boarded" || s.status === "dropped").length;
                    const pct = Math.min(100, Math.round((doneStops / totalStops) * 100));
                    return (
                      <div style={{ marginBottom: 10, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 6, padding: "7px 10px" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9.5, fontWeight: 700, color: "#cbd5e1", marginBottom: 5 }}>
                          <span>Route Completion Progress</span>
                          <span style={{ color: "#38bdf8" }}>{doneStops}/{totalStops} Stops ({pct}%)</span>
                        </div>
                        <div style={{ height: 6, borderRadius: 99, background: "rgba(255,255,255,0.08)", overflow: "hidden", position: "relative" }}>
                          <div style={{ width: `${Math.max(6, pct)}%`, height: "100%", borderRadius: 99, background: "linear-gradient(90deg, #0284c7, #10b981)", transition: "width 0.4s ease" }} />
                        </div>
                      </div>
                    );
                  })()}

                  {/* Sequential Stops */}
                  {(selectedVehicle.stops || [])
                    .sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0))
                    .map((s, idx) => {
                      const isBoarded = s.status === "boarded";
                      const isNoShow = s.status === "no_show";
                      const isDropped = s.boarding_status === "dropped" || String(s.status).includes("drop");
                      const sColor = isNoShow ? "#ef4444" : isDropped ? "#f59e0b" : isBoarded ? "#10b981" : (selectedVehicle.palette?.stroke || "#38bdf8");

                      return (
                        <div
                          key={s.id || idx}
                          onClick={() => {
                            const key = s.id || idx;
                            setActiveStopId(key);
                            if (s.lat && s.lng && mapInstanceRef.current) {
                              mapInstanceRef.current.flyTo([Number(s.lat), Number(s.lng)], 16, { duration: 0.7 });
                            }
                          }}
                          style={{
                            display: "flex",
                            gap: 10,
                            padding: "8px 10px",
                            cursor: "pointer",
                            background: activeStopId === (s.id || idx)
                              ? (isLightNoc ? "rgba(2, 132, 199, 0.08)" : "rgba(56, 189, 248, 0.12)")
                              : (isLightNoc ? "#f8fafc" : "rgba(255,255,255,0.02)"),
                            border: activeStopId === (s.id || idx)
                              ? "1.5px solid var(--wl-primary, #0284c7)"
                              : (isLightNoc ? "1px solid #e2e8f0" : "1px solid rgba(255,255,255,0.07)"),
                            borderRadius: 6,
                            alignItems: "flex-start",
                            transition: "all 0.15s ease",
                          }}
                        >
                          <div
                            style={{
                              width: 22,
                              height: 22,
                              borderRadius: "50%",
                              background: "#090d16",
                              border: `2px solid ${sColor}`,
                              color: sColor,
                              fontSize: 10,
                              fontWeight: 900,
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                              boxShadow: `0 0 6px ${sColor}60`,
                              marginTop: 1,
                            }}
                          >
                            {s.seq || idx + 1}
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 5, overflow: "hidden" }}>
                                <span style={{ fontSize: 11.5, fontWeight: 800, color: "#ffffff", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {s.passenger_name || `Passenger ${idx + 1}`}
                                </span>
                                {s.department && (
                                  <span style={{ fontSize: 8, background: "rgba(255,255,255,0.08)", color: "#cbd5e1", padding: "1px 5px", borderRadius: 3, whiteSpace: "nowrap" }}>
                                    {s.department}
                                  </span>
                                )}
                              </div>
                              <span
                                style={{
                                  fontSize: 8.5,
                                  fontWeight: 800,
                                  padding: "1px 5px",
                                  borderRadius: 3,
                                  background: `${sColor}20`,
                                  color: sColor,
                                  textTransform: "uppercase",
                                }}
                              >
                                {isBoarded ? "BOARDED" : isDropped ? "DROPPED" : s.status || "pending"}
                              </span>
                            </div>
                            <div style={{ fontSize: 9.5, color: "#94a3b8", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {s.name || s.society || s.address || "Drop Location"}
                            </div>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4, fontSize: 9.5 }}>
                              <span style={{ color: "#64748b" }}>
                                {s.emp_code} {s.gender === "F" ? "· Escort" : ""}
                              </span>
                              <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
                                {s.otp && (
                                  <span style={{ background: "rgba(245, 158, 11, 0.15)", color: "#f59e0b", padding: "1px 5px", borderRadius: 3, fontWeight: 700, fontSize: 8.5 }}>
                                    OTP {s.otp}
                                  </span>
                                )}
                                {(() => {
                                  const dir = String(selectedVehicle.direction || "logout").toLowerCase();
                                  const isOut = dir === "logout";
                                  const totalStops = (selectedVehicle.stops || []).length || 1;
                                  const shiftTimeStr = isOut
                                    ? (selectedVehicle.shift_logout_time || "19:00")
                                    : (selectedVehicle.shift_login_time || "10:00");
                                  const m = String(shiftTimeStr).match(/(\d{1,2}):(\d{2})/);
                                  const anchorMins = m ? (Number(m[1]) * 60 + Number(m[2])) : (isOut ? 19 * 60 : 10 * 60);
                                  const durMins = Math.max(15, Number(selectedVehicle.duration_mins) || totalStops * 10);
                                  const stepMins = Math.max(5, Math.round(durMins / Math.max(1, totalStops)));

                                  let etaText = null;
                                  if (isOut) {
                                    const parsed = s.eta ? new Date(s.eta) : null;
                                    const valid = parsed && !Number.isNaN(parsed.getTime());
                                    const etaMins = valid ? (parsed.getHours() * 60 + parsed.getMinutes()) : -1;
                                    // If reversed from IN or earlier than evening departure, compute forward from shift logout + 1m
                                    if (selectedVehicle.was_reversed || !valid || etaMins < anchorMins) {
                                      const stopMins = anchorMins + 1 + idx * stepMins;
                                      const d = new Date();
                                      d.setHours(Math.floor(stopMins / 60) % 24, stopMins % 60, 0, 0);
                                      etaText = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
                                    } else {
                                      etaText = formatEtaDisplay(s.eta);
                                    }
                                  } else if (s.eta || s.eta_minutes) {
                                    etaText = formatEtaDisplay(s.eta || s.eta_minutes);
                                  }

                                  return etaText ? (
                                    <span style={{ color: "#38bdf8", fontWeight: 700, fontSize: 9.5 }}>
                                      ETA: {etaText}
                                    </span>
                                  ) : null;
                                })()}
                              </div>
                            </div>
                            {s.phone && (
                              <div style={{ display: "flex", gap: 6, marginTop: 5 }}>
                                <a
                                  href={`tel:${s.phone}`}
                                  onClick={(e) => e.stopPropagation()}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 3,
                                    fontSize: 9,
                                    fontWeight: 700,
                                    color: "#38bdf8",
                                    background: "rgba(56, 189, 248, 0.1)",
                                    border: "1px solid rgba(56, 189, 248, 0.25)",
                                    borderRadius: 4,
                                    padding: "2px 6px",
                                    textDecoration: "none",
                                  }}
                                  title={`Call ${s.passenger_name}`}
                                >
                                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>{s.phone}
                                </a>
                                <a
                                  href={`https://wa.me/91${String(s.phone).replace(/\D/g, "").slice(-10)}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 3,
                                    fontSize: 9,
                                    fontWeight: 700,
                                    color: "#22c55e",
                                    background: "rgba(34, 197, 94, 0.1)",
                                    border: "1px solid rgba(34, 197, 94, 0.25)",
                                    borderRadius: 4,
                                    padding: "2px 6px",
                                    textDecoration: "none",
                                  }}
                                  title={`WhatsApp ${s.passenger_name}`}
                                >
                                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>WhatsApp
                                </a>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}

                  {/* Arrival Hub Milestone for Login Pickups */}
                  {(selectedVehicle.direction || "logout") === "login" && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 9,
                        padding: "7px 9px",
                        background: "rgba(56, 189, 248, 0.08)",
                        border: "1px solid rgba(56, 189, 248, 0.25)",
                        borderRadius: 6,
                      }}
                    >
                      <div
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: "50%",
                          background: "#0284c7",
                          color: "#ffffff",
                          fontSize: 10,
                          fontWeight: 900,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        🏁
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 11, fontWeight: 800, color: "#ffffff" }}>
                          {selectedVehicle.site?.name || "Capitol Icon Campus (Destination)"}
                        </div>
                        <div style={{ fontSize: 9.5, color: "#38bdf8" }}>
                          Final Drop Gate · Shift Reporting
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ flex: 1, padding: "14px", display: "flex", flexDirection: "column", gap: 10, color: "#cbd5e1", fontSize: 11 }}>
                  <div>Booking Reference: <strong style={{ color: "#fff" }}>{selectedVehicle.booking_no || "Idle"}</strong></div>
                  <div>Yard / Home: <strong style={{ color: "#fff" }}>{selectedVehicle.home_location}</strong></div>
                  <div>Rental Status: <strong style={{ color: selectedVehicle.badge_color }}>{selectedVehicle.rental_status}</strong></div>
                  <div>Speed: <strong style={{ color: selectedVehicle.speed_kmh > 0 ? "#22c55e" : "#94a3b8" }}>{selectedVehicle.speed_kmh} km/h</strong></div>
                </div>
              )}

              {/* Cockpit Footer Controls */}
              <div
                style={{
                  padding: "8px 14px",
                  background: "#070b13",
                  borderTop: "1px solid rgba(255,255,255,0.08)",
                  display: "flex",
                  gap: 8,
                  flexShrink: 0,
                }}
              >
                <button
                  type="button"
                  onClick={() => handleFocusVehicle(selectedVehicle)}
                  style={{
                    flex: 1,
                    background: "rgba(56, 189, 248, 0.12)",
                    border: "1px solid rgba(56, 189, 248, 0.35)",
                    color: "#38bdf8",
                    borderRadius: 6,
                    padding: "6px 0",
                    fontSize: 10.5,
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ verticalAlign: "-1px", marginRight: 4 }}><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>Fit Corridor Map
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedVehicleId(null)}
                  style={{
                    background: "rgba(255,255,255,0.05)",
                    border: "1px solid rgba(255,255,255,0.12)",
                    color: "#94a3b8",
                    borderRadius: 6,
                    padding: "6px 12px",
                    fontSize: 10.5,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  ✕ Close
                </button>
              </div>
            </div>
          )}

          {/* Floating Map Legend HUD (Bottom Left) */}
          <div
            style={{
              position: "absolute",
              bottom: 12,
              left: selectedVehicle ? 404 : 12,
              zIndex: 500,
              background: "rgba(8, 12, 22, 0.92)",
              backdropFilter: "blur(8px)",
              border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: 7,
              padding: "6px 12px",
              display: "flex",
              alignItems: "center",
              gap: 12,
              fontSize: 10,
              fontWeight: 700,
              boxShadow: "0 4px 16px rgba(0,0,0,0.5)",
              transition: "left 0.2s ease",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#06b6d4" }} />
              <span>Corporate</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#f97316" }} />
              <span>Rental</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#10b981" }} />
              <span>Standby</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#ef4444" }} />
              <span>Alert</span>
            </div>
            <div style={{ color: "#64748b", borderLeft: "1px solid rgba(255,255,255,0.12)", paddingLeft: 10 }}>
              Sync 15s · {lastSyncTime.toLocaleTimeString("en-US", { hour12: false })}
            </div>
          </div>

          {/* Map Controls: Theme Switcher & Recenter (Top Right of Map) */}
          <div style={{ position: "absolute", top: 12, right: 12, zIndex: 500, display: "flex", gap: 8, alignItems: "center" }}>
            <div
              style={{
                display: "flex",
                background: isLightNoc ? "#ffffff" : "rgba(8, 12, 22, 0.9)",
                backdropFilter: "blur(8px)",
                border: isLightNoc ? "1px solid #cbd5e1" : "1px solid rgba(255,255,255,0.12)",
                borderRadius: 6,
                padding: 2,
              }}
            >
              {[
                { id: "dark_noc", label: "Dark" },
                { id: "satellite", label: "Satellite" },
                { id: "street", label: "Street" },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMapTheme(m.id)}
                  style={{
                    background: mapTheme === m.id ? "#1d4ed8" : "transparent",
                    color: mapTheme === m.id ? "#ffffff" : (isLightNoc ? "#0f172a" : "#94a3b8"),
                    border: "none",
                    borderRadius: 4,
                    padding: "4px 8px",
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: "pointer",
                    transition: "all 0.15s ease",
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowAllRoutes((prev) => !prev)}
              title="Toggle between Selected Cab Route Only (Clean NOC) and All Routes"
              style={{
                background: showAllRoutes ? "#1d4ed8" : (isLightNoc ? "#ffffff" : "rgba(8, 12, 22, 0.9)"),
                color: showAllRoutes ? "#ffffff" : (isLightNoc ? "#0f172a" : "#e2e8f0"),
                border: showAllRoutes ? "1px solid #1d4ed8" : (isLightNoc ? "1px solid #cbd5e1" : "1px solid rgba(255,255,255,0.14)"),
                borderRadius: 6,
                padding: "5px 10px",
                fontSize: 10.5,
                fontWeight: 700,
                cursor: "pointer",
                backdropFilter: "blur(8px)",
                display: "flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19l4-14"/><path d="M16 5l4 14"/><path d="M12 5v2"/><path d="M12 11v2"/><path d="M12 17v2"/></svg>
              <span>{showAllRoutes ? "Routes: ALL" : "Routes: Selected"}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowCircles((prev) => !prev)}
              title="Toggle Corridor Cluster and Campus Hub Geofence Circles"
              style={{
                background: showCircles ? "#1d4ed8" : (isLightNoc ? "#ffffff" : "rgba(8, 12, 22, 0.9)"),
                color: showCircles ? "#ffffff" : (isLightNoc ? "#0f172a" : "#94a3b8"),
                border: showCircles ? "1px solid #1d4ed8" : (isLightNoc ? "1px solid #cbd5e1" : "1px solid rgba(255,255,255,0.14)"),
                borderRadius: 6,
                padding: "5px 10px",
                fontSize: 10.5,
                fontWeight: 700,
                cursor: "pointer",
                backdropFilter: "blur(8px)",
                display: "flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="9"/></svg>
              <span>Circles: {showCircles ? "ON" : "OFF"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedVehicleId(null);
                userInteractedRef.current = false;
                hasFittedRef.current = false;
                if (mapInstanceRef.current) {
                  mapInstanceRef.current.flyTo([23.14, 72.58], 12);
                }
              }}
              style={{
                background: isLightNoc ? "#ffffff" : "rgba(8, 12, 22, 0.9)",
                color: isLightNoc ? "#0f172a" : "#cbd5e1",
                border: isLightNoc ? "1px solid #cbd5e1" : "1px solid rgba(255,255,255,0.14)",
                borderRadius: 6,
                padding: "5px 10px",
                fontSize: 10.5,
                fontWeight: 700,
                cursor: "pointer",
                backdropFilter: "blur(8px)",
                display: "flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <IconCrosshair size={12} color="#38bdf8" />
              <span>Recenter</span>
            </button>
          </div>
        </div>

        {/* Right Operations Stream Panel (28%) */}
        <div
          style={{
            flex: "0 0 28%",
            height: "100%",
            background: isLightNoc ? "#F8FAFC" : "#0F172A",
            color: isLightNoc ? "#0F172A" : "#F8FAFC",
            borderLeft: isLightNoc ? "1px solid #E2E8F0" : "1px solid rgba(255,255,255,0.08)",
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
          }}
        >
          {/* Header & Stream Switcher */}
          <div
            style={{
              padding: "10px 12px",
              borderBottom: isLightNoc ? "1px solid #E2E8F0" : "1px solid rgba(255,255,255,0.08)",
              background: isLightNoc ? "#FFFFFF" : "rgba(255,255,255,0.01)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 7 }}>
              <div style={{ fontSize: 11.5, fontWeight: 800, color: isLightNoc ? "#0F172A" : "#F8FAFC", letterSpacing: "0.05em", textTransform: "uppercase" }}>
                Operations Stream
              </div>
              <span
                style={{
                  background: "rgba(6, 182, 212, 0.12)",
                  color: "#06b6d4",
                  border: "1px solid rgba(6, 182, 212, 0.3)",
                  fontSize: 9.5,
                  fontWeight: 800,
                  padding: "1px 6px",
                  borderRadius: 4,
                }}
              >
                {filteredVehicles.length} Units
              </span>
            </div>

            {/* Stream Switcher Tabs */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 3, background: isLightNoc ? "#F1F5F9" : "rgba(0,0,0,0.3)", border: isLightNoc ? "1px solid #E2E8F0" : "none", padding: 2, borderRadius: 5 }}>
              {[
                { id: "all", label: "All" },
                { id: "corporate", label: "Corporate" },
                { id: "vip", label: "VIP" },
                { id: "rental", label: "Rentals" },
                { id: "alerts", label: kpiCriticalAlerts > 0 ? `Alarms (${kpiCriticalAlerts})` : "Alarms" },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setActiveFilter(t.id);
                    setActiveRightTab(t.id);
                    setAutoCycle(false);
                  }}
                  style={{
                    background: activeRightTab === t.id ? (isLightNoc ? "#2563EB" : "#1e293b") : "transparent",
                    color: activeRightTab === t.id ? (isLightNoc ? "#FFFFFF" : "#38bdf8") : (isLightNoc ? "#475569" : "#94a3b8"),
                    border: activeRightTab === t.id && !isLightNoc ? "1px solid rgba(56, 189, 248, 0.25)" : "none",
                    borderRadius: 4,
                    padding: "4px 0",
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: "pointer",
                    textAlign: "center",
                    transition: "all 0.15s ease",
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Quick Search Input */}
            <div style={{ marginTop: 6, position: "relative" }}>
              <div style={{ position: "absolute", left: 8, top: 7, color: "#64748b", pointerEvents: "none" }}>
                <IconSearch size={12} />
              </div>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by reg, driver..."
                style={{
                  width: "100%",
                  height: 26,
                  background: "#080c16",
                  border: "1px solid rgba(255,255,255,0.09)",
                  borderRadius: 5,
                  padding: "0 8px 0 26px",
                  color: isLightNoc ? "#0F172A" : "#FFFFFF",
                  fontSize: 10.5,
                  outline: "none",
                }}
              />
            </div>
          </div>

          {/* Scrollable Compact Vehicle Cards List */}
          <div style={{ flex: 1, overflowY: "auto", padding: "8px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
            {activeRightTab === "alerts" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {criticalAlertsList.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: 11.5 }}>
                    ✓ Zero active alarms in fleet
                  </div>
                ) : (
                  <>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
                      <span style={{ fontSize: 10, fontWeight: 800, color: "#f87171", textTransform: "uppercase" }}>
                        {criticalAlertsList.length} Active Alarm{criticalAlertsList.length > 1 ? "s" : ""}
                      </span>
                      <button
                        type="button"
                        onClick={handleDismissAllAlarms}
                        style={{
                          background: "rgba(239,68,68,0.16)",
                          color: "#fca5a5",
                          border: "1px solid rgba(239,68,68,0.35)",
                          borderRadius: 4,
                          padding: "2px 7px",
                          fontSize: 9.5,
                          fontWeight: 800,
                          cursor: "pointer",
                        }}
                      >
                        ✕ Clear All
                      </button>
                    </div>
                    {criticalAlertsList.map((a) => (
                      <div
                        key={a.id}
                        onClick={() => a.vehicle && handleFocusVehicle(a.vehicle)}
                        style={{
                          background: a.severity === "critical" ? "rgba(239, 68, 68, 0.12)" : "rgba(245, 158, 11, 0.08)",
                          border: `1px solid ${a.severity === "critical" ? "rgba(239, 68, 68, 0.45)" : "rgba(245, 158, 11, 0.3)"}`,
                          borderRadius: 6,
                          padding: "8px 10px",
                          cursor: a.vehicle ? "pointer" : "default",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 800, color: a.severity === "critical" ? "#ef4444" : "#f59e0b" }}>
                            {a.severity === "critical" && (
                              <span className="zf-tv-alert-ticker" style={{ width: 7, height: 7, borderRadius: "50%", background: "#ef4444", display: "inline-block" }} />
                            )}
                            <span>{a.title}</span>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDismissAlarm(a);
                            }}
                            style={{
                              background: "rgba(255,255,255,0.08)",
                              color: "#cbd5e1",
                              border: "1px solid rgba(255,255,255,0.15)",
                              borderRadius: 4,
                              padding: "1px 6px",
                              fontSize: 9,
                              fontWeight: 700,
                              cursor: "pointer",
                            }}
                            title="Dismiss / Acknowledge alarm"
                          >
                            ✕ Dismiss
                          </button>
                        </div>
                        <div style={{ fontSize: 10, color: "#cbd5e1", marginTop: 3, lineHeight: 1.3 }}>
                          {a.desc}
                        </div>
                        <div style={{ fontSize: 9.5, color: "#94a3b8", marginTop: 3, display: "flex", justifyContent: "space-between" }}>
                          <span>{a.vehicle ? "Click card to locate on map" : ""}</span>
                          <span>{a.time ? new Date(a.time).toLocaleTimeString("en-US", { hour12: false }) : ""}</span>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            ) : (() => {
              const vipCards = [];
              if (activeRightTab === "vip" || activeRightTab === "all") {
                try {
                  for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    if (k && k.startsWith("vip_studio_")) {
                      const parsed = JSON.parse(localStorage.getItem(k) || "{}");
                      (parsed.trips || []).forEach((t) => vipCards.push(t));
                    }
                  }
                } catch (_) {}
              }
              if (activeRightTab === "vip") {
                return vipCards.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: 11.5 }}>
                    No VIP routes saved yet
                  </div>
                ) : (
                  vipCards.map((t, idx) => {
                    const plate = t.fleet_vehicle?.registration_number || t.vehicle?.registration_number || t.route_name || `VIP Route #${idx + 1}`;
                    const model = t.fleet_vehicle?.model || t.vehicle?.model || "Cab";
                    const seats = t.seats_capacity || t.fleet_vehicle?.seats || 4;
                    const driverName = t.driver?.name || t.fleet_vehicle?.driver?.name || t.vehicle?.driver?.name || t.fleet_vehicle?.driver_name || (t.fleet_vehicle || t.vehicle ? "Chauffeur On-Duty" : "Unassigned Driver");
                    const firstStop = (t.stops || [])[0];
                    return (
                      <div
                        key={t.id || idx}
                        onClick={() => {
                          setSelectedVehicleId?.(null);
                          setSelectedVipRoute(t);
                          setIsDetailDrawerOpen(true);
                          setActiveStopId(null);
                          const m = (typeof mapInstanceRef !== "undefined" && mapInstanceRef?.current) || (typeof mapRef !== "undefined" && mapRef?.current);
                          if (!m || !window.L) return;
                          const rawStops = (t.stops || []).filter((s) => s.lat && s.lng);
                          if (rawStops.length === 0) return;
                          // Nearest-neighbor sort from stop 0 so route never crisscrosses
                          const rem = [...rawStops];
                          const ordered = [rem.shift()];
                          const dSq = (a, b) => (Number(a.lat) - Number(b.lat)) ** 2 + (Number(a.lng) - Number(b.lng)) ** 2;
                          while (rem.length > 0) {
                            const last = ordered[ordered.length - 1];
                            let best = 0;
                            let bestD = dSq(last, rem[0]);
                            for (let i = 1; i < rem.length; i++) {
                              const d = dSq(last, rem[i]);
                              if (d < bestD) { bestD = d; best = i; }
                            }
                            ordered.push(rem.splice(best, 1)[0]);
                          }
                          const pts = ordered.map((s) => [Number(s.lat), Number(s.lng)]);
                          setSelectedVipRoute({ ...t, stops: ordered });
                          if (window.__tvVipLayer) {
                            try { m.removeLayer(window.__tvVipLayer); } catch (_) {}
                          }
                          const grp = window.L.layerGroup();
                          let haloLine = null;
                          let coreLine = null;
                          let flowLine = null;
                          if (pts.length >= 2) {
                            if (!document.getElementById("etms-flow-style")) {
                              const st = document.createElement("style");
                              st.id = "etms-flow-style";
                              st.textContent = "@keyframes etmsFlow { to { stroke-dashoffset: -40; } } .etms-flow-line { animation: etmsFlow 1.2s linear infinite; }";
                              document.head.appendChild(st);
                            }
                            const routePts = pts;
                            haloLine = window.L.polyline(routePts, { color: "#F59E0B", weight: 10, opacity: 0.35 }).addTo(grp);
                            coreLine = window.L.polyline(routePts, { color: "#F59E0B", weight: 5, opacity: 0.95 }).addTo(grp);
                            flowLine = window.L.polyline(routePts, { color: isLightNoc ? "#0F172A" : "#FFFFFF", weight: 2.5, opacity: 0.95, dashArray: "8, 12", className: "etms-flow-line" }).addTo(grp);
                            const coordStr = routePts.map((p) => `${p[1]},${p[0]}`).join(";");
                            fetch(`https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`)
                              .then((r) => r.json())
                              .then((data) => {
                                const coords = data?.routes?.[0]?.geometry?.coordinates;
                                if (Array.isArray(coords) && coords.length >= 2) {
                                  const latlngs = coords.map((c) => [c[1], c[0]]);
                                  haloLine?.setLatLngs(latlngs);
                                  coreLine?.setLatLngs(latlngs);
                                  flowLine?.setLatLngs(latlngs);
                                }
                              })
                              .catch(() => {});
                          }
                          ordered.forEach((s, i) => {
                            const bg = i === 0 ? "#16A34A" : (i === ordered.length - 1 ? "#EA580C" : "#0F172A");
                            const icon = window.L.divIcon({
                              className: "",
                              html: `<div style="width:22px;height:22px;border-radius:50%;background:${bg};color:#fff;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.35);">${i + 1}</div>`,
                              iconSize: [22, 22],
                              iconAnchor: [11, 11],
                            });
                            window.L.marker([Number(s.lat), Number(s.lng)], { icon })
                              .bindTooltip(`${i + 1}. ${s.employee_name || s.etms_employee?.name || "Stop"}`)
                              .addTo(grp);
                          });
                          grp.addTo(m);
                          window.__tvVipLayer = grp;
                          setTimeout(() => {
                            try { m.fitBounds(pts, { paddingTopLeft: [60, 150], paddingBottomRight: [380, 70], maxZoom: 14 }); } catch (_) {}
                          }, 80);
                          m.off("dblclick.__tvVip");
                          m.on("dblclick.__tvVip", () => {
                            setSelectedVipRoute(null);
                            if (window.__tvVipLayer) {
                              try { m.removeLayer(window.__tvVipLayer); } catch (_) {}
                              window.__tvVipLayer = null;
                            }
                          });
                        }}
                        style={{ marginBottom: 6, padding: "8px 10px", borderRadius: 8, border: isLightNoc ? "1px solid #CBD5E1" : "1px solid rgba(255,255,255,0.1)", background: isLightNoc ? "#FFFFFF" : "rgba(15, 23, 42, 0.7)", cursor: "pointer" }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <strong style={{ fontSize: 12, color: isLightNoc ? "#0F172A" : "#F8FAFC" }}>{plate}</strong>
                            <span style={{ fontSize: 9, fontWeight: 800, padding: "1px 5px", borderRadius: 4, background: "#FEF3C7", color: "#B45309", border: "1px solid #F59E0B" }}>VIP</span>
                          </div>
                          <span style={{ fontSize: 9.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, border: isLightNoc ? "1px solid #CBD5E1" : "1px solid rgba(255,255,255,0.2)", color: isLightNoc ? "#475569" : "#94A3B8" }}>
                            {t.fleet_vehicle || t.vehicle ? "IN TRANSIT" : "STANDBY"}
                          </span>
                        </div>
                        <div style={{ marginTop: 3, fontSize: 10.5, color: isLightNoc ? "#475569" : "#94A3B8", display: "flex", justifyContent: "space-between" }}>
                          <span>{model} ({seats}-Seater)</span>
                          <span>{driverName}</span>
                        </div>
                        <div style={{ marginTop: 4, fontSize: 10, color: isLightNoc ? "#64748B" : "#64748B", display: "flex", justifyContent: "space-between" }}>
                          <span>{(t.stops || []).length}/{seats} Pax · VIP Route</span>
                          <span>{t.distance_km || 0} km · {t.est_duration_mins || 15}m</span>
                        </div>
                      </div>
                    );
                  })
                );
              }
              if (filteredVehicles.length === 0 && vipCards.length === 0) {
                return (
                  <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: 11.5 }}>
                    No active units matching filter
                  </div>
                );
              }
              return (
                <>
                  {vipCards.map((t, idx) => {
                    const plate = t.fleet_vehicle?.registration_number || t.vehicle?.registration_number || t.route_name || `VIP Route #${idx + 1}`;
                    const model = t.fleet_vehicle?.model || t.vehicle?.model || "Cab";
                    const seats = t.seats_capacity || t.fleet_vehicle?.seats || 4;
                    const driverName = t.driver?.name || t.fleet_vehicle?.driver?.name || t.vehicle?.driver?.name || t.fleet_vehicle?.driver_name || (t.fleet_vehicle || t.vehicle ? "Chauffeur On-Duty" : "Unassigned Driver");
                    const firstStop = (t.stops || [])[0];
                    return (
                      <div
                        key={t.id || idx}
                        onClick={() => {
                          setSelectedVehicleId?.(null);
                          setSelectedVipRoute(t);
                          setIsDetailDrawerOpen(true);
                          setActiveStopId(null);
                          const m = (typeof mapInstanceRef !== "undefined" && mapInstanceRef?.current) || (typeof mapRef !== "undefined" && mapRef?.current);
                          if (!m || !window.L) return;
                          const rawStops = (t.stops || []).filter((s) => s.lat && s.lng);
                          if (rawStops.length === 0) return;
                          // Nearest-neighbor sort from stop 0 so route never crisscrosses
                          const rem = [...rawStops];
                          const ordered = [rem.shift()];
                          const dSq = (a, b) => (Number(a.lat) - Number(b.lat)) ** 2 + (Number(a.lng) - Number(b.lng)) ** 2;
                          while (rem.length > 0) {
                            const last = ordered[ordered.length - 1];
                            let best = 0;
                            let bestD = dSq(last, rem[0]);
                            for (let i = 1; i < rem.length; i++) {
                              const d = dSq(last, rem[i]);
                              if (d < bestD) { bestD = d; best = i; }
                            }
                            ordered.push(rem.splice(best, 1)[0]);
                          }
                          const pts = ordered.map((s) => [Number(s.lat), Number(s.lng)]);
                          setSelectedVipRoute({ ...t, stops: ordered });
                          if (window.__tvVipLayer) {
                            try { m.removeLayer(window.__tvVipLayer); } catch (_) {}
                          }
                          const grp = window.L.layerGroup();
                          let haloLine = null;
                          let coreLine = null;
                          let flowLine = null;
                          if (pts.length >= 2) {
                            if (!document.getElementById("etms-flow-style")) {
                              const st = document.createElement("style");
                              st.id = "etms-flow-style";
                              st.textContent = "@keyframes etmsFlow { to { stroke-dashoffset: -40; } } .etms-flow-line { animation: etmsFlow 1.2s linear infinite; }";
                              document.head.appendChild(st);
                            }
                            const routePts = pts;
                            haloLine = window.L.polyline(routePts, { color: "#F59E0B", weight: 10, opacity: 0.35 }).addTo(grp);
                            coreLine = window.L.polyline(routePts, { color: "#F59E0B", weight: 5, opacity: 0.95 }).addTo(grp);
                            flowLine = window.L.polyline(routePts, { color: isLightNoc ? "#0F172A" : "#FFFFFF", weight: 2.5, opacity: 0.95, dashArray: "8, 12", className: "etms-flow-line" }).addTo(grp);
                            const coordStr = routePts.map((p) => `${p[1]},${p[0]}`).join(";");
                            fetch(`https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`)
                              .then((r) => r.json())
                              .then((data) => {
                                const coords = data?.routes?.[0]?.geometry?.coordinates;
                                if (Array.isArray(coords) && coords.length >= 2) {
                                  const latlngs = coords.map((c) => [c[1], c[0]]);
                                  haloLine?.setLatLngs(latlngs);
                                  coreLine?.setLatLngs(latlngs);
                                  flowLine?.setLatLngs(latlngs);
                                }
                              })
                              .catch(() => {});
                          }
                          ordered.forEach((s, i) => {
                            const bg = i === 0 ? "#16A34A" : (i === ordered.length - 1 ? "#EA580C" : "#0F172A");
                            const icon = window.L.divIcon({
                              className: "",
                              html: `<div style="width:22px;height:22px;border-radius:50%;background:${bg};color:#fff;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.35);">${i + 1}</div>`,
                              iconSize: [22, 22],
                              iconAnchor: [11, 11],
                            });
                            window.L.marker([Number(s.lat), Number(s.lng)], { icon })
                              .bindTooltip(`${i + 1}. ${s.employee_name || s.etms_employee?.name || "Stop"}`)
                              .addTo(grp);
                          });
                          grp.addTo(m);
                          window.__tvVipLayer = grp;
                          setTimeout(() => {
                            try { m.fitBounds(pts, { paddingTopLeft: [60, 150], paddingBottomRight: [380, 70], maxZoom: 14 }); } catch (_) {}
                          }, 80);
                          m.off("dblclick.__tvVip");
                          m.on("dblclick.__tvVip", () => {
                            setSelectedVipRoute(null);
                            if (window.__tvVipLayer) {
                              try { m.removeLayer(window.__tvVipLayer); } catch (_) {}
                              window.__tvVipLayer = null;
                            }
                          });
                        }}
                        style={{ marginBottom: 6, padding: "8px 10px", borderRadius: 8, border: isLightNoc ? "1px solid #CBD5E1" : "1px solid rgba(255,255,255,0.1)", background: isLightNoc ? "#FFFFFF" : "rgba(15, 23, 42, 0.7)", cursor: "pointer" }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <strong style={{ fontSize: 12, color: isLightNoc ? "#0F172A" : "#F8FAFC" }}>{plate}</strong>
                            <span style={{ fontSize: 9, fontWeight: 800, padding: "1px 5px", borderRadius: 4, background: "#FEF3C7", color: "#B45309", border: "1px solid #F59E0B" }}>VIP</span>
                          </div>
                          <span style={{ fontSize: 9.5, fontWeight: 700, padding: "1px 6px", borderRadius: 4, border: isLightNoc ? "1px solid #CBD5E1" : "1px solid rgba(255,255,255,0.2)", color: isLightNoc ? "#475569" : "#94A3B8" }}>
                            {t.fleet_vehicle || t.vehicle ? "IN TRANSIT" : "STANDBY"}
                          </span>
                        </div>
                        <div style={{ marginTop: 3, fontSize: 10.5, color: isLightNoc ? "#475569" : "#94A3B8", display: "flex", justifyContent: "space-between" }}>
                          <span>{model} ({seats}-Seater)</span>
                          <span>{driverName}</span>
                        </div>
                        <div style={{ marginTop: 4, fontSize: 10, color: isLightNoc ? "#64748B" : "#64748B", display: "flex", justifyContent: "space-between" }}>
                          <span>{(t.stops || []).length}/{seats} Pax · VIP Route</span>
                          <span>{t.distance_km || 0} km · {t.est_duration_mins || 15}m</span>
                        </div>
                      </div>
                    );
                  })}
                  {filteredVehicles
                    .slice(0, 60)
                .filter((v) => {
                  if (activeRightTab === "corporate") return v.stream === "corporate";
                  if (activeRightTab === "rental") return v.stream === "rental";
                  return true;
                })
                .map((v) => {
                  const isCorp = v.stream === "corporate";
                  const isSelected = selectedVehicleId === v.id;
                  const cardColor = v.palette?.stroke || v.badge_color || "#38bdf8";

                  return (
                    <div
                      key={v.id}
                      onClick={() => handleFocusVehicle(v)}
                      style={{
                        background: isSelected
                          ? (isLightNoc ? "#eff6ff" : `${cardColor}22`)
                          : (isLightNoc ? "#ffffff" : "rgba(255,255,255,0.02)"),
                        border: isSelected
                          ? (isLightNoc ? "1.5px solid #1d4ed8" : `1.5px solid ${cardColor}`)
                          : (isLightNoc ? "1px solid #e2e8f0" : "1px solid rgba(255,255,255,0.08)"),
                        boxShadow: isSelected ? (isLightNoc ? "0 2px 10px rgba(29, 78, 216, 0.14)" : `0 0 14px ${cardColor}40`) : "none",
                        borderRadius: 7,
                        padding: "8px 10px",
                        cursor: "pointer",
                        transition: "all 0.15s ease",
                      }}
                    >
                      {/* Card Top: Reg No & Status Badge */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                          <span
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: "50%",
                              background: cardColor,
                              boxShadow: `0 0 7px ${cardColor}`,
                              flexShrink: 0,
                            }}
                          />
                          <span style={{ fontSize: 12.5, fontWeight: 900, color: isLightNoc ? "#0f172a" : "#ffffff", letterSpacing: "0.03em" }}>
                            {v.reg_no}
                          </span>
                          {isSelected && (
                            <span style={{ fontSize: 8.5, background: isLightNoc ? "#1d4ed8" : cardColor, color: isLightNoc ? "#ffffff" : "#080c16", padding: "1px 5px", borderRadius: 3, fontWeight: 900 }}>
                              COCKPIT OPEN
                            </span>
                          )}
                        </div>
                        <span
                          style={{
                            background: `${v.badge_color}20`,
                            color: v.badge_color,
                            border: `1px solid ${v.badge_color}50`,
                            fontSize: 9,
                            fontWeight: 800,
                            padding: "1px 6px",
                            borderRadius: 4,
                            letterSpacing: "0.04em",
                            textTransform: "uppercase",
                          }}
                        >
                          {v.status_label}
                        </span>
                      </div>

                      {/* Card Middle: Model & Driver/Location */}
                      <div style={{ fontSize: 10.5, color: "#94a3b8", marginTop: 4, display: "flex", justifyContent: "space-between" }}>
                        <span style={{ color: "#cbd5e1" }}>{v.model}</span>
                        <span style={{ color: "#94a3b8", maxWidth: "55%", textAlign: "right", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {isCorp ? v.driver_name : v.is_on_rent ? v.booking_no : v.home_location}
                        </span>
                      </div>

                      {/* Card Bottom: Telemetry */}
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginTop: 5,
                          paddingTop: 5,
                          borderTop: "1px solid rgba(255,255,255,0.05)",
                          fontSize: 10,
                        }}
                      >
                        <span style={{ color: cardColor, fontWeight: 800, display: "flex", alignItems: "center", gap: 4 }}>
                          {isCorp ? (
                            <>
                              <span>{`${v.passengers_count} Staff`}</span>
                              <span style={{ color: "#64748b" }}>·</span>
                              <span style={{ color: (v.direction || "logout") === "logout" ? "#fb923c" : "#38bdf8", fontSize: 9 }}>
                                {(v.direction || "logout") === "logout" ? "Drop" : "Pickup"}
                              </span>
                            </>
                          ) : (
                            v.is_on_rent ? "Self-Drive" : "Standby"
                          )}
                        </span>
                        <span
                          style={{
                            fontWeight: 700,
                            fontVariantNumeric: "tabular-nums",
                            color: v.speed_kmh > 80 ? "#ef4444" : v.speed_kmh > 0 ? "#22c55e" : "#64748b",
                          }}
                        >
                          {v.speed_kmh > 0 ? `${v.speed_kmh} km/h` : "Halted · 0 km/h"}
                        </span>
                      </div>
                    </div>
                  );
                })}
                </>
              );
            })()}
          </div>

          {/* Bottom Alarms Ticker Strip */}
          <div
            style={{
              padding: "8px 12px",
              background: isLightNoc ? "#FFFFFF" : "#0B1220",
              borderTop: isLightNoc ? "1px solid #E2E8F0" : "1px solid rgba(255,255,255,0.08)",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
              <div style={{ fontSize: 9.5, fontWeight: 800, color: criticalAlertsList.length > 0 ? "#ef4444" : (isLightNoc ? "#64748B" : "#94a3b8"), textTransform: "uppercase", letterSpacing: "0.05em" }}>
                System Alarms ({criticalAlertsList.length})
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setSoundEnabled((s) => !s)}
                  title={soundEnabled ? "Mute NOC Alert Audio" : "Unmute NOC Alert Audio"}
                  style={{ background: "transparent", border: "none", color: isLightNoc ? "#64748B" : "#94A3B8", cursor: "pointer", display: "inline-flex", alignItems: "center", padding: 2 }}
                >
                  {soundEnabled ? (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
                  ) : (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveRightTab("alerts")}
                  style={{ background: "transparent", border: "none", color: "#0284c7", fontSize: 9.5, cursor: "pointer", fontWeight: 700 }}
                >
                  View All ›
                </button>
              </div>
            </div>
            {criticalAlertsList.length > 0 ? (
              <div
                style={{
                  fontSize: 10.5,
                  color: "#fca5a5",
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {criticalAlertsList[0].title}
              </div>
            ) : (
              <div style={{ fontSize: 10, color: "#22c55e", display: "flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 5, height: 5, borderRadius: "50%", background: "#22c55e", boxShadow: "0 0 5px #22c55e" }} />
                <span>All fleet parameters nominal</span>
              </div>
            )}
            {selectedVipRoute && isDetailDrawerOpen && (() => {
              const vPlate = selectedVipRoute.fleet_vehicle?.registration_number || selectedVipRoute.vehicle?.registration_number || "Unassigned Cab";
              const vModel = selectedVipRoute.fleet_vehicle?.model || selectedVipRoute.vehicle?.model || "Standard Cab";
              const vSeats = selectedVipRoute.seats_capacity || selectedVipRoute.fleet_vehicle?.seats || 4;
              const dName = selectedVipRoute.driver?.name || selectedVipRoute.fleet_vehicle?.driver?.name || selectedVipRoute.fleet_vehicle?.driver_name || "Chauffeur On-Duty";
              const dPhone = selectedVipRoute.driver?.phone_number || selectedVipRoute.fleet_vehicle?.driver?.phone_number || "-";
              const vStops = selectedVipRoute.stops || [];
              return (
                <div style={{ position: "fixed", top: 68, left: 16, width: 340, maxHeight: "calc(100vh - 96px)", overflowY: "auto", zIndex: 1200, background: isLightNoc ? "#FFFFFF" : "#0F172A", border: "1px solid #F59E0B", borderRadius: 10, padding: 12, boxShadow: "0 10px 30px rgba(0,0,0,0.4)", color: isLightNoc ? "#0F172A" : "#F8FAFC" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingBottom: 8, borderBottom: "1px solid rgba(245, 158, 11, 0.25)" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <strong style={{ fontSize: 12.5, letterSpacing: "0.02em" }}>{selectedVipRoute.route_name || "VIP ROUTE"}</strong>
                      <span style={{ fontSize: 9, fontWeight: 800, padding: "1px 5px", borderRadius: 4, background: "#FEF3C7", color: "#B45309", border: "1px solid #F59E0B" }}>VIP</span>
                    </div>
                    <button type="button" onClick={() => setIsDetailDrawerOpen(false)} style={{ background: "none", border: "none", color: "#94A3B8", fontSize: 16, fontWeight: 800, cursor: "pointer" }}>×</button>
                  </div>

                  <div style={{ marginTop: 10, display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <div>
                      <div style={{ fontSize: 15, fontWeight: 800 }}>{vPlate}</div>
                      <div style={{ fontSize: 10.5, color: "#94A3B8" }}>{vModel} ({vSeats}-Seater)</div>
                    </div>
                    <span style={{ fontSize: 9.5, fontWeight: 700, padding: "2px 7px", borderRadius: 4, border: "1px solid #F59E0B", color: "#F59E0B" }}>IN TRANSIT</span>
                  </div>

                  <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.08)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div>
                      <div style={{ fontSize: 9, fontWeight: 700, color: "#94A3B8", letterSpacing: "0.05em" }}>CHAUFFEUR</div>
                      <div style={{ fontSize: 12, fontWeight: 700 }}>{dName}</div>
                      <div style={{ fontSize: 10.5, color: "#94A3B8" }}>{dPhone}</div>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <a href={dPhone !== "-" ? `tel:${dPhone}` : "#"} style={{ padding: "4px 8px", borderRadius: 5, border: "1px solid #16A34A", color: "#22C55E", fontSize: 10.5, fontWeight: 700, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                        Call
                      </a>
                    </div>
                  </div>

                  <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 5 }}>
                    {[
                      { label: "DISTANCE", val: `${selectedVipRoute.distance_km || 0} km` },
                      { label: "RUN TIME", val: `${selectedVipRoute.est_duration_mins || 15}m` },
                      { label: "VIP PAX", val: `${vStops.length}/${vSeats}` },
                      { label: "STATUS", val: "VIP" },
                    ].map((m) => (
                      <div key={m.label} style={{ padding: "6px 4px", borderRadius: 6, background: isLightNoc ? "#FFFBEB" : "rgba(245, 158, 11, 0.08)", border: "1px solid rgba(245, 158, 11, 0.25)", textAlign: "center" }}>
                        <div style={{ fontSize: 8.5, fontWeight: 700, color: "#94A3B8" }}>{m.label}</div>
                        <div style={{ fontSize: 11.5, fontWeight: 800, color: "#F59E0B", marginTop: 2 }}>{m.val}</div>
                      </div>
                    ))}
                  </div>

                  <div style={{ marginTop: 10, fontSize: 9.5, fontWeight: 700, color: "#94A3B8", display: "flex", justifyContent: "space-between" }}>
                    <span>VIP MANIFEST</span>
                    <span>{vStops.length} Stops</span>
                  </div>
                  <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 5 }}>
                    {vStops.map((s, i) => {
                      const coordKey = s.lat && s.lng ? `${Number(s.lat).toFixed(4)},${Number(s.lng).toFixed(4)}` : "";
                      const geoName = coordKey ? vipGeoNames[coordKey] : "";
                      const rawAddr = s.address || s.etms_employee?.pickup_point || "";
                      const fromLabel = rawAddr.includes("->") ? rawAddr.split("->")[0].trim() : "Campus Hub";
                      return (
                        <div
                          key={s.id || i}
                          onClick={() => {
                            const m = (typeof mapInstanceRef !== "undefined" && mapInstanceRef?.current) || (typeof mapRef !== "undefined" && mapRef?.current);
                            if (m && s.lat && s.lng) m.setView([Number(s.lat), Number(s.lng)], 16, { animate: true });
                          }}
                          style={{ padding: "6px 8px", borderRadius: 6, border: isLightNoc ? "1px solid #E2E8F0" : "1px solid rgba(255,255,255,0.1)", background: isLightNoc ? "#F8FAFC" : "rgba(255,255,255,0.04)", fontSize: 11, cursor: "pointer" }}
                        >
                          <div style={{ fontWeight: 700 }}>{i + 1}. {s.employee_name || s.etms_employee?.name || "Stop"}</div>
                          <div style={{ fontSize: 10, color: "#94A3B8", marginTop: 2 }}>
                            <span style={{ color: "#CBD5E1", fontWeight: 600 }}>From:</span> {fromLabel} → <span style={{ color: "#F59E0B", fontWeight: 600 }}>To:</span> {geoName || coordKey || rawAddr || "-"}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div style={{ marginTop: 10, display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => {
                        const m = (typeof mapInstanceRef !== "undefined" && mapInstanceRef?.current) || (typeof mapRef !== "undefined" && mapRef?.current);
                        const pts = vStops.filter((s) => s.lat && s.lng).map((s) => [Number(s.lat), Number(s.lng)]);
                        if (m && pts.length > 0) m.fitBounds(pts, { paddingTopLeft: [60, 150], paddingBottomRight: [380, 70], maxZoom: 14 });
                      }}
                      style={{ flex: 1, height: 30, borderRadius: 6, border: "1px solid #F59E0B", background: "rgba(245, 158, 11, 0.12)", color: "#F59E0B", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                    >
                      Fit Corridor Map
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsDetailDrawerOpen(false)}
                      style={{ height: 30, padding: "0 10px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.15)", background: "transparent", color: "#94A3B8", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={() => { setSelectedVehicleId(null); setSelectedVipRoute(null); setActiveStopId(null); setIsDetailDrawerOpen(false); }}
                      style={{ height: 30, padding: "0 10px", borderRadius: 6, border: "1px solid rgba(239, 68, 68, 0.35)", background: "rgba(239, 68, 68, 0.1)", color: "#ef4444", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
                    >
                      Show All Routes
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      </div>
    </div>
  );
}
