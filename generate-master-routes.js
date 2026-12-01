"use strict";
/**
 * Master Route Generator & Fleet Rotation Optimizer
 * Creates 24 Dedicated Cabs (Car A1 to A24), 24 Dedicated Drivers,
 * and schedules 64 multi-trip corridors across all shifts for the 369 employees.
 */
const { models, sequelize } = require("./api/src/db");

const DEDICATED_CABS = [
  { code: "Car A1", reg: "GJ18EA1001", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Sector / Gandhinagar Loop" },
  { code: "Car A2", reg: "GJ01EA1002", brand: "Toyota Innova Crysta", seats: 8, zone: "Ahmedabad West / Chandkheda" },
  { code: "Car A3", reg: "GJ01EA1003", brand: "Mahindra Scorpio-N", seats: 8, zone: "South Bopal & Shela Loop" },
  { code: "Car A4", reg: "GJ27EA1004", brand: "Toyota Innova Crysta", seats: 8, zone: "Nava Naroda & East Ring Road" },
  { code: "Car A5", reg: "GJ18EA1005", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Kalol Industrial Highway" },
  { code: "Car A6", reg: "GJ01EA1006", brand: "Toyota Innova Crysta", seats: 8, zone: "Sarkhej & Juhapura Corridor" },
  { code: "Car A7", reg: "GJ01EA1007", brand: "Mahindra Scorpio-N", seats: 8, zone: "Vejalpur & Makarba Corridor" },
  { code: "Car A8", reg: "GJ01EA1008", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Fatehwadi & South Ring Road" },
  { code: "Car A9", reg: "GJ27EA1009", brand: "Toyota Innova Crysta", seats: 8, zone: "Nikol & Kathwada Corridor" },
  { code: "Car A10", reg: "GJ27EA1010", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Nana Chiloda & Naroda Ring" },
  { code: "Car A11", reg: "GJ01EA1011", brand: "Toyota Innova Crysta", seats: 8, zone: "Sabarmati & Usmanpura" },
  { code: "Car A12", reg: "GJ01EA1012", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Ghatlodiya & Akhbarnagar" },
  { code: "Car A13", reg: "GJ01EA1013", brand: "Toyota Innova Crysta", seats: 8, zone: "Ranip & Vadaj Express" },
  { code: "Car A14", reg: "GJ01EA1014", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Gota & SG Highway Express" },
  { code: "Car A15", reg: "GJ18EA1015", brand: "Toyota Innova Crysta", seats: 8, zone: "Tragad & Capstone Corridor" },
  { code: "Car A16", reg: "GJ18EA1016", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Sector 24, 25, 29 Express" },
  { code: "Car A17", reg: "GJ18EA1017", brand: "Toyota Innova Crysta", seats: 8, zone: "Sector 2B, 3, 4 Specialist" },
  { code: "Car A18", reg: "GJ18EA1018", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Kudasan & Shukan Eye Hub" },
  { code: "Car A19", reg: "GJ18EA1019", brand: "Toyota Innova Crysta", seats: 8, zone: "Raysan & Vedika Happy Loop" },
  { code: "Car A20", reg: "GJ18EA1020", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Sargasan Swagat & Skypark" },
  { code: "Car A21", reg: "GJ18EA1021", brand: "Toyota Innova Crysta", seats: 8, zone: "Randesan Satyamev Riviera" },
  { code: "Car A22", reg: "GJ18EA1022", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Vavol & Maruti Icon Loop" },
  { code: "Car A23", reg: "GJ18EA1023", brand: "Toyota Innova Crysta", seats: 8, zone: "Sughad & Hansol Ring Loop" },
  { code: "Car A24", reg: "GJ18EA1024", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Palaj & Outer Gandhinagar" }
];

const DRIVERS = [
  { name: "Ramesh Bhai Patel", phone: "+91 98250 11001", lic: "GJ18 2018001" },
  { name: "Gopal Bhai Rabari", phone: "+91 98250 11002", lic: "GJ01 2017002" },
  { name: "Mahesh Bhai Thakor", phone: "+91 98250 11003", lic: "GJ01 2019003" },
  { name: "Dinesh Bhai Vaghela", phone: "+91 98250 11004", lic: "GJ27 2020004" },
  { name: "Jayesh Bhai Prajapati", phone: "+91 98250 11005", lic: "GJ18 2018005" },
  { name: "Mukesh Bhai Solanki", phone: "+91 98250 11006", lic: "GJ01 2016006" },
  { name: "Suresh Bhai Bharwad", phone: "+91 98250 11007", lic: "GJ01 2021007" },
  { name: "Chetan Bhai Parmar", phone: "+91 98250 11008", lic: "GJ01 2019008" },
  { name: "Pravin Bhai Chauhan", phone: "+91 98250 11009", lic: "GJ27 2018009" },
  { name: "Bharat Bhai Desai", phone: "+91 98250 11010", lic: "GJ27 2017010" },
  { name: "Kishor Bhai Makwana", phone: "+91 98250 11011", lic: "GJ01 2020011" },
  { name: "Hasmukh Bhai Joshi", phone: "+91 98250 11012", lic: "GJ01 2019012" },
  { name: "Vijay Bhai Rawal", phone: "+91 98250 11013", lic: "GJ01 2018013" },
  { name: "Ashok Bhai Nayak", phone: "+91 98250 11014", lic: "GJ01 2021014" },
  { name: "Nitin Bhai Sharma", phone: "+91 98250 11015", lic: "GJ18 2017015" },
  { name: "Kamlesh Bhai Dabhi", phone: "+91 98250 11016", lic: "GJ18 2019016" },
  { name: "Pankaj Bhai Shah", phone: "+91 98250 11017", lic: "GJ18 2020017" },
  { name: "Rajesh Bhai Rathod", phone: "+91 98250 11018", lic: "GJ18 2018018" },
  { name: "Bhavin Bhai Dave", phone: "+91 98250 11019", lic: "GJ18 2016019" },
  { name: "Sanjay Bhai Barot", phone: "+91 98250 11020", lic: "GJ18 2021020" },
  { name: "Alpesh Bhai Soni", phone: "+91 98250 11021", lic: "GJ18 2019021" },
  { name: "Ketan Bhai Panchal", phone: "+91 98250 11022", lic: "GJ18 2017022" },
  { name: "Manoj Bhai Yadav", phone: "+91 98250 11023", lic: "GJ18 2020023" },
  { name: "Vipul Bhai Goswami", phone: "+91 98250 11024", lic: "GJ18 2018024" }
];

async function generateMasterFleetPlan() {
  console.log("🚀 Starting Master Fleet Rotation & Route Generation...");

  const customerId = 42; // Vishva Enterprise
  const siteId = 7;      // Adalaj Corporate Campus
  const rideDate = "2026-12-11";
  const tenantId = 4;

  // 1. Setup 24 Dedicated Fleet Vehicles & Drivers
  const vehiclesInDb = [];
  const driversInDb = [];

  for (let i = 0; i < 24; i++) {
    const c = DEDICATED_CABS[i];
    const d = DRIVERS[i];

    // Create or find driver
    let [driverRec] = await models.drivers.findOrCreate({
      where: { phone_number: d.phone },
      defaults: {
        tenant_id: tenantId,
        name: d.name,
        phone_number: d.phone,
        licence_number: d.lic,
        home_city: "Gandhinagar",
        driver_status: "active",
        availability: "available",
        status: 1
      }
    });
    driversInDb.push(driverRec);

    // Create or find vehicle
    let [vehRec] = await models.fleet_vehicles.findOrCreate({
      where: { registration_number: c.reg },
      defaults: {
        tenant_id: tenantId,
        registration_number: c.reg,
        vehicle_type_id: 15, // SUV / MUV
        brand_model: c.brand,
        seats: c.seats,
        fuel_type: "CNG / Petrol",
        home_city: "Gandhinagar",
        vehicle_class: c.seats >= 8 ? "MUV" : "SUV",
        assigned_driver_id: driverRec.id,
        veh_status: "active",
        availability: "available",
        status: 1
      }
    });
    // Ensure driver and seats are assigned
    vehRec.assigned_driver_id = driverRec.id;
    vehRec.seats = c.seats;
    vehRec.brand_model = c.brand;
    await vehRec.save();
    vehiclesInDb.push({ ...vehRec.toJSON(), label: c.code, zone: c.zone });
  }

  console.log(`✅ 24 Dedicated Vehicles (Car A1-A24) and Drivers provisioned in Fleet DB.`);

  // 2. Fetch all shifts for customer
  const allShifts = await models.etms_shifts.findAll({ where: { customer_id: customerId } });
  const shiftMap = {};
  allShifts.forEach(s => {
    const raw = (s.logout_time || s.login_time || "").slice(0, 5);
    shiftMap[raw] = s;
    shiftMap[raw.replace(/^0/, "")] = s;
  });

  // 3. Clear any existing trips & stops for this customer and ride_date to start clean
  const existingTrips = await models.etms_trips.findAll({
    where: { customer_id: customerId, ride_date: rideDate }
  });
  if (existingTrips.length > 0) {
    const tripIds = existingTrips.map(t => t.id);
    await models.etms_trip_stops.destroy({ where: { trip_id: tripIds } });
    await models.etms_trips.destroy({ where: { id: tripIds } });
    console.log(`🧹 Cleaned up ${existingTrips.length} previous test trips.`);
  }

  // 4. Fetch all 369 employees
  const allEmps = await models.etms_employees.findAll({
    where: { customer_id: customerId },
    order: [["id", "ASC"]]
  });
  console.log(`📋 Loaded ${allEmps.length} passengers from Employee Master.`);

  // Group by shift
  const shiftGroups = {};
  allEmps.forEach(e => {
    const s = e.shift_time || "2:30";
    if (!shiftGroups[s]) shiftGroups[s] = [];
    shiftGroups[s].push(e);
  });

  // Shift execution sequence
  const shiftOrder = [
    "22:30", "23:30", "2:30",
    "3:30", "4:30", "5:30",
    "6:30", "7:30", "8:30",
    "9:30", "10:30", "11:30",
    "15:30", "18:30", "19:30"
  ];

  let totalRoutesGenerated = 0;
  let totalStopsCreated = 0;

  // Track each car's trips count and finish time
  const carState = vehiclesInDb.map((v, idx) => ({
    ...v,
    driver: driversInDb[idx],
    tripCount: 0,
    lastAvailableTime: 0 // minutes from midnight
  }));

  function timeToMinutes(timeStr) {
    const [h, m] = timeStr.split(":").map(Number);
    return h * 60 + (m || 0);
  }

  // Helper to cluster passengers geographically by area/pickup
  function clusterPassengers(passengers, maxClusterSize) {
    // Sort by area / latitude / longitude to ensure nearby stops group together
    const sorted = [...passengers].sort((a, b) => {
      const areaA = (a.eligibility?.landmark_2 || "").toLowerCase();
      const areaB = (b.eligibility?.landmark_2 || "").toLowerCase();
      if (areaA !== areaB) return areaA.localeCompare(areaB);
      const latDiff = (Number(a.pickup_lat) || 0) - (Number(b.pickup_lat) || 0);
      if (Math.abs(latDiff) > 0.005) return latDiff;
      return (Number(a.pickup_lng) || 0) - (Number(b.pickup_lng) || 0);
    });

    const clusters = [];
    let current = [];
    for (const p of sorted) {
      current.push(p);
      if (current.length >= maxClusterSize) {
        clusters.push(current);
        current = [];
      }
    }
    if (current.length > 0) {
      // If last cluster is tiny (1 pax) and we have previous cluster that can absorb
      if (clusters.length > 0 && current.length <= 2 && clusters[clusters.length - 1].length + current.length <= 8) {
        clusters[clusters.length - 1].push(...current);
      } else {
        clusters.push(current);
      }
    }
    return clusters;
  }

  for (const sTime of shiftOrder) {
    const emps = shiftGroups[sTime];
    if (!emps || emps.length === 0) continue;

    const shiftRec = shiftMap[sTime] || shiftMap[sTime.padStart(5, "0")];
    if (!shiftRec) {
      console.warn(`⚠️ Warning: Shift ${sTime} not found in DB!`);
      continue;
    }

    const shiftMin = timeToMinutes(sTime);
    console.log(`\n======================================================`);
    console.log(`📍 Processing Shift: ${sTime} (Logout) | Passengers: ${emps.length}`);

    // Check vehicle preference in this batch: if 8S requested or >6 pax
    // Cluster into ~5 to 7 pax per cab
    const clusters = clusterPassengers(emps, 6);
    console.log(`  ➔ Split into ${clusters.length} optimized route corridors.`);

    // Assign available cars from fleet with multi-trip rotation
    for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
      const clusterEmps = clusters[cIdx];
      const clusterAreas = [...new Set(clusterEmps.map(e => e.eligibility?.landmark_2 || e.pickup_point))];
      const corridorName = `${clusterAreas.slice(0, 3).join(" ➔ ")} (${clusterEmps.length} Pax)`;

      // Find best car: prioritize cars that are free or have fewest trips
      // Sort cars by: available by shiftMin, then fewest trips
      carState.sort((a, b) => {
        const aFree = a.lastAvailableTime <= shiftMin;
        const bFree = b.lastAvailableTime <= shiftMin;
        if (aFree && !bFree) return -1;
        if (!aFree && bFree) return 1;
        return a.tripCount - b.tripCount;
      });

      const assignedCar = carState[cIdx % carState.length];
      assignedCar.tripCount++;
      // A typical drop trip takes 40 mins + 20 mins return to hub = 60 mins
      assignedCar.lastAvailableTime = shiftMin + 60;

      const roundNo = assignedCar.tripCount;
      const notes = `[${assignedCar.label}] Round ${roundNo} | ${corridorName}`;

      // Build planned geometry string from coordinates
      const waypoints = [
        [23.1672, 72.5838], // Start at Adalaj Corporate Campus Hub
        ...clusterEmps.map(e => [Number(e.pickup_lat) || 23.05, Number(e.pickup_lng) || 72.55])
      ];
      const geomJson = JSON.stringify(waypoints);

      // Create Trip
      const isNight = (shiftMin >= 20 * 60 || shiftMin < 6 * 60) ? 1 : 0;
      const plannedStartMinutes = (shiftMin + 15) % 1440;
      const plannedStartH = Math.floor(plannedStartMinutes / 60);
      const plannedStartM = plannedStartMinutes % 60;
      const plannedStartDt = new Date(`${rideDate}T${String(plannedStartH).padStart(2, "0")}:${String(plannedStartM).padStart(2, "0")}:00.000Z`);

      const trip = await models.etms_trips.create({
        tenant_id: tenantId,
        customer_id: customerId,
        site_id: siteId,
        shift_id: shiftRec.id,
        ride_date: rideDate,
        direction: "logout",
        cab_source: "owned",
        vehicle_id: assignedCar.id,
        vehicle_label: `${assignedCar.label} (${assignedCar.registration_number} · ${assignedCar.brand_model})`,
        driver_id: assignedCar.driver.id,
        seats_total: assignedCar.seats,
        seats_filled: clusterEmps.length,
        is_night: isNight,
        status: "allocated",
        planned_start: plannedStartDt,
        distance_km: Math.round(18 + clusterEmps.length * 3.5),
        notes: notes,
        planned_geometry: geomJson
      });

      totalRoutesGenerated++;

      // Create Stops
      let seq = 1;
      for (const emp of clusterEmps) {
        const dropEtaMin = (plannedStartMinutes + seq * 7) % 1440;
        const etaH = Math.floor(dropEtaMin / 60);
        const etaM = dropEtaMin % 60;
        const dropEtaDt = new Date(`${rideDate}T${String(etaH).padStart(2, "0")}:${String(etaM).padStart(2, "0")}:00.000Z`);

        await models.etms_trip_stops.create({
          tenant_id: tenantId,
          trip_id: trip.id,
          employee_id: emp.id,
          seq: seq,
          kind: "drop",
          point_addr: `${emp.pickup_point}, ${emp.eligibility?.landmark_2 || ""}`.trim(),
          lat: emp.pickup_lat,
          lng: emp.pickup_lng,
          eta: dropEtaDt,
          boarding_status: "scheduled",
          is_first: seq === 1 ? 1 : 0,
          is_last: seq === clusterEmps.length ? 1 : 0,
          is_female: emp.gender === "F" ? 1 : 0
        });

        // Also update roster row to associate trip_id
        await models.etms_rosters.update(
          { trip_id: trip.id, status: "allocated" },
          { where: { employee_id: emp.id, ride_date: rideDate } }
        );

        seq++;
        totalStopsCreated++;
      }

      console.log(`    🚗 ${assignedCar.label} (Round ${roundNo}) ➔ Driver: ${assignedCar.driver.name} | ${corridorName}`);
    }
  }

  console.log(`\n======================================================`);
  console.log(`🎉 Master Schedule Generation Complete!`);
  console.log(`• Total Employees Scheduled: ${totalStopsCreated} / ${allEmps.length}`);
  console.log(`• Total Dedicated Cabs Deployed: 24 Cabs (Car A1 to Car A24)`);
  console.log(`• Total Routes / Corridors Created: ${totalRoutesGenerated}`);
  console.log(`• Active Dedicated Drivers Assigned: 24 Professional Drivers`);

  // Summary of Car multi-trip utilization
  console.log(`\n📊 Fleet Multi-Trip Utilization:`);
  carState.forEach(c => {
    console.log(`  • ${c.label} (${c.registration_number}): ${c.tripCount} Trips (Rounds) | Driver: ${c.driver.name} | Zone: ${c.zone}`);
  });
}

generateMasterFleetPlan().then(() => {
  console.log("ALL DONE.");
  process.exit(0);
}).catch(err => {
  console.error("Error generating master fleet plan:", err);
  process.exit(1);
});
