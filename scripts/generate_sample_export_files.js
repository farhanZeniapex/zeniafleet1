const path = require("path");
const fs = require("fs");
const { execSync } = require("child_process");

const ExcelJS = require(path.join(__dirname, "../admin/node_modules/exceljs"));

// Comprehensive Multi-Branch, Multi-Shift, Multi-Route dataset
const MULTI_ROUTE_DATASET = [
  // ================= BRANCH 1: ADALAJ CORPORATE CAMPUS (SHIFT: 06:30 AM LOGIN) =================
  {
    route_no: "R-01",
    slip_no: "DS-20261127-R01",
    branch: "Adalaj Corporate Campus",
    corridor: "Ahmedabad North Corridor",
    direction: "LOGIN",
    shift: "06:30 AM",
    reg_no: "GJ-01-AB-1234",
    model: "Maruti Ertiga (6S)",
    driver: "Ramesh Kumar",
    phone: "+91 98765 43210",
    cap: 6,
    km: 28.5,
    duration: 42,
    escort: "Standard Protocol",
    stops: [
      { seq: 1, emp_code: "EMP-1024", name: "Priya Sharma", gender: "Female", eta: "05:40 AM", addr: "Manavnagar Society, Chandkheda", phone: "+91 98790 12345", note: "First Pick Escort" },
      { seq: 2, emp_code: "EMP-1025", name: "Hardik Patel", gender: "Male", eta: "05:52 AM", addr: "Solitaire Vista 2, Gota", phone: "+91 98790 67890", note: "" },
      { seq: 3, emp_code: "EMP-1026", name: "Sneha Joshi", gender: "Female", eta: "06:05 AM", addr: "Pramukh Arcade, Kudasan", phone: "+91 98790 11224", note: "" },
      { seq: 4, emp_code: "EMP-1027", name: "Rahul Mehta", gender: "Male", eta: "06:14 AM", addr: "Raysan Circle Gate, Raysan", phone: "+91 98790 33445", note: "" },
      { seq: 5, emp_code: "EMP-1028", name: "Amit Trivedi", gender: "Male", eta: "06:20 AM", addr: "Sargasan Cross Road, Sargasan", phone: "+91 98790 55667", note: "" },
    ],
  },
  {
    route_no: "R-02",
    slip_no: "DS-20261127-R02",
    branch: "Adalaj Corporate Campus",
    corridor: "SG Highway - Bopal Corridor",
    direction: "LOGIN",
    shift: "06:30 AM",
    reg_no: "GJ-01-CD-5678",
    model: "Toyota Innova (7S)",
    driver: "Suresh Prajapati",
    phone: "+91 98240 11223",
    cap: 7,
    km: 34.2,
    duration: 50,
    escort: "Standard Protocol",
    stops: [
      { seq: 1, emp_code: "EMP-1040", name: "Neha Verma", gender: "Female", eta: "05:35 AM", addr: "Bopal Gam Cross Road, Bopal", phone: "+91 99090 11111", note: "First Pick Escort" },
      { seq: 2, emp_code: "EMP-1041", name: "Bhavik Shah", gender: "Male", eta: "05:48 AM", addr: "Iskcon Cross Road, SG Highway", phone: "+91 99090 22222", note: "" },
      { seq: 3, emp_code: "EMP-1042", name: "Karan Dave", gender: "Male", eta: "06:02 AM", addr: "Pakwan Cross Road, Bodakdev", phone: "+91 99090 33333", note: "" },
      { seq: 4, emp_code: "EMP-1043", name: "Pooja Rajput", gender: "Female", eta: "06:12 AM", addr: "Thaltej Shilaj Road", phone: "+91 99090 44444", note: "" },
      { seq: 5, emp_code: "EMP-1044", name: "Nilesh Panchal", gender: "Male", eta: "06:22 AM", addr: "Gota Bridge, SG Highway", phone: "+91 99090 55555", note: "" },
      { seq: 6, emp_code: "EMP-1045", name: "Manish Solanki", gender: "Male", eta: "06:28 AM", addr: "Koba Circle, Koba", phone: "+91 99090 66666", note: "" },
    ],
  },

  // ================= BRANCH 2: CAPITOL ICON CAMPUS (SHIFT: 06:30 AM LOGIN) =================
  {
    route_no: "R-03",
    slip_no: "DS-20261127-R03",
    branch: "Capitol Icon Campus",
    corridor: "Gandhinagar Sector Ring",
    direction: "LOGIN",
    shift: "06:30 AM",
    reg_no: "GJ-18-XY-9081",
    model: "Maruti Dzire (4S)",
    driver: "Vikram Vaghela",
    phone: "+91 94280 55667",
    cap: 4,
    km: 18.0,
    duration: 28,
    escort: "Standard Protocol",
    stops: [
      { seq: 1, emp_code: "EMP-2011", name: "Divya Chauhan", gender: "Female", eta: "05:55 AM", addr: "Sector 21 Shopping Complex", phone: "+91 97230 12345", note: "First Pick Escort" },
      { seq: 2, emp_code: "EMP-2012", name: "Manthan Vyas", gender: "Male", eta: "06:08 AM", addr: "Sector 25 Suryanarayan Society", phone: "+91 97230 67890", note: "" },
      { seq: 3, emp_code: "EMP-2013", name: "Komal Barot", gender: "Female", eta: "06:18 AM", addr: "Sector 27 Ekta Colony", phone: "+91 97230 99887", note: "" },
    ],
  },

  // ================= BRANCH 1: ADALAJ CORPORATE CAMPUS (SHIFT: 08:30 PM LOGOUT / NIGHT DROP) =================
  {
    route_no: "R-04",
    slip_no: "DS-20261127-R04",
    branch: "Adalaj Corporate Campus",
    corridor: "Naroda - Nikol Night Drop",
    direction: "LOGOUT",
    shift: "08:30 PM",
    reg_no: "GJ-27-MN-3344",
    model: "Mahindra Marazzo (7S)",
    driver: "Ajay Solanki",
    phone: "+91 97123 99881",
    cap: 7,
    km: 41.0,
    duration: 58,
    escort: "Escort Attached (Guard #G-12)",
    stops: [
      { seq: 1, emp_code: "EMP-3051", name: "Anjali Saxena", gender: "Female", eta: "08:45 PM", addr: "Nana Chiloda Circle", phone: "+91 96010 11223", note: "" },
      { seq: 2, emp_code: "EMP-3052", name: "Rohit Parmar", gender: "Male", eta: "09:02 PM", addr: "Nava Naroda, Divyajivan City", phone: "+91 96010 44556", note: "" },
      { seq: 3, emp_code: "EMP-3053", name: "Jignesh Vora", gender: "Male", eta: "09:18 PM", addr: "Nikol Raspan Arcade", phone: "+91 96010 77889", note: "" },
      { seq: 4, emp_code: "EMP-3054", name: "Ritu Makwana", gender: "Female", eta: "09:28 PM", addr: "Bapunagar Diamond Market", phone: "+91 96010 99001", note: "Last Drop Female Escort" },
    ],
  },
];

async function generateExecutiveExcel(outputPath) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ZeniaFleet Enterprise Mobility";
  wb.created = new Date();

  const headerFont = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
  const borderThin = {
    top: { style: "thin", color: { argb: "FFD1D5DB" } },
    left: { style: "thin", color: { argb: "FFD1D5DB" } },
    bottom: { style: "thin", color: { argb: "FFD1D5DB" } },
    right: { style: "thin", color: { argb: "FFD1D5DB" } },
  };

  // Sheet 1: Fleet & Branch Summary
  const ws1 = wb.addWorksheet("Fleet & Branch Summary", { views: [{ showGridLines: true }] });
  ws1.columns = [
    { header: "Route #", key: "route_no", width: 12 },
    { header: "Branch / Campus", key: "branch", width: 28 },
    { header: "Corridor Name", key: "corridor", width: 32 },
    { header: "Direction", key: "direction", width: 14 },
    { header: "Shift Time", key: "shift", width: 14 },
    { header: "Vehicle Reg #", key: "reg_no", width: 18 },
    { header: "Vehicle Model", key: "model", width: 22 },
    { header: "Driver Name", key: "driver", width: 20 },
    { header: "Driver Phone", key: "phone", width: 18 },
    { header: "Riders Assigned (Pax)", key: "pax_seats", width: 22 },
    { header: "Vehicle Capacity", key: "cap", width: 16 },
    { header: "Occupancy %", key: "occ", width: 14 },
    { header: "Distance (km)", key: "km", width: 15 },
    { header: "Duration (min)", key: "duration", width: 15 },
    { header: "Security Escort", key: "escort", width: 24 },
  ];

  const headerRow1 = ws1.getRow(1);
  headerRow1.height = 25;
  headerRow1.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2937" } };
    cell.font = headerFont;
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.border = borderThin;
  });

  MULTI_ROUTE_DATASET.forEach((r, idx) => {
    const paxCount = r.stops.length;
    const occPct = `${Math.round((paxCount / r.cap) * 100)}%`;
    const row = ws1.addRow({
      route_no: r.route_no,
      branch: r.branch,
      corridor: r.corridor,
      direction: r.direction,
      shift: r.shift,
      reg_no: r.reg_no,
      model: r.model,
      driver: r.driver,
      phone: r.phone,
      pax_seats: `${paxCount} Riders (See Sheet 2)`,
      cap: `${r.cap} Seater`,
      occ: occPct,
      km: `${r.km} km`,
      duration: `${r.duration} min`,
      escort: r.escort,
    });
    row.height = 21;
    const isAlt = idx % 2 === 1;
    row.eachCell((cell, colNum) => {
      cell.border = borderThin;
      cell.font = { name: "Calibri", size: 10, color: { argb: "FF111827" } };
      cell.alignment = { vertical: "middle" };
      if ([1, 4, 5, 10, 11, 12, 13, 14, 15].includes(colNum)) {
        cell.alignment = { vertical: "middle", horizontal: "center" };
      }
      if (colNum === 10) {
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF1E3A8A" } };
      }
      if (isAlt) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF9FAFB" } };
      }
    });
  });

  // Sheet 2: Passenger Manifest
  const ws2 = wb.addWorksheet("Passenger Manifest", { views: [{ showGridLines: true }] });
  ws2.columns = [
    { header: "Route #", key: "route_no", width: 12 },
    { header: "Branch Campus", key: "branch", width: 26 },
    { header: "Shift Time", key: "shift", width: 14 },
    { header: "Cab Reg #", key: "cab", width: 16 },
    { header: "Driver Name", key: "driver", width: 18 },
    { header: "Stop #", key: "stop", width: 10 },
    { header: "EMP Code", key: "emp_code", width: 14 },
    { header: "Employee Name", key: "emp_name", width: 22 },
    { header: "Gender", key: "gender", width: 10 },
    { header: "Safety / Escort Note", key: "note", width: 26 },
    { header: "Scheduled ETA", key: "eta", width: 14 },
    { header: "Pickup / Drop Address Landmark", key: "addr", width: 34 },
    { header: "Contact Phone", key: "phone", width: 18 },
  ];

  const headerRow2 = ws2.getRow(1);
  headerRow2.height = 25;
  headerRow2.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF374151" } };
    cell.font = headerFont;
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.border = borderThin;
  });

  let passRowIdx = 0;
  MULTI_ROUTE_DATASET.forEach((r) => {
    r.stops.forEach((s) => {
      const row = ws2.addRow({
        route_no: r.route_no,
        branch: r.branch,
        shift: r.shift,
        cab: r.reg_no,
        driver: r.driver,
        stop: s.seq,
        emp_code: s.emp_code,
        emp_name: s.name,
        gender: s.gender,
        note: s.note || "Standard Protocol",
        eta: s.eta,
        addr: s.addr,
        phone: s.phone,
      });
      row.height = 20;
      const isAlt = passRowIdx % 2 === 1;
      row.eachCell((cell, colNum) => {
        cell.border = borderThin;
        cell.font = { name: "Calibri", size: 9.5, color: { argb: "FF111827" } };
        cell.alignment = { vertical: "middle" };
        if ([1, 3, 4, 6, 7, 9, 11].includes(colNum)) {
          cell.alignment = { vertical: "middle", horizontal: "center" };
        }
        if (isAlt) {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF9FAFB" } };
        }
      });
      passRowIdx++;
    });
  });

  // Sheet 3: Branch & Campus Summary
  const ws3 = wb.addWorksheet("Branch & Campus Summary", { views: [{ showGridLines: true }] });
  ws3.columns = [
    { header: "Company Name", key: "company", width: 24 },
    { header: "Branch / Campus", key: "branch", width: 28 },
    { header: "Total Routes", key: "routes", width: 14 },
    { header: "Total Cabs Deployed", key: "cabs", width: 20 },
    { header: "Total Riders", key: "riders", width: 16 },
    { header: "Average Occupancy", key: "occ", width: 18 },
    { header: "Total KM", key: "km", width: 14 },
    { header: "Est Fuel/Trip Cost", key: "cost", width: 18 },
  ];

  const headerRow3 = ws3.getRow(1);
  headerRow3.height = 25;
  headerRow3.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4B5563" } };
    cell.font = headerFont;
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.border = borderThin;
  });

  const branchSummary = [
    { company: "Vishva Enterprise", branch: "Adalaj Corporate Campus", routes: 3, cabs: "3 Cabs", riders: "15 Riders", occ: "85.0%", km: "103.7 km", cost: "₹ 2,074" },
    { company: "Vishva Enterprise", branch: "Capitol Icon Campus", routes: 1, cabs: "1 Cab", riders: "3 Riders", occ: "75.0%", km: "18.0 km", cost: "₹ 360" },
    { company: "ALL CONSOLIDATED", branch: "All 2 Campuses Combined", routes: 4, cabs: "4 Cabs", riders: "18 Riders", occ: "83.3%", km: "121.7 km", cost: "₹ 2,434" },
  ];

  branchSummary.forEach((b, idx) => {
    const row = ws3.addRow(b);
    row.height = 22;
    const isTotal = idx === branchSummary.length - 1;
    row.eachCell((cell, colNum) => {
      cell.border = borderThin;
      cell.font = { name: "Calibri", size: 10, bold: isTotal, color: { argb: "FF111827" } };
      cell.alignment = { vertical: "middle" };
      if ([3, 4, 5, 6, 7, 8].includes(colNum)) {
        cell.alignment = { vertical: "middle", horizontal: "center" };
      }
      if (isTotal) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
      }
    });
  });

  await wb.xlsx.writeFile(outputPath);
  console.log("Clean Corporate Excel generated at:", outputPath);
}

function generateEnterpriseDutySlipsHtml(htmlPath) {
  const totalRoutes = MULTI_ROUTE_DATASET.length;
  const totalRiders = MULTI_ROUTE_DATASET.reduce((acc, r) => acc + r.stops.length, 0);
  const totalKm = MULTI_ROUTE_DATASET.reduce((acc, r) => acc + r.km, 0);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>ZeniaFleet Enterprise Dispatch Manifest & Driver Duty Slips</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 8mm 10mm 8mm 10mm;
    }
    * {
      box-sizing: border-box;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    }
    body {
      background: #ffffff;
      margin: 0;
      padding: 0;
      color: #111827;
      font-size: 10.5px;
    }

    /* Page container: Fits EXACTLY 1 page per item, zero overflow */
    .a4-page {
      border: 1.5px solid #1f2937;
      border-radius: 4px;
      padding: 10px 14px;
      margin: 0 auto;
      page-break-after: always;
      page-break-inside: avoid;
      break-inside: avoid;
      background: #ffffff;
      box-sizing: border-box;
      height: 980px;
      max-height: 980px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
    }

    .master-header {
      border-bottom: 2px solid #111827;
      padding-bottom: 8px;
      margin-bottom: 10px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .brand-title {
      font-size: 15px;
      font-weight: 800;
      letter-spacing: -0.01em;
      text-transform: uppercase;
      color: #111827;
    }
    .sub-brand {
      font-size: 11px;
      color: #4b5563;
      font-weight: 600;
      margin-top: 1px;
    }

    /* KPI Summary Row */
    .kpi-row {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 12px;
    }
    .kpi-card {
      border: 1px solid #d1d5db;
      border-radius: 4px;
      background: #f9fafb;
      padding: 6px 10px;
      text-align: center;
    }
    .kpi-title {
      font-size: 9.5px;
      font-weight: 700;
      text-transform: uppercase;
      color: #6b7280;
    }
    .kpi-val {
      font-size: 14px;
      font-weight: 850;
      color: #111827;
      margin-top: 2px;
    }

    /* Master Table */
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10px;
      margin-bottom: 10px;
    }
    th, td {
      border: 1px solid #d1d5db;
      padding: 5px 7px;
      text-align: left;
      vertical-align: middle;
    }
    th {
      background: #f3f4f6;
      color: #111827;
      font-weight: 700;
      font-size: 9.5px;
      text-transform: uppercase;
      letter-spacing: 0.02em;
    }
    .col-center { text-align: center; }

    /* Single Duty Slip Page Elements */
    .slip-header {
      border-bottom: 1.5px solid #1f2937;
      padding-bottom: 6px;
      margin-bottom: 8px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .meta-box {
      border: 1px solid #d1d5db;
      border-radius: 4px;
      background: #f9fafb;
      padding: 6px 10px;
      margin-bottom: 10px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 16px;
      font-size: 10.5px;
      line-height: 1.4;
    }
    .meta-item {
      display: flex;
      justify-content: space-between;
    }
    .meta-lbl {
      color: #4b5563;
      font-weight: 600;
    }
    .meta-val {
      color: #111827;
      font-weight: 700;
      text-align: right;
    }
    .sign-box {
      border: 1px dashed #9ca3af;
      height: 20px;
      border-radius: 2px;
    }
    .notice-box {
      border: 1px solid #d1d5db;
      border-radius: 4px;
      background: #f9fafb;
      padding: 6px 8px;
      font-size: 9.5px;
      color: #374151;
      line-height: 1.35;
      margin-bottom: 8px;
    }
    .sign-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      padding-top: 8px;
      border-top: 1px solid #e5e7eb;
      font-size: 10px;
      color: #374151;
    }
    .sign-field {
      border-top: 1px solid #111827;
      padding-top: 3px;
      min-width: 160px;
      text-align: center;
      font-weight: 600;
    }
    .page-footer-tag {
      font-size: 9px;
      color: #6b7280;
      display: flex;
      justify-content: space-between;
      border-top: 1px solid #e5e7eb;
      padding-top: 4px;
      margin-top: 6px;
    }
  </style>
</head>
<body>

  <!-- ============================================================== -->
  <!-- PAGE 1: MASTER DISPATCH ROSTER & TABLE OF CONTENTS (INDEX)      -->
  <!-- ============================================================== -->
  <div class="a4-page">
    <div>
      <div class="master-header">
        <div>
          <div class="brand-title">ZeniaFleet Enterprise Mobility</div>
          <div class="sub-brand">Corporate Dispatch Master Index · Daily Vehicle Deployment Manifest</div>
        </div>
        <div style="text-align: right;">
          <div style="font-weight: 800; font-size: 11.5px;">CLIENT: VISHVA ENTERPRISE</div>
          <div style="font-size: 10.5px; color: #4b5563;">Date: 27-Nov-2026 (Friday)</div>
        </div>
      </div>

      <!-- Executive KPI Row -->
      <div class="kpi-row">
        <div class="kpi-card">
          <div class="kpi-title">Campuses Covered</div>
          <div class="kpi-val">2 Campuses</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-title">Total Cabs Assigned</div>
          <div class="kpi-val">${totalRoutes} Vehicles</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-title">Passengers Routed</div>
          <div class="kpi-val">${totalRiders} Employees</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-title">Cumulative KM</div>
          <div class="kpi-val">${totalKm} km</div>
        </div>
      </div>

      <!-- Master Index Table -->
      <div style="font-weight: 750; font-size: 11px; margin-bottom: 6px; color: #111827;">
        Fleet Dispatch Master Directory (Branch &amp; Driver Table of Contents):
      </div>
      <table>
        <thead>
          <tr>
            <th style="width: 30px;" class="col-center">#</th>
            <th style="width: 50px;" class="col-center">Route</th>
            <th>Branch Campus</th>
            <th>Corridor Name</th>
            <th style="width: 55px;" class="col-center">Direction</th>
            <th style="width: 60px;" class="col-center">Shift</th>
            <th style="width: 95px;">Assigned Cab</th>
            <th>Designated Driver</th>
            <th style="width: 45px;" class="col-center">Pax</th>
            <th style="width: 65px;" class="col-center">Duty Slip #</th>
            <th style="width: 45px;" class="col-center">Slip Page</th>
          </tr>
        </thead>
        <tbody>
          ${MULTI_ROUTE_DATASET.map(
            (r, idx) => `
          <tr>
            <td class="col-center">${idx + 1}</td>
            <td class="col-center"><strong>${r.route_no}</strong></td>
            <td>${r.branch}</td>
            <td>${r.corridor}</td>
            <td class="col-center">${r.direction}</td>
            <td class="col-center">${r.shift}</td>
            <td>${r.reg_no} <span style="font-size: 9px; color: #6b7280;">(${r.model})</span></td>
            <td>${r.driver} <span style="font-size: 9px; color: #6b7280;">(${r.phone})</span></td>
            <td class="col-center"><strong>${r.stops.length}</strong> / ${r.cap}</td>
            <td class="col-center">${r.slip_no}</td>
            <td class="col-center" style="font-weight: 750;">Page ${idx + 2}</td>
          </tr>
          `
          ).join("")}
        </tbody>
      </table>
    </div>

    <div>
      <div class="notice-box">
        <strong>Dispatch Master Instructions:</strong><br>
        • This master manifest consolidates all 4 corporate routes scheduled for 27-Nov-2026 across Adalaj Corporate Campus &amp; Capitol Icon Campus.<br>
        • Individual Driver Duty Slips are arranged on separate single pages following this directory (Pages 2 through ${totalRoutes + 1}).<br>
        • Dispatch controllers must hand over each driver's respective duty slip upon vehicle gate entry.
      </div>

      <div class="page-footer-tag">
        <div>Transport Operations Desk: <strong>1800-ZENIA-911</strong></div>
        <div style="font-weight: 600;">Page 1 of ${totalRoutes + 1} (Master Directory)</div>
      </div>
    </div>
  </div>

  <!-- ============================================================== -->
  <!-- PAGES 2 ONWARD: INDIVIDUAL DRIVER DUTY SLIPS (EXACT 1 PAGE EACH)-->
  <!-- ============================================================== -->
  ${MULTI_ROUTE_DATASET.map(
    (r, idx) => `
  <div class="a4-page">
    <div>
      <div class="slip-header">
        <div>
          <div class="brand-title">ZeniaFleet Enterprise Mobility</div>
          <div class="sub-brand">Driver Trip Duty Slip · Corporate Commute Logistics</div>
        </div>
        <div style="text-align: right;">
          <div style="font-size: 12px; font-weight: 800; color: #111827;">DUTY SLIP: ${r.slip_no}</div>
          <div style="font-size: 10px; color: #4b5563;">Date: 27-Nov-2026 | Route: ${r.route_no}</div>
        </div>
      </div>

      <div class="meta-box">
        <div>
          <div class="meta-item"><span class="meta-lbl">Client Enterprise:</span> <span class="meta-val">Vishva Enterprise</span></div>
          <div class="meta-item"><span class="meta-lbl">Target Campus:</span> <span class="meta-val">${r.branch}</span></div>
          <div class="meta-item"><span class="meta-lbl">Assigned Vehicle:</span> <span class="meta-val">${r.reg_no} (${r.model})</span></div>
          <div class="meta-item"><span class="meta-lbl">Designated Driver:</span> <span class="meta-val">${r.driver} (${r.phone})</span></div>
        </div>
        <div>
          <div class="meta-item"><span class="meta-lbl">Commute Direction:</span> <span class="meta-val">${r.direction} (${r.direction === "LOGIN" ? "Pick-up" : "Drop"})</span></div>
          <div class="meta-item"><span class="meta-lbl">Scheduled Shift:</span> <span class="meta-val">${r.shift} (Campus Arrival: 06:25 AM)</span></div>
          <div class="meta-item"><span class="meta-lbl">Route Corridor:</span> <span class="meta-val">${r.corridor}</span></div>
          <div class="meta-item"><span class="meta-lbl">Odometer Reading:</span> <span class="meta-val">Start: [ _______ ]  End: [ _______ ]</span></div>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th style="width: 28px;" class="col-center">#</th>
            <th style="width: 75px;" class="col-center">Emp Code</th>
            <th>Passenger Name</th>
            <th style="width: 60px;" class="col-center">Gender</th>
            <th style="width: 65px;" class="col-center">ETA</th>
            <th>Pickup / Drop Address Landmark</th>
            <th style="width: 95px;">Contact Phone</th>
            <th style="width: 80px;" class="col-center">Passenger Sign</th>
          </tr>
        </thead>
        <tbody>
          ${r.stops
            .map(
              (s) => `
          <tr>
            <td class="col-center">${s.seq}</td>
            <td class="col-center"><strong>${s.emp_code}</strong></td>
            <td>${s.name} ${s.note ? `<span style="font-size: 8.5px; color: #4b5563;">(${s.note})</span>` : ""}</td>
            <td class="col-center">${s.gender}</td>
            <td class="col-center" style="font-weight: 700;">${s.eta}</td>
            <td>${s.addr}</td>
            <td>${s.phone}</td>
            <td><div class="sign-box"></div></td>
          </tr>
          `
            )
            .join("")}
          <tr style="background: #f9fafb;">
            <td class="col-center">--</td>
            <td class="col-center">CAMPUS</td>
            <td><strong>${r.branch} Gate</strong></td>
            <td class="col-center">--</td>
            <td class="col-center" style="font-weight: 700;">06:25 AM</td>
            <td>Campus Security Gate Reception</td>
            <td>Gate Desk</td>
            <td><div class="sign-box"></div></td>
          </tr>
        </tbody>
      </table>
    </div>

    <div>
      <div class="notice-box">
        <strong>Operational &amp; Compliance Notes:</strong><br>
        1. Speed limit 60 km/h strictly applicable. Unauthorized route diversions and unscheduled stoppages are strictly prohibited.<br>
        2. In case of passenger absence after 5 minutes of scheduled ETA, contact Control Room before proceeding: 1800-ZENIA-911.<br>
        3. Security Protocol: ${r.escort}.
      </div>

      <div class="sign-row">
        <div class="sign-field">Driver Signature</div>
        <div style="font-weight: 600;">Campus Gate In-Time: [ ____:____ AM ]</div>
        <div class="sign-field">Gate Security / Supervisor Signature</div>
      </div>

      <div class="page-footer-tag">
        <div>ZeniaFleet Mobility · Route ${r.route_no}</div>
        <div style="font-weight: 600;">Page ${idx + 2} of ${totalRoutes + 1}</div>
      </div>
    </div>
  </div>
  `
  ).join("")}

</body>
</html>`;

  fs.writeFileSync(htmlPath, html, "utf-8");
  console.log("Enterprise Multi-Route HTML created at:", htmlPath);
}

function convertHtmlToPdf(htmlPath, pdfPath) {
  const edgePath = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  // Added --no-pdf-header-footer to suppress Edge browser header/footer margins
  const cmd = `"${edgePath}" --headless --disable-gpu --no-pdf-header-footer --print-to-pdf="${pdfPath}" "${htmlPath}"`;
  execSync(cmd, { stdio: "inherit" });
  console.log("PDF created successfully with Master Index + Page-per-Cab:", pdfPath);
}

async function main() {
  const publicDir = path.join(__dirname, "../admin/public");
  const workspaceDir = path.join(__dirname, "..");

  const excelPublic = path.join(publicDir, "ZeniaFleet_Route_Manifest_Sample.xlsx");
  const excelWorkspace = path.join(workspaceDir, "ZeniaFleet_Route_Manifest_Sample.xlsx");

  const htmlPublic = path.join(publicDir, "ZeniaFleet_Driver_Duty_Slips_Sample.html");
  const htmlWorkspace = path.join(workspaceDir, "ZeniaFleet_Driver_Duty_Slips_Sample.html");

  const pdfPublic = path.join(publicDir, "ZeniaFleet_Driver_Duty_Slips_Sample.pdf");
  const pdfWorkspace = path.join(workspaceDir, "ZeniaFleet_Driver_Duty_Slips_Sample.pdf");

  // 1. Generate Excel
  await generateExecutiveExcel(excelPublic);
  fs.copyFileSync(excelPublic, excelWorkspace);

  // 2. Generate HTML with Master Index + Page-per-Cab
  generateEnterpriseDutySlipsHtml(htmlPublic);
  fs.copyFileSync(htmlPublic, htmlWorkspace);

  // 3. Convert HTML to PDF via Edge without browser header/footer
  convertHtmlToPdf(htmlPublic, pdfPublic);
  fs.copyFileSync(pdfPublic, pdfWorkspace);

  console.log("ENTERPRISE MULTI-ROUTE FILES GENERATED SUCCESSFULLY!");
}

main().catch(console.error);
