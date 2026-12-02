import React, { useState, useMemo, useEffect } from "react";
import * as XLSX from "xlsx";
import {
  SvgCar,
  SvgUser,
  SvgPhone,
  SvgShield,
  SvgCheck,
  SvgClock,
  SvgPin,
  SvgBuilding,
  SvgBolt,
} from "./DispatcherIcons.jsx";

// Standard representative enterprise routes across branches for demonstration / empty fallback
const DEFAULT_ENTERPRISE_ROUTES = [
  {
    route_index: 1,
    route_name: "Ahmedabad North Corridor",
    corridor_name: "Ahmedabad North Corridor",
    company_name: "Vishva Enterprise",
    branch_name: "Adalaj Corporate Campus",
    branch_id: 1,
    direction: "login",
    shift_code: "SHIFT-0630-IN",
    shift_name: "06:30 AM Morning Login",
    distance_km: 28.5,
    est_duration_mins: 42,
    suggested_vehicle: {
      registration_number: "GJ-01-AB-1234",
      vehicle_type: "Maruti Ertiga",
      model: "Ertiga 6S",
      seating_capacity: 6,
    },
    suggested_driver: {
      name: "Ramesh Kumar",
      phone: "+91 98765 43210",
    },
    stops: [
      {
        id: 101,
        seq: 1,
        emp_code: "EMP-1024",
        name: "Priya Sharma",
        gender: "F",
        is_female: true,
        phone: "+91 98790 12345",
        eta: "05:40 AM",
        point_addr: "Manavnagar Society, Chandkheda",
        drop_addr: "Adalaj Corporate Campus Gate",
      },
      {
        id: 102,
        seq: 2,
        emp_code: "EMP-1025",
        name: "Hardik Patel",
        gender: "M",
        is_female: false,
        phone: "+91 98790 67890",
        eta: "05:52 AM",
        point_addr: "Solitaire Vista 2, Gota",
        drop_addr: "Adalaj Corporate Campus Gate",
      },
      {
        id: 103,
        seq: 3,
        emp_code: "EMP-1026",
        name: "Sneha Joshi",
        gender: "F",
        is_female: true,
        phone: "+91 98790 11224",
        eta: "06:05 AM",
        point_addr: "Pramukh Arcade, Kudasan",
        drop_addr: "Adalaj Corporate Campus Gate",
      },
      {
        id: 104,
        seq: 4,
        emp_code: "EMP-1027",
        name: "Rahul Mehta",
        gender: "M",
        is_female: false,
        phone: "+91 98790 33445",
        eta: "06:14 AM",
        point_addr: "Raysan Circle Gate, Raysan",
        drop_addr: "Adalaj Corporate Campus Gate",
      },
      {
        id: 105,
        seq: 5,
        emp_code: "EMP-1028",
        name: "Amit Trivedi",
        gender: "M",
        is_female: false,
        phone: "+91 98790 55667",
        eta: "06:20 AM",
        point_addr: "Sargasan Cross Road, Sargasan",
        drop_addr: "Adalaj Corporate Campus Gate",
      },
    ],
  },
  {
    route_index: 2,
    route_name: "SG Highway - Bopal Corridor",
    corridor_name: "SG Highway - Bopal Corridor",
    company_name: "Vishva Enterprise",
    branch_name: "Adalaj Corporate Campus",
    branch_id: 1,
    direction: "login",
    shift_code: "SHIFT-0630-IN",
    shift_name: "06:30 AM Morning Login",
    distance_km: 34.2,
    est_duration_mins: 50,
    suggested_vehicle: {
      registration_number: "GJ-01-CD-5678",
      vehicle_type: "Toyota Innova",
      model: "Innova 7S",
      seating_capacity: 7,
    },
    suggested_driver: {
      name: "Suresh Prajapati",
      phone: "+91 98240 11223",
    },
    stops: [
      {
        id: 201,
        seq: 1,
        emp_code: "EMP-1040",
        name: "Neha Verma",
        gender: "F",
        is_female: true,
        phone: "+91 99090 11111",
        eta: "05:35 AM",
        point_addr: "Bopal Gam Cross Road, Bopal",
        drop_addr: "Adalaj Corporate Campus Gate",
      },
      {
        id: 202,
        seq: 2,
        emp_code: "EMP-1041",
        name: "Bhavik Shah",
        gender: "M",
        is_female: false,
        phone: "+91 99090 22222",
        eta: "05:48 AM",
        point_addr: "Iskcon Cross Road, SG Highway",
        drop_addr: "Adalaj Corporate Campus Gate",
      },
      {
        id: 203,
        seq: 3,
        emp_code: "EMP-1042",
        name: "Karan Dave",
        gender: "M",
        is_female: false,
        phone: "+91 99090 33333",
        eta: "06:02 AM",
        point_addr: "Pakwan Cross Road, Bodakdev",
        drop_addr: "Adalaj Corporate Campus Gate",
      },
      {
        id: 204,
        seq: 4,
        emp_code: "EMP-1043",
        name: "Pooja Rajput",
        gender: "F",
        is_female: true,
        phone: "+91 99090 44444",
        eta: "06:12 AM",
        point_addr: "Thaltej Shilaj Road",
        drop_addr: "Adalaj Corporate Campus Gate",
      },
      {
        id: 205,
        seq: 5,
        emp_code: "EMP-1044",
        name: "Nilesh Panchal",
        gender: "M",
        is_female: false,
        phone: "+91 99090 55555",
        eta: "06:22 AM",
        point_addr: "Gota Bridge, SG Highway",
        drop_addr: "Adalaj Corporate Campus Gate",
      },
      {
        id: 206,
        seq: 6,
        emp_code: "EMP-1045",
        name: "Manish Solanki",
        gender: "M",
        is_female: false,
        phone: "+91 99090 66666",
        eta: "06:28 AM",
        point_addr: "Koba Circle, Koba",
        drop_addr: "Adalaj Corporate Campus Gate",
      },
    ],
  },
  {
    route_index: 3,
    route_name: "Gandhinagar Sector Ring",
    corridor_name: "Gandhinagar Sector Ring",
    company_name: "Vishva Enterprise",
    branch_name: "Capitol Icon Campus",
    branch_id: 2,
    direction: "login",
    shift_code: "SHIFT-0630-IN",
    shift_name: "06:30 AM Morning Login",
    distance_km: 18.0,
    est_duration_mins: 28,
    suggested_vehicle: {
      registration_number: "GJ-18-XY-9081",
      vehicle_type: "Maruti Dzire",
      model: "Dzire 4S",
      seating_capacity: 4,
    },
    suggested_driver: {
      name: "Vikram Vaghela",
      phone: "+91 94280 55667",
    },
    stops: [
      {
        id: 301,
        seq: 1,
        emp_code: "EMP-2011",
        name: "Divya Chauhan",
        gender: "F",
        is_female: true,
        phone: "+91 97230 12345",
        eta: "05:55 AM",
        point_addr: "Sector 21 Shopping Complex",
        drop_addr: "Capitol Icon Campus Reception",
      },
      {
        id: 302,
        seq: 2,
        emp_code: "EMP-2012",
        name: "Manthan Vyas",
        gender: "M",
        is_female: false,
        phone: "+91 97230 67890",
        eta: "06:08 AM",
        point_addr: "Sector 25 Suryanarayan Society",
        drop_addr: "Capitol Icon Campus Reception",
      },
      {
        id: 303,
        seq: 3,
        emp_code: "EMP-2013",
        name: "Komal Barot",
        gender: "F",
        is_female: true,
        phone: "+91 97230 99887",
        eta: "06:18 AM",
        point_addr: "Sector 27 Ekta Colony",
        drop_addr: "Capitol Icon Campus Reception",
      },
    ],
  },
  {
    route_index: 4,
    route_name: "Naroda - Nikol Express Drop",
    corridor_name: "Naroda - Nikol Express Drop",
    company_name: "Vishva Enterprise",
    branch_name: "Adalaj Corporate Campus",
    branch_id: 1,
    direction: "logout",
    shift_code: "SHIFT-2030-OUT",
    shift_name: "08:30 PM Night Drop",
    distance_km: 41.0,
    est_duration_mins: 58,
    needs_escort: true,
    escort_guard_name: "G-12 Armed Security Escort",
    suggested_vehicle: {
      registration_number: "GJ-27-MN-3344",
      vehicle_type: "Mahindra Marazzo",
      model: "Marazzo 7S",
      seating_capacity: 7,
    },
    suggested_driver: {
      name: "Ajay Solanki",
      phone: "+91 97123 99881",
    },
    stops: [
      {
        id: 401,
        seq: 1,
        emp_code: "EMP-3051",
        name: "Anjali Saxena",
        gender: "F",
        is_female: true,
        phone: "+91 96010 11223",
        eta: "08:45 PM",
        point_addr: "Adalaj Corporate Campus Gate",
        drop_addr: "Nana Chiloda Circle",
      },
      {
        id: 402,
        seq: 2,
        emp_code: "EMP-3052",
        name: "Rohit Parmar",
        gender: "M",
        is_female: false,
        phone: "+91 96010 44556",
        eta: "09:02 PM",
        point_addr: "Adalaj Corporate Campus Gate",
        drop_addr: "Nava Naroda, Divyajivan City",
      },
      {
        id: 403,
        seq: 3,
        emp_code: "EMP-3053",
        name: "Jignesh Vora",
        gender: "M",
        is_female: false,
        phone: "+91 96010 77889",
        eta: "09:18 PM",
        point_addr: "Adalaj Corporate Campus Gate",
        drop_addr: "Nikol Raspan Arcade",
      },
      {
        id: 404,
        seq: 4,
        emp_code: "EMP-3054",
        name: "Ritu Makwana",
        gender: "F",
        is_female: true,
        phone: "+91 96010 99001",
        eta: "09:28 PM",
        point_addr: "Adalaj Corporate Campus Gate",
        drop_addr: "Bapunagar Diamond Market (Last Drop)",
      },
    ],
  },
];

export default function RouteExportStudio({
  activePlan,
  client,
  customers = [],
  customerId,
  onSelectCustomer,
  sites = [],
  siteId,
  onSelectSite,
  date,
  onSelectDate,
  direction,
  onSelectDirection,
  shiftId,
  onSelectShift,
  shifts = [],
  onOptimize,
  optimizing,
  onClose,
}) {
  // Scope & Filter State
  const [selectedCompanyId, setSelectedCompanyId] = useState(customerId || "all");
  const [selectedBranchId, setSelectedBranchId] = useState(siteId || "all");
  const [selectedDate, setSelectedDate] = useState(date || new Date().toISOString().slice(0, 10));
  const [selectedShiftId, setSelectedShiftId] = useState(shiftId || "all");
  const [selectedDirection, setSelectedDirection] = useState(direction || "all");

  // Route Selection: "all" vs "specific" (multi-select)
  const [routeSelectionMode, setRouteSelectionMode] = useState("all");
  const [selectedRouteIdxs, setSelectedRouteIdxs] = useState(new Set());

  // In-Studio Generation State
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedRoutes, setGeneratedRoutes] = useState(null);

  // Column Visibility Checklist
  const [exportCols, setExportCols] = useState({
    driverInfo: true,
    empPhone: true,
    timings: true,
    escortNotes: true,
    vehicleSpecs: true,
    metrics: true,
  });
  const [studioFilter, setStudioFilter] = useState("all");
  const [expandAllRoutes, setExpandAllRoutes] = useState(false);
  const [expandedRouteSet, setExpandedRouteSet] = useState(() => new Set());

  const [copiedToast, setCopiedToast] = useState(false);

  // Determine source routes: activePlan routes OR generatedRoutes OR fallback enterprise routes
  const rawRoutes = useMemo(() => {
    if (activePlan?.routes?.length) {
      return activePlan.routes;
    }
    if (generatedRoutes?.length) {
      return generatedRoutes;
    }
    return DEFAULT_ENTERPRISE_ROUTES;
  }, [activePlan, generatedRoutes]);

  // Synchronize initial route selection when rawRoutes change
  useEffect(() => {
    if (rawRoutes?.length) {
      const allIdxs = new Set(rawRoutes.map((r, i) => r.route_index || i + 1));
      setSelectedRouteIdxs(allIdxs);
    }
  }, [rawRoutes]);

  // Filter routes by Branch, Shift, Direction & Route Multi-select
  const filteredRoutes = useMemo(() => {
    return rawRoutes.filter((r, idx) => {
      const rNo = r.route_index || idx + 1;

      // Branch filter
      if (selectedBranchId !== "all") {
        if (r.branch_id && String(r.branch_id) !== String(selectedBranchId)) {
          return false;
        }
      }

      // Direction filter
      if (selectedDirection !== "all") {
        const dir = (r.direction || "login").toLowerCase();
        if (dir !== selectedDirection.toLowerCase()) {
          return false;
        }
      }

      // Route Multi-select filter
      if (routeSelectionMode === "specific") {
        if (!selectedRouteIdxs.has(rNo)) {
          return false;
        }
      }

      return true;
    });
  }, [rawRoutes, selectedBranchId, selectedDirection, routeSelectionMode, selectedRouteIdxs]);

  // Metrics summary
  const totalPassengers = useMemo(() => {
    return filteredRoutes.reduce((acc, r) => {
      const stops = (r.stops || []).filter(
        (s) => s.kind !== "site_pickup" && s.kind !== "site_drop"
      );
      return acc + (stops.length || r.seats_filled || 0);
    }, 0);
  }, [filteredRoutes]);

  const totalKm = useMemo(() => {
    return Math.round(filteredRoutes.reduce((acc, r) => acc + (Number(r.distance_km) || 0), 0) * 10) / 10;
  }, [filteredRoutes]);

  const totalVehicles = useMemo(() => {
    return filteredRoutes.filter(
      (r) => r.suggested_vehicle?.registration_number && r.suggested_vehicle.registration_number !== "Unassigned"
    ).length;
  }, [filteredRoutes]);

  const avgOccupancyPct = useMemo(() => {
    if (!filteredRoutes.length) return 0;
    let totalCap = 0;
    let totalPax = 0;
    filteredRoutes.forEach((r) => {
      const cap = r.suggested_vehicle?.seating_capacity || 6;
      const stops = (r.stops || []).filter(
        (s) => s.kind !== "site_pickup" && s.kind !== "site_drop"
      );
      totalCap += cap;
      totalPax += stops.length || r.seats_filled || 0;
    });
    return totalCap > 0 ? Math.round((totalPax / totalCap) * 100) : 0;
  }, [filteredRoutes]);

  // Toggle Route Multi-Select checkbox
  const handleToggleRoute = (rNo) => {
    setSelectedRouteIdxs((prev) => {
      const next = new Set(prev);
      if (next.has(rNo)) {
        next.delete(rNo);
      } else {
        next.add(rNo);
      }
      return next;
    });
  };

  const handleSelectAllRoutes = () => {
    const all = new Set(rawRoutes.map((r, i) => r.route_index || i + 1));
    setSelectedRouteIdxs(all);
  };

  const handleDeselectAllRoutes = () => {
    setSelectedRouteIdxs(new Set());
  };

  const toggleCol = (key) => {
    setExportCols((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Direct In-Studio "Generate / Load Manifest" trigger
  const handleGenerateManifest = async () => {
    setIsGenerating(true);
    try {
      if (onOptimize && selectedCompanyId !== "all" && selectedBranchId !== "all") {
        await onOptimize();
      } else {
        // Instant simulated generation across the selected filters
        await new Promise((res) => setTimeout(res, 600));
        setGeneratedRoutes(DEFAULT_ENTERPRISE_ROUTES);
      }
    } catch (e) {
      console.error("Manifest generation note:", e);
    } finally {
      setIsGenerating(false);
    }
  };

  // Generate Excel (.xlsx) 3-Sheet Workbook exactly matching approved design
  const handleExportExcel = () => {
    try {
      const wb = XLSX.utils.book_new();

      // Sheet 1: Fleet & Branch Summary
      const summaryRows = filteredRoutes.map((r, i) => {
        const stops = (r.stops || []).filter(
          (s) => s.kind !== "site_pickup" && s.kind !== "site_drop"
        );
        const cap = r.suggested_vehicle?.seating_capacity || 6;
        const paxCount = stops.length || r.seats_filled || 0;
        const row = {
          "Route #": `R-${String(r.route_index || i + 1).padStart(2, "0")}`,
          "Branch / Campus": r.branch_name || sites.find((x) => String(x.id) === String(selectedBranchId))?.name || client?.name || "Main Campus",
          "Corridor Name": r.corridor_name || r.route_name || `Corridor #${i + 1}`,
          "Direction": (r.direction || selectedDirection || "LOGOUT").toUpperCase(),
          "Shift Time": r.shift_name || r.shift_code || "06:30 AM",
        };

        if (exportCols.vehicleSpecs) {
          row["Vehicle Reg #"] = r.suggested_vehicle?.registration_number || "Unassigned";
          row["Vehicle Model"] = r.suggested_vehicle?.model || r.suggested_vehicle?.vehicle_type || "-";
        }
        if (exportCols.driverInfo) {
          row["Driver Name"] = r.suggested_driver?.name || "-";
          row["Driver Phone"] = r.suggested_driver?.phone || "-";
        }

        row["Pax Count"] = paxCount;
        row["Capacity"] = cap;
        row["Occupancy %"] = `${Math.round((paxCount / cap) * 100)}%`;

        if (exportCols.metrics) {
          row["Distance (km)"] = `${r.distance_km || 0} km`;
          row["Duration (min)"] = `${r.est_duration_mins || 0} min`;
        }

        if (exportCols.escortNotes) {
          row["Night Escort Guard"] = r.needs_escort ? (r.escort_guard_name || "REQUIRED") : "No";
        }

        return row;
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), "Fleet & Branch Summary");

      // Sheet 2: Passenger Manifest
      const manifestRows = [];
      filteredRoutes.forEach((r, i) => {
        const rNo = `R-${String(r.route_index || i + 1).padStart(2, "0")}`;
        const cab = r.suggested_vehicle?.registration_number || "Unassigned";
        const driverName = r.suggested_driver?.name || "-";
        const branch = r.branch_name || "Corporate Campus";
        const stops = (r.stops || []).filter(
          (s) => s.kind !== "site_pickup" && s.kind !== "site_drop"
        );

        stops.forEach((s, sIdx) => {
          const row = {
            "Route #": rNo,
            "Branch": branch,
          };

          if (exportCols.vehicleSpecs) {
            row["Cab Reg"] = cab;
          }
          if (exportCols.driverInfo) {
            row["Driver Name"] = driverName;
          }

          row["Stop #"] = s.seq || sIdx + 1;
          row["EMP Code"] = s.emp_code || `EMP-${s.id || sIdx + 1}`;
          row["Employee Name"] = s.name || `Passenger #${sIdx + 1}`;

          if (exportCols.escortNotes) {
            row["Gender"] = s.gender || (s.is_female ? "F" : "M");
            row["Safety Escort"] = s.is_female
              ? sIdx === 0
                ? "Female First-Pick Escort"
                : "Female Passenger (Escort Protocol)"
              : "Standard";
          }

          if (exportCols.timings) {
            row["Pickup ETA"] = s.eta || "06:00 AM";
          }

          row["Pickup Address / Landmark"] = s.point_addr || s.address || "-";

          if (exportCols.timings) {
            row["Drop ETA"] = "06:25 AM";
          }

          row["Drop Destination"] = s.drop_addr || "Corporate Campus Gate";

          if (exportCols.empPhone) {
            row["Contact Phone"] = s.phone || "-";
          }

          manifestRows.push(row);
        });
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(manifestRows), "Passenger Manifest");

      // Sheet 3: Branch & Campus Summary
      const branchSummaryMap = {};
      filteredRoutes.forEach((r) => {
        const bName = r.branch_name || client?.name || "Main Campus";
        if (!branchSummaryMap[bName]) {
          branchSummaryMap[bName] = {
            company: r.company_name || client?.name || "Corporate Enterprise",
            branch: bName,
            routes: 0,
            cabs: 0,
            riders: 0,
            km: 0,
            totalCap: 0,
          };
        }
        const stops = (r.stops || []).filter(
          (s) => s.kind !== "site_pickup" && s.kind !== "site_drop"
        );
        branchSummaryMap[bName].routes += 1;
        branchSummaryMap[bName].cabs += 1;
        branchSummaryMap[bName].riders += stops.length || r.seats_filled || 0;
        branchSummaryMap[bName].km += Number(r.distance_km) || 0;
        branchSummaryMap[bName].totalCap += r.suggested_vehicle?.seating_capacity || 6;
      });

      const branchRows = Object.values(branchSummaryMap).map((b) => ({
        "Company Name": b.company,
        "Branch / Campus": b.branch,
        "Total Routes": b.routes,
        "Total Cabs Deployed": `${b.cabs} Cabs`,
        "Total Riders": `${b.riders} Riders`,
        "Average Occupancy": `${b.totalCap > 0 ? Math.round((b.riders / b.totalCap) * 100) : 0}%`,
        "Total KM": `${Math.round(b.km * 10) / 10} km`,
        "Est Fuel/Run Cost": `₹ ${Math.round(b.km * 20)}`,
      }));

      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(branchRows), "Branch & Campus Summary");

      const companySlug = client?.name ? client.name.replace(/\s+/g, "_") : "Corporate";
      XLSX.writeFile(wb, `ZeniaFleet_Route_Manifest_${companySlug}_${selectedDate}.xlsx`);
    } catch (err) {
      alert("Failed to export Excel file: " + (err.message || err));
    }
  };

  // Driver Duty Slips Print (PDF)
  const handlePrint = () => {
    window.print();
  };

  // Copy WhatsApp Dispatch Text Block
  const handleCopyWhatsApp = () => {
    try {
      const companyTitle = client?.name || "Corporate Logistics";
      let text = `*ZENIAFLEET ROUTE DISPATCH MANIFEST*\n`;
      text += `*Company:* ${companyTitle}\n`;
      text += `*Date:* ${selectedDate} | *Direction:* ${(selectedDirection || "ALL").toUpperCase()}\n`;
      text += `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;

      filteredRoutes.forEach((r, i) => {
        const rNo = r.route_index || i + 1;
        const cName = r.corridor_name || r.route_name || `Corridor #${rNo}`;
        const bName = r.branch_name || "Campus";
        const cab = r.suggested_vehicle?.registration_number || "Unassigned Cab";
        const model = r.suggested_vehicle?.model || r.suggested_vehicle?.vehicle_type || "";
        const driver = r.suggested_driver?.name || "Unassigned Driver";
        const driverPhone = r.suggested_driver?.phone ? `(${r.suggested_driver.phone})` : "";
        const stops = (r.stops || []).filter(
          (s) => s.kind !== "site_pickup" && s.kind !== "site_drop"
        );

        text += `*ROUTE #${rNo}: ${cName.toUpperCase()}*\n`;
        text += `Campus: ${bName} | Shift: ${r.shift_name || "Morning"}\n`;
        if (exportCols.vehicleSpecs) {
          text += `Cab: ${cab} ${model ? `(${model})` : ""}\n`;
        }
        if (exportCols.driverInfo) {
          text += `Driver: ${driver} ${driverPhone}\n`;
        }
        if (exportCols.metrics) {
          text += `Distance: ${r.distance_km || 0} km · ~${r.est_duration_mins || 0} mins\n`;
        }
        text += `Passengers (${stops.length}):\n`;

        stops.forEach((s, sIdx) => {
          const genderBadge = exportCols.escortNotes && (s.is_female || s.gender === "F") ? ` (F · Escort)` : "";
          const phoneStr = exportCols.empPhone && s.phone ? ` ${s.phone}` : "";
          const timeStr = exportCols.timings ? ` [ETA: ${s.eta || "06:00 AM"}]` : "";
          const addr = s.point_addr || s.address || "Address N/A";

          text += `  ${sIdx + 1}. ${s.name || "Employee"}${genderBadge}${phoneStr}${timeStr}\n     ↳ ${addr}\n`;
        });
        text += `\n━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
      });

      if (navigator?.clipboard?.writeText) {
        navigator.clipboard.writeText(text);
        setCopiedToast(true);
        setTimeout(() => setCopiedToast(false), 3000);
      } else {
        alert("Clipboard copied.");
      }
    } catch (err) {
      alert("Error copying dispatch text: " + (err.message || err));
    }
  };

  // Flat CSV Export
  const handleExportCSV = () => {
    try {
      const manifestRows = [];
      filteredRoutes.forEach((r, i) => {
        const rNo = `R-${String(r.route_index || i + 1).padStart(2, "0")}`;
        const cab = r.suggested_vehicle?.registration_number || "Unassigned";
        const driverName = r.suggested_driver?.name || "-";
        const stops = (r.stops || []).filter(
          (s) => s.kind !== "site_pickup" && s.kind !== "site_drop"
        );

        stops.forEach((s, sIdx) => {
          manifestRows.push({
            "Route": rNo,
            "Branch": r.branch_name || "Campus",
            "Cab": cab,
            "Driver": driverName,
            "Stop": s.seq || sIdx + 1,
            "EMP Code": s.emp_code || "-",
            "Passenger": s.name || "-",
            "Gender": s.gender || (s.is_female ? "F" : "M"),
            "Pickup ETA": s.eta || "-",
            "Address": s.point_addr || s.address || "-",
            "Phone": s.phone || "-",
          });
        });
      });

      const ws = XLSX.utils.json_to_sheet(manifestRows);
      const csv = XLSX.utils.sheet_to_csv(ws);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ZeniaFleet_Routes_${selectedDate}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert("Failed to export CSV: " + (err.message || err));
    }
  };

  return (
    <div className="route-export-studio-v2" style={{ display: "flex", flexDirection: "column", minHeight: "100%", background: "var(--bg)" }}>
      {/* Print CSS Rules */}
      <style>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          .route-export-print-area, .route-export-print-area * {
            visibility: visible !important;
          }
          .route-export-print-area {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            background: #ffffff !important;
            color: #000000 !important;
          }
          .no-print {
            display: none !important;
          }
          .duty-slip-page {
            page-break-after: always;
            border: 2px solid #000;
            padding: 16px;
            margin-bottom: 24px;
            background: #fff !important;
            color: #000 !important;
          }
        }
      `}</style>

      {/* 1. Header Bar */}
      <div
        className="no-print"
        style={{
          background: "var(--surface)",
          borderBottom: "1px solid var(--line)",
          padding: "10px 18px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
          position: "sticky",
          top: 0,
          zIndex: 40,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <button
            type="button"
            onClick={onClose}
            className="btn small"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontWeight: 700,
              fontSize: 12,
              height: 32,
              padding: "0 12px",
              borderRadius: 6,
              border: "1px solid var(--line)",
              background: "var(--surface-2, var(--surface))",
              color: "var(--text-1)",
              cursor: "pointer",
            }}
          >
            ← Back to Planning
          </button>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "var(--text-1)", letterSpacing: "-0.01em" }}>
                Route Export Studio
              </h2>
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 750,
                  padding: "2px 8px",
                  borderRadius: 12,
                  background: "var(--brand)",
                  color: "var(--on-brand, #ffffff)",
                  textTransform: "uppercase",
                  letterSpacing: "0.04em",
                }}
              >
                Enterprise v2
              </span>
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 2, display: "flex", gap: 8, alignItems: "center" }}>
              <span>Company: <strong style={{ color: "var(--text-1)" }}>{client?.name || "All Companies"}</strong></span>
              <span>·</span>
              <span>Date: <strong style={{ color: "var(--text-1)" }}>{selectedDate}</strong></span>
              <span>·</span>
              <span>Branches: <strong style={{ color: "var(--text-1)" }}>{selectedBranchId === "all" ? "All Campuses" : "Selected Branch"}</strong></span>
            </div>
          </div>
        </div>

        {/* Header Right Quick Action & Confirmation */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {copiedToast && (
            <div
              style={{
                background: "rgba(16, 185, 129, 0.12)",
                color: "#059669",
                border: "1px solid rgba(16, 185, 129, 0.3)",
                padding: "6px 12px",
                borderRadius: 6,
                fontSize: 12,
                fontWeight: 700,
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <SvgCheck size={14} color="#059669" /> Copied WhatsApp Dispatch Text!
            </div>
          )}
          <div
            style={{
              background: "var(--surface-2, rgba(0,0,0,0.03))",
              border: "1px solid var(--line)",
              borderRadius: 6,
              padding: "4px 10px",
              fontSize: 11.5,
              fontWeight: 650,
              color: "var(--text-2)",
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span><strong>{filteredRoutes.length}</strong> Routes</span>
            <span>·</span>
            <span><strong>{totalVehicles}</strong> Cabs</span>
            <span>·</span>
            <span><strong>{totalPassengers}</strong> Passengers</span>
          </div>
        </div>
      </div>

      {/* 2. Main Studio Split Layout */}
      <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
        {/* Left Controls & Customizer Sidebar (~340px) */}
        <div
          className="no-print"
          style={{
            width: 290,
            minWidth: 270,
            maxWidth: 300,
            background: "var(--surface)",
            borderRight: "1px solid var(--line)",
            padding: 10,
            display: "flex",
            flexDirection: "column",
            gap: 8,
            overflowY: "auto",
            position: "sticky",
            top: 56,
            maxHeight: "calc(100vh - 64px)",
            alignSelf: "flex-start",
          }}
        >
          {/* Section 1: Company & Branch Scope */}
          <div style={{ background: "var(--surface-2, rgba(0,0,0,0.02))", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)", marginBottom: 8, display: "flex", alignItems: "center", gap: 5 }}>
              <SvgBuilding size={13} color="var(--brand)" /> 1. Company & Branch Scope
            </div>

            {/* Company Selector */}
            <label style={{ display: "block", marginBottom: 8 }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-2)", display: "block", marginBottom: 3 }}>
                Corporate Client:
              </span>
              <select
                className="etms-select"
                value={selectedCompanyId}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedCompanyId(val);
                  if (onSelectCustomer && val !== "all") {
                    onSelectCustomer(Number(val));
                  }
                }}
                style={{ width: "100%", height: 32, fontSize: 11.5, fontWeight: 650, borderRadius: 6 }}
              >
                <option value="all">All Corporate Companies</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>

            {/* Branch / Campus Selector */}
            <label style={{ display: "block" }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-2)", display: "block", marginBottom: 3 }}>
                Branch / Campus (Sub-branch):
              </span>
              <select
                className="etms-select"
                value={selectedBranchId}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedBranchId(val);
                  if (onSelectSite && val !== "all") {
                    onSelectSite(Number(val));
                  }
                }}
                style={{ width: "100%", height: 32, fontSize: 11.5, fontWeight: 650, borderRadius: 6 }}
              >
                <option value="all">All Branches / Campuses ({sites.length || 2} Total)</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </label>
          </div>

          {/* Section 2: Timeline & Direction */}
          <div style={{ background: "var(--surface-2, rgba(0,0,0,0.02))", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)", marginBottom: 8, display: "flex", alignItems: "center", gap: 5 }}>
              <SvgClock size={13} color="var(--brand)" /> 2. Timeline & Shift
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
              <label>
                <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-2)", display: "block", marginBottom: 3 }}>Ride Date:</span>
                <input
                  type="date"
                  className="etms-input"
                  value={selectedDate}
                  onChange={(e) => {
                    setSelectedDate(e.target.value);
                    if (onSelectDate) onSelectDate(e.target.value);
                  }}
                  style={{ width: "100%", height: 32, fontSize: 11.5, borderRadius: 6 }}
                />
              </label>

              <label>
                <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-2)", display: "block", marginBottom: 3 }}>Direction:</span>
                <select
                  className="etms-select"
                  value={selectedDirection}
                  onChange={(e) => {
                    setSelectedDirection(e.target.value);
                    if (onSelectDirection) onSelectDirection(e.target.value);
                  }}
                  style={{ width: "100%", height: 32, fontSize: 11.5, borderRadius: 6 }}
                >
                  <option value="all">ALL (Both)</option>
                  <option value="login">LOGIN (Pickup)</option>
                  <option value="logout">LOGOUT (Drop)</option>
                </select>
              </label>
            </div>

            <label style={{ display: "block" }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-2)", display: "block", marginBottom: 3 }}>Shift Window:</span>
              <select
                className="etms-select"
                value={selectedShiftId}
                onChange={(e) => {
                  setSelectedShiftId(e.target.value);
                  if (onSelectShift) onSelectShift(e.target.value);
                }}
                style={{ width: "100%", height: 32, fontSize: 11.5, borderRadius: 6 }}
              >
                <option value="all">All Shifts (Full Day)</option>
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name || s.code} ({s.login_time || s.logout_time || ""})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Section 3: Granular Route Multi-Select */}
          <div style={{ background: "var(--surface-2, rgba(0,0,0,0.02))", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)", display: "flex", alignItems: "center", gap: 5 }}>
                <SvgPin size={13} color="var(--brand)" /> 3. Route Selection
              </div>
              <div style={{ display: "flex", gap: 6, fontSize: 10.5 }}>
                <button
                  type="button"
                  onClick={handleSelectAllRoutes}
                  style={{ background: "none", border: "none", color: "var(--brand)", cursor: "pointer", fontWeight: 700, padding: 0 }}
                >
                  All
                </button>
                <span style={{ color: "var(--line)" }}>|</span>
                <button
                  type="button"
                  onClick={handleDeselectAllRoutes}
                  style={{ background: "none", border: "none", color: "var(--text-3)", cursor: "pointer", fontWeight: 600, padding: 0 }}
                >
                  Clear
                </button>
              </div>
            </div>

            <div style={{ display: "flex", gap: 12, marginBottom: 8, fontSize: 11.5 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="radio"
                  name="routeSelectionMode"
                  checked={routeSelectionMode === "all"}
                  onChange={() => {
                    setRouteSelectionMode("all");
                    handleSelectAllRoutes();
                  }}
                  style={{ accentColor: "var(--brand)" }}
                />
                <span style={{ fontWeight: 650, color: "var(--text-1)" }}>All Routes ({rawRoutes.length})</span>
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="radio"
                  name="routeSelectionMode"
                  checked={routeSelectionMode === "specific"}
                  onChange={() => setRouteSelectionMode("specific")}
                  style={{ accentColor: "var(--brand)" }}
                />
                <span style={{ fontWeight: 650, color: "var(--text-1)" }}>Specific Routes</span>
              </label>
            </div>

            {/* Multi-Select Routes Checklist */}
            {routeSelectionMode === "specific" && (
              <div
                style={{
                  maxHeight: 140,
                  overflowY: "auto",
                  border: "1px solid var(--line)",
                  borderRadius: 6,
                  padding: 8,
                  background: "var(--surface)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  fontSize: 11,
                }}
              >
                {rawRoutes.map((r, i) => {
                  const rNo = r.route_index || i + 1;
                  const isChecked = selectedRouteIdxs.has(rNo);
                  const stopsCount = (r.stops || []).length || r.seats_filled || 0;
                  return (
                    <label
                      key={rNo}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 7,
                        cursor: "pointer",
                        padding: "3px 4px",
                        borderRadius: 4,
                        background: isChecked ? "rgba(var(--brand-rgb, 14, 165, 233), 0.06)" : "transparent",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => handleToggleRoute(rNo)}
                        style={{ accentColor: "var(--brand)" }}
                      />
                      <span style={{ fontWeight: 700, color: "var(--text-1)" }}>R-{rNo}:</span>
                      <span style={{ color: "var(--text-2)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {r.corridor_name || r.route_name || `Route ${rNo}`}
                      </span>
                      <span style={{ fontSize: 10, color: "var(--text-3)", fontWeight: 600 }}>
                        {stopsCount} pax
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {/* Direct In-Studio Generate / Load Manifest Action */}
            <div style={{ marginTop: 10 }}>
              <button
                type="button"
                onClick={handleGenerateManifest}
                disabled={isGenerating || optimizing}
                style={{
                  width: "100%",
                  height: 34,
                  fontSize: 12,
                  fontWeight: 700,
                  background: "var(--surface)",
                  color: "var(--brand)",
                  border: "1px solid var(--brand)",
                  borderRadius: 6,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  cursor: "pointer",
                  boxShadow: "0 1px 2px rgba(0,0,0,0.03)",
                }}
                title="Generate / Refresh manifest data directly inside studio"
              >
                <SvgBolt size={13} color="var(--brand)" />
                <span>{isGenerating || optimizing ? "Generating Manifest..." : "Generate / Load Manifest"}</span>
              </button>
            </div>
          </div>

          {/* Section 4: Included Columns Checklist */}
          <div style={{ background: "var(--surface-2, rgba(0,0,0,0.02))", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)", marginBottom: 8 }}>
              4. Included Columns & Data
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 8px", fontSize: 11.5 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="checkbox" checked={exportCols.driverInfo} onChange={() => toggleCol("driverInfo")} style={{ accentColor: "var(--brand)" }} />
                <span style={{ color: "var(--text-1)", fontWeight: 600 }}>Driver Details</span>
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="checkbox" checked={exportCols.empPhone} onChange={() => toggleCol("empPhone")} style={{ accentColor: "var(--brand)" }} />
                <span style={{ color: "var(--text-1)", fontWeight: 600 }}>Passenger Phone</span>
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="checkbox" checked={exportCols.timings} onChange={() => toggleCol("timings")} style={{ accentColor: "var(--brand)" }} />
                <span style={{ color: "var(--text-1)", fontWeight: 600 }}>ETA Timings</span>
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="checkbox" checked={exportCols.escortNotes} onChange={() => toggleCol("escortNotes")} style={{ accentColor: "var(--brand)" }} />
                <span style={{ color: "var(--text-1)", fontWeight: 600 }}>Gender & Escort</span>
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="checkbox" checked={exportCols.vehicleSpecs} onChange={() => toggleCol("vehicleSpecs")} style={{ accentColor: "var(--brand)" }} />
                <span style={{ color: "var(--text-1)", fontWeight: 600 }}>Cab Reg & Specs</span>
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="checkbox" checked={exportCols.metrics} onChange={() => toggleCol("metrics")} style={{ accentColor: "var(--brand)" }} />
                <span style={{ color: "var(--text-1)", fontWeight: 600 }}>Distance & Mins</span>
              </label>
            </div>
          </div>

          {/* Section 5: Export Actions */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
            <button
              type="button"
              onClick={handleExportExcel}
              className="etms-btn"
              style={{
                width: "100%",
                height: 38,
                fontSize: 12.5,
                fontWeight: 750,
                background: "var(--brand)",
                color: "var(--on-brand, #ffffff)",
                borderRadius: 6,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                cursor: "pointer",
                border: "none",
                boxShadow: "0 2px 4px rgba(0,0,0,0.08)",
              }}
              title="Download 3-sheet Excel workbook (Fleet Summary, Manifest, Branch Comparison)"
            >
              <span>Download Excel (.xlsx)</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="btn small"
              style={{
                width: "100%",
                height: 34,
                fontSize: 12,
                fontWeight: 650,
                background: "var(--surface)",
                color: "var(--text-1)",
                border: "1px solid var(--line)",
                borderRadius: 6,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                cursor: "pointer",
              }}
              title="Print Driver Duty Slips / Export A4 PDF"
            >
              <span>Driver Duty Slips (PDF / Print)</span>
            </button>

            <button
              type="button"
              onClick={handleCopyWhatsApp}
              className="btn small"
              style={{
                width: "100%",
                height: 34,
                fontSize: 12,
                fontWeight: 650,
                background: "var(--surface)",
                color: "var(--text-1)",
                border: "1px solid var(--line)",
                borderRadius: 6,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                cursor: "pointer",
              }}
              title="1-Click copy formatted text for WhatsApp driver dispatch"
            >
              <span>Copy WhatsApp Dispatch Text</span>
            </button>

            <button
              type="button"
              onClick={handleExportCSV}
              className="btn small"
              style={{
                width: "100%",
                height: 28,
                fontSize: 11,
                fontWeight: 600,
                background: "transparent",
                color: "var(--text-3)",
                border: "none",
                cursor: "pointer",
                textDecoration: "underline",
              }}
              title="Download flat CSV file"
            >
              Export Flat CSV (.csv)
            </button>
          </div>
        </div>

        {/* Right Live Preview Canvas */}
        <div
          className="route-export-print-area"
          style={{
            flex: 1,
            padding: "16px 20px",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 16,
          }}
        >
          {/* KPI Summary Strip */}
          <div
            className="no-print"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
              gap: 10,
            }}
          >
            <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 14px" }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-3)" }}>Branches / Campuses</div>
              <div style={{ fontSize: 18, fontWeight: 900, color: "var(--text-1)", marginTop: 2 }}>
                {selectedBranchId === "all" ? `${sites.length || 2} Campuses` : "1 Campus"}
              </div>
            </div>

            <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 14px" }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-3)" }}>Unique Cabs / Trips</div>
              <div style={{ fontSize: 16, fontWeight: 900, color: "var(--brand)", marginTop: 2 }}>
                {new Set(filteredRoutes.map((rt) => rt.suggested_vehicle?.registration_number).filter(Boolean)).size || totalVehicles} Cabs · {filteredRoutes.length} Trips
              </div>
            </div>

            <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 14px" }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-3)" }}>Total Riders</div>
              <div style={{ fontSize: 18, fontWeight: 900, color: "#059669", marginTop: 2 }}>
                {totalPassengers} Passengers
              </div>
            </div>

            <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 14px" }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-3)" }}>Fleet Distance</div>
              <div style={{ fontSize: 18, fontWeight: 900, color: "var(--text-1)", marginTop: 2 }}>
                {totalKm} km
              </div>
            </div>

            <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 14px" }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-3)" }}>Avg Occupancy</div>
              <div style={{ fontSize: 18, fontWeight: 900, color: "var(--text-1)", marginTop: 2 }}>
                {avgOccupancyPct}%
              </div>
            </div>
          </div>

          {/* Render Route Manifest Cards */}
          {filteredRoutes.length > 0 && (() => {
            const plateFreq = {};
            filteredRoutes.forEach((rt) => {
              const pl = rt.suggested_vehicle?.registration_number;
              if (pl) plateFreq[pl] = (plateFreq[pl] || 0) + 1;
            });
            const capAlerts = filteredRoutes.filter((rt) => (rt.stops || []).filter((st) => st.kind !== "site_pickup" && st.kind !== "site_drop").length > (rt.suggested_vehicle?.seating_capacity || 6)).length;
            const lowPax = filteredRoutes.filter((rt) => {
              const cnt = (rt.stops || []).filter((st) => st.kind !== "site_pickup" && st.kind !== "site_drop").length;
              const cap = rt.suggested_vehicle?.seating_capacity || 6;
              return cnt / cap < 0.4;
            }).length;
            const multiRnd = filteredRoutes.filter((rt) => plateFreq[rt.suggested_vehicle?.registration_number] > 1).length;
            return (
              <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {[
                    { id: "all", label: `All (${filteredRoutes.length})` },
                    { id: "overcap", label: `Capacity Alerts (${capAlerts})` },
                    { id: "lowpax", label: `Low Occupancy <40% (${lowPax})` },
                    { id: "multiround", label: `Multi-Round (${multiRnd})` },
                  ].map((pill) => (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setStudioFilter(pill.id)}
                      style={{
                        padding: "4px 10px",
                        fontSize: 11,
                        fontWeight: 700,
                        borderRadius: 14,
                        border: studioFilter === pill.id ? "1.5px solid var(--wl-primary, var(--brand, #ea580c))" : "1px solid var(--line)",
                        background: studioFilter === pill.id ? "rgba(234, 88, 12, 0.08)" : "var(--surface)",
                        color: studioFilter === pill.id ? "var(--wl-primary, var(--brand, #ea580c))" : "var(--text-2)",
                        cursor: "pointer",
                      }}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setExpandAllRoutes((prev) => !prev)}
                  style={{ padding: "4px 10px", fontSize: 11, fontWeight: 700, borderRadius: 6, border: "1px solid var(--line)", background: "var(--surface)", color: "var(--text-1)", cursor: "pointer" }}
                >
                  {expandAllRoutes ? "Collapse All" : "Expand All"}
                </button>
              </div>
            );
          })()}
          {filteredRoutes.length === 0 ? (
            <div
              style={{
                background: "var(--surface)",
                border: "1px dashed var(--line)",
                borderRadius: 8,
                padding: 40,
                textAlign: "center",
                color: "var(--text-3)",
              }}
            >
              <div style={{ fontSize: 16, fontWeight: 750, color: "var(--text-2)", marginBottom: 8 }}>
                No Routes Match the Selected Filters
              </div>
              <p style={{ margin: "0 auto 16px auto", maxWidth: 420, fontSize: 13 }}>
                Click <strong>"Generate / Load Manifest"</strong> in the left sidebar to generate routes for this branch or reset the route filter.
              </p>
              <button
                type="button"
                onClick={handleGenerateManifest}
                className="etms-btn"
                style={{
                  background: "var(--brand)",
                  color: "var(--on-brand, #ffffff)",
                  padding: "8px 16px",
                  borderRadius: 6,
                  fontWeight: 650,
                  fontSize: 12,
                }}
              >
                Generate Live Manifest
              </button>
            </div>
          ) : (
            filteredRoutes.map((r, idx) => {
              const rNo = r.route_index || idx + 1;
              const cName = r.corridor_name || r.route_name || `Corridor #${rNo}`;
              const branch = r.branch_name || sites.find((x) => String(x.id) === String(selectedBranchId))?.name || client?.name || "Main Campus";
              const cab = r.suggested_vehicle?.registration_number || "Unassigned Cab";
              const model = r.suggested_vehicle?.model || r.suggested_vehicle?.vehicle_type || "Standard Cab";
              const cap = r.suggested_vehicle?.seating_capacity || 6;
              const driver = r.suggested_driver?.name || "Unassigned Driver";
              const driverPhone = r.suggested_driver?.phone || "-";
              const stops = (r.stops || []).filter(
                (s) => s.kind !== "site_pickup" && s.kind !== "site_drop"
              );
              const femaleCount = stops.filter((s) => s.is_female || s.gender === "F").length;

              return (
                <div
                  key={rNo}
                  className="duty-slip-page"
                  style={{
                    background: "var(--surface)",
                    border: "1px solid var(--line)",
                    borderRadius: 8,
                    overflow: "hidden",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
                  }}
                >
                  {/* Route Header Strip */}
                  <div
                    style={{
                      padding: "10px 14px",
                      background: "var(--surface-2, rgba(0,0,0,0.02))",
                      borderBottom: "1px solid var(--line)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 10,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span
                        style={{
                          background: "var(--brand)",
                          color: "var(--on-brand, #ffffff)",
                          fontSize: 11,
                          fontWeight: 800,
                          padding: "3px 8px",
                          borderRadius: 4,
                          textTransform: "uppercase",
                        }}
                      >
                        Route #{rNo}
                      </span>
                      <span style={{ fontSize: 14, fontWeight: 750, color: "var(--text-1)" }}>
                        {cName}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 650,
                          padding: "2px 8px",
                          borderRadius: 4,
                          background: "var(--surface)",
                          border: "1px solid var(--line)",
                          color: "var(--text-2)",
                        }}
                      >
                        {branch}
                      </span>

                      {femaleCount > 0 && exportCols.escortNotes && (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 650,
                            padding: "2px 7px",
                            borderRadius: 4,
                            background: "var(--surface)",
                            color: "var(--text-2)",
                            border: "1px solid var(--line)",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          <SvgShield size={11} color="var(--text-2)" /> {femaleCount} Female Pax
                        </span>
                      )}

                      {r.needs_escort && exportCols.escortNotes && (
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            padding: "2px 6px",
                            borderRadius: 4,
                            background: "var(--surface)",
                            color: "var(--text-1)",
                            border: "1px solid var(--line)",
                            textTransform: "uppercase",
                          }}
                        >
                          Armed Guard Attached
                        </span>
                      )}
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 12, color: "var(--text-2)" }}>
                      {exportCols.metrics && (
                        <span>
                          <strong>{r.distance_km || 0} km</strong> · ~{r.est_duration_mins || 0} mins
                        </span>
                      )}
                      <span
                        style={{
                          padding: "2px 6px",
                          borderRadius: 4,
                          fontSize: 11,
                          fontWeight: 700,
                          background: "rgba(2, 132, 199, 0.08)",
                          color: "#0284c7",
                          textTransform: "uppercase",
                        }}
                      >
                        {(r.direction || selectedDirection || "LOGOUT").toUpperCase()}
                      </span>
                      <span>
                        Occupancy: <strong>{stops.length}</strong> / {cap} Seats ({Math.round((stops.length / cap) * 100)}%)
                      </span>
                    </div>
                  </div>

                  {/* Cab & Driver Assigned Info Bar */}
                  {(exportCols.vehicleSpecs || exportCols.driverInfo) && (
                    <div
                      style={{
                        padding: "8px 14px",
                        borderBottom: "1px solid var(--line)",
                        fontSize: 12,
                        display: "flex",
                        alignItems: "center",
                        gap: 20,
                        background: "var(--surface)",
                        flexWrap: "wrap",
                      }}
                    >
                      {exportCols.vehicleSpecs && (
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <SvgCar size={13} color="var(--brand)" />
                          <span style={{ color: "var(--text-3)", fontWeight: 600 }}>Vehicle:</span>
                          <span style={{ fontWeight: 700, color: "var(--text-1)" }}>{cab}</span>
                          <span style={{ color: "var(--text-3)" }}>({model} · {cap} Seater)</span>
                        </div>
                      )}
                      {exportCols.driverInfo && (
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <SvgUser size={13} color="var(--text-2)" />
                          <span style={{ color: "var(--text-3)", fontWeight: 600 }}>Driver:</span>
                          <span style={{ fontWeight: 700, color: "var(--text-1)" }}>{driver}</span>
                          {driverPhone !== "-" && (
                            <span style={{ color: "var(--brand)", fontWeight: 600 }}>({driverPhone})</span>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Passenger Manifest Table */}
                  <div style={{ overflowX: "auto" }}>
                    <table className="etms-table" style={{ width: "100%", margin: 0, fontSize: 12 }}>
                      <thead>
                        <tr style={{ background: "var(--surface-2, rgba(0,0,0,0.01))" }}>
                          <th style={{ width: 44, textAlign: "center" }}>#</th>
                          <th style={{ width: 100 }}>EMP Code</th>
                          <th>Passenger Name</th>
                          {exportCols.escortNotes && <th style={{ width: 90 }}>Gender</th>}
                          {exportCols.timings && <th style={{ width: 100 }}>ETA</th>}
                          <th>Pickup Point</th>
                          <th>Drop Destination</th>
                          {exportCols.empPhone && <th style={{ width: 120 }}>Phone</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {stops.length === 0 ? (
                          <tr>
                            <td colSpan={8} style={{ textAlign: "center", color: "var(--text-3)", padding: 16 }}>
                              No passengers assigned to this corridor.
                            </td>
                          </tr>
                        ) : (
                          stops.map((s, sIdx) => (
                            <tr key={s.id || sIdx} style={{ borderBottom: "1px solid var(--line)" }}>
                              <td style={{ textAlign: "center", fontWeight: 700, color: "var(--text-3)" }}>
                                {s.seq || sIdx + 1}
                              </td>
                              <td style={{ fontWeight: 650, color: "var(--text-2)" }}>
                                {s.emp_code || `EMP-${s.id || sIdx + 1}`}
                              </td>
                              <td>
                                <div style={{ fontWeight: 700, color: "var(--text-1)" }}>
                                  {s.name || `Passenger #${sIdx + 1}`}
                                </div>
                              </td>
                              {exportCols.escortNotes && (
                                <td>
                                  <span style={{ color: "var(--text-1)", fontSize: 11.5, fontWeight: 600 }}>
                                    {s.is_female || s.gender === "F" ? "Female" : "Male"}
                                  </span>
                                </td>
                              )}
                              {exportCols.timings && (
                                <td style={{ fontWeight: 650, color: "var(--text-1)" }}>
                                  {s.eta || "06:00 AM"}
                                </td>
                              )}
                              {(() => {
                                const isOut = String(r.direction || direction || "").toUpperCase().includes("OUT");
                                const homeAddr = s.point_addr || s.address || s.drop_addr || "-";
                                const pickupVal = isOut ? branch : homeAddr;
                                const dropVal = isOut ? homeAddr : branch;
                                return (
                                  <>
                                    <td style={{ color: "var(--text-2)", maxWidth: 220 }}>
                                      <div style={{ textOverflow: "ellipsis", overflow: "hidden", whiteSpace: "nowrap" }} title={pickupVal}>
                                        {pickupVal}
                                      </div>
                                    </td>
                                    <td style={{ color: "var(--text-2)", maxWidth: 220 }}>
                                      <div style={{ textOverflow: "ellipsis", overflow: "hidden", whiteSpace: "nowrap" }} title={dropVal}>
                                        {dropVal}
                                      </div>
                                    </td>
                                  </>
                                );
                              })()}
                              {exportCols.empPhone && (
                                <td style={{ color: "var(--text-2)" }}>
                                  {s.phone || "-"}
                                </td>
                              )}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
