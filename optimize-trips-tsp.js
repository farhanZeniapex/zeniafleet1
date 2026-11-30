"use strict";
const { models } = require("./api/src/db");

// Haversine formula (km)
function distKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Hub coords (Vishva Enterprise - Adalaj Campus)
const HUB_LAT = 23.1672;
const HUB_LNG = 72.5838;

// TSP Nearest Neighbor for Drop (Logout): Starts at Hub, drops nearest first, progresses onward
function optimizeDropSequence(stops, hubLat = HUB_LAT, hubLng = HUB_LNG) {
  if (stops.length <= 1) return stops;
  const unvisited = [...stops];
  const sorted = [];
  let currentLat = hubLat;
  let currentLng = hubLng;

  while (unvisited.length > 0) {
    let nearestIdx = 0;
    let minD = Infinity;
    for (let i = 0; i < unvisited.length; i++) {
      const d = distKm(currentLat, currentLng, Number(unvisited[i].lat), Number(unvisited[i].lng));
      if (d < minD) {
        minD = d;
        nearestIdx = i;
      }
    }
    const [nextStop] = unvisited.splice(nearestIdx, 1);
    sorted.push(nextStop);
    currentLat = Number(nextStop.lat);
    currentLng = Number(nextStop.lng);
  }
  return sorted;
}

async function run() {
  const trips = await models.etms_trips.findAll({ raw: true });
  console.log("Total trips to inspect:", trips.length);

  let updatedTrips = 0;
  let updatedStops = 0;
  let totalKmSaved = 0;

  for (const trip of trips) {
    const stops = await models.etms_trip_stops.findAll({
      where: { trip_id: trip.id },
      order: [["seq", "ASC"]],
      raw: true
    });

    if (stops.length <= 1) continue;

    // Check total original distance
    let origDist = distKm(HUB_LAT, HUB_LNG, Number(stops[0].lat), Number(stops[0].lng));
    for (let i = 0; i < stops.length - 1; i++) {
      origDist += distKm(Number(stops[i].lat), Number(stops[i].lng), Number(stops[i + 1].lat), Number(stops[i + 1].lng));
    }

    const optimized = optimizeDropSequence(stops);

    let optDist = distKm(HUB_LAT, HUB_LNG, Number(optimized[0].lat), Number(optimized[0].lng));
    for (let i = 0; i < optimized.length - 1; i++) {
      optDist += distKm(Number(optimized[i].lat), Number(optimized[i].lng), Number(optimized[i + 1].lat), Number(optimized[i + 1].lng));
    }

    const isDifferent = stops.some((s, idx) => s.id !== optimized[idx].id);
    if (isDifferent) {
      updatedTrips++;
      const saved = Math.max(0, origDist - optDist);
      totalKmSaved += saved;
      console.log(`Trip #${trip.id} [${trip.vehicle_label}]: ${origDist.toFixed(1)} km -> ${optDist.toFixed(1)} km (Saved ${saved.toFixed(1)} km)`);

      const tripStartTime = new Date(trip.planned_start || "2026-12-11T00:00:00Z").getTime();
      let cumMinutes = 0;
      let prevLat = HUB_LAT;
      let prevLng = HUB_LNG;

      for (let idx = 0; idx < optimized.length; idx++) {
        const s = optimized[idx];
        const segDist = distKm(prevLat, prevLng, Number(s.lat), Number(s.lng));
        const segTimeMin = Math.max(4, Math.round(segDist * 2.2));
        cumMinutes += segTimeMin;

        const newEta = new Date(tripStartTime + cumMinutes * 60000);

        await models.etms_trip_stops.update({
          seq: idx + 1,
          is_first: idx === 0 ? 1 : 0,
          is_last: idx === optimized.length - 1 ? 1 : 0,
          eta: newEta
        }, { where: { id: s.id } });

        prevLat = Number(s.lat);
        prevLng = Number(s.lng);
        updatedStops++;
      }

      // Rebuild geometry waypoints in optimized order
      const waypoints = [
        [HUB_LAT, HUB_LNG],
        ...optimized.map(s => [Number(s.lat), Number(s.lng)])
      ];

      // Update corridor notes with new stop order
      const newAreas = [...new Set(optimized.map(s => {
        const parts = (s.point_addr || "").split(",");
        return parts.length > 1 ? parts[parts.length - 1].trim() : parts[0].trim();
      }))];

      let updatedNotes = trip.notes || "";
      if (updatedNotes.includes(" | ")) {
        const prefix = updatedNotes.substring(0, updatedNotes.lastIndexOf(" | ") + 3);
        updatedNotes = `${prefix}${newAreas.slice(0, 3).join(" ➔ ")} (${optimized.length} Pax)`;
      }

      await models.etms_trips.update({
        distance_km: Math.round(optDist + 8),
        duration_mins: cumMinutes + 15,
        notes: updatedNotes,
        planned_geometry: JSON.stringify(waypoints)
      }, { where: { id: trip.id } });
    }
  }

  console.log(`\n🎉 Optimization Complete!`);
  console.log(`- Updated Trips: ${updatedTrips}`);
  console.log(`- Re-sequenced Stops: ${updatedStops}`);
  console.log(`- Total Distance Saved Across Fleet: ${totalKmSaved.toFixed(1)} km`);
  process.exit(0);
}

run().catch(err => {
  console.error("Error:", err);
  process.exit(1);
});
