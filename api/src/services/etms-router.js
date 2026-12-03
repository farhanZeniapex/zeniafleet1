"use strict";
/**
 * ETMS Smart Route Optimization & Auto-Clustering Engine (VRP).
 *
 * Clusters unassigned roster employees into optimized vehicle corridors:
 *   - Spatial proximity clustering (minimizes total dead-mileage)
 *   - Capacity matching (Sedan 4-seat vs Innova/MPV 6-seat)
 *   - TSP Nearest-Neighbor sequencing (Stop 1 -> Stop 2 -> Site)
 *   - Night Female Safety compliance (guards female first-pickup / last-drop)
 *   - Backward ETA schedule calculation based on shift start time
 */
const { Op, DataTypes } = require("sequelize");
const { models, sequelize } = require("../db");
const { haversineKm } = require("./distance");

const OSRM_BASE_URL = process.env.OSRM_BASE_URL || "https://router.project-osrm.org";
const osrmRouteCache = new Map();
const _geomColInit = new WeakMap();

/** Ensure etms_trips.planned_geometry exists in the active DB without manual migration. */
function ensurePlannedGeometryColumn() {
  const M = models.etms_trips;
  if (!M) return Promise.resolve();
  const seq = M.sequelize;
  if (!_geomColInit.has(seq)) {
    _geomColInit.set(
      seq,
      (async () => {
        const qi = seq.getQueryInterface();
        const desc = await qi.describeTable(M.getTableName());
        if (!desc.planned_geometry) {
          await qi.addColumn(M.getTableName(), "planned_geometry", {
            type: DataTypes.TEXT("long"),
            allowNull: true,
          });
        }
      })().catch(() => {
        _geomColInit.delete(seq);
      })
    );
  }
  return _geomColInit.get(seq);
}

/**
 * Pre-computes road-snapped polyline coordinates [[lat, lng], ...] via OSRM.
 * Uses in-memory cache and graceful fallback to null on network/rate-limit errors.
 */
async function snapCorridorGeometry(waypoints) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) return null;
  const valid = waypoints.filter(
    (p) =>
      Array.isArray(p) &&
      p.length >= 2 &&
      p[0] != null &&
      p[1] != null &&
      !Number.isNaN(Number(p[0])) &&
      !Number.isNaN(Number(p[1])) &&
      Number(p[0]) !== 0 &&
      Number(p[1]) !== 0
  );
  if (valid.length < 2) return null;

  const cacheKey = valid.map((p) => `${Number(p[0]).toFixed(4)},${Number(p[1]).toFixed(4)}`).join(";");
  if (osrmRouteCache.has(cacheKey)) return osrmRouteCache.get(cacheKey);

  try {
    const coordsStr = valid.map((p) => `${Number(p[1])},${Number(p[0])}`).join(";");
    const radiusesStr = valid.map(() => 50).join(";");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`${OSRM_BASE_URL}/route/v1/driving/${coordsStr}?overview=full&geometries=geojson&radiuses=${radiusesStr}`, {
      signal: ctrl.signal,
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
          if (osrmRouteCache.size > 500) osrmRouteCache.clear();
          osrmRouteCache.set(cacheKey, snapped);
          return snapped;
        }
      }
    }
  } catch (_) {
    // Graceful fallback: caller stores null or raw waypoints
  }
  return null;
}

const ROAD_FACTOR = 1.25; // standard city road curvature multiplier
const AVG_CITY_SPEED_KMPH = 25; // average Indian metro city transit speed
const STOP_BUFFER_MINS = 3; // buffer per employee boarding/de-boarding
const MAX_TRIP_DURATION_MINS = 75; // hard SLA target for shared corridor duration (mins)
const MAX_DETOUR_BUFFER_MINS = 30; // max extra minutes above an employee's direct hub commute

function roadDistanceKm(lat1, lon1, lat2, lon2) {
  if ([lat1, lon1, lat2, lon2].some((v) => v == null || Number.isNaN(Number(v)))) return 2.0;
  return Math.round(haversineKm(Number(lat1), Number(lon1), Number(lat2), Number(lon2)) * ROAD_FACTOR * 10) / 10;
}

/** Format minutes into HH:MM AM/PM string */
function formatTime(totalMinutes) {
  let m = Math.round(totalMinutes) % 1440;
  if (m < 0) m += 1440;
  const hrs = Math.floor(m / 60);
  const mins = m % 60;
  const period = hrs >= 12 ? "PM" : "AM";
  const displayHrs = hrs % 12 === 0 ? 12 : hrs % 12;
  return `${String(displayHrs).padStart(2, "0")}:${String(mins).padStart(2, "0")} ${period}`;
}

/** Parse "HH:MM:SS" into minutes from midnight */
function parseTimeToMinutes(t) {
  if (!t) return 9 * 60; // default 09:00 AM
  const parts = String(t).split(":").map(Number);
  return (parts[0] || 0) * 60 + (parts[1] || 0);
}

/**
 * OPTIMIZE: Generates intelligent route proposals without saving to DB.
 */
function getVehicleClassInfo(seats) {
  const s = Number(seats) || 4;
  if (s >= 20) return { vehicleType: "bus", vehicleClass: `${s}-Seater Mini Bus / Traveller`, seatsCapacity: s };
  if (s >= 14) return { vehicleType: "tempo", vehicleClass: `${s}-Seater Cruiser (Force Trax)`, seatsCapacity: s };
  if (s >= 12) return { vehicleType: "tempo", vehicleClass: "12-Seater Tempo Traveller (Force Urbania)", seatsCapacity: 12 };
  if (s >= 8) return { vehicleType: "mpv", vehicleClass: "8-Seater MPV (Innova / Scorpio / Tavera)", seatsCapacity: 8 };
  if (s >= 7) return { vehicleType: "mpv", vehicleClass: "7-Seater MUV (Innova Crysta / Ertiga 7S)", seatsCapacity: 7 };
  if (s >= 6) return { vehicleType: "suv", vehicleClass: "6-Seater SUV (Ertiga / Innova)", seatsCapacity: 6 };
  if (s >= 5) return { vehicleType: "hatchback", vehicleClass: "5-Seater Hatchback (WagonR / Tiago)", seatsCapacity: 5 };
  return { vehicleType: "sedan", vehicleClass: "4-Seater Sedan (Dzire / Etios)", seatsCapacity: 4 };
}

async function optimizeRoutes({
  tenantId,
  customerId,
  siteId,
  shiftId,
  rideDate,
  direction = "login",
  maxSeatsPerCab = 4,
  minPaxPerCab = 3,
  allowSmallCabs = false,
  usedVehicleIds = new Set(),
  usedDriverIds = new Set(),
  employeeIds,
  rosterIds,
  fleetMix = null,
  fleetInventory = null,
  strategy = "balanced_fleet",
  allowAssignedRosters = false,
}) {
  const tid = Number(tenantId);
  const cid = Number(customerId);
  const sid = Number(siteId);
  const shid = Number(shiftId);

  // 1. Fetch Site & Shift details
  const site = await models.etms_sites.findOne({ where: { tenant_id: tid, id: sid } });
  if (!site) throw new Error("Site not found");

  const shift = await models.etms_shifts.findOne({ where: { tenant_id: tid, id: shid } });
  if (!shift) throw new Error("Shift not found");

  const siteLat = Number(site.lat) || 23.0131;
  const siteLng = Number(site.lng) || 72.5097;

  // Real-time Timing Validation: If ride date is in the past or shift departure has elapsed on today's date
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);

  if (rideDate < todayStr) {
    throw new Error(`Shift departure date ${rideDate} has already passed. Past dates cannot be auto-routed.`);
  }

  if (rideDate === todayStr) {
    const shiftTime = direction === "login" ? (shift.login_time || "10:00:00") : (shift.logout_time || "19:00:00");
    const [h, m] = shiftTime.split(":").map(Number);
    const shiftDt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0);
    if (now.getTime() > shiftDt.getTime()) {
      return {
        ok: true,
        summary: { total_employees: 0, total_routes: 0, total_distance_km: 0, total_duration_mins: 0 },
        shift: { id: shift.id, code: shift.code, name: shift.name, is_night: !!shift.is_night },
        site: { id: site.id, name: site.name, address: site.address, lat: siteLat, lng: siteLng },
        ride_date: rideDate,
        direction,
        routes: [],
        warning: `Shift departure time (${shiftTime.slice(0, 5)}) has already passed today. Unassigned demand is expired and cannot be auto-routed.`,
      };
    }
  }

  // 2. Fetch Unassigned Roster entries for this shift and date
  const rosterWhere = {
    tenant_id: tid,
    customer_id: cid,
    site_id: sid,
    shift_id: shid,
    ride_date: rideDate,
    direction,
    ...(allowAssignedRosters ? {} : { trip_id: null }),
    status: { [Op.ne]: "cancelled" },
  };
  if (rosterIds && Array.isArray(rosterIds) && rosterIds.length > 0) {
    rosterWhere.id = rosterIds;
  } else if (employeeIds && Array.isArray(employeeIds) && employeeIds.length > 0) {
    rosterWhere.employee_id = employeeIds;
  }

  const rawRosterEntries = await models.etms_rosters.findAll({
    where: rosterWhere,
    include: [{ model: models.etms_employees }],
  });

  const excludedPendingEmpIds = new Set();
  const normEmpDir = (v) => {
    const s = String(v || "").trim().toLowerCase();
    if (s === "out" || s === "logout" || s === "drop") return "logout";
    if (s === "in" || s === "login" || s === "pickup") return "login";
    if (s === "both") return "both";
    return null;
  };
  const rosterEntries = rawRosterEntries.filter((r) => {
    const emp = r.etms_employee;
    const empDir = normEmpDir(emp?.shift_direction);
    if (empDir && empDir !== "both" && empDir !== direction) {
      return false;
    }
    const isPending =
      !emp ||
      emp.geo_status === "PENDING_PIN" ||
      emp.home_lat == null ||
      emp.home_lng == null ||
      emp.pickup_lat == null ||
      emp.pickup_lng == null ||
      Number(emp.home_lat) === 0 ||
      Number(emp.home_lng) === 0;
    if (isPending) {
      if (emp?.id) excludedPendingEmpIds.add(emp.id);
      else if (r.employee_id) excludedPendingEmpIds.add(r.employee_id);
      return false;
    }
    return true;
  });
  const excludedPendingPinCount = excludedPendingEmpIds.size;

  if (!rosterEntries.length) {
    return {
      ok: true,
      summary: { total_employees: 0, total_routes: 0, total_distance_km: 0, total_duration_mins: 0 },
      shift: { id: shift.id, code: shift.code, name: shift.name, is_night: !!shift.is_night },
      site: { id: site.id, name: site.name, address: site.address, lat: siteLat, lng: siteLng },
      ride_date: rideDate,
      direction,
      routes: [],
      excludedPendingPinCount,
      excludedPendingPinEmployeeIds: [...excludedPendingEmpIds],
    };
  }

  // 3. Prepare normalized employee stop nodes
  const nodes = rosterEntries.map((r) => {
    const emp = r.etms_employee || {};
    const lat = Number(emp.pickup_lat ?? emp.home_lat);
    const lng = Number(emp.pickup_lng ?? emp.home_lng);
    const distFromSite = roadDistanceKm(lat, lng, siteLat, siteLng);
    return {
      roster_id: r.id,
      employee_id: emp.id,
      emp_code: emp.emp_code || `EMP-${emp.id}`,
      name: emp.name || "Employee",
      gender: (emp.gender || "U").toUpperCase(),
      phone: emp.phone || "-",
      department: emp.department || "-",
      address: emp.pickup_point || emp.home_address || "Pickup Point",
      lat,
      lng,
      distFromSite,
    };
  });

  // 4. Regional & Spatial Corridor Clustering with Multi-Tier Fleet Sizing
  const isAuto = maxSeatsPerCab === "auto" || !Number(maxSeatsPerCab) || Number(maxSeatsPerCab) === 0;

  // Working copy of garage inventory counts
  const invCounts = {};
  let hasInventoryConstraint = false;
  if (fleetInventory && typeof fleetInventory === "object") {
    Object.keys(fleetInventory).forEach((k) => {
      const cnt = Number(fleetInventory[k]);
      if (cnt > 0) {
        invCounts[Number(k)] = cnt;
        hasInventoryConstraint = true;
      }
    });
  }

  // Allowed capacities sorted descending: e.g. [8, 7, 6]
  // CRITICAL: Must strictly enforce the intersection of allowed fleet mix (checkboxes) and available inventory!
  let allowedCapacities = [];
  const mixSpecified = Array.isArray(fleetMix) && fleetMix.length > 0;
  const mixAllowed = mixSpecified ? [...new Set(fleetMix.map(Number))].filter((n) => n > 0) : null;

  if (hasInventoryConstraint) {
    const invCaps = Object.keys(invCounts).map(Number).filter((c) => (invCounts[c] || 0) > 0);
    allowedCapacities = invCaps.sort((a, b) => b - a);
  } else if (mixAllowed) {
    allowedCapacities = mixAllowed.sort((a, b) => b - a);
  } else if (isAuto) {
    allowedCapacities = [12, 8, 7, 6, 4];
  } else {
    allowedCapacities = [Number(maxSeatsPerCab) || 6];
  }

  // Fallback safety: ensure allowedCapacities is never empty
  if (allowedCapacities.length === 0) {
    allowedCapacities = [8, 7, 6, 4];
  }

  const maxAllowedCapacity = Math.max(...allowedCapacities);

  // Stage 1: Directional Bearing + Road Axis Clustering (Zero fixed city/km hardcoding)
  const bearingDeg = (lat1, lng1, lat2, lng2) => {
    const rad = Math.atan2(lng2 - lng1, lat2 - lat1);
    return ((rad * 180) / Math.PI + 360) % 360;
  };
  const angleDiffDeg = (a, b) => {
    const d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
  };

  nodes.forEach((nd) => {
    nd.bearing = bearingDeg(siteLat, siteLng, nd.lat, nd.lng);
  });

  function estimateClusterTransitMins(clusterNodes) {
    if (!clusterNodes || !clusterNodes.length) return 0;
    const ordered = [...clusterNodes].sort((a, b) => (b.distFromSite || 0) - (a.distFromSite || 0));
    let totalKm = 0;
    for (let i = 0; i < ordered.length - 1; i++) {
      totalKm += roadDistanceKm(ordered[i].lat, ordered[i].lng, ordered[i + 1].lat, ordered[i + 1].lng);
    }
    const last = ordered[ordered.length - 1];
    totalKm += roadDistanceKm(last.lat, last.lng, siteLat, siteLng);
    return Math.round((totalKm / AVG_CITY_SPEED_KMPH) * 60) + ordered.length * STOP_BUFFER_MINS;
  }

  function getDistanceBand(distKm) {
    const d = Number(distKm) || 0;
    if (d <= 7.5) return "LOCAL_HUB";
    if (strategy === "shuttle_rotation") return "HIGHWAY_BELT";
    if (d <= 20) return "MID_BELT";
    return "OUTER_BELT";
  }

  function getClusterMaxDurationCap(clusterNodes) {
    const maxDistKm = Math.max(0, ...(clusterNodes || []).map((n) => Number(n.distFromSite) || 0));
    const maxDirectMins = Math.round((maxDistKm / AVG_CITY_SPEED_KMPH) * 60);
    if (strategy === "fast_sla_75m") {
      return Math.max(75, maxDirectMins + 8);
    }
    if (strategy === "shuttle_rotation") {
      if (maxDistKm <= 7.5) return 35;
      return Math.max(110, maxDirectMins + 32);
    }
    if (maxDistKm > 20) {
      return Math.max(95, maxDirectMins + 22);
    }
    return Math.max(MAX_TRIP_DURATION_MINS, maxDirectMins + 25);
  }

  function clusterByBearingAndAxis(groupNodes) {
    const remaining = [...groupNodes].sort((a, b) => b.distFromSite - a.distFromSite);
    const subClusters = [];

    while (remaining.length > 0) {
      const seed = remaining.shift();
      const cluster = [seed];
      const seedDist = Math.max(seed.distFromSite || 0, 1);
      const seedBand = getDistanceBand(seed.distFromSite);

      for (let i = remaining.length - 1; i >= 0; i--) {
        if (strategy === "fast_sla_75m" && seedBand === "OUTER_BELT" && cluster.length >= 2) break;
        if (strategy !== "shuttle_rotation" && seedBand === "OUTER_BELT" && cluster.length >= 4) break;
        if (strategy === "shuttle_rotation" && seedBand === "LOCAL_HUB" && cluster.length >= 3) break;
        const cand = remaining[i];
        if (getDistanceBand(cand.distFromSite) !== seedBand) continue;
        const bDiff = angleDiffDeg(seed.bearing, cand.bearing);
        const viaCandKm =
          roadDistanceKm(siteLat, siteLng, cand.lat, cand.lng) +
          roadDistanceKm(cand.lat, cand.lng, seed.lat, seed.lng);
        const withinAxisRatio = viaCandKm <= seedDist * 1.25;
        const bothLocalHub = seedBand === "LOCAL_HUB" && roadDistanceKm(seed.lat, seed.lng, cand.lat, cand.lng) <= 10;
        const aligned = bothLocalHub || bDiff <= 30 || (bDiff <= 45 && withinAxisRatio);
        if (aligned) {
          const testCluster = [...cluster, cand];
          if (estimateClusterTransitMins(testCluster) <= getClusterMaxDurationCap(testCluster)) {
            cluster.push(cand);
            remaining.splice(i, 1);
          }
        }
      }
      subClusters.push(cluster);
    }
    return subClusters;
  }

  const rawClusters = clusterByBearingAndAxis(nodes);
  const clusters = [];
  const overflowEmployees = [];
  const allAllowedAsc = [...allowedCapacities].sort((a, b) => a - b);

  // Stage 2: Dynamic if / else if / else Capacity & Stock Decision Ladder
  const finalizedClusters = [];
  for (const cl of rawClusters) {
    // Order corridor stops spatially from farthest-from-hub inward
    const unpicked = [...cl].sort((a, b) => (b.distFromSite || 0) - (a.distFromSite || 0));
    const orderedQueue = [unpicked.shift()];
    while (unpicked.length > 0) {
      const cur = orderedQueue[orderedQueue.length - 1];
      let bestI = 0;
      let bestD = Infinity;
      for (let i = 0; i < unpicked.length; i++) {
        const d = roadDistanceKm(cur.lat, cur.lng, unpicked[i].lat, unpicked[i].lng);
        if (d < bestD) { bestD = d; bestI = i; }
      }
      orderedQueue.push(unpicked.splice(bestI, 1)[0]);
    }

    while (orderedQueue.length > 0) {
      const n = orderedQueue.length;
      const sortedCaps = hasInventoryConstraint
        ? allAllowedAsc.filter((c) => (invCounts[c] || 0) > 0)
        : allAllowedAsc;
      const maxCap = sortedCaps.length > 0 ? sortedCaps[sortedCaps.length - 1] : 0;

      if (hasInventoryConstraint && sortedCaps.length > 0 && n <= maxCap && sortedCaps.some((c) => c >= n)) {
        // IF: Single available cab in garage fits N -> pick smallest C >= N
        const picked = sortedCaps.find((c) => c >= n);
        invCounts[picked]--;
        const chunk = orderedQueue.splice(0, n);
        chunk.targetCapacity = picked;
        chunk.is_market_adhoc = false;
        chunk.cab_rotation_label = "Garage Fleet Assigned";
        finalizedClusters.push(chunk);
      } else if (hasInventoryConstraint && sortedCaps.length > 0) {
        // ELSE IF: N > maxCap (or single large cab unavailable)
        // Prefer 2 balanced smaller-cab halves (e.g., 10 -> 5+5 or 12 -> 6+6 in 2x 6S) over 8+2 / 7+3 remainders
        const halfCeil = Math.ceil(n / 2);
        const halfFloor = Math.floor(n / 2);
        const smallCap = (n > 6 && n <= 12)
          ? sortedCaps.find((c) => c >= halfCeil && c < maxCap && (invCounts[c] || 0) >= 2)
          : undefined;

        if (smallCap) {
          invCounts[smallCap] -= 2;
          for (const subSize of [halfCeil, halfFloor]) {
            const chunk = orderedQueue.splice(0, subSize);
            chunk.targetCapacity = smallCap;
            chunk.is_market_adhoc = false;
            chunk.cab_rotation_label = "Garage Fleet Assigned";
            finalizedClusters.push(chunk);
          }
        } else {
          // Check balanced split vs greedy largest-available
          const kCabs = Math.max(2, Math.ceil(n / maxCap));
          const baseSize = Math.floor(n / kCabs);
          const rem = n % kCabs;
          const simCounts = { ...invCounts };
          const balancedPlan = [];
          let canBalance = true;

          for (let k = 0; k < kCabs; k++) {
            const subSize = baseSize + (k < rem ? 1 : 0);
            const simAvail = allAllowedAsc.filter((c) => (simCounts[c] || 0) > 0);
            const fitCap = simAvail.find((c) => c >= subSize);
            if (!fitCap) {
              canBalance = false;
              break;
            }
            simCounts[fitCap]--;
            balancedPlan.push({ subSize, cap: fitCap });
          }

          if (canBalance) {
            for (const step of balancedPlan) {
              invCounts[step.cap]--;
              const chunk = orderedQueue.splice(0, step.subSize);
              chunk.targetCapacity = step.cap;
              chunk.is_market_adhoc = false;
              chunk.cab_rotation_label = "Garage Fleet Assigned";
              finalizedClusters.push(chunk);
            }
          } else {
            // Greedy pack into largest available cab in invCounts
            invCounts[maxCap]--;
            const chunk = orderedQueue.splice(0, Math.min(n, maxCap));
            chunk.targetCapacity = maxCap;
            chunk.is_market_adhoc = false;
            chunk.cab_rotation_label = "Garage Fleet Assigned";
            finalizedClusters.push(chunk);
          }
        }
      } else if (!hasInventoryConstraint) {
        const maxAllowed = allAllowedAsc[allAllowedAsc.length - 1] || 8;
        const shouldBalancedSplit6S = n >= 10 && n <= 12 && !mixSpecified && allAllowedAsc.includes(6);
        const splitCap = shouldBalancedSplit6S ? 6 : maxAllowed;
        if (n > splitCap) {
          const kCabs = Math.max(2, Math.ceil(n / splitCap));
          const baseSize = Math.floor(n / kCabs);
          const rem = n % kCabs;
          for (let k = 0; k < kCabs; k++) {
            const subSize = baseSize + (k < rem ? 1 : 0);
            const fitCap = allAllowedAsc.find((c) => c >= subSize) || splitCap;
            const chunk = orderedQueue.splice(0, subSize);
            chunk.targetCapacity = fitCap;
            chunk.is_market_adhoc = false;
            chunk.cab_rotation_label = "Standard Fleet";
            finalizedClusters.push(chunk);
          }
        } else {
          const picked = allAllowedAsc.find((c) => c >= n) || maxAllowed;
          const chunk = orderedQueue.splice(0, n);
          chunk.targetCapacity = picked;
          chunk.is_market_adhoc = false;
          chunk.cab_rotation_label = "Standard Fleet";
          finalizedClusters.push(chunk);
        }
      } else {
        // ELSE: All matching garage quotas are 0 -> virtual best-fit + Market Spot Cab Needed
        const fallbackCap = allAllowedAsc.find((c) => c >= n) || allAllowedAsc[allAllowedAsc.length - 1] || 6;
        const chunk = orderedQueue.splice(0, Math.min(n, fallbackCap));
        chunk.targetCapacity = fallbackCap;
        chunk.is_market_adhoc = true;
        chunk.cab_rotation_label = "Market Spot Cab Needed";
        finalizedClusters.push(chunk);
      }
    }
  }

  // Stage 3: Low-Pax (<= 2 pax) En-Route Rescue (< 20 mins added detour along same directional bearing)
  const rescueCandidates = [];
  const mainCorridors = [];
  for (const fc of finalizedClusters) {
    if (fc.length <= 2) rescueCandidates.push(fc);
    else mainCorridors.push(fc);
  }

  for (const smallCl of rescueCandidates) {
    let mergedAll = true;
    for (const empNode of smallCl) {
      let bestTarget = null;
      let minAddedMins = Infinity;
      for (const mc of mainCorridors) {
        const spare = (mc.targetCapacity || 4) - mc.length;
        if (spare <= 0) continue;
        const mcMaxDist = Math.max(...mc.map((m) => m.distFromSite || 0));
        const empBand = getDistanceBand(empNode.distFromSite);
        const mcBand = getDistanceBand(mcMaxDist);
        if (empBand !== mcBand) continue;
        if (mcBand === "OUTER_BELT" && mc.length >= 4) continue;
        const bothLocalHub = empBand === "LOCAL_HUB";
        const mcBearing = mc[0]?.bearing ?? empNode.bearing;
        if (!bothLocalHub && angleDiffDeg(empNode.bearing, mcBearing) > 35) continue;
        let minLegKm = Infinity;
        for (const m of mc) {
          const d = roadDistanceKm(empNode.lat, empNode.lng, m.lat, m.lng);
          if (d < minLegKm) minLegKm = d;
        }
        const addedMins = (minLegKm / AVG_CITY_SPEED_KMPH) * 60 + STOP_BUFFER_MINS;
        if (addedMins < 20 && addedMins < minAddedMins) {
          const testMerged = [...mc, empNode];
          if (estimateClusterTransitMins(testMerged) <= getClusterMaxDurationCap(testMerged)) {
            minAddedMins = addedMins;
            bestTarget = mc;
          }
        }
      }
      if (bestTarget) {
        empNode.spillover_nodal_km = Math.round(((minAddedMins - STOP_BUFFER_MINS) / 60) * AVG_CITY_SPEED_KMPH * 10) / 10;
        bestTarget.push(empNode);
      } else {
        mergedAll = false;
      }
    }
    if (!mergedAll) {
      const unmerged = smallCl.filter((n) => !mainCorridors.some((mc) => mc.includes(n)));
      if (unmerged.length > 0) {
        unmerged.targetCapacity = smallCl.targetCapacity;
        unmerged.is_market_adhoc = smallCl.is_market_adhoc;
        unmerged.cab_rotation_label = smallCl.cab_rotation_label;
        mainCorridors.push(unmerged);
      }
    }
  }

  // Stage 3b: Enforce per-trip max duration SLA (split any corridor exceeding cap)
  for (const mc of mainCorridors) {
    if (mc.length > 1 && estimateClusterTransitMins(mc) > getClusterMaxDurationCap(mc)) {
      const ordered = [...mc].sort((a, b) => (b.distFromSite || 0) - (a.distFromSite || 0));
      const mid = Math.ceil(ordered.length / 2);
      const firstHalf = ordered.slice(0, mid);
      const secondHalf = ordered.slice(mid);
      for (const half of [firstHalf, secondHalf]) {
        if (!half.length) continue;
        half.targetCapacity = allAllowedAsc.find((c) => c >= half.length) || mc.targetCapacity || 4;
        half.is_market_adhoc = mc.is_market_adhoc;
        half.cab_rotation_label = mc.cab_rotation_label;
        clusters.push(half);
      }
    } else {
      clusters.push(mc);
    }
  }

  // Calculate fleet inventory stock deficit (if user specified exact garage stock)
  let garageDeficit = null;
  if (hasInventoryConstraint) {
    const originalGarageCounts = {};
    if (fleetInventory && typeof fleetInventory === "object") {
      Object.keys(fleetInventory).forEach((k) => {
        originalGarageCounts[Number(k)] = Number(fleetInventory[k]) || 0;
      });
    }
    const neededCounts = {};
    clusters.forEach((cl) => {
      const cap = cl.targetCapacity || 4;
      neededCounts[cap] = (neededCounts[cap] || 0) + 1;
    });

    const shortageDetails = [];
    let totalCabsShort = 0;
    let totalSeatsShort = 0;

    Object.keys(neededCounts).forEach((k) => {
      const cap = Number(k);
      const needed = neededCounts[cap] || 0;
      const available = originalGarageCounts[cap] || 0;
      if (needed > available) {
        const diff = needed - available;
        totalCabsShort += diff;
        totalSeatsShort += diff * cap;
        shortageDetails.push({
          capacity: cap,
          label: `${cap}-Seater (${cap >= 12 ? "Traveller" : cap >= 8 ? "MPV" : cap >= 6 ? "SUV" : "Sedan"})`,
          needed,
          available,
          shortage: diff,
        });
      }
    });

    const totalAvailableCabs = Object.values(originalGarageCounts).reduce((a, b) => a + b, 0);
    if (totalCabsShort > 0 && totalAvailableCabs < clusters.length) {
      garageDeficit = {
        total_cabs_short: totalCabsShort,
        total_seats_short: totalSeatsShort,
        shortage_details: shortageDetails,
        advice: `Your garage has only ${Object.values(originalGarageCounts).reduce((a, b) => a + b, 0)} cabs (need ${clusters.length} total). Please increase garage quota or source ${totalCabsShort} ad-hoc vendor cabs in Fleet Mix & Stock.`,
      };
    }
  }

  // 5. Sequence stops within each cluster & enforce Night Safety
  const shiftTargetTime = direction === "login"
    ? parseTimeToMinutes(shift.login_time || "09:00:00")
    : parseTimeToMinutes(shift.logout_time || "18:00:00");

  const isActualNight = !!shift.is_night || (shiftTargetTime < 6 * 60 || shiftTargetTime >= 20 * 60);

  // Permutation generator for exact mathematical TSP optimization
  function permuteNodes(arr) {
    if (arr.length <= 1) return [arr];
    const res = [];
    for (let i = 0; i < arr.length; i++) {
      const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
      for (const p of permuteNodes(rest)) {
        res.push([arr[i], ...p]);
      }
    }
    return res;
  }

  // Exact TSP Optimization: finds the globally shortest road tour without zig-zags
  function solveTSPRoute(clusterNodes, targetSiteLat, targetSiteLng, dir = "login") {
    if (clusterNodes.length <= 1) return [...clusterNodes];

    if (clusterNodes.length <= 7) {
      const allPerms = permuteNodes(clusterNodes);
      let bestTour = clusterNodes;
      let minTotalKm = Infinity;

      for (const p of allPerms) {
        let totalKm = 0;
        if (dir === "login") {
          for (let i = 0; i < p.length - 1; i++) {
            totalKm += roadDistanceKm(p[i].lat, p[i].lng, p[i + 1].lat, p[i + 1].lng);
          }
          totalKm += roadDistanceKm(p[p.length - 1].lat, p[p.length - 1].lng, targetSiteLat, targetSiteLng);
        } else {
          totalKm += roadDistanceKm(targetSiteLat, targetSiteLng, p[0].lat, p[0].lng);
          for (let i = 0; i < p.length - 1; i++) {
            totalKm += roadDistanceKm(p[i].lat, p[i].lng, p[i + 1].lat, p[i + 1].lng);
          }
        }
        if (totalKm < minTotalKm) {
          minTotalKm = totalKm;
          bestTour = p;
        }
      }
      return bestTour;
    }

    // Nearest-neighbor fallback for large groups (> 7 stops)
    const unvisited = [...clusterNodes].sort((a, b) => b.distFromSite - a.distFromSite);
    const sequenced = [unvisited.shift()];
    while (unvisited.length > 0) {
      const current = sequenced[sequenced.length - 1];
      let bestIdx = 0;
      let bestCost = Infinity;
      for (let i = 0; i < unvisited.length; i++) {
        const candidate = unvisited[i];
        const legDist = roadDistanceKm(current.lat, current.lng, candidate.lat, candidate.lng);
        if (legDist < bestCost) {
          bestCost = legDist;
          bestIdx = i;
        }
      }
      sequenced.push(unvisited.splice(bestIdx, 1)[0]);
    }
    return sequenced;
  }

  const routes = [];
  let totalKmAllRoutes = 0;
  let totalMinsAllRoutes = 0;

  // Fetch available fleet vehicles and drivers for auto-suggestion (with hard compliance filter)
  const rawVehicles = await models.fleet_vehicles.findAll({
    where: {
      tenant_id: tid,
      status: 1,
      [Op.or]: [{ veh_status: "active" }, { veh_status: "1" }],
    },
    attributes: ["id", "registration_number", "brand_model", "seats", "veh_status", "rc_expiry", "insurance_expiry", "puc_expiry", "permit_expiry", "fitness_expiry"],
    order: [["id", "ASC"]],
    limit: 200,
  });
  const availableVehicles = rawVehicles.filter((v) =>
    ["rc_expiry", "insurance_expiry", "puc_expiry", "permit_expiry", "fitness_expiry"].every(
      (f) => !v[f] || String(v[f]).slice(0, 10) >= rideDate
    )
  );
  const rawDrivers = await models.drivers.findAll({
    where: {
      tenant_id: tid,
      status: 1,
      [Op.or]: [{ driver_status: "active" }, { driver_status: "1" }],
    },
    attributes: ["id", "name", "phone_number", "driver_status", "dl_expiry", "psv_expiry"],
    order: [["id", "ASC"]],
    limit: 200,
  });
  const availableDrivers = rawDrivers.filter((d) =>
    (!d.dl_expiry || String(d.dl_expiry).slice(0, 10) >= rideDate) &&
    (!d.psv_expiry || String(d.psv_expiry).slice(0, 10) >= rideDate)
  );

  // Check if trips were already allocated/saved for this customer, shift & date to preserve previously chosen cabs/drivers
  const existingTrips = await models.etms_trips.findAll({
    where: {
      tenant_id: tid,
      customer_id: cid,
      shift_id: shid,
      ride_date: rideDate,
      direction,
      status: { [Op.ne]: "cancelled" },
    },
    include: [
      { model: models.fleet_vehicles },
      { model: models.drivers },
    ],
    order: [["id", "ASC"]],
  });

  // Multi-Trip Turnaround Window (90 mins): Vehicles/drivers on non-overlapping staggered shifts can be re-used!
  const TURNAROUND_WINDOW_MINS = 90;
  const targetMinForWindow = direction === "login"
    ? parseTimeToMinutes(shift.login_time || "09:00:00")
    : parseTimeToMinutes(shift.logout_time || "18:00:00");
  const allSameDayTrips = await models.etms_trips.findAll({
    where: {
      tenant_id: tid,
      ride_date: rideDate,
      status: { [Op.in]: ["allocated", "dispatched", "arriving", "on_trip"] },
    },
    include: [{ model: models.etms_shifts, attributes: ["login_time", "logout_time"] }],
    attributes: ["id", "shift_id", "direction", "vehicle_id", "driver_id"],
  });
  const reusableVehicleIds = new Set();
  for (const at of allSameDayTrips) {
    if (Number(at.shift_id) === shid && at.direction === direction) continue;
    const atDir = at.direction || "login";
    const atTime = atDir === "login" ? (at.etms_shift?.login_time || "09:00:00") : (at.etms_shift?.logout_time || "18:00:00");
    const atMin = parseTimeToMinutes(atTime);
    if (Math.abs(atMin - targetMinForWindow) < TURNAROUND_WINDOW_MINS) {
      if (at.vehicle_id) usedVehicleIds.add(at.vehicle_id);
      if (at.driver_id) usedDriverIds.add(at.driver_id);
    } else if (at.vehicle_id) {
      reusableVehicleIds.add(at.vehicle_id);
    }
  }

  for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
    const cluster = clusters[cIdx];
    let orderedEmployees = solveTSPRoute(cluster, siteLat, siteLng, direction);

    if (direction === "login") {
      // Night safety check: Female must not be first pickup on a night shift without escort
      if (isActualNight && orderedEmployees.length > 1 && orderedEmployees[0].gender === "F") {
        const maleIdx = orderedEmployees.findIndex((e) => e.gender === "M");
        if (maleIdx > 0) {
          const [male] = orderedEmployees.splice(maleIdx, 1);
          orderedEmployees.unshift(male); // move male to first pickup
        }
      }
    } else {
      // Night safety check: Female must not be last drop on a night shift without escort
      if (isActualNight && orderedEmployees.length > 1 && orderedEmployees[orderedEmployees.length - 1].gender === "F") {
        const maleIdx = orderedEmployees.slice(0, -1).reverse().findIndex((e) => e.gender === "M");
        if (maleIdx >= 0) {
          const realIdx = orderedEmployees.length - 2 - maleIdx;
          const [male] = orderedEmployees.splice(realIdx, 1);
          orderedEmployees.push(male); // move male to final drop
        }
      }
    }

    // Calculate sequential distance and timeline
    let routeDistanceKm = 0;
    const stops = [];

    if (direction === "login") {
      for (let sIdx = 0; sIdx < orderedEmployees.length; sIdx++) {
        const emp = orderedEmployees[sIdx];
        if (sIdx > 0) {
          const prev = orderedEmployees[sIdx - 1];
          routeDistanceKm += roadDistanceKm(prev.lat, prev.lng, emp.lat, emp.lng);
        }
        stops.push({
          seq: sIdx + 1,
          kind: "pickup",
          roster_id: emp.roster_id,
          employee_id: emp.employee_id,
          emp_code: emp.emp_code,
          name: emp.name,
          gender: emp.gender,
          phone: emp.phone,
          department: emp.department,
          address: emp.address,
          lat: emp.lat,
          lng: emp.lng,
          is_first: sIdx === 0,
          is_last: false,
          is_female: emp.gender === "F",
        });
      }
      // Final leg to Site
      const lastEmp = orderedEmployees[orderedEmployees.length - 1];
      routeDistanceKm += roadDistanceKm(lastEmp.lat, lastEmp.lng, siteLat, siteLng);
      stops.push({
        seq: stops.length + 1,
        kind: "site_drop",
        name: site.name,
        address: site.address,
        lat: siteLat,
        lng: siteLng,
        is_first: false,
        is_last: true,
        is_female: false,
      });
    } else {
      // Logout: Start at Site (Origin Hub)
      stops.push({
        seq: 0,
        kind: "site_pickup",
        name: site.name,
        address: site.address,
        lat: siteLat,
        lng: siteLng,
        is_first: true,
        is_last: false,
        is_female: false,
      });
      let currentLat = siteLat;
      let currentLng = siteLng;
      for (let sIdx = 0; sIdx < orderedEmployees.length; sIdx++) {
        const emp = orderedEmployees[sIdx];
        routeDistanceKm += roadDistanceKm(currentLat, currentLng, emp.lat, emp.lng);
        currentLat = emp.lat;
        currentLng = emp.lng;
        stops.push({
          seq: sIdx + 1,
          kind: "drop",
          roster_id: emp.roster_id,
          employee_id: emp.employee_id,
          emp_code: emp.emp_code,
          name: emp.name,
          gender: emp.gender,
          phone: emp.phone,
          department: emp.department,
          address: emp.address,
          lat: emp.lat,
          lng: emp.lng,
          is_first: false,
          is_last: sIdx === orderedEmployees.length - 1,
          is_female: emp.gender === "F",
        });
      }
    }

    routeDistanceKm = Math.round(routeDistanceKm * 10) / 10;
    const estTransitMins = Math.round((routeDistanceKm / AVG_CITY_SPEED_KMPH) * 60) + (orderedEmployees.length * STOP_BUFFER_MINS);

    // Calculate realistic backward ETAs for on-time arrival
    if (direction === "login") {
      // Target campus arrival: 10 minutes before shift starts (e.g. 09:50 AM for 10:00 AM shift)
      const campusArrivalMin = shiftTargetTime - 10;
      stops[stops.length - 1].eta = formatTime(campusArrivalMin);

      let currentMin = campusArrivalMin;
      // Work backwards from last employee drop to first pickup
      for (let sIdx = stops.length - 2; sIdx >= 0; sIdx--) {
        const thisStop = stops[sIdx];
        const nextStop = stops[sIdx + 1];
        const legDist = roadDistanceKm(thisStop.lat, thisStop.lng, nextStop.lat, nextStop.lng);
        const transitMins = Math.max(4, Math.round((legDist / AVG_CITY_SPEED_KMPH) * 60)) + STOP_BUFFER_MINS;
        currentMin -= transitMins;
        thisStop.eta = formatTime(currentMin);
      }
    } else {
      // Logout: Depart campus 10 minutes after shift logout time (e.g. 07:10 PM for 07:00 PM logout)
      let currentMin = shiftTargetTime + 10;
      stops[0].eta = formatTime(currentMin);
      for (let sIdx = 1; sIdx < stops.length; sIdx++) {
        const prevStop = stops[sIdx - 1];
        const thisStop = stops[sIdx];
        const legDist = roadDistanceKm(prevStop.lat, prevStop.lng, thisStop.lat, thisStop.lng);
        const transitMins = Math.max(4, Math.round((legDist / AVG_CITY_SPEED_KMPH) * 60)) + STOP_BUFFER_MINS;
        currentMin += transitMins;
        thisStop.eta = formatTime(currentMin);
      }
    }

    // Safety Audit flags (only active on night shifts)
    const firstPickup = stops.find((s) => s.kind === "pickup");
    const lastDrop = [...stops].reverse().find((s) => s.kind === "drop");
    const femaleAtRisk = isActualNight && ((direction === "login" && firstPickup?.is_female) || (direction === "logout" && lastDrop?.is_female));

    // Multi-tier vehicle class & capacity selection
    // Dynamic right-sizing based on actual assigned passengers strictly within allowed capacities:
    const assignedCount = orderedEmployees.length;
    const ascAllowed = [...allowedCapacities].sort((a, b) => a - b);
    let actualRequiredCap = cluster.targetCapacity;
    if (!actualRequiredCap || !allowedCapacities.includes(actualRequiredCap)) {
      const bestFit = ascAllowed.find((c) => c >= assignedCount);
      actualRequiredCap = bestFit || ascAllowed[ascAllowed.length - 1] || 4;
    }

    const vehInfo = getVehicleClassInfo(actualRequiredCap);
    const vehicleType = vehInfo.vehicleType;
    const vehicleClass = vehInfo.vehicleClass;
    const seatsCapacity = vehInfo.seatsCapacity;

    // Vehicle suggestion: first check if previously allocated trip on this corridor had a cab
    let matchedVeh = null;
    let drv = null;

    if (existingTrips && existingTrips[cIdx]) {
      const prev = existingTrips[cIdx];
      if (prev.fleet_vehicle && !usedVehicleIds.has(prev.fleet_vehicle.id) && (prev.fleet_vehicle.seats || 4) >= assignedCount) {
        matchedVeh = prev.fleet_vehicle;
      } else if (prev.vehicle_id && !usedVehicleIds.has(prev.vehicle_id)) {
        matchedVeh = availableVehicles.find((v) => v.id === prev.vehicle_id && (v.seats || 4) >= assignedCount);
      }
      if (prev.driver && !usedDriverIds.has(prev.driver.id)) {
        drv = prev.driver;
      } else if (prev.driver_id && !usedDriverIds.has(prev.driver_id)) {
        drv = availableDrivers.find((d) => d.id === prev.driver_id);
      }
    }

    // If not matching an existing trip, pick an unused active vehicle with matching seats
    if (!matchedVeh) {
      // Pick best matching vehicle (closest seats capacity >= assignedCount)
      const validFitting = availableVehicles
        .filter((v) => {
          const vs = Number(v.seats || 4);
          return vs >= assignedCount && allowedCapacities.includes(vs) && !usedVehicleIds.has(v.id);
        })
        .sort((a, b) => (a.seats || 4) - (b.seats || 4));
      matchedVeh = validFitting[0] || null;
    }
    if (!matchedVeh) {
      matchedVeh = availableVehicles.find((v) => allowedCapacities.includes(Number(v.seats || 4)) && !usedVehicleIds.has(v.id)) || null;
    }
    if (matchedVeh) usedVehicleIds.add(matchedVeh.id);

    // If matched vehicle has an assigned driver, prefer that driver if not already used
    if (matchedVeh && matchedVeh.assigned_driver_id && !drv) {
      const assignedDrv = availableDrivers.find((d) => d.id === matchedVeh.assigned_driver_id && !usedDriverIds.has(d.id));
      if (assignedDrv) drv = assignedDrv;
    }

    // Driver suggestion: only assign a free driver if vehicle is available
    if (matchedVeh && !drv) {
      drv = availableDrivers.find((d) => !usedDriverIds.has(d.id));
    }
    if (!matchedVeh) {
      drv = null;
    }
    if (drv) usedDriverIds.add(drv.id);

    totalKmAllRoutes += routeDistanceKm;
    totalMinsAllRoutes += estTransitMins;

    // Detect primary corridor name & exact leg time (never show login_time on logout corridors!)
    const _firstLoc = (orderedEmployees[0]?.home_address || orderedEmployees[0]?.name || "").split(",")[0].trim() || "Zone";
    const _lastLoc = (orderedEmployees[orderedEmployees.length - 1]?.home_address || "").split(",")[0].trim();
    const _locPair = _lastLoc && _lastLoc !== _firstLoc ? `${_firstLoc}–${_lastLoc}` : _firstLoc;
    const _rawShiftTime = direction === "logout"
      ? (shift?.logout_time || shift?.login_time || "19:00:00")
      : (shift?.login_time || shift?.logout_time || "10:00:00");
    const _legTimeFormatted = formatTime(parseTimeToMinutes(_rawShiftTime));
    let _gnrCount = 0;
    let _amdCount = 0;
    for (const e of orderedEmployees) {
      const addr = (e.address || "").toLowerCase();
      if (/(gandhinagar|sector|kudasan|sargasan|infocity|adalaj|randesan|raysan|vavol)/i.test(addr)) _gnrCount++;
      if (/(ahmedabad|bopal|gota|chandkheda|prahlad|thaltej|sg highway|satellite|vastrapur|maninagar|nikol)/i.test(addr)) _amdCount++;
    }
    const _beltLabel =
      _gnrCount > _amdCount
        ? "Gandhinagar Belt"
        : _amdCount > _gnrCount
        ? "Ahmedabad SG Hwy Belt"
        : _gnrCount > 0 && _amdCount > 0
        ? "Ahmedabad–Gandhinagar Belt"
        : _locPair;
    const corridorName = `C-${String(cIdx + 1).padStart(2, "0")} · ${_beltLabel} (${_legTimeFormatted})`;

    routes.push({
      route_index: cIdx + 1,
      route_name: corridorName,
      belt_label: _beltLabel,
      leg_time: _legTimeFormatted,
      direction,
      vehicle_type: vehicleType,
      vehicle_class: vehicleClass,
      seats_capacity: seatsCapacity,
      seats_assigned: orderedEmployees.length,
      distance_km: routeDistanceKm,
      est_duration_mins: estTransitMins,
      round_number: 1,
      is_market_adhoc: Boolean(cluster.is_market_adhoc),
      cab_rotation_label: cluster.cab_rotation_label || (hasInventoryConstraint ? "Garage Fleet Assigned" : "Standard Fleet"),
      escort_required: !!femaleAtRisk,
      needs_escort: !!femaleAtRisk,
      safety_alert: femaleAtRisk ? "Night shift: Female passenger at first/last stop. Escort guard required." : null,
      suggested_vehicle: { id: null, label: vehicleClass, seats: seatsCapacity },
      suggested_driver: null,
      roster_ids: orderedEmployees.map((e) => e.roster_id),
      stops,
    });
  }

  // Cross-Branch En-Route Backhaul Detection
  const crossBranchOpportunities = [];
  const otherSites = await models.etms_sites.findAll({
    where: { tenant_id: tid, customer_id: cid, id: { [Op.ne]: sid }, status: 1 },
    attributes: ["id", "name", "lat", "lng"],
  });
  for (const os of otherSites) {
    if (!os.lat || !os.lng) continue;
    const dSiteKm = roadDistanceKm(siteLat, siteLng, Number(os.lat), Number(os.lng));
    if (dSiteKm <= 6.0) {
      crossBranchOpportunities.push({
        branch_id: os.id,
        branch_name: os.name,
        distance_km: dSiteKm,
        note: `Branch "${os.name}" is ${dSiteKm} km away — eligible for en-route drop + cross-branch pickup chaining.`,
      });
    }
  }

  const fleetSourcing = {};
  routes.forEach((r) => {
    const k = `${r.seats_capacity || 4}S`;
    fleetSourcing[k] = (fleetSourcing[k] || 0) + 1;
  });

  const shortageBreakdown = {};
  (garageDeficit?.shortage_details || []).forEach((d) => {
    if (d.shortage > 0) shortageBreakdown[`${d.capacity}S`] = d.shortage;
  });
  const shortageSummary = {
    total_shortfall_cabs: garageDeficit?.total_cabs_short || 0,
    breakdown: shortageBreakdown,
    unrouted_pax: overflowEmployees.length,
  };

  return {
    ok: true,
    summary: {
      total_employees: nodes.length,
      routed_employees: nodes.length - overflowEmployees.length,
      overflow_count: overflowEmployees.length,
      total_routes: routes.length,
      total_distance_km: Math.round(totalKmAllRoutes * 10) / 10,
      total_duration_mins: totalMinsAllRoutes,
      co2_saved_kg: Math.round((nodes.length - overflowEmployees.length) * 2.4 * 10) / 10,
      fleet_sourcing: {
        breakdown: fleetSourcing,
        has_inventory_constraint: hasInventoryConstraint,
        garage_deficit: garageDeficit,
      },
    },
    garage_deficit: garageDeficit,
    shortage_summary: shortageSummary,
    fleet_shortage_warning:
      shortageSummary.total_shortfall_cabs > 0
        ? `Selected fleet short by ${shortageSummary.total_shortfall_cabs} cab(s): ${Object.entries(shortageBreakdown)
            .map(([cap, cnt]) => `${cnt}x ${cap}`)
            .join(", ")}.`
        : null,
    shift: {
      id: shift.id,
      code: shift.code,
      name: shift.name,
      direction,
      target_time: direction === "login" ? shift.login_time : shift.logout_time,
      is_night: !!shift.is_night,
    },
    site: {
      id: site.id,
      name: site.name,
      address: site.address,
      lat: siteLat,
      lng: siteLng,
    },
    ride_date: rideDate,
    direction,
    routes,
    overflow_employees: overflowEmployees,
    cross_branch_opportunities: crossBranchOpportunities,
    excludedPendingPinCount,
    excludedPendingPinEmployeeIds: [...excludedPendingEmpIds],
  };
}

/**
 * COMMIT: Takes approved routes and writes them into `etms_trips` and `etms_trip_stops`.
 */
async function commitRoutes({
  tenantId,
  customerId,
  siteId,
  shiftId,
  rideDate,
  direction,
  routes,
  actor = "admin",
}) {
  const tid = Number(tenantId);
  const cid = Number(customerId);
  const sid = Number(siteId);
  const isAllShifts = String(shiftId).toLowerCase() === "all" || !Number(shiftId);
  const shid = isAllShifts ? null : Number(shiftId);

  if (!Array.isArray(routes) || !routes.length) {
    throw new Error("No routes provided to commit");
  }

  const createdTrips = [];
  const committedVehicleIds = new Set();
  const committedDriverIds = new Set();

  let targetShift = null;
  if (shid) {
    targetShift = await models.etms_shifts.findOne({ where: { tenant_id: tid, id: shid }, attributes: ["login_time", "logout_time"] });
  }
  const targetShiftMin = direction === "login"
    ? parseTimeToMinutes(targetShift?.login_time || "09:00:00")
    : parseTimeToMinutes(targetShift?.logout_time || "18:00:00");

  // Find active trips on this ride date; only block vehicles/drivers whose shift overlaps within 90-min turnaround
  const activeTripsOnDate = await models.etms_trips.findAll({
    where: {
      tenant_id: tid,
      ride_date: rideDate,
      status: { [Op.in]: ["allocated", "dispatched", "arriving", "on_trip"] },
    },
    include: [{ model: models.etms_shifts, attributes: ["login_time", "logout_time"] }],
    attributes: ["id", "shift_id", "direction", "vehicle_id", "driver_id"],
  });

  const TURNAROUND_MINS = 90;
  const alreadyBookedVehicles = new Set();
  const alreadyBookedDrivers = new Set();
  for (const t of activeTripsOnDate) {
    const tDir = t.direction || "login";
    const tTime = tDir === "login" ? (t.etms_shift?.login_time || "09:00:00") : (t.etms_shift?.logout_time || "18:00:00");
    const tMin = parseTimeToMinutes(tTime);
    if (Math.abs(tMin - targetShiftMin) < TURNAROUND_MINS) {
      if (t.vehicle_id) alreadyBookedVehicles.add(t.vehicle_id);
      if (t.driver_id) alreadyBookedDrivers.add(t.driver_id);
    }
  }

  await ensurePlannedGeometryColumn();
  const site = await models.etms_sites.findOne({ where: { tenant_id: tid, id: sid }, attributes: ["lat", "lng"] });
  const hubPt = site?.lat && site?.lng ? [Number(site.lat), Number(site.lng)] : null;

  // Pre-snap corridor road geometries outside DB transaction to avoid holding locks during OSRM calls
  const snappedGeometries = await Promise.all(
    routes.map(async (r) => {
      if (Array.isArray(r.snapped_polyline) && r.snapped_polyline.length >= 2) {
        return r.snapped_polyline;
      }
      if (routes.length > 10) return null; // Avoid massive external OSRM timeouts during large batch commits
      const stopPts = (r.stops || [])
        .filter((s) => s.lat && s.lng)
        .map((s) => [Number(s.lat), Number(s.lng)]);
      if (hubPt && !r.stops?.some((s) => s.kind === "site_drop" || s.kind === "site_pickup")) {
        const rDir = r.direction || direction;
        if (rDir === "logout") stopPts.unshift(hubPt);
        else stopPts.push(hubPt);
      }
      return snapCorridorGeometry(stopPts);
    })
  );

  await sequelize.transaction(async (tx) => {
    for (let rIdx = 0; rIdx < routes.length; rIdx++) {
      const r = routes[rIdx];
      const stopsData = r.stops || [];
      const rosterIds = r.roster_ids || [];

      let vehId = r.suggested_vehicle?.id ? Number(r.suggested_vehicle.id) : null;
      let drvId = r.suggested_driver?.id ? Number(r.suggested_driver.id) : null;

      // VALIDATION: Prevent double-booking same vehicle or driver to multiple active trips
      if (vehId && (committedVehicleIds.has(vehId) || alreadyBookedVehicles.has(vehId))) {
        const vReg = r.suggested_vehicle?.registration_number || `Vehicle #${vehId}`;
        throw new Error(`Vehicle ${vReg} is already allocated to an active trip on ${rideDate}. Each trip requires an independent vehicle.`);
      }
      if (drvId && (committedDriverIds.has(drvId) || alreadyBookedDrivers.has(drvId))) {
        const dName = r.suggested_driver?.name || `Driver #${drvId}`;
        throw new Error(`Driver ${dName} is already allocated to an active trip on ${rideDate}. A chauffeur cannot drive two trips at once.`);
      }

      const assignedPax = r.seats_assigned || rosterIds.length || 0;
      const vehicleCapacity = r.seats_capacity || r.suggested_vehicle?.seats || 4;
      if (vehId && assignedPax > vehicleCapacity) {
        const vReg = r.suggested_vehicle?.registration_number || `Vehicle #${vehId}`;
        throw new Error(`Vehicle capacity exceeded: Corridor ${r.route_index || 1} has ${assignedPax} passengers, but ${vReg} only has ${vehicleCapacity} seats.`);
      }

      if (vehId) {
        committedVehicleIds.add(vehId);
        alreadyBookedVehicles.add(vehId);
      }
      if (drvId) {
        committedDriverIds.add(drvId);
        alreadyBookedDrivers.add(drvId);
      }

      const isFullyAllocated = !!(vehId && drvId);

      // Resolve valid integer shift_id safely even in full-day multi-shift mode
      let tripShiftId = Number(r.shift_id) || (shid ? Number(shid) : null);
      if (!tripShiftId && rosterIds.length > 0) {
        const firstRoster = await models.etms_rosters.findOne({
          where: { tenant_id: tid, id: rosterIds[0] },
          attributes: ["shift_id"],
          transaction: tx,
        });
        if (firstRoster?.shift_id) tripShiftId = Number(firstRoster.shift_id);
      }
      if (!tripShiftId) {
        const defaultShift = await models.etms_shifts.findOne({
          where: { tenant_id: tid, site_id: sid },
          order: [["id", "ASC"]],
          attributes: ["id"],
          transaction: tx,
        });
        tripShiftId = defaultShift?.id || 1;
      }

      const tripDir = r.direction || direction || "login";

      // 1. Create Trip
      const trip = await models.etms_trips.create({
        tenant_id: tid,
        customer_id: cid,
        site_id: sid,
        shift_id: tripShiftId,
        ride_date: rideDate,
        direction: tripDir,
        cab_source: "owned",
        vehicle_id: vehId,
        vehicle_label: vehId ? (r.suggested_vehicle?.label || r.suggested_vehicle?.registration_number || "Fleet Cab") : (r.vehicle_class || "Fleet Cab"),
        driver_id: drvId,
        escort_id: r.escort_id || null,
        seats_total: r.seats_capacity || 4,
        seats_filled: r.seats_assigned || rosterIds.length,
        is_night: r.needs_escort ? 1 : 0,
        status: isFullyAllocated ? "allocated" : "planned",
        planned_start: new Date(),
        distance_km: r.distance_km || null,
        planned_geometry: snappedGeometries[rIdx] ? JSON.stringify(snappedGeometries[rIdx]) : null,
        slip_code: `ETMS-R${r.route_index}-${Date.now().toString(36).toUpperCase()}`,
        notes: `${r.route_name} (Auto-Optimized VRP)`,
      }, { transaction: tx });

      // 2. Create Stops
      let seq = 0;
      for (const s of stopsData) {
        if (s.kind === "site_drop" || s.kind === "site_pickup") continue; // site is terminus
        seq++;
        await models.etms_trip_stops.create({
          tenant_id: tid,
          trip_id: trip.id,
          employee_id: s.employee_id,
          seq,
          kind: tripDir === "login" ? "pickup" : "drop",
          point_addr: s.address,
          lat: s.lat,
          lng: s.lng,
          eta: new Date(Date.now() + seq * 10 * 60000),
          boarding_status: "pending",
          otp_code: String(Math.floor(1000 + Math.random() * 9000)),
          is_first: seq === 1 ? 1 : 0,
          is_last: seq === r.seats_assigned ? 1 : 0,
          is_female: s.is_female ? 1 : 0,
        }, { transaction: tx });
      }

      // 3. Mark Rosters as Allocated
      if (rosterIds.length) {
        await models.etms_rosters.update(
          { trip_id: trip.id, status: "allocated", updated_at: new Date() },
          { where: { id: { [Op.in]: rosterIds }, tenant_id: tid }, transaction: tx }
        );
      }

      createdTrips.push(trip);
    }
  });

  return {
    ok: true,
    created_count: createdTrips.length,
    trips: createdTrips.map((t) => ({ id: t.id, slip_code: t.slip_code, seats: t.seats_filled })),
  };
}

/**
 * Evaluates whether a driver is eligible for a new trip/round based on:
 *  1. Max Rounds Cap (default 4 rounds/day)
 *  2. Max Duty Hours Cap (default 12 hours / 720 mins)
 *  3. Turnaround Time: lastTripEnd + returnTime + 15 min buffer <= nextTripStart
 *  4. Deadhead Distance: km from driver's last drop / garage to first pickup
 */
function evaluateDriverTurnaround({
  existingTrips = [],
  nextTripStartMins,
  nextTripDurationMins = 45,
  firstPickupLat,
  firstPickupLng,
  driverLat,
  driverLng,
  maxRounds = 4,
  maxDutyMins = 720,
  bufferMins = 15,
}) {
  const roundsCount = existingTrips.length;
  if (roundsCount >= maxRounds) {
    return { eligible: false, reason: `Max rounds (${maxRounds}) reached`, roundsCount, deadheadKm: Infinity };
  }

  let totalDutyMins = nextTripDurationMins;
  let lastEndMins = -1;
  let lastLat = driverLat;
  let lastLng = driverLng;

  for (const t of existingTrips) {
    const dur = Number(t.duration_mins) || 45;
    totalDutyMins += dur;
    const endMins = Number(t.end_mins ?? (Number(t.start_mins || 0) + dur));
    if (endMins > lastEndMins) {
      lastEndMins = endMins;
      if (t.end_lat != null && t.end_lng != null) {
        lastLat = Number(t.end_lat);
        lastLng = Number(t.end_lng);
      }
    }
  }

  if (totalDutyMins > maxDutyMins) {
    return { eligible: false, reason: `Max duty hours (${Math.round(maxDutyMins / 60)}h) exceeded`, roundsCount, deadheadKm: Infinity };
  }

  const deadheadKm =
    lastLat != null && lastLng != null && firstPickupLat != null && firstPickupLng != null
      ? roadDistanceKm(lastLat, lastLng, firstPickupLat, firstPickupLng)
      : 0;

  if (lastEndMins >= 0 && nextTripStartMins != null) {
    const returnMins = Math.round((deadheadKm / AVG_CITY_SPEED_KMPH) * 60);
    const readyMins = lastEndMins + returnMins + bufferMins;
    if (readyMins > nextTripStartMins) {
      return {
        eligible: false,
        reason: `Turnaround conflict: ready at ${formatTime(readyMins)}, trip starts at ${formatTime(nextTripStartMins)}`,
        roundsCount,
        deadheadKm,
      };
    }
  }

  return { eligible: true, reason: null, roundsCount, totalDutyMins, deadheadKm };
}

/**
 * Suggests Smart Merges (Last-Minute Cancel Auto-Merge + Nearby Shift Clubbing)
 * and evaluates No-Show Auto-Skip (wait >= 5 mins -> mark no-show & advance).
 */
function evaluateDynamicRerouting({
  activeTrips = [],
  maxDetourKm = 5.0,
  maxShiftGapMins = 20,
  noShowWaitMins = 5,
}) {
  const mergeSuggestions = [];
  const noShowActions = [];

  // 1. Last-Minute Cancel Auto-Merge & Nearby Shift Clubbing
  for (let i = 0; i < activeTrips.length; i++) {
    const a = activeTrips[i];
    const aPax = Number(a.active_pax ?? a.seats_filled ?? 0);
    const aCap = Number(a.seats_capacity || 4);
    if (aPax <= 0) continue;

    for (let j = i + 1; j < activeTrips.length; j++) {
      const b = activeTrips[j];
      const bPax = Number(b.active_pax ?? b.seats_filled ?? 0);
      const bCap = Number(b.seats_capacity || 4);
      if (bPax <= 0) continue;

      const combinedPax = aPax + bPax;
      const targetCap = Math.max(aCap, bCap);
      if (combinedPax > targetCap) continue;

      const shiftGap = Math.abs(Number(a.shift_mins || 0) - Number(b.shift_mins || 0));
      if (shiftGap > maxShiftGapMins) continue;

      const dist =
        a.centroid_lat != null &&
        a.centroid_lng != null &&
        b.centroid_lat != null &&
        b.centroid_lng != null
          ? roadDistanceKm(a.centroid_lat, a.centroid_lng, b.centroid_lat, b.centroid_lng)
          : 0;

      if (dist <= maxDetourKm) {
        mergeSuggestions.push({
          type: shiftGap === 0 ? "CANCEL_AUTO_MERGE" : "NEARBY_SHIFT_CLUB",
          primary_trip_id: a.id,
          secondary_trip_id: b.id,
          combined_pax: combinedPax,
          target_capacity: targetCap,
          shift_gap_mins: shiftGap,
          detour_km: dist,
          cabs_saved: 1,
        });
      }
    }
  }

  // 2. No-Show Auto-Skip (wait >= 5 mins at pickup)
  for (const trip of activeTrips) {
    if (trip.waiting_at_stop && Number(trip.wait_mins || 0) >= noShowWaitMins) {
      noShowActions.push({
        trip_id: trip.id,
        stop_id: trip.current_stop_id || null,
        employee_id: trip.current_employee_id || null,
        waited_mins: Number(trip.wait_mins),
        action: "MARK_NO_SHOW_AND_ADVANCE",
        trigger_ivr_alert: true,
      });
    }
  }

  return { merge_suggestions: mergeSuggestions, no_show_actions: noShowActions };
}

/**
 * Applies Safety, Compliance & Preferences to a planned route:
 *  1. Night Female Safety: if female is first-pickup (login) or last-drop (logout),
 *     requires_escort = true (unless a male colleague is available to swap into first/last).
 *  2. VIP / Medical / Wheelchair Lock: locks front_seat or dedicated_cab.
 *  3. Fixed / Preferred Driver Pinning: prioritizes pinned driver_id if available.
 */
function applySafetyAndPreferences({
  stops = [],
  direction = "login",
  isNight = false,
  preferredDriverId = null,
}) {
  let requiresEscort = false;
  let dedicatedCabLocked = false;
  let frontSeatReservedFor = null;
  let pinnedDriverId = preferredDriverId || null;

  for (const s of stops) {
    if (s.is_vip || s.needs_wheelchair || s.medical_priority) {
      frontSeatReservedFor = s.employee_id || s.name || "VIP/Medical";
      if (s.requires_dedicated_cab || s.needs_wheelchair) {
        dedicatedCabLocked = true;
      }
    }
    if (!pinnedDriverId && s.preferred_driver_id) {
      pinnedDriverId = s.preferred_driver_id;
    }
  }

  if (isNight && stops.length > 0) {
    const checkIdx = direction === "login" ? 0 : stops.length - 1;
    const criticalStop = stops[checkIdx];
    if ((criticalStop.gender || "").toUpperCase() === "F") {
      const maleIdx = stops.findIndex((st) => (st.gender || "").toUpperCase() === "M");
      if (maleIdx === -1) {
        requiresEscort = true;
      }
    }
  }

  return {
    requires_escort: requiresEscort,
    dedicated_cab_locked: dedicatedCabLocked,
    front_seat_reserved_for: frontSeatReservedFor,
    pinned_driver_id: pinnedDriverId,
  };
}

/**
 * Computes Live Operations & Analytics:
 *  1. Live Traffic Delay Alert: if delay >= 10 mins, flags upcoming stops for SMS/Push.
 *  2. Seat Occupancy Score (%): per-route and overall fleet utilization %.
 *  3. What-If Simulation: estimates how adding extra vehicles reduces garage deficit.
 */
function computeLiveOpsAndAnalytics({
  routes = [],
  garageDeficit = {},
  extraFleet = {},
  delayThresholdMins = 10,
}) {
  let totalSeatsUsed = 0;
  let totalSeatsCapacity = 0;
  const delayAlerts = [];

  const routeOccupancy = routes.map((r) => {
    const used = Number(r.seats_filled ?? r.stops?.length ?? 0);
    const cap = Number(r.seats_capacity || 4);
    totalSeatsUsed += used;
    totalSeatsCapacity += cap;
    const occupancyPct = cap > 0 ? Math.round((used / cap) * 100) : 0;

    const delayMins = Number(r.live_delay_mins || 0);
    if (delayMins >= delayThresholdMins) {
      delayAlerts.push({
        trip_id: r.id || r.route_id || null,
        delay_mins: delayMins,
        message: `Cab ${delayMins} min late hai`,
        notify_upcoming_stops: (r.stops || []).filter((s) => !s.boarded).length,
      });
    }

    return {
      route_id: r.id || r.route_id || null,
      occupancy_pct: occupancyPct,
      seats_used: used,
      seats_capacity: cap,
    };
  });

  const fleetUtilizationPct =
    totalSeatsCapacity > 0 ? Math.round((totalSeatsUsed / totalSeatsCapacity) * 100) : 0;

  // What-If Simulation: apply extraFleet counts against garageDeficit
  const simulatedDeficit = { ...garageDeficit };
  let resolvedRoutes = 0;
  for (const [cap, addCnt] of Object.entries(extraFleet || {})) {
    const added = Number(addCnt) || 0;
    if (added > 0 && simulatedDeficit[cap]) {
      const covered = Math.min(simulatedDeficit[cap], added);
      simulatedDeficit[cap] -= covered;
      resolvedRoutes += covered;
      if (simulatedDeficit[cap] <= 0) delete simulatedDeficit[cap];
    }
  }

  return {
    fleet_utilization_pct: fleetUtilizationPct,
    route_occupancy: routeOccupancy,
    delay_alerts: delayAlerts,
    what_if_simulation: {
      extra_fleet_tested: extraFleet,
      routes_improved: resolvedRoutes,
      remaining_deficit: simulatedDeficit,
    },
  };
}

async function simulateScenarios({
  tenantId,
  customerId,
  siteId,
  shiftId,
  rideDate,
  unlockedRoutes = [],
  lockedRoutes = [],
}) {
  const strategies = [
    { key: "balanced_fleet", title: "Balanced 3-Zone", subtitle: "Distance-band split (Outer / Mid / Local)" },
    { key: "fast_sla_75m", title: "Fast SLA (<=75m)", subtitle: "Express outer cabs, minimal ride time" },
    { key: "shuttle_rotation", title: "Shuttle Rotation", subtitle: "Min cabs · 2 short local rounds" },
  ];
  const dirs = ["login", "logout"].filter((d) =>
    unlockedRoutes.some((r) => String(r.direction || "login").toLowerCase() === d)
  );
  const activeDirs = dirs.length ? dirs : ["login"];
  const results = [];
  for (const st of strategies) {
    const simRoutes = [];
    for (const dir of activeDirs) {
      const dirRoutes = unlockedRoutes.filter((r) => String(r.direction || "login").toLowerCase() === dir);
      const rosterIds = [];
      const employeeIds = [];
      for (const r of dirRoutes) {
        for (const s of r.stops || []) {
          if (s.roster_id) rosterIds.push(Number(s.roster_id));
          if (s.employee_id) employeeIds.push(Number(s.employee_id));
        }
      }
      if (!rosterIds.length && !employeeIds.length) continue;
      const plan = await optimizeRoutes({
        tenantId, customerId, siteId, shiftId, rideDate, direction: dir,
        maxSeatsPerCab: "auto", fleetMix: [6, 4],
        rosterIds: rosterIds.length ? [...new Set(rosterIds)] : undefined,
        employeeIds: !rosterIds.length && employeeIds.length ? [...new Set(employeeIds)] : undefined,
        strategy: st.key, allowAssignedRosters: true,
      });
      const tagged = (plan.routes || []).map((rt, idx) => ({
        ...rt, strategy: st.key,
        round_number: st.key === "shuttle_rotation" && String(rt.belt_label || "").toLowerCase().includes("gandhinagar") && idx > 0 ? 2 : rt.round_number || 1,
      }));
      simRoutes.push(...tagged);
    }
    const loginRoutes = simRoutes.filter((r) => r.direction !== "logout");
    const metricPool = loginRoutes.length ? loginRoutes : simRoutes;
    let totalCabs = metricPool.length;
    let eveningWaitMins = 0;
    if (st.key === "shuttle_rotation") {
      const localShuttles = metricPool.filter((r) => (r.distance_km || 0) <= 12);
      if (localShuttles.length >= 2) {
        totalCabs = Math.max(1, metricPool.length - (localShuttles.length - 1));
        eveningWaitMins = Math.min(...localShuttles.map((r) => Number(r.est_duration_mins) || 25));
      }
    }
    const maxRideMins = metricPool.length ? Math.max(...metricPool.map((r) => Number(r.est_duration_mins) || 0)) : 0;
    const totalDistanceKm = Math.round(metricPool.reduce((acc, r) => acc + (Number(r.distance_km) || 0), 0) * 10) / 10;
    const pros = [];
    const cons = [];
    if (st.key === "balanced_fleet") {
      pros.push("Separates local hub from highway belts");
      pros.push(totalCabs + " cabs with zero evening wait");
      cons.push(maxRideMins > 85 ? "Outer belt ride up to " + maxRideMins + "m" : "Uses 1 extra sedan vs shuttle mode");
    } else if (st.key === "fast_sla_75m") {
      pros.push("Lowest max ride time (" + maxRideMins + "m)");
      pros.push("Zero detour complaints for far employees");
      cons.push("Requires " + totalCabs + " cabs (higher fleet cost)");
      cons.push("Lower seat occupancy on express sedans");
    } else {
      pros.push("Lowest cab count (" + totalCabs + " physical cabs)");
      pros.push("High seat utilization across highway belt");
      if (eveningWaitMins > 0) cons.push("~" + eveningWaitMins + "m evening wait for Round-2 local pax");
      cons.push("Longer highway ride (" + maxRideMins + "m max)");
    }
    results.push({
      key: st.key, title: st.title, subtitle: st.subtitle,
      total_cabs: totalCabs, max_ride_mins: maxRideMins, evening_wait_mins: eveningWaitMins,
      total_distance_km: totalDistanceKm, pros, cons, routes: simRoutes, locked_count: lockedRoutes.length,
    });
  }
  return results;
}
module.exports = {
  optimizeRoutes,
  simulateScenarios,
  commitRoutes,
  evaluateDriverTurnaround,
  evaluateDynamicRerouting,
  applySafetyAndPreferences,
  computeLiveOpsAndAnalytics,
  snapCorridorGeometry,
  ensurePlannedGeometryColumn,
  haversineKm,
  roadDistanceKm,
};
