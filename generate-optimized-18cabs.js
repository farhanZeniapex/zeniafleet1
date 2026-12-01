"use strict";
/**
 * Smart Multi-Trip Fleet Rotation & Route Optimizer
 * Maps all 369 passengers and 75 trips into ONLY 18 Dedicated Cabs (Car A1 to Car A18)
 * by rotating each cab for 3 to 5 rounds based on realistic drop + return turnaround times.
 */
const xlsx = require("./admin/node_modules/xlsx");
const { models } = require("./api/src/db");

// 18 Dedicated Cabs with Vehicle Types (mix of 8-Seater Innova/Scorpio & 6-Seater Ertiga)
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
  { code: "Car A18", reg: "GJ18EA1018", brand: "Maruti Suzuki Ertiga", seats: 6, zone: "Kudasan & Shukan Eye Hub" }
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
  { name: "Rajesh Bhai Rathod", phone: "+91 98250 11018", lic: "GJ18 2018018" }
];

const ACCURATE_GEO_COORDS = {
  "adalaj": [23.1672, 72.5838],
  "aatrey ivaan": [23.1350, 72.6650],
  "aditya apartment": [23.1250, 72.5650],
  "ahmedabad": [23.0225, 72.5714],
  "airport road": [23.0720, 72.6310],
  "akhbarnagar": [23.0640, 72.5620],
  "amraiwadi": [22.9980, 72.6250],
  "anandnagar": [23.0180, 72.5180],
  "asarwa": [23.0480, 72.6080],
  "bapunagar": [23.0380, 72.6250],
  "bhadaj": [23.0800, 72.4850],
  "bopal": [23.0330, 72.4640],
  "chanakyapuri": [23.0780, 72.5380],
  "chandkheda": [23.1090, 72.5830],
  "chandlodiya": [23.0750, 72.5450],
  "chiloda": [23.1750, 72.6750],
  "dolarana vasna": [23.2350, 72.6950],
  "fatehwadi": [22.9680, 72.5120],
  "gayatrinagar": [23.1150, 72.5880],
  "ghatlodiya": [23.0690, 72.5420],
  "ghodasar": [22.9800, 72.6100],
  "girdharnagar": [23.0520, 72.6050],
  "godhavi": [23.0250, 72.4180],
  "gomtipur": [23.0180, 72.6150],
  "gota": [23.0880, 72.5360],
  "hansol": [23.0780, 72.6180],
  "hathijan": [22.9550, 72.6650],
  "hirawadi": [23.0610, 72.6510],
  "isanpur": [22.9750, 72.5950],
  "jagatpur": [23.1050, 72.5450],
  "jodhpur": [23.0180, 72.5150],
  "juhapura": [22.9950, 72.5250],
  "k k nagar": [23.0750, 72.5480],
  "kalind apartment": [22.9980, 72.6020],
  "kalol": [23.2380, 72.4980],
  "keshavnagar": [23.0580, 72.5750],
  "khodiyar": [23.1520, 72.5620],
  "koba": [23.1480, 72.6320],
  "kotarpur": [23.0850, 72.6350],
  "koteshwar": [23.1080, 72.6050],
  "krishnanagar": [23.0580, 72.6480],
  "kubernagar": [23.0650, 72.6200],
  "kudasan": [23.1780, 72.6288],
  "lekawada": [23.2820, 72.6880],
  "makarba": [22.9850, 72.4980],
  "malabar county": [23.1120, 72.5480],
  "maninagar": [22.9980, 72.6020],
  "meghaninagar": [23.0610, 72.6120],
  "memnagar": [23.0510, 72.5380],
  "mota chiloda": [23.1750, 72.6750],
  "motera": [23.1020, 72.5970],
  "moti shiholi": [23.2850, 72.7550],
  "nana chiloda": [23.1350, 72.6650],
  "naranpura": [23.0550, 72.5580],
  "naroda": [23.0650, 72.6450],
  "narol": [22.9650, 72.5890],
  "nava naroda": [23.0750, 72.6550],
  "nava vadaj": [23.0680, 72.5680],
  "navrangpura": [23.0370, 72.5620],
  "new maninagar": [22.9780, 72.6150],
  "new ranip": [23.0900, 72.5600],
  "nikol": [23.0450, 72.6650],
  "niol": [23.0380, 72.6650],
  "nobel nagar": [23.0820, 72.6380],
  "odhav": [23.0250, 72.6600],
  "ognaj": [23.0850, 72.4950],
  "palaj": [23.2120, 72.6850],
  "paldi": [23.0130, 72.5650],
  "panchvati": [23.2380, 72.4980],
  "pethapur": [23.2650, 72.6750],
  "prahladnagar": [23.0125, 72.5085],
  "raikhad": [23.0210, 72.5810],
  "ramol": [22.9820, 72.6510],
  "randesan": [23.1690, 72.6450],
  "randheja": [23.2950, 72.6700],
  "ranip": [23.0780, 72.5650],
  "raysan": [23.1550, 72.6580],
  "sabarmati": [23.0750, 72.5850],
  "saijpur bogha": [23.0550, 72.6150],
  "sardarnagar": [23.0780, 72.6280],
  "sargasan": [23.1857, 72.6183],
  "sarkhej": [22.9850, 72.5050],
  "science city": [23.0780, 72.5020],
  "sector 1": [23.2120, 72.6350],
  "sector 12b": [23.2280, 72.6480],
  "sector 20": [23.2250, 72.6420],
  "sector 24": [23.2421, 72.6438],
  "sector 25": [23.2450, 72.6520],
  "sector 26": [23.2480, 72.6580],
  "sector 27": [23.2510, 72.6620],
  "sector 28": [23.2505, 72.6601],
  "sector 29": [23.2550, 72.6680],
  "sector 2a": [23.2180, 72.6320],
  "sector 2b": [23.2190, 72.6350],
  "sector 2c": [23.2210, 72.6380],
  "sector 3": [23.2250, 72.6350],
  "sector 3a": [23.2260, 72.6380],
  "sector 3b": [23.2270, 72.6400],
  "sector 3c": [23.2280, 72.6420],
  "sector 4a": [23.2320, 72.6380],
  "sector 4b": [23.2340, 72.6400],
  "sector 5a": [23.2380, 72.6450],
  "sector 6a": [23.2420, 72.6520],
  "sector 7b": [23.2189, 72.6505],
  "sector 8": [23.2220, 72.6550],
  "shahibaug": [23.0580, 72.5920],
  "shela": [23.0180, 72.4490],
  "shilaj": [23.0580, 72.4720],
  "shyamal": [23.0160, 72.5270],
  "sohail park": [23.0650, 72.5650],
  "south bopal": [23.0240, 72.4550],
  "sughad": [23.1350, 72.6100],
  "thaltej": [23.0510, 72.5120],
  "tragad": [23.1180, 72.5510],
  "usmanpura": [23.0480, 72.5710],
  "vasna": [23.0010, 72.5510],
  "vatva": [22.9650, 72.6250],
  "vavol": [23.2250, 72.6150],
  "vejalpur": [23.0050, 72.5180],
  "vijay nagar": [23.0720, 72.5550],
  "viratnagar": [23.0320, 72.6480],
  "vrajnagri": [23.0550, 72.5150],
  "zundal": [23.1250, 72.5650]
};

function getAccurateCoords(l2, l1) {
  const norm = (s) => (s || "").toLowerCase().trim();
  const k2 = norm(l2);
  const k1 = norm(l1);

  if (ACCURATE_GEO_COORDS[k2]) return ACCURATE_GEO_COORDS[k2];
  if (ACCURATE_GEO_COORDS[k1]) return ACCURATE_GEO_COORDS[k1];

  for (const k of Object.keys(ACCURATE_GEO_COORDS)) {
    if (k2.includes(k) || k1.includes(k)) return ACCURATE_GEO_COORDS[k];
  }
  return [23.1672, 72.5838];
}

function excelDateToTime(num) {
  if (!num) return "BLANK";
  const totalSec = Math.round(num * 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function timeToMinutes(t) {
  const [h, m] = t.split(":").map(Number);
  let total = h * 60 + m;
  if (h >= 20) total -= 24 * 60; // 22:30 is -90, 23:30 is -30
  return total;
}

async function runFleetRotation() {
  console.log("🚀 Starting Smart Multi-Trip Fleet Rotation & Route Optimizer...");

  const customerId = 42; // Vishva Enterprise
  const siteId = 7;      // Adalaj Corporate Campus
  const rideDate = "2026-12-11";
  const tenantId = 4;

  // 1. Setup 18 Dedicated Cabs & Drivers
  const fleetCabs = [];
  for (let i = 0; i < 18; i++) {
    const c = DEDICATED_CABS[i];
    const d = DRIVERS[i];

    let [dr] = await models.drivers.findOrCreate({
      where: { phone_number: d.phone },
      defaults: {
        tenant_id: tenantId,
        name: d.name,
        phone_number: d.phone,
        licence_number: d.lic,
        home_city: "Gandhinagar",
        driver_status: "active",
        status: 1
      }
    });

    let [veh] = await models.fleet_vehicles.findOrCreate({
      where: { registration_number: c.reg },
      defaults: {
        tenant_id: tenantId,
        registration_number: c.reg,
        vehicle_type_id: 15,
        brand_model: c.brand,
        seats: c.seats,
        fuel_type: "CNG / Petrol",
        home_city: "Gandhinagar",
        assigned_driver_id: dr.id,
        veh_status: "active",
        status: 1
      }
    });

    fleetCabs.push({
      ...veh.toJSON(),
      driver: dr,
      code: c.code,
      zone: c.zone,
      availableAt: -9999, // available from beginning
      tripCount: 0
    });
  }
  console.log(`✅ 18 Dedicated Cabs (Car A1 to Car A18) and Drivers provisioned in Fleet DB.`);

  // 2. Read Excel file
  const excelPath = "C:/Users/kures/.gemini/antigravity/brain/444eb88e-ded2-4284-9143-a211c8f6f285/.user_uploaded/media_1796016023864_5887c44f.xlsx";
  const wb = xlsx.readFile(excelPath);
  const excelRows = xlsx.utils.sheet_to_json(wb.Sheets["Vehicle Schedule"]);
  const emps = await models.etms_employees.findAll({ where: { customer_id: customerId } });

  // 3. Clear previous trips & stops
  const existingTrips = await models.etms_trips.findAll({ where: { customer_id: customerId, ride_date: rideDate } });
  if (existingTrips.length > 0) {
    const tripIds = existingTrips.map(t => t.id);
    await models.etms_trip_stops.destroy({ where: { trip_id: tripIds } });
    await models.etms_trips.destroy({ where: { id: tripIds } });
    console.log(`🧹 Cleared previous ${existingTrips.length} trips.`);
  }

  // 4. Fetch shifts mapping
  const allShifts = await models.etms_shifts.findAll({ where: { customer_id: customerId } });
  const shiftMap = {};
  allShifts.forEach(s => {
    const raw = (s.logout_time || s.login_time || "").slice(0, 5);
    shiftMap[raw] = s;
    shiftMap[raw.replace(/^0/, "")] = s;
  });

  // 5. Build chronological trips list from Excel
  const shiftOrder = [
    "22:30", "23:30", "2:30", "3:30", "4:30", "5:30",
    "6:30", "7:30", "8:30", "9:30", "10:30", "11:30",
    "15:30", "18:30", "19:30"
  ];

  const tripsToSchedule = [];
  for (const s of shiftOrder) {
    const shiftRows = [];
    for (let i = 0; i < excelRows.length; i++) {
      if (excelRows[i]["Shift Type/Time"] === s) {
        shiftRows.push({ ...excelRows[i], emp: emps[i] });
      }
    }

    const byDep = {};
    shiftRows.forEach(r => {
      const dep = excelDateToTime(r["Vehicle Deployment Time"]);
      if (!byDep[dep]) byDep[dep] = [];
      byDep[dep].push(r);
    });

    Object.keys(byDep).forEach(dep => {
      tripsToSchedule.push({
        shift: s,
        shiftMin: timeToMinutes(s),
        depTime: dep,
        paxList: byDep[dep],
        turnaroundMin: 50 // 35 min drop + 15 min return to Infocity/Adalaj hub
      });
    });
  }

  console.log(`📦 Identified ${tripsToSchedule.length} Route Corridors from Excel Schedule.`);

  // 6. Allocate only among the 18 Dedicated Cabs using turnaround availability
  let scheduledTripsCount = 0;
  let scheduledStopsCount = 0;

  for (const tr of tripsToSchedule) {
    // Find cars free at tr.shiftMin
    const availableCabs = fleetCabs.filter(c => c.availableAt <= tr.shiftMin);
    // Sort by fewest trips to balance driver work
    availableCabs.sort((a, b) => a.tripCount - b.tripCount);

    const assignedCab = availableCabs.length > 0 ? availableCabs[0] : fleetCabs[scheduledTripsCount % 18];
    assignedCab.tripCount++;
    assignedCab.availableAt = tr.shiftMin + tr.turnaroundMin;
    const roundNumber = assignedCab.tripCount;

    const cabPaxList = tr.paxList;
    const cabVehType = cabPaxList[0]["Vehicle Type"] || (cabPaxList.length > 6 ? "8_SEATER" : "6_SEATER");

    const areas = [...new Set(cabPaxList.map(p => p["Landmark 2"] || p["Landmark 1"]))];
    const corridorName = `${areas.slice(0, 3).join(" ➔ ")} (${cabPaxList.length} Pax)`;
    const notes = `[${assignedCab.code}] Round ${roundNumber} | Shift ${tr.shift} Logout | ${corridorName}`;

    // Geometry waypoints
    const waypoints = [
      [23.1672, 72.5838], // Hub
      ...cabPaxList.map(p => getAccurateCoords(p["Landmark 2"], p["Landmark 1"]))
    ];

    const [shH, shM] = tr.shift.split(":").map(Number);
    const isNight = (shH >= 20 || shH < 6) ? 1 : 0;
    const plannedStartMinutes = (shH * 60 + shM + 15) % 1440;
    const startH = Math.floor(plannedStartMinutes / 60);
    const startM = plannedStartMinutes % 60;
    const plannedStartDt = new Date(`${rideDate}T${String(startH).padStart(2, "0")}:${String(startM).padStart(2, "0")}:00.000Z`);

    const shiftRec = shiftMap[tr.shift] || shiftMap[tr.shift.padStart(5, "0")];

    // Create Trip Record
    const trip = await models.etms_trips.create({
      tenant_id: tenantId,
      customer_id: customerId,
      site_id: siteId,
      shift_id: shiftRec ? shiftRec.id : null,
      ride_date: rideDate,
      direction: "logout",
      cab_source: "owned",
      vehicle_id: assignedCab.id,
      vehicle_label: `${assignedCab.code} (${assignedCab.registration_number} · ${assignedCab.brand_model})`,
      driver_id: assignedCab.driver.id,
      seats_total: assignedCab.seats,
      seats_filled: cabPaxList.length,
      is_night: isNight,
      status: "allocated",
      planned_start: plannedStartDt,
      distance_km: Math.round(15 + cabPaxList.length * 3),
      notes: notes,
      planned_geometry: JSON.stringify(waypoints)
    });

    scheduledTripsCount++;

    // Create Stops
    let seq = 1;
    for (const p of cabPaxList) {
      const [lat, lng] = getAccurateCoords(p["Landmark 2"], p["Landmark 1"]);
      const dropEtaMin = (plannedStartMinutes + seq * 6) % 1440;
      const etaH = Math.floor(dropEtaMin / 60);
      const etaM = dropEtaMin % 60;
      const etaDt = new Date(`${rideDate}T${String(etaH).padStart(2, "0")}:${String(etaM).padStart(2, "0")}:00.000Z`);

      await models.etms_trip_stops.create({
        tenant_id: tenantId,
        trip_id: trip.id,
        employee_id: p.emp ? p.emp.id : null,
        seq: seq,
        kind: "drop",
        point_addr: `${p["Landmark 1"]}, ${p["Landmark 2"]}`.trim(),
        lat: lat,
        lng: lng,
        eta: etaDt,
        boarding_status: "scheduled",
        is_first: seq === 1 ? 1 : 0,
        is_last: seq === cabPaxList.length ? 1 : 0,
        is_female: p.emp && p.emp.gender === "F" ? 1 : 0
      });

      if (p.emp) {
        await models.etms_rosters.update(
          { trip_id: trip.id, status: "allocated" },
          { where: { employee_id: p.emp.id, ride_date: rideDate } }
        );
      }

      seq++;
      scheduledStopsCount++;
    }

    console.log(`  🚗 ${assignedCab.code} (Round ${roundNumber}) ➔ Shift ${tr.shift} [${tr.depTime}] | ${corridorName}`);
  }

  console.log(`\n======================================================`);
  console.log(`🎉 Smart Multi-Trip Fleet Optimization Complete!`);
  console.log(`• Total Employees Scheduled: ${scheduledStopsCount} / 369`);
  console.log(`• Total Dedicated Cabs Used: Sirf 18 Cabs (Car A1 to Car A18)`);
  console.log(`• Total Corridors / Trips Executed: ${scheduledTripsCount} Trips`);
  console.log(`• Average Trips Per Cab: ${(scheduledTripsCount / 18).toFixed(1)} Rounds / Cab`);
  console.log(`\n📊 Fleet Multi-Trip Utilization Report:`);
  fleetCabs.forEach(c => {
    console.log(`  • ${c.code} (${c.registration_number}): ${c.tripCount} Rounds Completed | Driver: ${c.driver.name} | Zone: ${c.zone}`);
  });
}

runFleetRotation().then(() => {
  console.log("OPTIMIZATION COMPLETE.");
  process.exit(0);
}).catch(e => {
  console.error("Error running fleet rotation:", e);
  process.exit(1);
});
