
import React, { useState, useEffect, useMemo, useRef, Suspense, lazy } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { statusPill, VehicleBadge, fmtPhone, EscortPill, OtpBadge } from "./_shared.jsx";
import {
  SvgSun,
  SvgMoon,
  SvgMessage,
  SvgCopy,
  SvgRadar,
  SvgBolt,
  SvgPin,
  SvgCompass,
  SvgPhone,
  SvgSos,
  SvgWarning,
  SvgCheck,
  SvgCar,
  SvgPlay,
  SvgFlag,
  SvgMap,
} from "./components/DispatcherIcons.jsx";
const EtmsDriverLeafletMapLazy = lazy(() => import("./EtmsDriverLeafletMap.jsx"));
const EtmsDriverLeafletMap = (props) => (
  <Suspense fallback={<div style={{ height: 220, display: "grid", placeItems: "center", color: "var(--text-3)", fontSize: 12 }}>Loading map…</div>}>
    <EtmsDriverLeafletMapLazy {...props} />
  </Suspense>
);
import { enqueueGpsPing, flushGpsQueue, getOfflineQueueCount } from "./etmsOfflineQueue.js";
import "./etms.css";

const fmtTimeShort = (t) => (t ? new Date(t).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true }) : "-");
const mapsNavHref = (lat, lng, addr) => {
  if (lat && lng) return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr || "Ahmedabad")}`;
};

const getEmpName = (s) => s?.etms_employee?.name || s?.employee_name || s?.passenger_name || (s?.employee_id ? `Passenger #${s.employee_id}` : "Passenger");
const getEmpPhone = (s) => s?.etms_employee?.phone || s?.phone || "9876500000";
const getEmpGender = (s) => s?.etms_employee?.gender || s?.gender || "M";

function calcDistanceMeters(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null;
  const R = 6371e3;
  const p1 = (Number(lat1) * Math.PI) / 180;
  const p2 = (Number(lat2) * Math.PI) / 180;
  const dp = ((Number(lat2) - Number(lat1)) * Math.PI) / 180;
  const dl = ((Number(lon2) - Number(lon1)) * Math.PI) / 180;
  const a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export default function EtmsDriverMobile({ standalone: propStandalone = false }) {
  const isStandalone = propStandalone || 
    (typeof window !== "undefined" && (
      window.location.pathname.startsWith("/m/") || 
      window.location.pathname.startsWith("/driver") ||
      new URLSearchParams(window.location.search).get("mobile") === "1" ||
      new URLSearchParams(window.location.search).get("standalone") === "1"
    ));
  const [selectedTripId, setSelectedTripId] = useState(() => {
    if (typeof window !== "undefined" && window.location?.search) {
      const q = new URLSearchParams(window.location.search);
      const tid = q.get("trip_id") || q.get("trip");
      if (tid) return Number(tid);
    }
    return null;
  });
  const [isPhoneFrame, setIsPhoneFrame] = useState(true);
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);

  // Sync offline IndexedDB GPS queue automatically when 4G/network restores
  useEffect(() => {
    let active = true;
    const syncQueue = async () => {
      const count = await getOfflineQueueCount();
      if (active) setOfflineQueueCount(count);
      if (count > 0 && navigator.onLine !== false) {
        const flushed = await flushGpsQueue((pings) =>
          api("/etms/gps", { method: "POST", body: { pings } })
        );
        if (flushed > 0 && active) {
          setOfflineQueueCount(await getOfflineQueueCount());
          showToast(`📡 Synced ${flushed} offline GPS pings from dead-zone buffer`);
        }
      }
    };
    syncQueue();
    window.addEventListener("online", syncQueue);
    return () => {
      active = false;
      window.removeEventListener("online", syncQueue);
    };
  }, []);
  const [phoneTheme, setPhoneTheme] = useState("day"); // "day" | "night"
  const [driverViewTab, setDriverViewTab] = useState("sheet"); // "sheet" | "map"
  const [driverMapModalOpen, setDriverMapModalOpen] = useState(false);
  const [otpModalStop, setOtpModalStop] = useState(null);
  const [otpInput, setOtpInput] = useState("");
  const [otpErr, setOtpErr] = useState("");
  const [breakdownModalOpen, setBreakdownModalOpen] = useState(false);
  const [breakdownReason, setBreakdownReason] = useState("tyre_puncture");
  const [breakdownNotes, setBreakdownNotes] = useState("");
  const [handoverModalOpen, setHandoverModalOpen] = useState(false);
  const [handoverOtpInput, setHandoverOtpInput] = useState("");
  const [handoverErr, setHandoverErr] = useState("");
  const [unresolvedModalOpen, setUnresolvedModalOpen] = useState(false);
  const [normalCompleteModalOpen, setNormalCompleteModalOpen] = useState(false);
  const [earlyTerminationReason, setEarlyTerminationReason] = useState("Vehicle Breakdown / Mechanical Halt");
  const [earlyTerminationNotes, setEarlyTerminationNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [successToast, setSuccessToast] = useState("");
  const [autoDrive, setAutoDrive] = useState(false);
  const [realGpsActive, setRealGpsActive] = useState(false);
  const [realGpsCoords, setRealGpsCoords] = useState(null);
  const [showCoordTester, setShowCoordTester] = useState(false);
  const [customLat, setCustomLat] = useState("");
  const [customLng, setCustomLng] = useState("");
  const [customSpeed, setCustomSpeed] = useState("42");
  const [clock, setClock] = useState(new Date());

  // Wait timer state for no-show grace period (120 seconds)
  const [waitTimers, setWaitTimers] = useState({}); // { [stopId]: startedAtTimestamp }
  const [timerSecondsLeft, setTimerSecondsLeft] = useState({});
  const [noShowPhotoData, setNoShowPhotoData] = useState({}); // { [stopId]: dataUrl }

  const handleNoShowPhotoSelect = (stopId, file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 640 / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        setNoShowPhotoData((prev) => ({ ...prev, [stopId]: canvas.toDataURL("image/jpeg", 0.72) }));
        showToast("📷 Gate proof photo attached!");
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  // Clock tick
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Fetch available trips for driver (includes planned corridors, dispatched, and active trips)
  const tripsQ = useAsync(() => api("/etms/trips?status=planned,allocated,dispatched,arriving,on_trip,breakdown_halted,rescue_dispatched,completed"), []);
  const availableTrips = tripsQ.data?.trips || [];

  // Fetch active trip details - loads active trip even if selectedTripId is not set yet
  const activeQ = useAsync(
    () => api(`/etms/driver/active-trip${selectedTripId ? `?trip_id=${selectedTripId}` : ""}`),
    [selectedTripId]
  );
  const trip = activeQ.data?.trip;

  // Auto-sync selectedTripId with returned trip or availableTrips
  useEffect(() => {
    if (!selectedTripId) {
      if (trip?.id) setSelectedTripId(trip.id);
      else if (availableTrips.length > 0) setSelectedTripId(availableTrips[0].id);
    }
  }, [trip?.id, availableTrips.length, selectedTripId]);
  const stops = trip?.etms_trip_stops || [];
  const driver = trip?.driver || {};
  const vehicle = trip?.fleet_vehicle || {};
  const shift = trip?.etms_shift || {};
  const isNight = !!trip?.is_night;
  const hasAssignedChauffeur = !!(trip?.driver_id && (trip?.fleet_vehicle_id || trip?.vehicle_id));
  const totalPax = stops.length;
  const vehSeats = Number(vehicle?.seats) || Number(trip?.seats_total) || 4;
  const isDriverOverload = totalPax > vehSeats;

  // Next pending stop
  const currentStop = useMemo(() => {
    return stops.find((s) => s.boarding_status === "pending") || null;
  }, [stops]);

  const currentDriverLat = realGpsCoords?.lat || (customLat ? Number(customLat) : null);
  const currentDriverLng = realGpsCoords?.lng || (customLng ? Number(customLng) : null);
  const stopDistMeters = (currentDriverLat && currentStop?.lat)
    ? calcDistanceMeters(currentDriverLat, currentDriverLng, Number(currentStop.lat), Number(currentStop.lng))
    : null;
  const isWithinGeofence = stopDistMeters == null || stopDistMeters <= 200;

  // 120s countdown ticker
  useEffect(() => {
    const interval = setInterval(() => {
      setTimerSecondsLeft((prev) => {
        const next = { ...prev };
        Object.keys(waitTimers).forEach((stopId) => {
          const started = waitTimers[stopId];
          const elapsed = Math.floor((Date.now() - started) / 1000);
          const remain = Math.max(0, 120 - elapsed);
          next[stopId] = remain;
        });
        return next;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [waitTimers]);

  // Auto-drive simulation loop
  useEffect(() => {
    if (!autoDrive || !trip) return;
    const interval = setInterval(async () => {
      try {
        await api(`/etms/trips/${trip.id}/simulate-gps`, { method: "POST" });
        showToast("⚡ GPS Ping sent · Radar updated");
      } catch (_) {}
    }, 6000);
    return () => clearInterval(interval);
  }, [autoDrive, trip]);

  // Real Hardware / Mobile Device Satellite Geolocation Stream
  useEffect(() => {
    if (!realGpsActive || !navigator.geolocation) return;

    const watchId = navigator.geolocation.watchPosition(
      async (pos) => {
        const { latitude, longitude, speed, heading, accuracy } = pos.coords;
        const speedKmph = speed != null && !isNaN(speed) ? Math.round(speed * 3.6) : 0;
        const head = heading != null && !isNaN(heading) ? Math.round(heading) : 0;
        setRealGpsCoords({
          lat: latitude,
          lng: longitude,
          speed: speedKmph,
          heading: head,
          accuracy: Math.round(accuracy || 0),
          time: new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true }),
        });

        const gpsPayload = {
          trip_id: trip?.id || 101,
          driver_id: trip?.driver_id || driver.id || 201,
          corridor_id: "CORR-01",
          lat: latitude,
          lng: longitude,
          speed_kmph: speedKmph,
          heading: head,
          recorded_at: new Date().toISOString(),
        };

        try {
          if (navigator.onLine === false) throw new Error("Offline");
          await api("/etms/gps", {
            method: "POST",
            body: gpsPayload,
          });
          if (offlineQueueCount > 0) {
            const flushed = await flushGpsQueue((pings) =>
              api("/etms/gps", { method: "POST", body: { pings } })
            );
            if (flushed > 0) setOfflineQueueCount(await getOfflineQueueCount());
          }
          showToast(`🛰️ Live Device GPS: ${latitude.toFixed(4)}, ${longitude.toFixed(4)} (${speedKmph} km/h)`);
        } catch (e) {
          await enqueueGpsPing(gpsPayload);
          const cnt = await getOfflineQueueCount();
          setOfflineQueueCount(cnt);
          showToast(`📴 Offline Dead-Zone: Buffered GPS ping locally (${cnt} queued)`);
        }
      },
      (err) => {
        alert("GPS Access Error: " + err.message + ". Please allow location permission in your browser.");
        setRealGpsActive(false);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [realGpsActive, trip, driver]);

  // Apply custom coordinate or landmark preset to Ramesh's cab
  const handleApplyCustomGps = async (presetLat, presetLng) => {
    const lat = presetLat != null ? Number(presetLat) : Number(customLat);
    const lng = presetLng != null ? Number(presetLng) : Number(customLng);
    if (!lat || !lng) {
      alert("Please enter valid Latitude and Longitude (e.g. 23.1952, 72.6178)");
      return;
    }
    const speed = Number(customSpeed) || 0;
    try {
      await api("/etms/gps", {
        method: "POST",
        body: {
          trip_id: trip?.id || 101,
          driver_id: trip?.driver_id || driver.id || 201,
          corridor_id: "CORR-01",
          lat,
          lng,
          speed_kmph: speed,
          heading: 90,
          recorded_at: new Date().toISOString(),
        },
      });
      showToast(`📍 GPS Broadcasted: ${lat.toFixed(4)}, ${lng.toFixed(4)} at ${speed} km/h`);
      if (presetLat != null) {
        setCustomLat(String(presetLat));
        setCustomLng(String(presetLng));
      }
    } catch (e) {
      alert("GPS broadcast failed: " + e.message);
    }
  };

  const showToast = (msg) => {
    setSuccessToast(msg);
    setTimeout(() => setSuccessToast(""), 4000);
  };

  // Start Trip
  const handleStartTrip = async () => {
    if (!trip) return;
    if (isDriverOverload) {
      alert(`Hard Capacity Gate: Cannot start Trip #${trip.id}! ${totalPax} passengers assigned exceeds vehicle capacity of ${vehSeats} seats (${vehicle?.registration_number || "cab"}). Please contact the Transport Desk to reassign.`);
      return;
    }
    setBusy(true);
    try {
      await api(`/etms/trips/${trip.id}/start`, { method: "POST", body: { lat: 23.0338, lng: 72.5126 } });
      showToast("🚀 Trip Started! Duty open and GPS live.");
      activeQ.reload();
      tripsQ.reload();
    } catch (e) {
      alert("Start failed: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  // Intelligent End Trip Gate: checks for unresolved pending passengers
  const handleEndTrip = () => {
    if (!trip) return;
    const pending = stops.filter((s) => s.boarding_status === "pending");
    if (pending.length > 0) {
      setUnresolvedModalOpen(true);
    } else {
      setNormalCompleteModalOpen(true);
    }
  };

  const handleExecuteEndTrip = async (pendingAction = null, reasonText = null) => {
    if (!trip) return;
    setBusy(true);
    try {
      await api(`/etms/trips/${trip.id}/end`, {
        method: "POST",
        body: {
          lat: realGpsCoords?.lat || customLat || 23.208,
          lng: realGpsCoords?.lng || customLng || 72.632,
          pending_action: pendingAction,
          reason: reasonText,
        },
      });
      setUnresolvedModalOpen(false);
      setNormalCompleteModalOpen(false);
      showToast("🏁 Trip Completed! Boarded passengers safely dropped at Campus Hub.");
      activeQ.reload();
      tripsQ.reload();
    } catch (e) {
      alert("End trip failed: " + (e.message || "Failed"));
    } finally {
      setBusy(false);
    }
  };

  const handleResetTestTrip = async () => {
    if (!trip?.id && !selectedTripId) return;
    const tId = trip?.id || selectedTripId || 6;
    setBusy(true);
    try {
      await api(`/etms/trips/${tId}/reset-test`, { method: "POST" });
      showToast(`🔄 Trip #${tId} Reset to Active Run (Tanisha Mid-Route, Atul Boarded, Farhan No-Show, Om Pending)`);
      activeQ.reload();
      tripsQ.reload();
    } catch (e) {
      alert("Reset error: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  // Mark Arrival & Start 120s Wait Timer (with Geofence check)
  const handleArrive = async (stopId) => {
    if (!isWithinGeofence && stopDistMeters != null) {
      const distStr = stopDistMeters >= 1000 ? `${(stopDistMeters / 1000).toFixed(1)} km` : `${stopDistMeters} meters`;
      if (!window.confirm(`⚠️ Geofence Lockout Warning:\n\nYour cab is currently ${distStr} away from passenger's pickup location (200m geofence required).\n\nDo you want to override and start the 120s timer for testing/simulation?`)) {
        return;
      }
    }
    setBusy(true);
    try {
      await api(`/etms/driver/stops/${stopId}/arrive`, { method: "POST" });
      setWaitTimers((prev) => ({ ...prev, [stopId]: Date.now() }));
      showToast("📍 Arrived at pickup spot! 120s grace timer started.");
      activeQ.reload();
    } catch (e) {
      alert("Arrival notice: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  // Verify OTP & Board Passenger
  const handleVerifyOtp = async () => {
    if (!otpInput.trim() || !otpModalStop) return;
    setOtpErr("");
    setBusy(true);
    try {
      await api(`/etms/stops/${otpModalStop.id}/board`, {
        method: "POST",
        body: { otp: otpInput.trim(), lat: 23.0338, lng: 72.5126 },
      });
      showToast(`✓ Passenger ${getEmpName(otpModalStop)} Boarded!`);
      setOtpModalStop(null);
      setOtpInput("");
      activeQ.reload();
    } catch (e) {
      setOtpErr(e.message || "Invalid OTP code. Please check with passenger.");
    } finally {
      setBusy(false);
    }
  };

  // Mark Passenger No-Show (Only permitted after 120 seconds)
  const handleNoShow = async (stopId) => {
    const remain = timerSecondsLeft[stopId];
    if (remain != null && remain > 0) {
      alert(`MoveInSync Mandate: You must wait ${remain} more seconds before marking No-Show.`);
      return;
    }
    if (!window.confirm("Confirm No-Show? Passenger did not arrive within 120-second grace period.")) return;
    setBusy(true);
    try {
      await api(`/etms/stops/${stopId}/no-show`, {
        method: "POST",
        body: {
          reason: "Grace period elapsed. Passenger did not arrive at pickup point.",
          photo_url: noShowPhotoData[stopId] || null,
          lat: realGpsCoords?.lat ?? null,
          lng: realGpsCoords?.lng ?? null,
        },
      });
      showToast(noShowPhotoData[stopId] ? "✓ No-Show logged with Gate Photo Proof." : "Passenger marked as No-Show.");
      activeQ.reload();
    } catch (e) {
      alert("No-Show notice: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  // Drop Passenger (for logout trips)
  const handleDrop = async (stopId) => {
    setBusy(true);
    try {
      await api(`/etms/stops/${stopId}/drop`, { method: "POST", body: { lat: 23.0338, lng: 72.5126 } });
      showToast("✓ Passenger dropped safely!");
      activeQ.reload();
    } catch (e) {
      alert("Drop failed: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  // Driver SOS Emergency
  const handleDriverSos = async () => {
    if (!window.confirm("🚨 TRIGGER EMERGENCY SOS?\nThis will alert Control Room & Police immediately!")) return;
    try {
      await api("/etms/sos/simulate-trigger", {
        method: "POST",
        body: {
          trip_id: trip?.id,
          kind: "driver",
          note: `Driver ${driver.name || "Cab"} raised SOS from smartphone cockpit.`,
        },
      });
      alert("🚨 EMERGENCY SOS TRIGGERED! Control room tower has dispatched response.");
    } catch (e) {
      alert("SOS failed: " + e.message);
    }
  };

  // Manual GPS Ping
  const handleEmitGps = async () => {
    if (!trip) return;
    try {
      const res = await api(`/etms/trips/${trip.id}/simulate-gps`, { method: "POST" });
      showToast(`⚡ GPS Ping sent: ${res.speed_kmph} km/h (Control Tower updated)`);
    } catch (e) {
      alert("Ping failed: " + e.message);
    }
  };

  const handleReportBreakdown = async () => {
    if (!trip?.id) return;
    setBusy(true);
    try {
      await api(`/etms/trips/${trip.id}/report-breakdown`, {
        method: "POST",
        body: {
          reason: breakdownReason,
          notes: breakdownNotes.trim() || (breakdownReason === "tyre_puncture" ? "Flat tyre on highway shoulder" : "Mechanical breakdown on route"),
          lat: realGpsCoords?.lat || customLat || 23.1842,
          lng: realGpsCoords?.lng || customLng || 72.6201,
        },
      });
      setBreakdownModalOpen(false);
      showToast("🛑 Breakdown reported! Control Tower & Auto-Rescue radar active.");
      activeQ.reload();
      tripsQ.reload();
    } catch (e) {
      alert("Breakdown report error: " + (e.message || "Failed"));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmHandover = async () => {
    if (!trip?.id || !handoverOtpInput.trim()) return;
    setHandoverErr("");
    setBusy(true);
    try {
      await api(`/etms/trips/${trip.id}/confirm-handover`, {
        method: "POST",
        body: { handover_otp: handoverOtpInput.trim() },
      });
      setHandoverModalOpen(false);
      setHandoverOtpInput("");
      showToast("🤝 Passenger transfer verified! Rescue run underway to Campus.");
      activeQ.reload();
      tripsQ.reload();
    } catch (e) {
      setHandoverErr(e.message || "Invalid Handover OTP.");
    } finally {
      setBusy(false);
    }
  };

  const isNightMode = phoneTheme === "night";
  const theme = {
    bg: isNightMode ? "#090d16" : "#ffffff",
    bodyBg: isNightMode ? "#0b1222" : "#f8fafc",
    headerBg: isNightMode ? "#0b1222" : "#ffffff",
    headerBorder: isNightMode ? "rgba(255,255,255,0.08)" : "#e2e8f0",
    cardBg: isNightMode ? "#0b1426" : "#ffffff",
    cardBorder: isNightMode ? "#0284c7" : "#e2e8f0",
    textMain: isNightMode ? "#f8fafc" : "#0f172a",
    textSub: isNightMode ? "#94a3b8" : "#64748b",
    textMuted: isNightMode ? "#64748b" : "#94a3b8",
    statusBarBg: isNightMode ? "#0b1222" : "#f8fafc",
    statusBarBorder: isNightMode ? "rgba(255,255,255,0.08)" : "#e2e8f0",
    statusBarText: isNightMode ? "#94a3b8" : "#0f172a",
    notchBg: isNightMode ? "#020617" : "#0f172a",
    stripBg: isNightMode ? "#0f172a" : "#f8fafc",
    stripBorder: isNightMode ? "rgba(255,255,255,0.06)" : "#e2e8f0",
    tabBarBg: isNightMode ? "rgba(255,255,255,0.06)" : "#f1f5f9",
    tabActiveBg: isNightMode ? "#2563eb" : "#ffffff",
    tabActiveText: isNightMode ? "#ffffff" : "#0f172a",
    tabActiveShadow: isNightMode ? "none" : "0 1px 3px rgba(0,0,0,0.1)",
    tabInactiveText: isNightMode ? "#94a3b8" : "#64748b",
    footerBg: isNightMode ? "#090d16" : "#ffffff",
    footerBorder: isNightMode ? "rgba(255,255,255,0.08)" : "#e2e8f0",
    badgeVehicleBg: isNightMode ? "rgba(56, 189, 248, 0.1)" : "#eff6ff",
    badgeVehicleBorder: isNightMode ? "rgba(56, 189, 248, 0.3)" : "#dbeafe",
    badgeVehicleColor: isNightMode ? "#38bdf8" : "#2563eb",
    avatarRing: isNightMode ? "2px solid #38bdf8" : "2px solid #3b82f6",
    avatarBg: isNightMode ? "#1e293b" : "#eff6ff",
  };

  return (
    <div style={isStandalone ? { minHeight: "100vh", background: isNightMode ? "#090d16" : "#f8fafc", margin: 0, padding: 0 } : { minHeight: "100%", paddingBottom: 40 }}>
      {/* Top Controls Bar (Desktop Only) */}
      {!isStandalone && (
        <>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>Driver Mobile Cockpit (PWA Run Sheet)</h1>
            <span style={{ padding: "3px 8px", borderRadius: 999, background: "var(--ok-50, rgba(30, 142, 90, 0.08))", border: "1px solid var(--ok-50, rgba(30, 142, 90, 0.15))", color: "#065f46", fontSize: 11, fontWeight: 700 }}>
              Smartphone PWA
            </span>
          </div>
          <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
            Turn-by-turn stop sequence · Passenger OTP verification · 120s mandatory No-Show grace countdown
          </div>
        </div>

        {/* View Switcher & Demo Simulator Controls */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {/* Trip Picker */}
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)" }}>Active Trip:</span>
            <select
              className="etms-select"
              style={{ padding: "5px 10px", fontSize: 12, minWidth: 260, fontWeight: 600 }}
              value={selectedTripId || trip?.id || ""}
              onChange={(e) => setSelectedTripId(Number(e.target.value))}
            >
              {!availableTrips.length && !trip && (
                <option value="">No Active Trips (Dispatch a trip first)</option>
              )}
              {availableTrips.map((t) => {
                const paxCount = (t.etms_trip_stops || []).length || t.seats_filled || 0;
                const corridorTitle = t.notes || t.corridor_name || t.slip_code || `Route #${t.id}`;
                const driverName = t.driver?.name ? `· ${t.driver.name}` : "";
                const cabReg = t.fleet_vehicle?.registration_number ? `(${t.fleet_vehicle.registration_number})` : "";
                const statusBadge = (t.status || "planned").toUpperCase();
                return (
                  <option key={t.id} value={t.id}>
                    [Trip #{t.id}] {corridorTitle} ({paxCount} Pax · {statusBadge}) {driverName} {cabReg}
                  </option>
                );
              })}
              {!availableTrips.some((t) => t.id === trip?.id) && trip && (
                <option value={trip.id}>
                  [Trip #{trip.id}] {trip.notes || trip.corridor_name || "Active Trip"} ({stops.length} Pax · {(trip.status || "active").toUpperCase()}) · {trip.driver?.name || "Driver"}
                </option>
              )}
            </select>
          </div>

          {/* Day / Night Theme Toggle */}
          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            onClick={() => setPhoneTheme(phoneTheme === "day" ? "night" : "day")}
            title="Toggle Day/Night Cockpit Mode"
            style={{ fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 5 }}
          >
            {phoneTheme === "day" ? (
              <>
                <SvgSun size={12} color="currentColor" /> Day Mode
              </>
            ) : (
              <>
                <SvgMoon size={12} color="currentColor" /> Night Mode
              </>
            )}
          </button>

          {/* Share Cockpit Link to Driver */}
          <button
            type="button"
            className="etms-btn"
            style={{ background: "#15803d", color: "#fff", fontWeight: 700, border: "none", display: "inline-flex", alignItems: "center", gap: 5 }}
            onClick={() => {
              const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3016";
              const tId = trip?.id || selectedTripId || 9;
              const link = `${origin}/m/driver?trip_id=${tId}`;
              const phone = driver.phone_number ? String(driver.phone_number).replace(/\D/g, "") : "";
              const cleanPhone = phone.length === 10 ? `91${phone}` : phone;
              const veh = vehicle?.registration_number ? `\nVehicle: ${vehicle.registration_number}` : "";
              const msg = `*ZeniaFleet Driver Run Sheet*\nTrip #${tId} · ${shift.name || "Morning Shift"}${veh}\nStops: ${stops.length} Passengers\n\n👉 *Open Mobile Cockpit & GPS Navigation:*\n${link}`;
              const waUrl = cleanPhone
                ? `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(msg)}`
                : `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
              window.open(waUrl, "_blank");
            }}
            title="Open WhatsApp to send this Run Sheet link to Driver"
          >
            <SvgMessage size={12} color="#fff" />
            <span>WhatsApp to Driver</span>
          </button>

          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
            onClick={() => {
              const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3016";
              const tId = trip?.id || selectedTripId || 9;
              const link = `${origin}/m/driver?trip_id=${tId}`;
              if (navigator?.clipboard?.writeText) {
                navigator.clipboard.writeText(link);
                showToast(`✓ Copied link for Trip #${tId}!`);
              } else {
                prompt("Driver Mobile Link:", link);
              }
            }}
            title="Copy standalone Mobile Link"
          >
            <SvgCopy size={12} color="currentColor" />
            <span>Copy Link</span>
          </button>

          {/* Toggle Phone Frame */}
          <button
            className="etms-btn etms-btn--ghost"
            onClick={() => setIsPhoneFrame(!isPhoneFrame)}
          >
            {isPhoneFrame ? "Split View" : "Full View"}
          </button>

          {/* Quick Demo Reset Button */}
          <button
            className="etms-btn etms-btn--ghost"
            style={{ color: "#d97706", borderColor: "#f59e0b", fontWeight: 700 }}
            onClick={handleResetTestTrip}
            title={`Reset Trip #${trip?.id || selectedTripId || 6} to active simulation state`}
          >
            Reset Trip #{trip?.id || selectedTripId || 6}
          </button>

          {/* Live Device GPS Toggle */}
          <button
            className={`etms-btn ${realGpsActive ? "etms-btn--brand" : "etms-btn--ghost"}`}
            style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
            onClick={() => setRealGpsActive(!realGpsActive)}
            title="Stream my real phone/laptop satellite location via HTML5 Geolocation"
          >
            <SvgRadar size={12} color="currentColor" />
            <span>{realGpsActive ? "GPS Active (Streaming)" : "Broadcast GPS"}</span>
          </button>

          {/* Custom Lat/Lng Tester Toggle */}
          <button
            className="etms-btn etms-btn--ghost"
            onClick={() => setShowCoordTester(!showCoordTester)}
            title="Type or pick custom coordinates to test map location"
          >
            Coordinates Tester {showCoordTester ? "▲" : "▼"}
          </button>

          {/* Auto Drive Simulator */}
          <button
            className="etms-btn etms-btn--ghost"
            onClick={() => setAutoDrive(!autoDrive)}
            title="Automatically advance GPS every 6s to simulate car driving"
          >
            {autoDrive ? "Auto-Drive ON" : "Auto-Drive"}
          </button>

          {/* Manual Ping */}
          <button
            className="etms-btn etms-btn--primary"
            style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
            onClick={handleEmitGps}
          >
            <SvgBolt size={12} color="#fff" />
            <span>Emit Ping</span>
          </button>
        </div>
      </div>

      {/* Real Device Satellite GPS Active HUD Card (Standardized to Ledger Light) */}
      {realGpsActive && realGpsCoords && (
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--line)",
            borderLeft: "4px solid #0284c7",
            borderRadius: 8,
            padding: "10px 16px",
            marginBottom: 16,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
            boxShadow: "0 1px 3px rgba(0,0,0,0.04)"
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#0284c7", animation: "ping 1.5s infinite" }} />
            <div>
              <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text-1)" }}>
                REAL SATELLITE GPS STREAMING FROM THIS DEVICE
              </div>
              <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
                Latitude: <strong style={{ color: "var(--text-1)" }}>{realGpsCoords.lat.toFixed(5)}° N</strong> · Longitude: <strong style={{ color: "var(--text-1)" }}>{realGpsCoords.lng.toFixed(5)}° E</strong> · Accuracy: ±{realGpsCoords.accuracy}m
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <span style={{ background: "rgba(30, 142, 90, 0.08)", border: "1px solid rgba(30, 142, 90, 0.2)", color: "#065f46", padding: "4px 10px", borderRadius: 4, fontSize: 11, fontWeight: 800 }}>
              SPEED: {realGpsCoords.speed} KM/H
            </span>
            <span style={{ fontSize: 11, color: "var(--text-3)" }}>
              Last Ping: {realGpsCoords.time}
            </span>
          </div>
        </div>
      )}

      {/* Manual / Preset Coordinates Testing Box */}
      {showCoordTester && (
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--line)",
            borderRadius: 8,
            padding: "12px 16px",
            marginBottom: 16,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: "var(--text-1)" }}>
              GPS Coordinate Tester (Set Chauffeur pin on radar)
            </span>
            <span style={{ fontSize: 11, color: "var(--text-3)" }}>
              Pick a Gandhinagar/Ahmedabad landmark or enter custom coordinates
            </span>
          </div>

          {/* Landmark Quick Buttons */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
            {[
              { label: "Sargasan Crossroad", lat: 23.1952, lng: 72.6178 },
              { label: "Kudasan Swagat", lat: 23.1780, lng: 72.6288 },
              { label: "GIFT City SEZ", lat: 23.1610, lng: 72.6840 },
              { label: "Infocity DA-IICT", lat: 23.1890, lng: 72.6280 },
              { label: "Iscon Crossroad", lat: 23.0270, lng: 72.5070 },
              { label: "Prahlad Nagar Garden", lat: 23.0125, lng: 72.5085 },
              { label: "Narmada Tech Park HQ", lat: 23.0338, lng: 72.5126 },
            ].map((lm) => (
              <button
                key={lm.label}
                onClick={() => handleApplyCustomGps(lm.lat, lm.lng)}
                className="etms-btn etms-btn--ghost"
                style={{ fontSize: 11, padding: "3px 8px" }}
              >
                {lm.label}
              </button>
            ))}
          </div>

          {/* Custom Input Form */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <input
              type="text"
              placeholder="Latitude (e.g. 23.1952)"
              value={customLat}
              onChange={(e) => setCustomLat(e.target.value)}
              style={{ padding: "5px 10px", fontSize: 12, borderRadius: 6, border: "1px solid var(--line)", width: 150 }}
            />
            <input
              type="text"
              placeholder="Longitude (e.g. 72.6178)"
              value={customLng}
              onChange={(e) => setCustomLng(e.target.value)}
              style={{ padding: "5px 10px", fontSize: 12, borderRadius: 6, border: "1px solid var(--line)", width: 150 }}
            />
            <input
              type="text"
              placeholder="Speed km/h"
              value={customSpeed}
              onChange={(e) => setCustomSpeed(e.target.value)}
              style={{ padding: "5px 10px", fontSize: 12, borderRadius: 6, border: "1px solid var(--line)", width: 90 }}
            />
            <button
              onClick={() => handleApplyCustomGps()}
              className="etms-btn etms-btn--brand"
              style={{ fontSize: 12, padding: "5px 14px" }}
            >
              Broadcast Coordinate to Radar
            </button>
          </div>
        </div>
      )}
      </>
      )}

      {/* Success Toast */}
      {successToast && (
        <div
          style={{
            position: "fixed",
            bottom: 24,
            right: 24,
            zIndex: 99999,
            background: "var(--ink)",
            color: "#fff",
            border: "1px solid var(--line-strong)",
            padding: "10px 18px",
            borderRadius: 8,
            boxShadow: "0 8px 24px rgba(0,0,0,0.2)",
            fontSize: 13,
            fontWeight: 700,
          }}
        >
          {successToast}
        </div>
      )}

      {/* ===================== DRIVER COCKPIT CONTAINER ===================== */}
      <div
        style={
          isStandalone
            ? { display: "flex", justifyContent: "center", width: "100%", margin: 0, padding: 0 }
            : { display: "grid", gridTemplateColumns: isPhoneFrame ? "1fr 400px" : "1fr", gap: 20, alignItems: "start" }
        }
      >
        {/* Left Column: Live Run Sheet Manifest (Desktop View Only) */}
        {!isStandalone && (
        <div className="etms-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                Active Trip Run Sheet
              </div>
              {trip ? (
                <h2 style={{ margin: "2px 0 0", fontSize: 16, fontWeight: 800, color: "var(--text-1)" }}>
                  {trip.trip_code || `Trip #${trip.id}`} · {vehicle.registration_number || "Cab"} ({vehicle.brand_model || "Fleet"})
                </h2>
              ) : (
                <h2 style={{ margin: "2px 0 0", fontSize: 16, fontWeight: 800, color: "var(--text-3)" }}>
                  No Active Trip Selected
                </h2>
              )}
            </div>
            <span className={`etms-badge ${trip ? "etms-badge--ok" : "etms-badge--warn"}`} style={{ textTransform: "uppercase" }}>
              {trip?.status || "Idle / Standby"}
            </span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, padding: "10px 14px", background: "var(--surface-2)", borderRadius: 8, border: "1px solid var(--line)", marginBottom: 16 }}>
            <div>
              <span style={{ fontSize: 11, color: "var(--text-3)" }}>Driver:</span>
              <div style={{ fontWeight: 700, fontSize: 13, color: "var(--text-1)" }}>{trip ? (driver.name || "Assigned Driver") : "None"}</div>
            </div>
            <div>
              <span style={{ fontSize: 11, color: "var(--text-3)" }}>Shift Direction:</span>
              <div style={{ fontWeight: 700, fontSize: 13, color: "var(--text-1)" }}>{trip ? `${shift.start_time || shift.login_time || "Scheduled"} (${trip.direction || "Login"})` : "-"}</div>
            </div>
            <div>
              <span style={{ fontSize: 11, color: "var(--text-3)" }}>Manifest Count:</span>
              <div style={{ fontWeight: 700, fontSize: 13, color: "var(--text-1)" }}>{stops.length} Passengers</div>
            </div>
          </div>

          {/* Real OpenStreetMap Corridor Route Visualizer */}
          {trip && stops.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <div
                  onClick={() => setDriverMapModalOpen(true)}
                  style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", cursor: "pointer" }}
                  title="Click to view full map"
                >
                  Live Corridor Route Map (OpenStreetMap) ⛶
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <button
                    type="button"
                    className="etms-btn etms-btn--ghost"
                    style={{ height: 24, fontSize: 10, padding: "0 6px", display: "inline-flex", alignItems: "center", gap: 3 }}
                    onClick={() => setDriverMapModalOpen(true)}
                  >
                    <span>⛶</span> Fullscreen
                  </button>
                  <span className="etms-badge etms-badge--ok">● Live GPS Telemetry</span>
                </div>
              </div>
              <EtmsDriverLeafletMap
                stops={stops}
                currentStop={currentStop}
                trip={trip}
                site={trip.etms_site}
                driverGps={realGpsActive && realGpsCoords ? { ...realGpsCoords, speed_kmh: realGpsCoords.speed || 0 } : { speed_kmh: 0 }}
                height={260}
                onStopSelect={(s) => {
                  if (s.boarding_status === "pending") {
                    setOtpModalStop(s);
                  }
                }}
              />
            </div>
          )}

          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", textTransform: "uppercase", marginBottom: 8 }}>
            Passenger Boarding &amp; Stops Sequence
          </div>

          <div className="etms-table-wrap">
            <table className="etms-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Passenger</th>
                  <th>Pickup Address</th>
                  <th>Time</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {!stops.length ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--text-3)" }}>
                      No stops loaded for this trip.
                    </td>
                  </tr>
                ) : (
                  stops.map((s, idx) => (
                    <tr key={s.id || idx}>
                      <td style={{ fontWeight: 700 }}>{s.seq || s.stop_order || idx + 1}</td>
                      <td>
                        <div style={{ fontWeight: 700, color: "var(--text-1)" }}>{getEmpName(s)}</div>
                        <div style={{ fontSize: 11, color: "var(--text-3)", display: "flex", alignItems: "center", gap: 4 }}>
                          <SvgPhone size={10} color="var(--text-3)" />
                          <span>{fmtPhone(getEmpPhone(s))}</span>
                        </div>
                      </td>
                      <td style={{ maxWidth: 220, fontSize: 12 }}>{s.point_addr || "Campus"}</td>
                      <td style={{ fontSize: 12 }}>{fmtTimeShort(s.planned_arrival || s.created_at)}</td>
                      <td>{statusPill(s.boarding_status, Boolean(s.is_mid_route || (s.no_show_reason && String(s.no_show_reason).toLowerCase().includes("mid-route"))))}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
        )}

        {/* Right Column: Smartphone Cockpit */}
        {(isPhoneFrame || isStandalone) && (
        <div style={{ display: "flex", justifyContent: "center", width: isStandalone ? "100%" : "auto" }}>
        <div
          style={
            isStandalone
              ? {
                  width: "100%",
                  maxWidth: 480,
                  minHeight: "100vh",
                  background: theme.bg,
                  margin: "0 auto",
                  color: theme.textMain,
                  display: "flex",
                  flexDirection: "column",
                  fontFamily: "system-ui, -apple-system, sans-serif",
                  boxShadow: "0 20px 40px rgba(0,0,0,0.12)",
                }
              : {
                  width: "100%",
                  maxWidth: 412,
                  background: theme.bg,
                  borderRadius: 32,
                  border: "8px solid #0f172a",
                  boxShadow: "0 20px 40px rgba(0, 0, 0, 0.12)",
                  overflow: "hidden",
                  color: theme.textMain,
                  display: "flex",
                  flexDirection: "column",
                  fontFamily: "system-ui, -apple-system, sans-serif",
                  position: "relative",
                }
          }
        >
          {/* Day / Night Theme Switcher Bar on Top of Frame */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "6px 14px",
              background: isNightMode ? "#020617" : "#f1f5f9",
              borderBottom: `1px solid ${theme.statusBarBorder}`,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 10, fontWeight: 800, color: theme.textSub, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                Driver Cockpit
              </span>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#10b981" }} />
            </div>
            <div style={{ display: "flex", gap: 3, background: isNightMode ? "#1e293b" : "#e2e8f0", padding: 2, borderRadius: 20 }}>
              <button
                type="button"
                onClick={() => setPhoneTheme("day")}
                style={{
                  background: !isNightMode ? "#ffffff" : "transparent",
                  color: !isNightMode ? "#0f172a" : "#94a3b8",
                  border: "none",
                  borderRadius: 16,
                  padding: "2px 8px",
                  fontSize: 10,
                  fontWeight: 800,
                  cursor: "pointer",
                  boxShadow: !isNightMode ? "0 1px 2px rgba(0,0,0,0.1)" : "none",
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <SvgSun size={10} color="currentColor" /> Day
              </button>
              <button
                type="button"
                onClick={() => setPhoneTheme("night")}
                style={{
                  background: isNightMode ? "#0f172a" : "transparent",
                  color: isNightMode ? "#f8fafc" : "#64748b",
                  border: "none",
                  borderRadius: 16,
                  padding: "2px 8px",
                  fontSize: 10,
                  fontWeight: 800,
                  cursor: "pointer",
                  boxShadow: isNightMode ? "0 1px 2px rgba(0,0,0,0.3)" : "none",
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <SvgMoon size={10} color="currentColor" /> Night
              </button>
            </div>
          </div>

          {/* Top Sticky Live GPS Broadcaster for Mobile Driver (in standalone) */}
          {isStandalone && (
            <div
              style={{
                padding: "8px 12px",
                background: realGpsActive ? (isNightMode ? "#064e3b" : "#ecfdf5") : (isNightMode ? "#1e293b" : "#f1f5f9"),
                borderBottom: `1px solid ${theme.headerBorder}`,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: realGpsActive ? "#10b981" : "#64748b" }} />
                <div>
                  <div style={{ fontSize: 11.5, fontWeight: 800, color: realGpsActive ? (isNightMode ? "#34d399" : "#065f46") : theme.textMain }}>
                    {realGpsActive ? "Live GPS Streaming Active" : "Mobile GPS Inactive"}
                  </div>
                  <div style={{ fontSize: 10, color: theme.textSub }}>
                    {realGpsActive && realGpsCoords
                      ? `${realGpsCoords.lat.toFixed(4)}, ${realGpsCoords.lng.toFixed(4)} (${realGpsCoords.speed} km/h)`
                      : "Tap button to stream cab location with NOC radar"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRealGpsActive(!realGpsActive)}
                style={{
                  background: realGpsActive ? "#10b981" : "#2563eb",
                  color: "#fff",
                  border: "none",
                  borderRadius: 6,
                  padding: "5px 10px",
                  fontSize: 11,
                  fontWeight: 800,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {realGpsActive ? "Active" : "Start GPS"}
              </button>
            </div>
          )}

          {/* 1. Smartphone Top Notch & Status Bar (Simulator Only) */}
          {!isStandalone && (
            <div style={{ padding: "6px 14px 4px", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: theme.statusBarText, background: theme.statusBarBg }}>
              <span style={{ fontWeight: 800 }}>
                {clock.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })}
              </span>
              <div style={{ width: 72, height: 10, background: theme.notchBg, borderRadius: 999 }} />
              <span style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 5 }}>
                <span>5G</span>
                <span>98%</span>
              </span>
            </div>
          )}

          {/* 2. Compact Driver Header Bar */}
          <div
            style={{
              padding: "8px 12px",
              background: theme.headerBg,
              borderBottom: `1px solid ${theme.headerBorder}`,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 8,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: "50%",
                  background: isNightMode ? "#1e293b" : "#f1f5f9",
                  border: isNightMode ? "1px solid #334155" : "1px solid #cbd5e1",
                  color: isNightMode ? "#38bdf8" : "#0284c7",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 12,
                  fontWeight: 800,
                  boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
                  fontFamily: "'IBM Plex Mono', monospace",
                  flexShrink: 0,
                }}
              >
                {driver?.name ? driver.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase() : "DR"}
              </div>
              <div style={{ minWidth: 0, flex: 1, overflow: "hidden" }}>
                <div style={{ fontWeight: 800, fontSize: 13, color: theme.textMain, lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  <span>{hasAssignedChauffeur ? (driver.name || "Chauffeur") : "Standby Chauffeur"}</span>
                  {driver?.phone_number && (
                    <span style={{ fontSize: 10.5, fontWeight: 500, color: theme.textSub, marginLeft: 4 }}>
                      · {fmtPhone(driver.phone_number)}
                    </span>
                  )}
                </div>
                <div style={{ marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <VehicleBadge reg={vehicle.registration_number} model={vehicle.brand_model} />
                </div>
              </div>
            </div>

            {/* Emergency & Breakdown Action Pills */}
            <div style={{ display: "flex", gap: 5, alignItems: "center", flexShrink: 0 }}>
              {trip && trip.status === "on_trip" && (
                <button
                  type="button"
                  onClick={() => setBreakdownModalOpen(true)}
                  title="Report tyre puncture or breakdown"
                  style={{
                    background: isNightMode ? "#78350f" : "#fffbeb",
                    color: isNightMode ? "#fde68a" : "#b45309",
                    border: isNightMode ? "1px solid #d97706" : "1px solid #fde68a",
                    borderRadius: 14,
                    padding: "3px 7px",
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 3,
                    whiteSpace: "nowrap",
                  }}
                >
                  <SvgWarning size={10} color="currentColor" /> Puncture
                </button>
              )}
              <button
                type="button"
                onClick={handleDriverSos}
                style={{
                  background: isNightMode ? "#991b1b" : "#fef2f2",
                  color: isNightMode ? "#fecaca" : "#dc2626",
                  border: isNightMode ? "1px solid #ef4444" : "1px solid #fecaca",
                  borderRadius: 14,
                  padding: "3px 8px",
                  fontSize: 10,
                  fontWeight: 800,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                  whiteSpace: "nowrap",
                }}
              >
                <SvgSos size={10} color="currentColor" /> SOS
              </button>
            </div>
          </div>

          {/* 3. Slim Shift & Live Status Strip */}
          <div
            style={{
              padding: "4px 14px",
              background: theme.stripBg,
              borderBottom: `1px solid ${theme.stripBorder}`,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontSize: 10.5,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {trip ? (
                statusPill(trip.status)
              ) : (
                <span className="etms-badge etms-badge--brand" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <span className="etms-dot etms-dot--brand" /> Standby
                </span>
              )}
            </div>
            <span style={{ color: theme.textSub, fontWeight: 600 }}>
              {trip ? `${shift.name || shift.code || "Shift"} (${trip.direction || "login"})` : ""}
            </span>
          </div>

          {/* Breakdown Alert Card (Only when breakdown reported) */}
          {(trip?.status === "breakdown_halted" || trip?.status === "rescue_dispatched") && (
            <div
              style={{
                margin: "8px 12px 0",
                background: isNightMode ? "#451a03" : "#fffbeb",
                border: isNightMode ? "1px solid #d97706" : "1px solid #fde68a",
                borderRadius: 8,
                padding: "8px 12px",
                fontSize: 11,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800, color: isNightMode ? "#fde68a" : "#92400e" }}>
                <span>🛑 {trip.breakdown_info?.reason === "tyre_puncture" ? "Tyre Puncture Reported" : "Vehicle Breakdown"}</span>
                {trip.status === "rescue_dispatched" && <span>🚑 Relief Cab: {trip.breakdown_info?.rescue_vehicle?.reg_no || "GJ01-XY-9988"}</span>}
              </div>
              {trip.status === "rescue_dispatched" && (
                <button
                  type="button"
                  onClick={() => {
                    setHandoverModalOpen(true);
                    setHandoverOtpInput(trip.breakdown_info?.handover_otp || "");
                    setHandoverErr("");
                  }}
                  style={{
                    marginTop: 6,
                    width: "100%",
                    background: "#10b981",
                    color: "#fff",
                    border: "none",
                    borderRadius: 6,
                    padding: "6px",
                    fontSize: 11,
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  🤝 Verify Handover (OTP: {trip.breakdown_info?.handover_otp})
                </button>
              )}
            </div>
          )}

          {/* 4. Active Target HUD Card (Ultra-Clean, High Contrast) or Standby Card */}
          {!hasAssignedChauffeur ? (
            <div
              style={{
                margin: "10px 12px 6px",
                background: isNightMode ? "#1e293b" : "#fefce8",
                border: isNightMode ? "1px solid #334155" : "1px solid #fde047",
                borderLeft: "4px solid #eab308",
                borderRadius: 12,
                padding: "16px 14px",
                textAlign: "center",
                boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
              }}
            >
              <div style={{ fontSize: 28, marginBottom: 4 }}>🟡</div>
              <div style={{ fontSize: 13, fontWeight: 800, color: theme.textMain }}>
                Chauffeur Standby · No Duty Allotted
              </div>
              <div style={{ fontSize: 11, color: theme.textSub, marginTop: 4, lineHeight: 1.4 }}>
                This mobile cockpit is on standby in the chauffeur pool. The Transport Control Tower has not allocated a driver and vehicle to this corridor yet.
              </div>
              <div style={{ marginTop: 10, display: "inline-flex", alignItems: "center", gap: 6, fontSize: 10.5, fontWeight: 700, color: "#a16207", background: "rgba(234,179,8,0.15)", padding: "4px 10px", borderRadius: 20 }}>
                <span>📡 Awaiting Fleet Allocation &amp; Dispatch...</span>
              </div>
            </div>
          ) : trip?.status !== "on_trip" && trip?.status !== "completed" ? (
            /* ========================================================= */
            /* 2A. TRIP ALLOCATED / NOT STARTED: DUTY ASSIGNED CARD     */
            /* ========================================================= */
            <div
              style={{
                margin: "10px 12px 6px",
                background: theme.cardBg,
                border: `1px solid ${theme.cardBorder}`,
                borderLeft: "4px solid #10b981",
                borderRadius: 12,
                padding: "14px 14px 12px",
                boxShadow: isNightMode ? "0 4px 12px rgba(0,0,0,0.3)" : "0 2px 8px rgba(0,0,0,0.04)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <span
                  style={{
                    background: "rgba(16, 185, 129, 0.12)",
                    color: "#059669",
                    border: "1px solid rgba(16, 185, 129, 0.3)",
                    fontSize: 10,
                    fontWeight: 800,
                    padding: "2px 8px",
                    borderRadius: 6,
                    letterSpacing: "0.03em",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                  }}
                >
                  <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#10b981" }} />
                  DUTY ASSIGNED · READY FOR DISPATCH
                </span>
                <span style={{ fontSize: 10.5, color: theme.textSub, fontWeight: 700 }}>
                  {stops.length} Pax Scheduled
                </span>
              </div>

              <div style={{ fontSize: 15, fontWeight: 800, color: theme.textMain, marginTop: 4 }}>
                {trip.notes || `Trip #${trip.id}`}
              </div>
              <div style={{ fontSize: 11.5, color: theme.textSub, marginTop: 2 }}>
                Shift: <strong>{trip.etms_shift?.name || "Shift"}</strong> ({trip.direction === "login" ? "Morning Inbound Pick-up" : "Evening Outbound Drop"})
              </div>

              {currentStop && (
                <div
                  style={{
                    marginTop: 10,
                    padding: "10px 12px",
                    background: isNightMode ? "rgba(255,255,255,0.03)" : "var(--surface-2)",
                    border: `1px solid ${theme.cardBorder}`,
                    borderRadius: 8,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 10, color: theme.textSub, textTransform: "uppercase", fontWeight: 800, letterSpacing: "0.05em" }}>
                      1st Scheduled Pickup Stop
                    </span>
                    <span style={{ fontSize: 10, color: "#f59e0b", fontWeight: 700, background: "rgba(245,158,11,0.12)", padding: "1px 6px", borderRadius: 4 }}>
                      Scheduled
                    </span>
                  </div>
                  <div style={{ fontWeight: 800, color: theme.textMain, marginTop: 4, fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}>
                    <span>{getEmpName(currentStop)}</span>
                    {getEmpGender(currentStop) === "F" && <EscortPill />}
                  </div>
                  <div style={{ color: theme.textSub, fontSize: 11, marginTop: 2 }}>
                    {currentStop.point_addr || currentStop.address}
                  </div>
                </div>
              )}

              {/* PRIMARY START TRIP CTA */}
              {isDriverOverload ? (
                <div style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    disabled={true}
                    style={{
                      width: "100%",
                      background: "#fee2e2",
                      color: "#dc2626",
                      border: "1px solid #fca5a5",
                      borderRadius: 10,
                      padding: "12px 14px",
                      fontSize: 13,
                      fontWeight: 800,
                      cursor: "not-allowed",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                    }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2.5"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                    <span>Trip Start Locked (Overload Detected)</span>
                  </button>
                  <div style={{ textAlign: "center", fontSize: 11, color: "#b91c1c", marginTop: 7, fontWeight: 600 }}>
                    {totalPax} passengers assigned to a {vehSeats}-seater vehicle (+{totalPax - vehSeats} Overload). Contact Transport Desk to reassign or split.
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleStartTrip}
                    disabled={busy}
                    style={{
                      width: "100%",
                      background: "#10b981",
                      color: "#ffffff",
                      border: "none",
                      borderRadius: 10,
                      padding: "12px 14px",
                      fontSize: 13.5,
                      fontWeight: 800,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      marginTop: 12,
                      boxShadow: "0 3px 10px rgba(16, 185, 129, 0.35)",
                    }}
                  >
                    <SvgPlay size={13} color="#ffffff" />
                    <span>Start Trip (Open Duty &amp; Begin Route)</span>
                  </button>

                  <div style={{ textAlign: "center", fontSize: 10.5, color: theme.textSub, marginTop: 7, fontWeight: 500 }}>
                    Passenger boarding OTP &amp; 120s grace timer unlock once trip starts.
                  </div>
                </>
              )}
            </div>
          ) : currentStop ? (
            /* ========================================================= */
            /* 2B. ACTIVE TARGET STOP (WHEN ON_TRIP): ARRIVE + OTP       */
            /* ========================================================= */
            <div
              style={{
                margin: "10px 12px 6px",
                background: theme.cardBg,
                border: `1px solid ${theme.cardBorder}`,
                borderLeft: "4px solid #2563eb",
                borderRadius: 12,
                padding: "12px 14px",
                boxShadow: isNightMode ? "0 4px 12px rgba(0,0,0,0.3)" : "0 2px 8px rgba(0,0,0,0.04)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <span
                  style={{
                    background: isNightMode ? "rgba(37,99,235,0.2)" : "#eff6ff",
                    color: isNightMode ? "#93c5fd" : "#1d4ed8",
                    border: isNightMode ? "1px solid rgba(37,99,235,0.4)" : "1px solid #bfdbfe",
                    fontSize: 10,
                    fontWeight: 800,
                    padding: "2px 7px",
                    borderRadius: 6,
                  }}
                >
                  STOP #{currentStop.seq} TARGET
                </span>
                <span style={{ fontSize: 10.5, color: isNightMode ? "#38bdf8" : "#2563eb", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <span className="etms-dot etms-dot--ok" />
                  {trip.direction === "login" ? "Passenger Pick-up" : "Corporate Drop-off"}
                </span>
              </div>

              {/* Geofence Proximity Badge */}
              {stopDistMeters != null && (
                <div style={{ marginBottom: 6, display: "flex", alignItems: "center", gap: 6, fontSize: 10.5, fontWeight: 700 }}>
                  {isWithinGeofence ? (
                    <span style={{ color: "#16a34a", background: "#dcfce7", padding: "2px 8px", borderRadius: 4, border: "1px solid #bbf7d0", display: "inline-flex", alignItems: "center", gap: 5 }}>
                      <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#16a34a" }} /> Within 200m Geofence ({stopDistMeters}m)
                    </span>
                  ) : (
                    <span style={{ color: "#d97706", background: "#fef3c7", padding: "2px 8px", borderRadius: 4, border: "1px solid #fde68a", display: "inline-flex", alignItems: "center", gap: 5 }}>
                      <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#d97706" }} /> {(stopDistMeters / 1000).toFixed(1)} km away (Outside 200m Geofence)
                    </span>
                  )}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 16, fontWeight: 800, color: theme.textMain, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "flex", alignItems: "center" }}>
                    <span>{getEmpName(currentStop)}</span>
                    {getEmpGender(currentStop) === "F" && <EscortPill />}
                  </div>
                  <div style={{ fontSize: 11.5, color: theme.textSub, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 2 }}>
                    {currentStop.point_addr || currentStop.address || "Pickup Point"}
                  </div>
                </div>

                <div style={{ display: "flex", gap: 5, flexShrink: 0 }}>
                  <a
                    href={mapsNavHref(currentStop.lat, currentStop.lng, currentStop.point_addr)}
                    target="_blank"
                    rel="noreferrer"
                    title="Navigate in Google Maps"
                    style={{
                      background: isNightMode ? "#1e293b" : "#ffffff",
                      border: isNightMode ? "1px solid #334155" : "1px solid #cbd5e1",
                      color: isNightMode ? "#38bdf8" : "#0f172a",
                      padding: "6px 9px",
                      borderRadius: 6,
                      textDecoration: "none",
                      fontSize: 11,
                      fontWeight: 700,
                      display: "flex",
                      alignItems: "center",
                      gap: 4,
                      boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
                    }}
                  >
                    <SvgCompass size={11} color="currentColor" /> Maps
                  </a>
                  <a
                    href={`tel:${currentStop.phone || "9876543210"}`}
                    title="Call via Masked IVR"
                    style={{
                      background: isNightMode ? "#1e293b" : "#ffffff",
                      border: isNightMode ? "1px solid #334155" : "1px solid #cbd5e1",
                      color: isNightMode ? "#38bdf8" : "#0f172a",
                      padding: "6px 9px",
                      borderRadius: 6,
                      textDecoration: "none",
                      fontSize: 11,
                      fontWeight: 700,
                      display: "flex",
                      alignItems: "center",
                      gap: 4,
                      boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
                    }}
                  >
                    <SvgPhone size={11} color="currentColor" /> Call
                  </a>
                </div>
              </div>

              {/* Dynamic Big Thumb-Friendly Action Buttons */}
              <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
                {waitTimers[currentStop.id] == null ? (
                  <button
                    type="button"
                    onClick={() => handleArrive(currentStop.id)}
                    disabled={busy}
                    style={{
                      flex: 1,
                      background: "#f59e0b",
                      color: "#ffffff",
                      border: "none",
                      borderRadius: 8,
                      padding: "9px 12px",
                      fontSize: 12,
                      fontWeight: 800,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 5,
                      boxShadow: "0 2px 4px rgba(245, 158, 11, 0.25)",
                    }}
                  >
                    Arrived (Start 120s Grace)
                  </button>
                ) : (
                  <div
                    style={{
                      flex: 1,
                      background: isNightMode ? "#451a03" : "#fffbeb",
                      border: isNightMode ? "1.5px solid #d97706" : "1.5px solid #fde68a",
                      borderRadius: 8,
                      padding: "6px 10px",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <span style={{ fontSize: 11.5, color: isNightMode ? "#fef3c7" : "#92400e", fontWeight: 800, display: "inline-flex", alignItems: "center", gap: 5 }}>
                      <span className="etms-dot etms-dot--warn" />
                      {timerSecondsLeft[currentStop.id] ?? 120}s Grace
                    </span>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                      <label
                        title="Attach Gate Photo Proof for No-Show"
                        style={{
                          background: noShowPhotoData[currentStop.id] ? "#16a34a" : "#334155",
                          color: "#fff",
                          borderRadius: 5,
                          padding: "4px 7px",
                          fontSize: 10,
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        {noShowPhotoData[currentStop.id] ? "✓ Photo" : "📷 Photo"}
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          style={{ display: "none" }}
                          onChange={(e) => handleNoShowPhotoSelect(currentStop.id, e.target.files?.[0])}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => handleNoShow(currentStop.id)}
                        disabled={timerSecondsLeft[currentStop.id] > 0}
                        style={{
                          background: timerSecondsLeft[currentStop.id] === 0 ? "#ef4444" : isNightMode ? "#78350f" : "#cbd5e1",
                          color: "#fff",
                          border: "none",
                          borderRadius: 5,
                          padding: "4px 8px",
                          fontSize: 10,
                          fontWeight: 800,
                          cursor: timerSecondsLeft[currentStop.id] === 0 ? "pointer" : "not-allowed",
                        }}
                      >
                        No-Show
                      </button>
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setOtpModalStop(currentStop);
                    setOtpInput("");
                    setOtpErr("");
                  }}
                  style={{
                    flex: 1,
                    background: "#10b981",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: 8,
                    padding: "9px 12px",
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                    boxShadow: "0 2px 4px rgba(16, 185, 129, 0.25)",
                  }}
                >
                  Enter Boarding OTP
                </button>
              </div>
            </div>
          ) : stops.length > 0 ? (
            <div
              style={{
                margin: "10px 12px 6px",
                background: isNightMode ? "#064e3b" : "#ecfdf5",
                border: isNightMode ? "1px solid #10b981" : "1px solid #a7f3d0",
                borderRadius: 12,
                padding: "12px 14px",
                textAlign: "center",
              }}
            >
              <div style={{ fontWeight: 800, fontSize: 13, color: isNightMode ? "#a7f3d0" : "#065f46" }}>
                {stops.some((s) => s.boarding_status === "boarded")
                  ? `All Pickups Done · En-Route to Campus (${stops.filter((s) => s.boarding_status === "boarded").length} Boarded)`
                  : "All Passenger Stops Completed!"}
              </div>
              <div style={{ fontSize: 11, color: isNightMode ? "#d1fae5" : "#047857", marginTop: 2 }}>
                Proceed to Campus Hub for final employee drop-off.
              </div>
            </div>
          ) : (
            <div
              style={{
                margin: "10px 12px 6px",
                background: isNightMode ? "#1e293b" : "#f8fafc",
                border: isNightMode ? "1px solid #334155" : "1px solid #e2e8f0",
                borderRadius: 12,
                padding: "12px 14px",
                textAlign: "center",
              }}
            >
              <div style={{ fontWeight: 800, fontSize: 13, color: theme.textMain }}>Standby · No Active Manifest</div>
              <div style={{ fontSize: 11, color: theme.textSub, marginTop: 2 }}>Select an assigned trip or open duty when dispatched.</div>
            </div>
          )}

          {/* 5. Professional Segmented View Switcher */}
          <div
            style={{
              margin: "6px 12px 0",
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 4,
              background: theme.tabBarBg,
              padding: 3,
              borderRadius: 8,
            }}
          >
            <button
              type="button"
              onClick={() => setDriverViewTab("sheet")}
              style={{
                background: driverViewTab === "sheet" ? theme.tabActiveBg : "transparent",
                color: driverViewTab === "sheet" ? theme.tabActiveText : theme.tabInactiveText,
                border: "none",
                borderRadius: 6,
                padding: "6px 10px",
                fontSize: 11,
                fontWeight: 800,
                cursor: "pointer",
                boxShadow: driverViewTab === "sheet" ? theme.tabActiveShadow : "none",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
                transition: "all 0.15s ease",
              }}
            >
              <SvgFlag size={11} color="currentColor" /> Stop Sequence ({stops.length})
            </button>
            <button
              type="button"
              onClick={() => setDriverViewTab("map")}
              style={{
                background: driverViewTab === "map" ? theme.tabActiveBg : "transparent",
                color: driverViewTab === "map" ? theme.tabActiveText : theme.tabInactiveText,
                border: "none",
                borderRadius: 6,
                padding: "6px 10px",
                fontSize: 11,
                fontWeight: 800,
                cursor: "pointer",
                boxShadow: driverViewTab === "map" ? theme.tabActiveShadow : "none",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
                transition: "all 0.15s ease",
              }}
            >
              <SvgMap size={11} color="currentColor" /> Live Route Map
            </button>
          </div>

          {/* 6. Dynamic Content Area (Fixed Height 175px: Clean Scroll Area) */}
          <div style={{ padding: "6px 12px" }}>
            {driverViewTab === "map" ? (
              <div style={{ position: "relative", borderRadius: 8, overflow: "hidden", border: `1px solid ${theme.cardBorder}` }}>
                <button
                  type="button"
                  onClick={() => setDriverMapModalOpen(true)}
                  style={{
                    position: "absolute",
                    top: 6,
                    right: 6,
                    zIndex: 500,
                    background: "#2563eb",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: 4,
                    padding: "3px 7px",
                    fontSize: 10,
                    fontWeight: 800,
                    cursor: "pointer",
                    boxShadow: "0 2px 6px rgba(0,0,0,0.25)",
                    display: "flex",
                    alignItems: "center",
                    gap: 3,
                  }}
                  title="Open map in fullscreen view"
                >
                  <span>⛶</span> Fullscreen
                </button>
                <EtmsDriverLeafletMap
                  stops={stops}
                  currentStop={currentStop}
                  trip={trip}
                  site={trip?.etms_site}
                  driverGps={realGpsActive && realGpsCoords ? { ...realGpsCoords, speed_kmh: realGpsCoords.speed || 0 } : { speed_kmh: 0 }}
                  height={175}
                  onStopSelect={(s) => {
                    if (s.boarding_status === "pending") {
                      setOtpModalStop(s);
                    }
                  }}
                />
              </div>
            ) : (
              <div style={{ height: 175, overflowY: "auto", display: "flex", flexDirection: "column", gap: 5, paddingRight: 2 }}>
                {stops.map((s, idx) => {
                  const isMidRoute = (s.boarding_status === "dropped" || s.boarding_status === "boarded") && Boolean(s.is_mid_route || (s.no_show_reason && String(s.no_show_reason).toLowerCase().includes("mid-route")));
                  const isDone = (s.boarding_status === "boarded" || s.boarding_status === "dropped") && !isMidRoute;
                  const isNoShow = s.boarding_status === "no_show";
                  const isCurrent = currentStop?.id === s.id;

                  // Soft pastel cards matching Employee screen specifications
                  let cardBg = isNightMode ? "#0f172a" : "#f8fafc";
                  let cardBorder = isNightMode ? "rgba(255,255,255,0.08)" : "#e2e8f0";
                  let circleBg = isNightMode ? "#334155" : "#cbd5e1";
                  let circleColor = "#ffffff";
                  let circleIcon = s.seq;
                  let textMain = theme.textMain;
                  let textSub = theme.textSub;
                  let badgeBg = isNightMode ? "rgba(255,255,255,0.08)" : "#e2e8f0";
                  let badgeColor = isNightMode ? "#94a3b8" : "#475569";
                  let dotColor = "#94a3b8";
                  let statusLabel = "Pending";

                  if (isMidRoute) {
                    cardBg = isNightMode ? "#451a03" : "#fffbeb";
                    cardBorder = isNightMode ? "#d97706" : "#fde68a";
                    circleBg = "#f59e0b";
                    circleIcon = "!";
                    textMain = isNightMode ? "#fef3c7" : "#92400e";
                    textSub = isNightMode ? "#fde68a" : "#b45309";
                    badgeBg = isNightMode ? "rgba(245, 158, 11, 0.2)" : "#fef3c7";
                    badgeColor = isNightMode ? "#fbbf24" : "#92400e";
                    dotColor = "#f59e0b";
                    statusLabel = "Mid-Drop";
                  } else if (isDone) {
                    cardBg = isNightMode ? "#064e3b" : "#ecfdf5";
                    cardBorder = isNightMode ? "#059669" : "#a7f3d0";
                    circleBg = "#10b981";
                    circleIcon = "✓";
                    textMain = isNightMode ? "#d1fae5" : "#065f46";
                    textSub = isNightMode ? "#a7f3d0" : "#047857";
                    badgeBg = isNightMode ? "rgba(16, 185, 129, 0.2)" : "#d1fae5";
                    badgeColor = isNightMode ? "#34d399" : "#065f46";
                    dotColor = "#10b981";
                    statusLabel = "Boarded";
                  } else if (isNoShow) {
                    cardBg = isNightMode ? "#450a0a" : "#fff1f2";
                    cardBorder = isNightMode ? "#dc2626" : "#fecdd3";
                    circleBg = "#ef4444";
                    circleIcon = "✕";
                    textMain = isNightMode ? "#fee2e2" : "#9f1239";
                    textSub = isNightMode ? "#fca5a5" : "#be123c";
                    badgeBg = isNightMode ? "rgba(239, 68, 68, 0.2)" : "#ffe4e6";
                    badgeColor = isNightMode ? "#f87171" : "#9f1239";
                    dotColor = "#ef4444";
                    statusLabel = "No-Show";
                  } else if (isCurrent) {
                    if (trip?.status === "on_trip") {
                      cardBg = isNightMode ? "#0f2347" : "#f0f9ff";
                      cardBorder = isNightMode ? "#38bdf8" : "#0284c7";
                      circleBg = "#0284c7";
                      circleIcon = s.seq;
                      badgeBg = isNightMode ? "rgba(2, 132, 199, 0.25)" : "#e0f2fe";
                      badgeColor = isNightMode ? "#38bdf8" : "#0369a1";
                      dotColor = "#0284c7";
                      statusLabel = "Target";
                    } else {
                      cardBg = isNightMode ? "#0f172a" : "#f8fafc";
                      cardBorder = isNightMode ? "rgba(255,255,255,0.12)" : "#cbd5e1";
                      circleBg = "#64748b";
                      circleIcon = s.seq;
                      badgeBg = isNightMode ? "rgba(255,255,255,0.08)" : "#e2e8f0";
                      badgeColor = isNightMode ? "#94a3b8" : "#475569";
                      dotColor = "#94a3b8";
                      statusLabel = "1st Stop";
                    }
                  }

                  return (
                    <div
                      key={s.id || idx}
                      style={{
                        background: cardBg,
                        border: `1px solid ${cardBorder}`,
                        borderRadius: 8,
                        padding: "6px 10px",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        boxShadow: isCurrent ? "0 2px 4px rgba(2, 132, 199, 0.15)" : "none",
                        transition: "all 0.15s ease",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                        <span
                          style={{
                            width: 20,
                            height: 20,
                            borderRadius: "50%",
                            background: circleBg,
                            color: circleColor,
                            fontSize: 10,
                            fontWeight: 800,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                            boxShadow: "0 1px 2px rgba(0,0,0,0.1)",
                          }}
                        >
                          {circleIcon}
                        </span>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontWeight: 800, color: textMain, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontSize: 11.5, display: "flex", alignItems: "center" }}>
                            <span>{getEmpName(s)}</span>
                            {getEmpGender(s) === "F" && <EscortPill />}
                          </div>
                          <div style={{ fontSize: 10, color: textSub, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 1 }}>
                            {isMidRoute
                              ? `Deboarded: ${s.no_show_reason?.slice(0, 24) || "Emergency"}…`
                              : (s.point_addr?.slice(0, 24) || "Stop point") + "…"}
                          </div>
                        </div>
                      </div>

                      <div style={{ flexShrink: 0, marginLeft: 8 }}>
                        <span
                          style={{
                            background: badgeBg,
                            color: badgeColor,
                            fontWeight: 700,
                            fontSize: 10,
                            padding: "2px 7px",
                            borderRadius: 4,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 5,
                          }}
                        >
                          <span style={{ width: 6, height: 6, borderRadius: "50%", background: dotColor, display: "inline-block" }} />
                          {statusLabel}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 7. Bottom Trip Duty Action Bar */}
          <div
            style={{
              padding: "8px 12px 14px",
              background: theme.footerBg,
              borderTop: `1px solid ${theme.footerBorder}`,
            }}
          >
            {!hasAssignedChauffeur ? (
              <button
                type="button"
                disabled={true}
                style={{
                  width: "100%",
                  background: isNightMode ? "#334155" : "#e2e8f0",
                  color: isNightMode ? "#94a3b8" : "#64748b",
                  border: "none",
                  borderRadius: 10,
                  padding: "10px",
                  fontSize: 12,
                  fontWeight: 800,
                  cursor: "not-allowed",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                }}
                title="Transport desk must allot a driver and vehicle before starting duty"
              >
                Standby · Awaiting Driver &amp; Cab Allotment
              </button>
            ) : trip?.status !== "on_trip" && trip?.status !== "completed" ? (
              <button
                type="button"
                onClick={handleStartTrip}
                disabled={busy}
                style={{
                  width: "100%",
                  background: "#10b981",
                  color: "#fff",
                  border: "none",
                  borderRadius: 10,
                  padding: "10px",
                  fontSize: 12.5,
                  fontWeight: 800,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  boxShadow: "0 2px 6px rgba(16,185,129,0.25)",
                }}
              >
                <SvgPlay size={11} color="#fff" />
                <span>Start Trip (Open Duty)</span>
              </button>
            ) : null}
            {trip?.status === "on_trip" && (
              <button
                type="button"
                onClick={handleEndTrip}
                disabled={busy}
                style={{
                  width: "100%",
                  background: "#2563eb",
                  color: "#fff",
                  border: "none",
                  borderRadius: 10,
                  padding: "10px",
                  fontSize: 12.5,
                  fontWeight: 800,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  boxShadow: "0 2px 6px rgba(37,99,235,0.25)",
                }}
              >
                <SvgFlag size={12} color="#fff" />
                <span>Complete Run &amp; Duty Slip</span>
              </button>
            )}
          </div>
        </div>
        </div>
        )}
      </div>

      {/* ===================== OTP KEYPAD MODAL ===================== */}
      {otpModalStop && (
        <Modal
          title={`Boarding OTP · ${getEmpName(otpModalStop)}`}
          onClose={() => setOtpModalStop(null)}
          actions={
            <button
              className="btn"
              style={{ background: "var(--ok)", color: "var(--surface)", fontWeight: 800, padding: "8px 20px" }}
              onClick={handleVerifyOtp}
              disabled={busy || otpInput.length < 4}
            >
              {busy ? "Verifying…" : "Confirm Passenger Boarded"}
            </button>
          }
        >
          <div style={{ textAlign: "center", padding: "10px 0" }}>
            <div style={{ fontSize: 12, color: "var(--text-3)", marginBottom: 8 }}>
              Ask passenger for their 4-digit mobile boarding pass OTP:
            </div>

            {/* OTP Input Field */}
            <input
              type="text"
              maxLength={6}
              value={otpInput}
              onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ""))}
              placeholder="••••"
              style={{
                fontSize: 32,
                fontWeight: 800,
                textAlign: "center",
                letterSpacing: "0.3em",
                width: 180,
                margin: "0 auto",
                padding: "8px",
                borderRadius: 8,
                border: "2px solid var(--brand)",
                display: "block",
              }}
              autoFocus
            />

            {/* IBM Plex Mono OTP Badge */}
            {otpModalStop.demo_otp && (
              <div style={{ marginTop: 12 }}>
                <OtpBadge otp={otpModalStop.demo_otp} />
              </div>
            )}

            {otpErr && (
              <div style={{ color: "var(--bad)", fontWeight: 700, fontSize: 12, marginTop: 10 }}>
                {otpErr}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* ===================== BREAKDOWN REPORT MODAL ===================== */}
      {breakdownModalOpen && (
        <Modal
          title="🛑 Report Vehicle Breakdown / Puncture"
          onClose={() => setBreakdownModalOpen(false)}
          actions={
            <button
              className="btn"
              style={{ background: "#b45309", color: "#ffffff", fontWeight: 800, padding: "8px 20px" }}
              onClick={handleReportBreakdown}
              disabled={busy}
            >
              {busy ? "Broadcasting…" : "Broadcast Emergency to Control Tower"}
            </button>
          }
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ fontSize: 12, color: "var(--text-2)", lineHeight: 1.5 }}>
              Signal the Control Tower immediately. An incident record will be generated and the Auto-Rescue dispatch radar will find the nearest relief cab.
            </div>

            <div>
              <label style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", display: "block", marginBottom: 4 }}>
                Breakdown Category
              </label>
              <select
                className="etms-select"
                value={breakdownReason}
                onChange={(e) => setBreakdownReason(e.target.value)}
                style={{ width: "100%", padding: "8px 10px", fontSize: 13 }}
              >
                <option value="tyre_puncture">🚗 Tyre Puncture / Wheel Damage</option>
                <option value="engine_failure">⚙️ Engine Failure / Overheating</option>
                <option value="minor_collision">💥 Minor Collision / Road Hazard</option>
                <option value="fuel_empty">⛽ Fuel Exhausted / Electrical Loss</option>
                <option value="other">⚠️ Other Mechanical Issue</option>
              </select>
            </div>

            <div>
              <label style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", display: "block", marginBottom: 4 }}>
                Current Road Shoulder Location / Notes
              </label>
              <input
                type="text"
                placeholder="e.g. Near Kudasan Pramukh Arcade, parked on road shoulder"
                value={breakdownNotes}
                onChange={(e) => setBreakdownNotes(e.target.value)}
                style={{ width: "100%", padding: "8px 10px", fontSize: 13, borderRadius: 6, border: "1px solid var(--line)" }}
              />
            </div>

            <div style={{ background: "var(--surface-2)", padding: "10px", borderRadius: 6, border: "1px solid var(--line)", fontSize: 11, color: "var(--text-2)" }}>
              🔒 <strong>Women Night Safety Protocol:</strong> If protected female passengers are onboard, Central NOC activates priority Strobe siren and alerts client HR.
            </div>
          </div>
        </Modal>
      )}

      {/* ===================== RESCUE HANDOVER OTP MODAL ===================== */}
      {handoverModalOpen && (
        <Modal
          title="🤝 Confirm Passenger Transfer to Rescue Cab"
          onClose={() => setHandoverModalOpen(false)}
          actions={
            <button
              className="btn"
              style={{ background: "var(--ok)", color: "var(--surface)", fontWeight: 800, padding: "8px 20px" }}
              onClick={handleConfirmHandover}
              disabled={busy || !handoverOtpInput.trim()}
            >
              {busy ? "Verifying…" : "Verify Transfer & Resume Run"}
            </button>
          }
        >
          <div style={{ textAlign: "center", padding: "10px 0" }}>
            <div style={{ fontSize: 12, color: "var(--text-3)", marginBottom: 8 }}>
              Enter the 4-digit Handover OTP generated for this rescue:
            </div>
            <input
              type="text"
              maxLength={6}
              value={handoverOtpInput}
              onChange={(e) => setHandoverOtpInput(e.target.value.replace(/\D/g, ""))}
              placeholder="••••"
              style={{
                fontSize: 32,
                fontWeight: 800,
                textAlign: "center",
                letterSpacing: "0.3em",
                width: 180,
                margin: "0 auto",
                padding: "8px",
                borderRadius: 8,
                border: "2px solid var(--ok)",
                display: "block",
              }}
              autoFocus
            />
            {handoverErr && (
              <div style={{ color: "var(--bad)", fontWeight: 700, fontSize: 12, marginTop: 10 }}>
                {handoverErr}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* ===================== UNRESOLVED PENDING STOPS MODAL ===================== */}
      {unresolvedModalOpen && (
        <Modal
          title="⚠️ UNRESOLVED PASSENGER STOPS DETECTED"
          onClose={() => setUnresolvedModalOpen(false)}
        >
          <div style={{ color: "var(--text-1)" }}>
            <div className="etms-banner etms-banner--bad" style={{ marginBottom: 12 }}>
              <strong>🛑 Cannot Complete Run Normally:</strong>
              <div style={{ fontSize: 12, marginTop: 4 }}>
                {stops.filter((s) => s.boarding_status === "pending").length} passenger(s) have NOT been picked up or resolved:
                <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
                  {stops
                    .filter((s) => s.boarding_status === "pending")
                    .map((s) => (
                      <li key={s.id}>
                        <strong>Stop #{s.seq}: {getEmpName(s)}</strong> ({s.point_addr || "Pickup point"}) — Status:{" "}
                        <span style={{ color: "var(--warn)", fontWeight: 700 }}>Pending (Not Boarded)</span>
                      </li>
                    ))}
                </ul>
              </div>
            </div>

            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
              Choose Resolution Strategy:
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {/* Option 1: Mark as No-Show */}
              <div style={{ background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 8, padding: 12 }}>
                <div style={{ fontWeight: 800, fontSize: 13, color: "var(--text-1)", marginBottom: 2 }}>
                  Option A: Passenger Did Not Arrive (Mark No-Show)
                </div>
                <div style={{ fontSize: 11, color: "var(--text-3)", marginBottom: 8 }}>
                  If you arrived at the pickup spot and passenger did not show up within grace period, mark No-Show and proceed to Campus Hub.
                </div>
                <button
                  className="etms-btn etms-btn--danger"
                  style={{ width: "100%", height: 36, fontSize: 12, fontWeight: 800 }}
                  onClick={() => handleExecuteEndTrip("mark_noshow", "Passenger failed to arrive at pickup spot")}
                  disabled={busy}
                >
                  🔴 Mark Pending as No-Show &amp; Complete Run
                </button>
              </div>

              {/* Option 2: Early Trip Termination (Adhi Trip Close) */}
              <div style={{ background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 8, padding: 12 }}>
                <div style={{ fontWeight: 800, fontSize: 13, color: "var(--warn)", marginBottom: 2 }}>
                  Option B: Early Trip Termination (Adhi Trip Close / Emergency)
                </div>
                <div style={{ fontSize: 11, color: "var(--text-3)", marginBottom: 8 }}>
                  Mandatory reason required for audit &amp; corporate client billing dispute compliance.
                </div>

                <div style={{ marginBottom: 8 }}>
                  <label style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", display: "block", marginBottom: 3 }}>
                    Reason for Halting Trip En-Route:
                  </label>
                  <select
                    className="etms-select"
                    style={{ width: "100%", fontSize: 12 }}
                    value={earlyTerminationReason}
                    onChange={(e) => setEarlyTerminationReason(e.target.value)}
                  >
                    <option value="Vehicle Breakdown / Mechanical Halt">🛑 Vehicle Breakdown / Mechanical Halt</option>
                    <option value="Flat Tyre / Puncture on Highway">🚗 Flat Tyre / Puncture on Highway</option>
                    <option value="Severe Roadblock / Waterlogging / Traffic Gridlock">🚧 Severe Roadblock / Waterlogging</option>
                    <option value="Passenger Requested Immediate Cancellation">👤 Passenger Requested Immediate Cancellation</option>
                    <option value="Control Tower Emergency Recall">📡 Central Control Tower Emergency Recall</option>
                    <option value="Driver / Chauffeur Medical Emergency">🚑 Driver Medical Emergency</option>
                  </select>
                </div>

                <div style={{ marginBottom: 10 }}>
                  <label style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", display: "block", marginBottom: 3 }}>
                    Notes / Exact Landmark:
                  </label>
                  <input
                    type="text"
                    className="etms-input"
                    style={{ width: "100%", fontSize: 12 }}
                    placeholder="e.g. Near Infocity Circle Gandhinagar"
                    value={earlyTerminationNotes}
                    onChange={(e) => setEarlyTerminationNotes(e.target.value)}
                  />
                </div>

                <button
                  className="etms-btn etms-btn--warn"
                  style={{ width: "100%", height: 36, fontSize: 12, fontWeight: 800 }}
                  onClick={() =>
                    handleExecuteEndTrip(
                      "early_termination",
                      `${earlyTerminationReason}${earlyTerminationNotes ? ` (${earlyTerminationNotes})` : ""}`
                    )
                  }
                  disabled={busy}
                >
                  ⚠️ Terminate Trip Mid-Route (Record Audit Reason)
                </button>
              </div>

              {/* Option 3: Go back */}
              <button
                className="etms-btn etms-btn--ghost"
                style={{ width: "100%", height: 34, fontSize: 12 }}
                onClick={() => setUnresolvedModalOpen(false)}
              >
                🔙 Cancel &amp; Resume Run to Pick Up Passenger
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* ===================== NORMAL CAMPUS ARRIVAL MODAL ===================== */}
      {normalCompleteModalOpen && (
        <Modal
          title="🏁 COMPLETE RUN & SUBMIT DUTY SLIP"
          onClose={() => setNormalCompleteModalOpen(false)}
        >
          <div style={{ color: "var(--text-1)" }}>
            <div style={{ fontSize: 13, marginBottom: 12 }}>
              Confirm cab arrival at <strong>{trip?.etms_site?.name || "Corporate Campus Hub"}</strong>?
            </div>

            <div style={{ background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 8, padding: 12, marginBottom: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: "var(--text-3)", textTransform: "uppercase", marginBottom: 6 }}>
                Passenger Manifest Destination Verdict:
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, lineHeight: 1.6 }}>
                {stops.map((s) => {
                  const isBoarded = s.boarding_status === "boarded";
                  const isMidRoute =
                    (s.boarding_status === "dropped" || s.boarding_status === "boarded") &&
                    Boolean(s.is_mid_route || (s.no_show_reason && String(s.no_show_reason).toLowerCase().includes("mid-route")));
                  return (
                    <li key={s.id}>
                      <strong>Stop #{s.seq}: {getEmpName(s)}</strong> —{" "}
                      {isMidRoute ? (
                        <span style={{ color: "#d97706", fontWeight: 700 }}>
                          ⚠️ Deboarded Mid-Route ({s.no_show_reason?.slice(0, 24)}…)
                        </span>
                      ) : isBoarded ? (
                        <span style={{ color: "var(--ok)", fontWeight: 700 }}>
                          ✓ Will be Safely Dropped at Campus Hub
                        </span>
                      ) : s.boarding_status === "no_show" ? (
                        <span style={{ color: "var(--bad)", fontWeight: 700 }}>✗ No-Show Recorded</span>
                      ) : (
                        <span style={{ color: "var(--ok)", fontWeight: 700 }}>✓ Dropped</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>

            <div style={{ display: "flex", gap: 10 }}>
              <button className="etms-btn etms-btn--ghost" style={{ flex: 1 }} onClick={() => setNormalCompleteModalOpen(false)}>
                Cancel
              </button>
              <button
                className="etms-btn etms-btn--primary"
                style={{ flex: 2, height: 38, fontWeight: 800 }}
                onClick={() => handleExecuteEndTrip()}
                disabled={busy}
              >
                {busy ? "Submitting…" : "✓ Confirm Campus Drop & Close Trip"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Driver Fullscreen Map Modal */}
      {driverMapModalOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(15, 23, 42, 0.85)",
            backdropFilter: "blur(8px)",
            zIndex: 99999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setDriverMapModalOpen(false);
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 1280,
              height: "92vh",
              background: "#0b1329",
              borderRadius: 16,
              border: "1px solid rgba(255,255,255,0.15)",
              boxShadow: "0 25px 60px rgba(0, 0, 0, 0.6)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                padding: "12px 18px",
                background: "#0f172a",
                borderBottom: "1px solid rgba(255,255,255,0.1)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 20 }}>🗺️</span>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: "#fff" }}>
                    Chauffeur Live Navigation Radar · Fullscreen View
                  </div>
                  <div style={{ fontSize: 11, color: "rgba(255,255,255,0.6)" }}>
                    Corridor: {trip?.slip_code || "Active Trip"} · {stops.length} Passenger Stops ➔ {trip?.etms_site?.name || "Campus Hub"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="etms-btn etms-btn--ghost"
                style={{ height: 32, padding: "0 12px", color: "#fff", background: "rgba(255,255,255,0.1)" }}
                onClick={() => setDriverMapModalOpen(false)}
              >
                ✕ Close [Esc]
              </button>
            </div>
            <div style={{ flex: 1, position: "relative" }}>
              <EtmsDriverLeafletMap
                stops={stops}
                currentStop={currentStop}
                trip={trip}
                site={trip?.etms_site}
                driverGps={realGpsActive && realGpsCoords ? { ...realGpsCoords, speed_kmh: realGpsCoords.speed || 0 } : { speed_kmh: 0 }}
                height="100%"
                onStopSelect={(s) => {
                  if (s.boarding_status === "pending") {
                    setOtpModalStop(s);
                    setDriverMapModalOpen(false);
                  }
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}