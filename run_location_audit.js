"use strict";
const xlsx = require("./admin/node_modules/xlsx");
const { models } = require("./api/src/db");
const fs = require("fs");

async function auditLocations() {
  const excelPath = "C:/Users/kures/.gemini/antigravity/brain/444eb88e-ded2-4284-9143-a211c8f6f285/.user_uploaded/media_1796016023864_5887c44f.xlsx";
  const wb = xlsx.readFile(excelPath);
  const rows = xlsx.utils.sheet_to_json(wb.Sheets["Vehicle Schedule"]);
  
  const emps = await models.etms_employees.findAll({
    where: { customer_id: 42 },
    order: [["id", "ASC"]],
    raw: true
  });

  const tripStops = await models.etms_trip_stops.findAll({
    order: [["id", "ASC"]],
    raw: true
  });

  // Hub centroid
  const HUB_LAT = 23.1672;
  const HUB_LNG = 72.5838;

  // Track counts
  let exactMatchCount = 0;
  let hubFallbackCount = 0;
  let zeroCount = 0;

  const fallbackItems = [];
  const areaBreakdown = {};

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const emp = emps[i];
    const l1 = (row["Landmark 1"] || "").toString().trim();
    const l2 = (row["Landmark 2"] || "").toString().trim();
    const area = l2 || l1;

    const lat = emp ? Number(emp.pickup_lat) : 0;
    const lng = emp ? Number(emp.pickup_lng) : 0;

    const isAdalaj = l1.toLowerCase().includes("adalaj") || l2.toLowerCase().includes("adalaj");
    const isHubCentroid = Math.abs(lat - HUB_LAT) < 0.0001 && Math.abs(lng - HUB_LNG) < 0.0001;

    let status = "EXACT_GEOCODED";
    if (lat === 0 && lng === 0) {
      status = "ZERO_COORDS";
      zeroCount++;
    } else if (isHubCentroid && !isAdalaj) {
      status = "HUB_FALLBACK_DUMMY";
      hubFallbackCount++;
      fallbackItems.push({
        rowIdx: i + 1,
        employee_code: emp ? emp.employee_code : `EMP_${i+1}`,
        employee_name: emp ? emp.full_name : row["Passenger Name"],
        landmark_1: l1,
        landmark_2: l2,
        assigned_lat: lat,
        assigned_lng: lng
      });
    } else {
      exactMatchCount++;
    }

    if (!areaBreakdown[area]) {
      areaBreakdown[area] = { total: 0, exact: 0, fallback: 0, lat: lat, lng: lng };
    }
    areaBreakdown[area].total++;
    if (status === "EXACT_GEOCODED") {
      areaBreakdown[area].exact++;
    } else {
      areaBreakdown[area].fallback++;
    }
  }

  const result = {
    totalExcelRows: rows.length,
    totalEmployeesOnboarded: emps.length,
    totalTripStopsInRoutes: tripStops.length,
    exactMatchCount,
    hubFallbackCount,
    zeroCount,
    exactMatchPercentage: ((exactMatchCount / rows.length) * 100).toFixed(2) + "%",
    fallbackPercentage: ((hubFallbackCount / rows.length) * 100).toFixed(2) + "%",
    fallbackItemsCount: fallbackItems.length,
    fallbackItems: fallbackItems,
    topAreas: Object.entries(areaBreakdown).map(([name, data]) => ({
      area: name,
      total: data.total,
      exact: data.exact,
      fallback: data.fallback,
      sampleCoords: `[${data.lat.toFixed(4)}, ${data.lng.toFixed(4)}]`
    })).sort((a, b) => b.total - a.total)
  };

  fs.writeFileSync("location_audit_report.json", JSON.stringify(result, null, 2), "utf8");
  console.log("Audit complete! Report written to location_audit_report.json");
  console.log(`Exact Matches: ${exactMatchCount} / ${rows.length} (${result.exactMatchPercentage})`);
  console.log(`Dummy / Fallback: ${hubFallbackCount} / ${rows.length} (${result.fallbackPercentage})`);
  process.exit(0);
}

auditLocations().catch(err => {
  console.error("Audit error:", err);
  process.exit(1);
});
