import React, { useState, useEffect, useMemo, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import * as XLSX from "xlsx";
import ExcelJS from "exceljs";
import { useVirtualizer } from "@tanstack/react-virtual";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { useCustomer, CustomerBar, g } from "./_shared.jsx";
import { classifyShift, ShiftIcon, EtmsShiftDropdown } from "./components/shiftUtils.jsx";
import { useDebouncedValue } from "./hooks/useDebouncedValue.js";
import "./etms.css";

const mapsHref = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;

// Micro SVG Icons for enterprise UI (Zero consumer emojis)
const IconArrowLeft = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="19" y1="12" x2="5" y2="12" />
    <polyline points="12 19 5 12 12 5" />
  </svg>
);

const IconUpload = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </svg>
);

const IconDownload = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);

const IconCheck = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const IconAlert = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);

const IconTrash = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
);

const IconRefresh = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="23 4 23 10 17 10" />
    <polyline points="1 20 1 14 7 14" />
    <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
  </svg>
);

const IconMapPin = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
    <circle cx="12" cy="10" r="3" />
  </svg>
);

const IconUsers = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </svg>
);


export default function EtmsEmployees() {
  const cust = useCustomer();
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 300);
  const [deptFilter, setDeptFilter] = useState("all");
  const [genderFilter, setGenderFilter] = useState("all");
  const [geoFilter, setGeoFilter] = useState("all");
  const [fixPinTarget, setFixPinTarget] = useState(null);
  const [fixPinCoords, setFixPinCoords] = useState({ lat: 23.0225, lng: 72.5714, applySame: false, saving: false }); // 'all' | 'geocoded' | 'missing'
  const [shiftFilter, setShiftFilter] = useState("all");
  const [shiftDropdownOpen, setShiftDropdownOpen] = useState(false);
  const shiftDropdownRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(event) {
      if (shiftDropdownRef.current && !shiftDropdownRef.current.contains(event.target)) {
        setShiftDropdownOpen(false);
      }
    }
    if (shiftDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [shiftDropdownOpen]);
  const [sortField, setSortField] = useState("emp_code");
  const [sortDir, setSortDir] = useState("asc"); // 'asc' | 'desc'
  const [pageSize, setPageSize] = useState(25); // Customizable: 10, 25, 50, 100
  const [currentPage, setCurrentPage] = useState(1);

  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editEmp, setEditEmp] = useState(null);
  const [geoEmp, setGeoEmp] = useState(null);
  const [err, setErr] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [busyBatch, setBusyBatch] = useState(false);
  const [selectedEmpIds, setSelectedEmpIds] = useState(new Set());

  // Smart Bulk Shift Assignment State for Specific Employees
  const [bulkShiftModalOpen, setBulkShiftModalOpen] = useState(false);
  const [bulkShiftCode, setBulkShiftCode] = useState("");
  const [bulkShiftDir, setBulkShiftDir] = useState("logout");
  const [bulkCustomTime, setBulkCustomTime] = useState("");
  const [bulkGenRoster, setBulkGenRoster] = useState(true);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Registered Shifts query
  const shiftsQ = useAsync(
    () => (cust.customerId ? api(`/etms/shifts?customer_id=${cust.customerId}`) : Promise.resolve({ shifts: [] })),
    [cust.customerId]
  );
  const registeredShifts = shiftsQ.data?.shifts || [];

  const handleBulkAction = async (action) => {
    if (!selectedEmpIds.size) return;
    const count = selectedEmpIds.size;
    if (action === "delete" && !window.confirm(`Are you sure you want to permanently delete ${count} selected employees?`)) {
      return;
    }
    try {
      await api("/etms/employees/bulk-action", {
        method: "POST",
        body: {
          action,
          ids: Array.from(selectedEmpIds),
          customer_id: cust.customerId,
        },
      });
      setSelectedEmpIds(new Set());
      reload();
      setSuccessMsg(`Successfully executed ${action} on ${count} employees.`);
    } catch (e) {
      setErr(`Bulk ${action} failed: ` + e.message);
    }
  };

  const handleBulkAssignShift = async () => {
    if (!selectedEmpIds.size) return;
    if (!bulkShiftCode && !bulkCustomTime) {
      alert("Please select a shift or enter a custom shift timing.");
      return;
    }
    setBulkBusy(true);
    try {
      const selectedShiftObj = registeredShifts.find((s) => s.code === bulkShiftCode);
      const res = await api("/etms/employees/bulk-action", {
        method: "POST",
        body: {
          action: "assign_shift",
          ids: Array.from(selectedEmpIds),
          customer_id: cust.customerId,
          shift_id: selectedShiftObj?.id || null,
          shift_code: bulkShiftCode || (bulkCustomTime ? `SFT-${bulkCustomTime.replace(/[^0-9]/g, "")}` : null),
          shift_time: bulkCustomTime || selectedShiftObj?.logout_time || selectedShiftObj?.login_time || "10:00 to 19:00",
          shift_direction: bulkShiftDir,
          generate_roster: bulkGenRoster,
        },
      });
      setSelectedEmpIds(new Set());
      setBulkShiftModalOpen(false);
      reload();
      setSuccessMsg(
        `Successfully assigned shift to ${res.count || selectedEmpIds.size} employees! ${
          res.rosters_created ? `(${res.rosters_created} weekly commute rides auto-generated)` : ""
        }`
      );
    } catch (e) {
      setErr("Failed to assign shift: " + e.message);
    } finally {
      setBulkBusy(false);
    }
  };

  // Fetch employees
  const { loading, data, reload } = useAsync(
    () => (cust.customerId ? api(`/etms/employees?customer_id=${cust.customerId}&limit=1000`) : Promise.resolve({ employees: [] })),
    [cust.customerId]
  );
  const allEmployees = data?.employees || [];

  // Departments list for filter
  const departments = useMemo(() => {
    const set = new Set();
    allEmployees.forEach((e) => {
      if (e.department) set.add(e.department);
    });
    return Array.from(set).sort();
  }, [allEmployees]);

  // Available shifts list for filter
  const availableShifts = useMemo(() => {
    const countMap = new Map();
    (allEmployees || []).forEach((e) => {
      const timePart = (e.shift_time || "").trim();
      if (timePart) {
        const nums = timePart.replace(/[^0-9]/g, "");
        const sftCode = `SFT-${nums.slice(0, 4)}-${nums.slice(4, 8)}`;
        countMap.set(sftCode, (countMap.get(sftCode) || 0) + 1);
        countMap.set(timePart, (countMap.get(timePart) || 0) + 1);
        if (e.shift_id) countMap.set(e.shift_id, (countMap.get(e.shift_id) || 0) + 1);
      }
    });

    if (registeredShifts && registeredShifts.length > 0) {
      return registeredShifts.map((s) => {
        let timeStr = "";
        if (s.login_time && s.logout_time) {
          timeStr = `${s.login_time.slice(0, 5)} to ${s.logout_time.slice(0, 5)}`;
        } else if (s.name) {
          const m = s.name.match(/(\d{1,2}:\d{2}\s*(?:to|-|–)\s*\d{1,2}:\d{2})/i);
          timeStr = m ? m[1].replace(/[-–]/, "to") : s.name.replace(/shift/i, "").trim();
        }
        const cnt = countMap.get(s.code) || countMap.get(timeStr) || countMap.get(s.id) || 0;
        return {
          id: s.code || s.id,
          code: s.code || `SFT #${s.id}`,
          shift_time: timeStr,
          count: cnt,
          login_time: s.login_time,
          logout_time: s.logout_time,
        };
      }).sort((a, b) => b.count - a.count);
    }

    const unique = new Map();
    (allEmployees || []).forEach((e) => {
      if (e.shift_time) {
        const timePart = e.shift_time.trim();
        const nums = timePart.replace(/[^0-9]/g, "");
        const code = `SFT-${nums.slice(0, 4)}-${nums.slice(4, 8)}`;
        if (!unique.has(code)) {
          unique.set(code, {
            id: code,
            code,
            shift_time: timePart,
            count: countMap.get(code) || 0,
          });
        }
      }
    });
    return Array.from(unique.values()).sort((a, b) => b.count - a.count);
  }, [allEmployees, registeredShifts]);

  // Natural comparison for employee codes (e.g. 1, 2, 10, EMP-1, EMP-2, EMP-101, EMP-107)
  const naturalCompareEmp = (a, b) => {
    const codeA = String(a?.emp_code || "").trim();
    const codeB = String(b?.emp_code || "").trim();
    return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: "base" });
  };

  // Filtered & naturally sorted employees (Emp Code 1, 2... on top)
  const bunchedIdSet = useMemo(() => {
    const counts = {};
    (allEmployees || []).forEach((e) => {
      if (e.home_lat != null && e.home_lng != null) {
        const key = `${Number(e.home_lat).toFixed(4)},${Number(e.home_lng).toFixed(4)}`;
        counts[key] = counts[key] || [];
        counts[key].push(e.id);
      }
    });
    const set = new Set();
    Object.values(counts).forEach((ids) => {
      if (ids.length >= 3) ids.forEach((id) => set.add(id));
    });
    return set;
  }, [allEmployees]);

  const employees = useMemo(() => {
    const list = allEmployees.filter((e) => {
      // Search
      if (q.trim()) {
        const needle = q.toLowerCase();
        const match =
          (e.name || "").toLowerCase().includes(needle) ||
          (e.emp_code || "").toLowerCase().includes(needle) ||
          (e.phone || "").toLowerCase().includes(needle) ||
          (e.department || "").toLowerCase().includes(needle) ||
          (e.home_address || "").toLowerCase().includes(needle);
        if (!match) return false;
      }
      // Department
      if (deptFilter !== "all" && e.department !== deptFilter) return false;
      // Gender
      if (genderFilter !== "all" && e.gender !== genderFilter) return false;
      // Geocode status
      if (geoFilter === "geocoded" && (e.home_lat == null || e.home_lng == null)) return false;
      if (geoFilter === "missing" && e.home_lat != null && e.home_lng != null) return false;
      if (geoFilter === "needs_review" && !bunchedIdSet.has(e.id) && e.home_lat != null && e.home_lng != null) return false;
      // Shift
      if (shiftFilter !== "all") {
        const fullKey = `${e.shift_time || ""} ${(e.shift_direction || "logout").toUpperCase()}`.trim();
        const nums = (e.shift_time || "").replace(/[^0-9]/g, "");
        const sftCode = `SFT-${nums.slice(0, 4)}-${nums.slice(4, 8)}`;
        if (
          fullKey !== shiftFilter &&
          e.shift_code !== shiftFilter &&
          e.shift_time !== shiftFilter &&
          sftCode !== shiftFilter &&
          String(e.shift_id) !== String(shiftFilter)
        ) {
          return false;
        }
      }

      return true;
    });

    return list.sort((a, b) => {
      let cmp = 0;
      if (sortField === "emp_code") {
        cmp = naturalCompareEmp(a, b);
      } else if (sortField === "name") {
        cmp = String(a.name || "").localeCompare(String(b.name || ""), undefined, { numeric: true });
      } else if (sortField === "department") {
        cmp = String(a.department || "").localeCompare(String(b.department || ""));
      } else if (sortField === "gender") {
        cmp = String(a.gender || "").localeCompare(String(b.gender || ""));
      } else {
        cmp = naturalCompareEmp(a, b);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [allEmployees, q, deptFilter, genderFilter, geoFilter, shiftFilter, sortField, sortDir]);

  // Reset page to 1 when filters or page size change
  React.useEffect(() => {
    setCurrentPage(1);
  }, [q, deptFilter, genderFilter, geoFilter, shiftFilter, pageSize, cust.customerId]);

  // Smart Pagination slices
  const totalFiltered = employees.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const validPage = Math.min(currentPage, totalPages);

  const paginatedEmployees = useMemo(() => {
    const start = (validPage - 1) * pageSize;
    return employees.slice(start, start + pageSize);
  }, [employees, validPage, pageSize]);

  const empTableScrollRef = useRef(null);
  const empVirtualizer = useVirtualizer({
    count: paginatedEmployees.length,
    getScrollElement: () => empTableScrollRef.current,
    estimateSize: () => 58,
    overscan: 6,
  });

  const toggleSort = (field) => {
    if (sortField === field) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir("asc");
    }
  };

  const sortIndicator = (field) => {
    if (sortField !== field) return <span style={{ opacity: 0.35, marginLeft: 4, fontSize: 10 }}>⇅</span>;
    return <span style={{ marginLeft: 5, color: "var(--brand)", fontWeight: 800, fontSize: 11 }}>{sortDir === "asc" ? "▲" : "▼"}</span>;
  };

  // KPIs
  const totalCount = allEmployees.length;
  const geocodedCount = allEmployees.filter((e) => e.home_lat != null && e.home_lng != null).length;
  const missingGeoCount = totalCount - geocodedCount;
  const femaleCount = allEmployees.filter((e) => e.gender === "F").length;
  const specialCareCount = allEmployees.filter((e) => e.eligibility?.special_need || e.eligibility?.pregnant || e.eligibility?.vip).length;

  // Batch Auto-Geocode
  const handleBatchGeocode = async () => {
    if (!cust.customerId) return;
    setBusyBatch(true);
    setErr("");
    try {
      const res = await api("/etms/employees/geocode-batch", { method: "POST", body: { customer_id: cust.customerId } });
      const missing = Number(res.ungeocoded_count ?? res.failed_count ?? 0);
      setSuccessMsg(
        missing > 0
          ? `✓ ${res.geocoded_count} employees geocoded, ${missing} ki location nahi mili — Please pin set karein.`
          : `✓ Smart Geocoding complete: ${res.geocoded_count} employee address coordinates resolved!`
      );
      setTimeout(() => setSuccessMsg(""), 5000);
      reload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusyBatch(false);
    }
  };

  // Deactivate employee
  const handleDeactivate = async (emp) => {
    if (!window.confirm(`Are you sure you want to deactivate employee ${emp.name} (${emp.emp_code})?`)) return;
    try {
      await api(`/etms/employees/${emp.id}`, { method: "DELETE" });
      reload();
    } catch (e) {
      setErr(e.message);
    }
  };

  // Download Pre-Formatted Sample CSV & Color-Coded Excel (.xlsx) Template
  const handleDownloadTemplate = async (format = "xlsx") => {
    if (format === "xlsx") {
      try {
        const workbook = new ExcelJS.Workbook();
        workbook.creator = "ZeniaFleet Enterprise";
        workbook.created = new Date();
        const worksheet = workbook.addWorksheet("Passenger Manifest", {
          views: [{ showGridLines: true }],
        });

        // 1. Color Guide & Legend Row at top
        worksheet.addRow([
          "COLOR GUIDE:  SOFT RED = MANDATORY (Must Fill)   |   SOFT ORANGE = RECOMMENDED & SAFETY (Code, Gender, Contacts)   |   SOFT GREEN = OPTIONAL (Can Leave Blank)"
        ]);
        worksheet.mergeCells("A1:L1");
        const guideCell = worksheet.getCell("A1");
        guideCell.font = { bold: true, size: 10, color: { argb: "FF334155" } };
        guideCell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF8FAFC" },
        };
        guideCell.alignment = { vertical: "middle", horizontal: "center" };
        worksheet.getRow(1).height = 24;

        // 2. Header Columns Definition & Visual Color Coding (Red / Orange / Green)
        const columnDefs = [
          // RED (Mandatory) - Only Landmark 1 (Safe-Spot / Address) is strictly required
          { label: "landmark_1 * [MANDATORY ADDRESS]", width: 42, type: "mandatory" },

          // ORANGE (Recommended & Company Indent)
          { label: "name [RECOMMENDED/AUTO]", width: 24, type: "recommended" },
          { label: "branch_site [OPTIONAL CAMPUS]", width: 28, type: "recommended" },
          { label: "emp_code [RECOMMENDED/AUTO]", width: 24, type: "recommended" },
          { label: "vehicle_type [OPTIONAL 6S/8S]", width: 22, type: "recommended" },
          { label: "shift (e.g. 17:30 to 02:30 or 02:30)", width: 26, type: "recommended" },
          { label: "direction (LOGIN/LOGOUT)", width: 20, type: "recommended" },

          // GREEN (Optional / Can Leave Blank)
          { label: "landmark_2 [OPTIONAL AREA]", width: 28, type: "optional" },
          { label: "gender (M/F) [SAFETY]", width: 18, type: "optional" },
          { label: "phone [OPTIONAL CONTACT]", width: 22, type: "optional" },
          { label: "emergency_phone [SAFETY]", width: 22, type: "optional" },
          { label: "department", width: 18, type: "optional" },
          { label: "ride_date (DD-MM-YYYY)", width: 22, type: "optional" },
          { label: "special_care (night_shield/pregnant)", width: 26, type: "optional" },
        ];

        worksheet.columns = columnDefs.map((c) => ({ width: c.width }));

        // Header Row (Row 2)
        const headerRow = worksheet.addRow(columnDefs.map((c) => c.label));
        headerRow.height = 28;

        columnDefs.forEach((col, idx) => {
          const cell = headerRow.getCell(idx + 1);
          cell.alignment = { vertical: "middle", horizontal: "left" };

          if (col.type === "mandatory") {
            // Soft Light Red Fill (#FEE2E2), Dark Red Text (#991B1B)
            cell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: "FFFEE2E2" },
            };
            cell.font = { bold: true, size: 10.5, color: { argb: "FF991B1B" } };
            cell.border = {
              top: { style: "medium", color: { argb: "FFF87171" } },
              bottom: { style: "medium", color: { argb: "FFF87171" } },
              left: { style: "thin", color: { argb: "FFFCA5A5" } },
              right: { style: "thin", color: { argb: "FFFCA5A5" } },
            };
          } else if (col.type === "recommended") {
            // Soft Light Orange Fill (#FFEDD5), Dark Orange Text (#C2410C)
            cell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: "FFFFEDD5" },
            };
            cell.font = { bold: true, size: 10.5, color: { argb: "FFC2410C" } };
            cell.border = {
              top: { style: "medium", color: { argb: "FFFB923C" } },
              bottom: { style: "medium", color: { argb: "FFFB923C" } },
              left: { style: "thin", color: { argb: "FFFDBA74" } },
              right: { style: "thin", color: { argb: "FFFDBA74" } },
            };
          } else {
            // Soft Light Green Fill (#DCFCE7), Dark Green Text (#15803D)
            cell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: "FFDCFCE7" },
            };
            cell.font = { bold: true, size: 10.5, color: { argb: "FF15803D" } };
            cell.border = {
              top: { style: "medium", color: { argb: "FF86EFAC" } },
              bottom: { style: "medium", color: { argb: "FF86EFAC" } },
              left: { style: "thin", color: { argb: "FFBBF7D0" } },
              right: { style: "thin", color: { argb: "FFBBF7D0" } },
            };
          }
        });

        // 3. Realistic Sample Data Rows
        const sampleRows = [
          [
            "Sector 21 Shopping Center Gandhinagar",
            "Aarav Sharma",
            "Adalaj Corporate Campus",
            "EMP-101",
            "6_SEATER",
            "10:00 to 19:00",
            "LOGOUT",
            "Sector 21 Gandhinagar",
            "M",
            "9876500001",
            "9876500901",
            "Technology",
            "11-12-2026",
            "",
          ],
          [
            "Manavnagar Society",
            "",
            "Etech Infocity",
            "",
            "6_SEATER",
            "17:30 to 02:30",
            "LOGOUT",
            "Chandkheda",
            "M",
            "",
            "",
            "Operations",
            "11-12-2026",
            "",
          ],
          [
            "Sargasan Cross Roads Gandhinagar",
            "Priya Patel",
            "Adalaj Corporate Campus",
            "EMP-102",
            "8_SEATER",
            "10:00 to 19:00",
            "LOGOUT",
            "Sargasan Circle Gandhinagar",
            "F",
            "9876500002",
            "9876500902",
            "Operations",
            "11-12-2026",
            "night_shield",
          ],
        ];

        sampleRows.forEach((r) => {
          const row = worksheet.addRow(r);
          row.height = 20;
          r.forEach((_, colIdx) => {
            const cell = row.getCell(colIdx + 1);
            cell.font = { size: 10, color: { argb: "FF1E293B" } };
            cell.alignment = { vertical: "middle" };
            cell.border = {
              top: { style: "thin", color: { argb: "FFE2E8F0" } },
              bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
              left: { style: "thin", color: { argb: "FFE2E8F0" } },
              right: { style: "thin", color: { argb: "FFE2E8F0" } },
            };
          });
        });

        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "zeniafleet_passenger_schedule_template.xlsx";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        return;
      } catch (err) {
        console.warn("ExcelJS write error, falling back to CSV:", err);
      }
    }

    // CSV format fallback
    const headers = [
      "landmark_1 * [MANDATORY ADDRESS]",
      "name [RECOMMENDED/AUTO]",
      "branch_site [OPTIONAL CAMPUS]",
      "emp_code [RECOMMENDED/AUTO]",
      "vehicle_type [OPTIONAL 6S/8S]",
      "shift (e.g. 17:30 to 02:30 or 02:30)",
      "direction (LOGIN/LOGOUT)",
      "landmark_2 [OPTIONAL AREA]",
      "gender (M/F) [SAFETY]",
      "phone [OPTIONAL CONTACT]",
      "emergency_phone [SAFETY]",
      "department",
      "ride_date (DD-MM-YYYY)",
      "special_care (night_shield/pregnant)",
    ];
    const sampleRows = [
      ["Sector 21 Shopping Center Gandhinagar", "Aarav Sharma", "Adalaj Corporate Campus", "EMP-101", "6_SEATER", "10:00 to 19:00", "LOGOUT", "Sector 21 Gandhinagar", "M", "9876500001", "9876500901", "Technology", "11-12-2026", ""],
      ["Manavnagar Society", "", "Etech Infocity", "", "6_SEATER", "17:30 to 02:30", "LOGOUT", "Chandkheda", "M", "", "", "Operations", "11-12-2026", ""],
      ["Sargasan Cross Roads Gandhinagar", "Priya Patel", "Adalaj Corporate Campus", "EMP-102", "8_SEATER", "10:00 to 19:00", "LOGOUT", "Sargasan Circle Gandhinagar", "F", "9876500002", "9876500902", "Operations", "11-12-2026", "night_shield"],
      ["Bopal Cross Road Ahmedabad", "Ananya Iyer", "Adalaj Corporate Campus", "EMP-104", "", "10:30 to 17:20", "LOGIN", "Bopal Circle Ahmedabad", "F", "9876500004", "9876500904", "Design UI", "11-12-2026", "night_shield"],
      ["Kalupur Railway Station Ahmedabad", "Vikram Singh", "Adalaj Corporate Campus", "EMP-105", "", "02:30 to 11:30", "LOGOUT", "Kalupur Station Gate 1 Ahmedabad", "M", "9876500005", "9876500905", "Finance", "11-12-2026", ""],
    ];
    const csvContent = [headers.join(","), ...sampleRows.map((r) => r.map((v) => `"${v}"`).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "zeniafleet_passenger_schedule_template.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Full-Screen Dedicated Passenger Import & Data Cleansing Studio
  if (importOpen) {
    return (
      <div className="etms-page" style={{ padding: "12px 20px", maxWidth: "100%", margin: "0 auto", height: "calc(100vh - 65px)", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <EmployeeImportStudio
          cust={cust}
          customerId={cust.customerId}
          customerName={cust.currentCustomer?.name}
          existingEmployees={allEmployees}
          onDownloadTemplate={handleDownloadTemplate}
          onClose={() => setImportOpen(false)}
          onDone={(res) => {
            setImportOpen(false);
            reload();
            setSuccessMsg(`Passenger manifest successfully imported (${res?.created || 0} created, ${res?.updated || 0} updated).`);
          }}
          setErr={setErr}
        />
      </div>
    );
  }

  return (
    <>
      {/* 1. Page Header */}
      <div className="etms-header">
        <div>
          <h1>
            Employee Master &amp; Smart Geocoding
            <span className="etms-badge etms-badge--ok" style={{ textTransform: "uppercase" }}>
              VRP AI-READY
            </span>
          </h1>
          <div className="sub">
            Home safe-spot geocoding · Women night-safety escort audit · Emergency contacts &amp; Priority care flags
          </div>
        </div>

        {/* Action Buttons */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {missingGeoCount > 0 && (
            <button
              className="etms-btn etms-btn--ghost"
              onClick={handleBatchGeocode}
              disabled={busyBatch}
              title="Automatically resolve GPS coordinates for all employees with addresses"
            >
              <IconMapPin /> {busyBatch ? "Geocoding…" : `Auto-Geocode (${missingGeoCount} pending)`}
            </button>
          )}

          <button
            className="etms-btn etms-btn--ghost"
            onClick={() => handleDownloadTemplate("xlsx")}
            title="Download formatted Excel (.xlsx) schedule template with corporate routes, shift, timings & safe-spots"
          >
            <IconDownload /> Template (.xlsx)
          </button>

          <button
            className="etms-btn etms-btn--ghost"
            onClick={() => setImportOpen(true)}
          >
            <IconUpload /> Import CSV
          </button>

          <button
            className="etms-btn etms-btn--primary"
            onClick={() => setAddOpen(true)}
          >
            + Add Employee
          </button>
        </div>
      </div>

      {/* 2. Success & Error Banners */}
      {successMsg && (
        <div className="etms-banner etms-banner--ok" style={{ marginBottom: 16 }}>
          {successMsg}
        </div>
      )}
      {err && (
        <div className="etms-banner etms-banner--bad" style={{ marginBottom: 16 }}>
          {err}
        </div>
      )}

      {/* 3. Executive KPI Cards Bar */}
      <div className="etms-kpi-grid" style={{ marginBottom: 16 }}>
        {/* Total Employees */}
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--brand" />
            Total Passengers
          </div>
          <div className="etms-kpi__val">{totalCount}</div>
          <div className="etms-kpi__sub">Enrolled corporate employees</div>
        </div>

        {/* Geocode Coverage */}
        <div
          className="etms-kpi"
          onClick={() => setGeoFilter(missingGeoCount > 0 ? "missing" : "all")}
          style={{ cursor: missingGeoCount > 0 ? "pointer" : "default" }}
        >
          <div className="etms-kpi__label">
            <span className={`etms-kpi__dot ${missingGeoCount > 0 ? "etms-dot--warn" : "etms-dot--ok"}`} />
            Geocoded Safe-Spots
          </div>
          <div className="etms-kpi__val">{totalCount ? Math.round((geocodedCount / totalCount) * 100) : 0}%</div>
          <div className="etms-kpi__sub">
            {missingGeoCount > 0 ? `${missingGeoCount} pending GPS coords` : "100% Ready for AI routing"}
          </div>
        </div>

        {/* Night Women-Safety */}
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--brand" />
            Night Escort Priority
          </div>
          <div className="etms-kpi__val">{femaleCount}</div>
          <div className="etms-kpi__sub">Female employees (Guard mandatory)</div>
        </div>

        {/* Priority Care */}
        <div className="etms-kpi">
          <div className="etms-kpi__label">
            <span className="etms-kpi__dot etms-dot--ok" />
            Special Care Flags
          </div>
          <div className="etms-kpi__val">{specialCareCount}</div>
          <div className="etms-kpi__sub">Pregnant / Medical / VIP doorstep</div>
        </div>
      </div>

      {/* 4. Smart Single-Row Filter Toolbar (Linear Enterprise Bar) */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          marginBottom: 16,
          background: "var(--surface, #ffffff)",
          border: "1px solid var(--line, #e2e8f0)",
          padding: "7px 14px",
          borderRadius: 8,
          flexWrap: "wrap",
          boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
        }}
      >
        {/* 1. Corporate Client */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 750, color: "var(--text-3, #64748b)", textTransform: "uppercase", whiteSpace: "nowrap" }}>
            Client:
          </span>
          {cust?.customers && cust.customers.length > 0 ? (
            <select
              className="etms-select"
              value={cust.customerId || ""}
              onChange={(e) => cust.setCustomerId && cust.setCustomerId(Number(e.target.value))}
              style={{ height: 30, fontSize: 11.5, fontWeight: 650, borderRadius: 6, padding: "0 8px", minWidth: 130, maxWidth: 170 }}
            >
              {cust.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : (
            <strong style={{ fontSize: 11.5, color: "var(--text-1, #1e293b)", whiteSpace: "nowrap" }}>
              {cust?.currentCustomer?.name || "Corporate Account"}
            </strong>
          )}
        </div>

        <div style={{ width: 1, height: 18, background: "var(--line, #e2e8f0)" }} />

        {/* 2. Search Directory */}
        <div style={{ position: "relative", flex: "1 1 180px", minWidth: 160, maxWidth: 280 }}>
          <span style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", fontSize: 11, color: "var(--text-3, #94a3b8)", pointerEvents: "none" }}>
            </span>
          <input
            className="etms-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, code, phone…"
            style={{ height: 30, fontSize: 11.5, paddingLeft: 26, borderRadius: 6, width: "100%" }}
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ("")}
              style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: 11, padding: 0 }}
            >
              ✕
            </button>
          )}
        </div>

        {/* 3. Department Filter */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3, #64748b)", textTransform: "uppercase", whiteSpace: "nowrap" }}>
            Dept:
          </span>
          <select
            className="etms-select"
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            style={{ height: 30, fontSize: 11.5, borderRadius: 6, padding: "0 6px", minWidth: 105, maxWidth: 135 }}
          >
            <option value="all">All Depts</option>
            {departments.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </div>

        {/* 4. Gender Filter */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3, #64748b)", textTransform: "uppercase", whiteSpace: "nowrap" }}>
            Gender:
          </span>
          <select
            className="etms-select"
            value={genderFilter}
            onChange={(e) => setGenderFilter(e.target.value)}
            style={{ height: 30, fontSize: 11.5, borderRadius: 6, padding: "0 6px", minWidth: 72 }}
          >
            <option value="all">All</option>
            <option value="F">Female (F)</option>
            <option value="M">Male (M)</option>
            <option value="O">Other (O)</option>
          </select>
        </div>

        {/* 5. Geocode Filter */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3, #64748b)", textTransform: "uppercase", whiteSpace: "nowrap" }}>
            Geo:
          </span>
          <select
            className="etms-select"
            value={geoFilter}
            onChange={(e) => setGeoFilter(e.target.value)}
            style={{ height: 30, fontSize: 11.5, borderRadius: 6, padding: "0 6px", minWidth: 95, maxWidth: 120 }}
          >
            <option value="all">All</option>
            <option value="geocoded">Safe-Spots</option>
            <option value="missing">Missing GPS</option>
            <option value="needs_review">Needs Review (Bunched)</option>
          </select>
          {bunchedIdSet.size > 0 && (
            <button
              type="button"
              onClick={() => setGeoFilter(geoFilter === "needs_review" ? "all" : "needs_review")}
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                border: "1px solid #f59e0b",
                background: geoFilter === "needs_review" ? "#f59e0b" : "rgba(245, 158, 11, 0.12)",
                color: geoFilter === "needs_review" ? "#fff" : "#b45309",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
              title="3 or more employees share the exact same Area/City coordinates — click to review"
            >
              {bunchedIdSet.size} Bunched · Needs Review
            </button>
          )}
        </div>

        {/* 6. Shift Filter - Standard Unified Component (Right-aligned to never bleed off screen) */}
        <EtmsShiftDropdown
          shifts={availableShifts}
          selectedShiftId={shiftFilter}
          onSelectShift={(val) => setShiftFilter(val)}
          totalCount={allEmployees.length}
          buttonTitle="Filter by Shift Schedule"
          fullViewLabel="All Shifts"
          rightAlign={true}
          height={30}
        />

        {/* 7. Reset Filters Button (When any filter is active) */}
        {(q || deptFilter !== "all" || genderFilter !== "all" || geoFilter !== "all" || shiftFilter !== "all") && (
          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            onClick={() => {
              setQ("");
              setDeptFilter("all");
              setGenderFilter("all");
              setGeoFilter("all");
              setShiftFilter("all");
            }}
            style={{ height: 30, fontSize: 11, padding: "0 8px", color: "#dc2626", fontWeight: 650, borderRadius: 5 }}
            title="Clear all filters"
          >
            ✕ Reset
          </button>
        )}
      </div>

      {/* 5. Employee Master Table */}
      {loading ? (
        <div className="empty">Loading employees…</div>
      ) : !employees.length ? (
        <div className="empty" style={{ padding: 40, textAlign: "center", background: "var(--surface)", borderRadius: 8, border: "1px dashed var(--line)" }}>
          <div style={{ fontSize: 24, marginBottom: 8, display: "flex", justifyContent: "center", color: "var(--text-3, #94a3b8)" }}><IconUsers /></div>
          <div style={{ fontWeight: 600, fontSize: 14, color: "var(--text-1)" }}>No employees found matching criteria</div>
          <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 4 }}>
            Try clearing filters or click "+ Add Employee" / "Import CSV" to add passengers.
          </div>
        </div>
      ) : (
        <>
          {/* Bulk Selection Action Bar */}
          {selectedEmpIds.size > 0 && (
            <div style={{
              background: "var(--surface, #ffffff)",
              border: "1px solid var(--line, #e2e8f0)",
              borderRadius: 6,
              padding: "6px 14px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 10,
              boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12, fontWeight: 600 }}>
                <span style={{ background: "#0f172a", color: "#ffffff", padding: "2px 8px", borderRadius: 4, fontSize: 11, fontWeight: 700 }}>
                  {selectedEmpIds.size} Selected
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedEmpIds(new Set())}
                  style={{ background: "none", border: "none", color: "var(--text-3, #64748b)", cursor: "pointer", fontSize: 11.5, textDecoration: "underline", padding: 0 }}
                >
                  Clear Selection
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  type="button"
                  className="etms-btn"
                  style={{
                    fontSize: 11.5,
                    padding: "4px 12px",
                    borderRadius: 4,
                    background: "#0284c7",
                    color: "#ffffff",
                    borderColor: "#0284c7",
                    fontWeight: 700,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    boxShadow: "0 1px 3px rgba(2, 132, 199, 0.3)",
                    cursor: "pointer",
                  }}
                  onClick={() => {
                    if (registeredShifts.length > 0 && !bulkShiftCode) {
                      setBulkShiftCode(registeredShifts[0].code);
                    }
                    setBulkShiftModalOpen(true);
                  }}
                  title="Assign a shift to all selected employees in 1 click"
                >
                  <span>Assign Shift ({selectedEmpIds.size})</span>
                </button>
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ fontSize: 11.5, padding: "3px 10px", borderRadius: 4 }}
                  onClick={() => handleBulkAction("activate")}
                >
                  Activate
                </button>
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ fontSize: 11.5, padding: "3px 10px", borderRadius: 4 }}
                  onClick={() => handleBulkAction("deactivate")}
                >
                  Deactivate
                </button>
                <button
                  type="button"
                  className="etms-btn"
                  style={{ fontSize: 11.5, padding: "3px 10px", borderRadius: 4, background: "#fef2f2", color: "#b91c1c", borderColor: "#fecaca", fontWeight: 600 }}
                  onClick={() => handleBulkAction("delete")}
                >
                  Delete
                </button>
              </div>
            </div>
          )}

          <div ref={empTableScrollRef} className="etms-table-wrap" style={{ width: "100%", maxWidth: "100%", overflowX: "auto", maxHeight: "68vh", overflowY: "auto", border: "1px solid var(--line, #e2e8f0)", borderRadius: 8, background: "var(--surface, #ffffff)" }}>
          <table className="etms-table" style={{ width: "100%", minWidth: 1040, borderCollapse: "collapse", fontSize: 11.5 }}>
            <thead style={{ position: "sticky", top: 0, zIndex: 3, background: "var(--surface-sunken, #f8fafc)" }}>
              <tr>
                <th style={{ width: 30, textAlign: "center", padding: "6px 4px" }}>
                  <input
                    type="checkbox"
                    checked={paginatedEmployees.length > 0 && paginatedEmployees.every((emp) => selectedEmpIds.has(emp.id))}
                    onChange={(e) => {
                      const next = new Set(selectedEmpIds);
                      if (e.target.checked) {
                        paginatedEmployees.forEach((emp) => next.add(emp.id));
                      } else {
                        paginatedEmployees.forEach((emp) => next.delete(emp.id));
                      }
                      setSelectedEmpIds(next);
                    }}
                  />
                </th>
                <th
                  onClick={() => toggleSort("emp_code")}
                  style={{ width: 85, whiteSpace: "nowrap", cursor: "pointer", userSelect: "none", padding: "6px 6px" }}
                  title="Click to sort by Employee Code"
                >
                  Emp Code {sortIndicator("emp_code")}
                </th>
                <th
                  onClick={() => toggleSort("name")}
                  style={{ width: 125, maxWidth: 145, cursor: "pointer", userSelect: "none", padding: "6px 6px" }}
                  title="Click to sort by Employee Name"
                >
                  Passenger Name {sortIndicator("name")}
                </th>
                <th
                  onClick={() => toggleSort("gender")}
                  style={{ width: 55, textAlign: "center", cursor: "pointer", userSelect: "none", padding: "6px 4px" }}
                  title="Click to sort by Gender"
                >
                  Gender {sortIndicator("gender")}
                </th>
                <th
                  onClick={() => toggleSort("department")}
                  style={{ width: 85, cursor: "pointer", userSelect: "none", padding: "6px 6px" }}
                  title="Click to sort by Department"
                >
                  Dept {sortIndicator("department")}
                </th>
                <th style={{ width: 125, maxWidth: 145, padding: "6px 6px" }}>Branch</th>
                <th style={{ width: 100, padding: "6px 6px" }}>Contact</th>
                <th style={{ width: 180, maxWidth: 220, padding: "6px 6px" }}>Pickup Landmark &amp; GPS</th>
                <th style={{ width: 105, textAlign: "center", padding: "6px 4px" }}>Shift Window</th>
                <th style={{ width: 75, textAlign: "center", padding: "6px 4px" }}>Direction</th>
                <th style={{ width: 80, textAlign: "center", padding: "6px 4px" }}>Vehicle Sizing</th>
                <th style={{ width: 85, padding: "6px 4px" }}>Special Care</th>
                <th style={{ width: 80, textAlign: "right", whiteSpace: "nowrap", padding: "6px 8px" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const vItems = empVirtualizer.getVirtualItems();
                const padTop = vItems.length > 0 ? vItems[0].start : 0;
                const padBottom = vItems.length > 0 ? Math.max(0, empVirtualizer.getTotalSize() - vItems[vItems.length - 1].end) : 0;
                return (
                  <>
                    {padTop > 0 && (
                      <tr aria-hidden="true"><td colSpan={13} style={{ height: padTop, padding: 0, border: 0 }} /></tr>
                    )}
                    {vItems.map((vRow) => {
                      const e = paginatedEmployees[vRow.index];
                      const isGeocoded = e.home_lat != null && e.home_lng != null;
                      const isFemale = e.gender === "F";
                      const isPregnant = !!e.eligibility?.pregnant;
                      const isVip = !!e.eligibility?.vip;
                      const isMedical = !!e.eligibility?.special_need;

                      return (
                        <tr key={e.id} style={{ opacity: e.active === 0 ? 0.6 : 1, borderBottom: "1px solid var(--line, #e2e8f0)" }}>
                          {/* Row Checkbox */}
                          <td style={{ textAlign: "center", padding: "4px 4px" }}>
                            <input
                              type="checkbox"
                              checked={selectedEmpIds.has(e.id)}
                              onChange={(ev) => {
                                const next = new Set(selectedEmpIds);
                                if (ev.target.checked) next.add(e.id);
                                else next.delete(e.id);
                                setSelectedEmpIds(next);
                              }}
                            />
                          </td>

                          {/* Code */}
                          <td style={{ fontWeight: 600, fontFamily: "monospace", fontSize: 11, padding: "4px 6px", whiteSpace: "nowrap" }}>
                            {e.emp_code}
                            {e.active === 0 && <span style={{ marginLeft: 3, fontSize: 8.5, color: "#991b1b", background: "#fef2f2", border: "1px solid #fecaca", padding: "0 3px", borderRadius: 3, fontWeight: 700 }}>INACTIVE</span>}
                          </td>

                          {/* Passenger Name */}
                          <td style={{ width: 125, maxWidth: 145, padding: "4px 6px", fontSize: 11 }}>
                            <div
                              style={{
                                fontWeight: e.name && !e.name.startsWith("Passenger (") ? 600 : 400,
                                color: e.name && !e.name.startsWith("Passenger (") ? "var(--text-1)" : "var(--text-3)",
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                              title={e.name || "Unassigned"}
                            >
                              {e.name && !e.name.startsWith("Passenger (") ? e.name : "—"}
                            </div>
                            {e.grade && <div style={{ fontSize: 9.5, color: "var(--text-3)" }}>Grade: {e.grade}</div>}
                          </td>

                          {/* Gender */}
                          <td style={{ textAlign: "center", padding: "4px 4px" }}>
                            <span
                              style={{
                                display: "inline-block",
                                padding: "1px 5px",
                                borderRadius: 3,
                                fontSize: 10,
                                fontWeight: 700,
                                background: isFemale ? "#fdf2f8" : "#f1f5f9",
                                color: isFemale ? "#be185d" : "#0f172a",
                                border: isFemale ? "1px solid #fbcfe8" : "1px solid #e2e8f0",
                              }}
                            >
                              {isFemale ? "F" : e.gender === "M" ? "M" : "—"}
                            </span>
                            {isFemale && (
                              <div style={{ fontSize: 8.5, color: "#be185d", marginTop: 1, fontWeight: 600 }}>
                                Escort Req.
                              </div>
                            )}
                          </td>

                          {/* Department */}
                          <td style={{ width: 85, padding: "4px 6px", fontSize: 11 }}>
                            <div style={{ fontWeight: 500, color: e.department ? "var(--text-1)" : "var(--text-3)" }}>
                              {e.department || "—"}
                            </div>
                          </td>

                          {/* Branch Campus (Clean Compact Short Display) */}
                          <td style={{ width: 125, maxWidth: 145, padding: "4px 6px", fontSize: 11 }}>
                            <div
                              style={{
                                fontWeight: 600,
                                color: "var(--text-1)",
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                              title={e.etms_site?.address ? `${e.etms_site.name}\n${e.etms_site.address}` : (e.etms_site?.name || "Main Campus")}
                            >
                              {(e.etms_site?.name || "Main Campus").replace(/^.*?-\s*/, "")}
                            </div>
                          </td>

                          {/* Contact */}
                          <td style={{ width: 100, padding: "4px 6px", fontSize: 11 }}>
                            {e.phone ? (
                              <div style={{ fontFamily: "monospace", fontWeight: 600 }}>{e.phone}</div>
                            ) : (
                              <span style={{ color: "var(--text-3)" }}>—</span>
                            )}
                            {e.email && (
                              <div style={{ fontSize: 9.5, color: "var(--text-3)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={e.email}>
                                {e.email}
                              </div>
                            )}
                          </td>

                          {/* Pickup Landmark & GPS */}
                          <td style={{ width: 180, maxWidth: 220, padding: "4px 6px", fontSize: 11 }}>
                            <div
                              style={{
                                color: "var(--text-1)",
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                marginBottom: 1,
                              }}
                              title={e.pickup_point || e.home_address || ""}
                            >
                              {e.pickup_point || e.home_address || <span style={{ color: "var(--text-3)" }}>—</span>}
                            </div>
                            {isGeocoded ? (
                              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                                <span style={{ fontSize: 9.5, fontFamily: "monospace", color: "#166534", fontWeight: 600 }}>
                                  {Number(e.home_lat).toFixed(4)}, {Number(e.home_lng).toFixed(4)}
                                  <span
                                    onClick={() => setEditing(e)}
                                    title="Click to update GPS coordinates / Google Maps link"
                                    style={{
                                      marginLeft: 5,
                                      fontSize: 9,
                                      fontWeight: 800,
                                      padding: "1px 5px",
                                      borderRadius: 4,
                                      cursor: "pointer",
                                      background: bunchedIdSet.has(e.id) ? "rgba(245, 158, 11, 0.14)" : "rgba(22, 163, 74, 0.12)",
                                      color: bunchedIdSet.has(e.id) ? "#b45309" : "#15803d",
                                    }}
                                  >
                                    {bunchedIdSet.has(e.id) ? "AREA_APPROX" : "EXACT"}
                                  </span>
                                </span>
                                <a
                                  href={mapsHref(e.home_lat, e.home_lng)}
                                  target="_blank"
                                  rel="noreferrer"
                                  style={{ fontSize: 10, color: "var(--brand)", fontWeight: 600 }}
                                >
                                  Map
                                </a>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setGeoEmp(e)}
                                style={{
                                  background: "#fffbeb",
                                  color: "#92400e",
                                  border: "1px solid #fde68a",
                                  borderRadius: 3,
                                  padding: "1px 5px",
                                  fontSize: 9,
                                  fontWeight: 600,
                                  cursor: "pointer",
                                }}
                              >
                                Geocode
                              </button>
                            )}
                          </td>

                          {/* Shift Window */}
                          <td style={{ width: 105, textAlign: "center", padding: "4px 4px", fontSize: 11 }}>
                            {e.shift_time ? (
                              <div style={{ fontWeight: 650, fontFamily: "monospace", color: "var(--text-1, #0f172a)" }}>
                                {e.shift_time}
                              </div>
                            ) : (
                              <span style={{ color: "var(--text-3)" }}>—</span>
                            )}
                          </td>

                          {/* Commute Direction (IN / OUT) */}
                          <td style={{ width: 75, textAlign: "center", padding: "4px 4px" }}>
                            {e.shift_direction ? (
                              <span
                                style={{
                                  fontSize: 9,
                                  padding: "2px 6px",
                                  borderRadius: 4,
                                  background: e.shift_direction === "login" ? "#ecfdf5" : "#f1f5f9",
                                  color: e.shift_direction === "login" ? "#065f46" : "#334155",
                                  border: `1px solid ${e.shift_direction === "login" ? "#a7f3d0" : "#cbd5e1"}`,
                                  fontWeight: 750,
                                  textTransform: "uppercase",
                                  letterSpacing: "0.03em",
                                }}
                              >
                                {e.shift_direction === "login" ? "IN (Pickup)" : "OUT (Drop)"}
                              </span>
                            ) : (
                              <span style={{ color: "var(--text-3)", fontSize: 10 }}>—</span>
                            )}
                          </td>

                          {/* Vehicle Sizing (Clean Monochromatic / Auto Dynamic) */}
                          <td style={{ width: 80, textAlign: "center", padding: "4px 4px" }}>
                            {e.eligibility?.vehicle_type || e.vehicle_type ? (
                              <span
                                style={{
                                  fontSize: 9,
                                  padding: "2px 5px",
                                  borderRadius: 3,
                                  background: "#f8fafc",
                                  color: "#0f172a",
                                  fontWeight: 700,
                                  border: "1px solid #cbd5e1",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 4,
                                  fontFamily: "monospace",
                                }}
                                title={`Mandated: ${e.eligibility?.vehicle_type || e.vehicle_type}`}
                              >
                                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.5 2.8C2.1 11.1 2 11.5 2 12v4c0 .6.4 1 1 1h2" />
                                  <circle cx="7" cy="17" r="2" />
                                  <path d="M9 17h6" />
                                  <circle cx="17" cy="17" r="2" />
                                </svg>
                                {String(e.eligibility?.vehicle_type || e.vehicle_type).replace(/_SEATER/g, "S").replace(/_/g, " ")}
                              </span>
                            ) : (
                              <span
                                style={{
                                  fontSize: 8.5,
                                  padding: "2px 5px",
                                  borderRadius: 3,
                                  background: "#f1f5f9",
                                  color: "#475569",
                                  fontWeight: 650,
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 3,
                                }}
                                title="Dynamic Auto-Sizing by AI"
                              >
                                Auto (AI)
                              </span>
                            )}
                          </td>

                          {/* Special Care */}
                          <td style={{ width: 85, padding: "4px 4px", fontSize: 10 }}>
                            {isPregnant && (
                              <span style={{ background: "#fdf4ff", color: "#86198f", border: "1px solid #f0abfc", padding: "1px 4px", borderRadius: 3, fontWeight: 700, marginRight: 2 }}>
                                Expectant
                              </span>
                            )}
                            {isMedical && (
                              <span style={{ background: "#fffbeb", color: "#92400e", border: "1px solid #fde68a", padding: "1px 4px", borderRadius: 3, fontWeight: 700, marginRight: 2 }}>
                                Medical
                              </span>
                            )}
                            {isVip && (
                              <span style={{ background: "#f0fdf4", color: "#166534", border: "1px solid #bbf7d0", padding: "1px 4px", borderRadius: 3, fontWeight: 700, marginRight: 2 }}>
                                VIP
                              </span>
                            )}
                            {!isPregnant && !isMedical && !isVip && (
                              <span style={{ color: "var(--text-3)" }}>Standard</span>
                            )}
                          </td>

                          {/* Actions (Normal non-sticky column) */}
                          <td style={{ width: 80, textAlign: "right", whiteSpace: "nowrap", padding: "4px 6px" }}>
                            <button
                              type="button"
                              onClick={() => setEditEmp(e)}
                              className="etms-btn etms-btn--ghost"
                              style={{
                                fontSize: 10.5,
                                padding: "2px 6px",
                                borderRadius: 3,
                                marginRight: 3,
                              }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeactivate(e)}
                              className="etms-btn"
                              style={{
                                fontSize: 10.5,
                                padding: "2px 5px",
                                borderRadius: 3,
                                background: "#fef2f2",
                                color: "#b91c1c",
                                borderColor: "#fecaca",
                              }}
                              title="Deactivate passenger"
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {padBottom > 0 && (
                      <tr aria-hidden="true"><td colSpan={11} style={{ height: padBottom, padding: 0, border: 0 }} /></tr>
                    )}
                  </>
                );
              })()}
            </tbody>
          </table>
          </div>

        {/* SMART PAGINATION CONTROLS (10, 25, 50, 100) */}
        {totalFiltered > 0 && (
          <div
            style={{
              marginTop: 14,
              padding: "10px 16px",
              background: "var(--surface)",
              border: "1px solid var(--line)",
              borderRadius: 10,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 12,
              boxShadow: "0 1px 4px rgba(0,0,0,0.02)",
            }}
          >
            {/* Left: Summary text */}
            <div style={{ fontSize: 12.5, color: "var(--text-2)" }}>
              Showing{" "}
              <strong>
                {totalFiltered === 0 ? 0 : (validPage - 1) * pageSize + 1}
              </strong>{" "}
              to{" "}
              <strong>
                {Math.min(validPage * pageSize, totalFiltered)}
              </strong>{" "}
              of <strong>{totalFiltered}</strong> passenger(s)
              {totalFiltered !== allEmployees.length && (
                <span style={{ color: "var(--text-3)", marginLeft: 6 }}>
                  (filtered from {allEmployees.length} total)
                </span>
              )}
            </div>

            {/* Right: Page Size Selector & Navigation Buttons */}
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              {/* Customizable Page Size Dropdown */}
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.5, color: "var(--text-3)", fontWeight: 700 }}>Show:</span>
                <select
                  className="etms-select"
                  style={{
                    padding: "4px 8px",
                    fontSize: 12,
                    fontWeight: 700,
                    height: 32,
                    minWidth: 72,
                    borderRadius: 6,
                  }}
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
                <span style={{ fontSize: 11.5, color: "var(--text-3)" }}>per page</span>
              </div>

              {/* Navigation Buttons */}
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ padding: "4px 9px", fontSize: 11.5, height: 32, fontWeight: 700 }}
                  disabled={validPage <= 1}
                  onClick={() => setCurrentPage(1)}
                  title="First Page"
                >
                  ⏮ First
                </button>
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ padding: "4px 9px", fontSize: 11.5, height: 32, fontWeight: 700 }}
                  disabled={validPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  title="Previous Page"
                >
                  ◀ Prev
                </button>

                {/* Page Number Chips */}
                <div style={{ display: "flex", alignItems: "center", gap: 3, margin: "0 4px" }}>
                  {Array.from({ length: totalPages }).map((_, idx) => {
                    const pageNum = idx + 1;
                    if (
                      pageNum === 1 ||
                      pageNum === totalPages ||
                      Math.abs(pageNum - validPage) <= 1
                    ) {
                      const isActive = pageNum === validPage;
                      return (
                        <button
                          key={pageNum}
                          type="button"
                          onClick={() => setCurrentPage(pageNum)}
                          style={{
                            minWidth: 30,
                            height: 32,
                            padding: "0 6px",
                            borderRadius: 6,
                            border: isActive ? "1px solid var(--ink)" : "1px solid var(--line)",
                            background: isActive ? "var(--ink)" : "var(--surface-2)",
                            color: isActive ? "#ffffff" : "var(--ink)",
                            fontWeight: isActive ? 800 : 600,
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          {pageNum}
                        </button>
                      );
                    } else if (
                      pageNum === validPage - 2 ||
                      pageNum === validPage + 2
                    ) {
                      return (
                        <span key={pageNum} style={{ padding: "0 3px", color: "var(--text-3)", fontSize: 12 }}>
                          …
                        </span>
                      );
                    }
                    return null;
                  })}
                </div>

                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ padding: "4px 9px", fontSize: 11.5, height: 32, fontWeight: 700 }}
                  disabled={validPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  title="Next Page"
                >
                  Next ▶
                </button>
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ padding: "4px 9px", fontSize: 11.5, height: 32, fontWeight: 700 }}
                  disabled={validPage >= totalPages}
                  onClick={() => setCurrentPage(totalPages)}
                  title="Last Page"
                >
                  Last ⏭
                </button>
              </div>
            </div>
          </div>
        )}
        </>
      )}

      {/* ===================== MODALS ===================== */}
      {/* 1. Add Employee Modal */}
      {addOpen && (
        <EmployeeFormModal
          title="Add New Employee"
          customerId={cust.customerId}
          onClose={() => setAddOpen(false)}
          onDone={() => {
            setAddOpen(false);
            reload();
          }}
          setErr={setErr}
        />
      )}

      {/* 2. Edit Employee Modal */}
      {editEmp && (
        <EmployeeFormModal
          title={`Edit Employee · ${editEmp.emp_code}`}
          initial={editEmp}
          customerId={cust.customerId}
          onClose={() => setEditEmp(null)}
          onDone={() => {
            setEditEmp(null);
            reload();
          }}
          setErr={setErr}
        />
      )}

      {/* 3. Quick Safe-Spot Geocoding Modal */}
      {fixPinTarget && (
        <Modal
          title={`Fix Pin · ${fixPinTarget.name} (${fixPinTarget.emp_code})`}
          onClose={() => setFixPinTarget(null)}
          actions={
            <button
              type="button"
              className="btn primary"
              disabled={fixPinCoords.saving}
              onClick={async () => {
                setFixPinCoords((c) => ({ ...c, saving: true }));
                try {
                  await api(`/etms/employees/${fixPinTarget.id}/location`, {
                    method: "PATCH",
                    body: {
                      home_lat: Number(fixPinCoords.lat),
                      home_lng: Number(fixPinCoords.lng),
                      applyToSameLandmark: fixPinCoords.applySame,
                    },
                  });
                  setFixPinTarget(null);
                  reload?.();
                } catch (err) {
                  alert("Failed to update pin: " + err.message);
                  setFixPinCoords((c) => ({ ...c, saving: false }));
                }
              }}
            >
              {fixPinCoords.saving ? "Saving..." : "Save Exact Pin"}
            </button>
          }
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ fontSize: 12, color: "var(--text-2)" }}>
              Landmark: <strong>{fixPinTarget.home_address || "—"}</strong>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5, fontWeight: 600 }}>
                Latitude
                <input
                  className="etms-input"
                  type="number"
                  step="0.000001"
                  value={fixPinCoords.lat}
                  onChange={(ev) => setFixPinCoords((c) => ({ ...c, lat: ev.target.value }))}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5, fontWeight: 600 }}>
                Longitude
                <input
                  className="etms-input"
                  type="number"
                  step="0.000001"
                  value={fixPinCoords.lng}
                  onChange={(ev) => setFixPinCoords((c) => ({ ...c, lng: ev.target.value }))}
                />
              </label>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={fixPinCoords.applySame}
                onChange={(ev) => setFixPinCoords((c) => ({ ...c, applySame: ev.target.checked }))}
              />
              <span>Apply this pin to all employees with the same Landmark 1</span>
            </label>
          </div>
        </Modal>
      )}

      {geoEmp && (
        <GeocodeModal
          emp={geoEmp}
          onClose={() => setGeoEmp(null)}
          onDone={() => {
            setGeoEmp(null);
            reload();
          }}
          setErr={setErr}
        />
      )}

      {/* 4. Smart Bulk Shift Assignment Modal for Specific Employees (e.g. 50 out of 300) */}
      {bulkShiftModalOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 23, 42, 0.6)",
            backdropFilter: "blur(4px)",
            zIndex: 99999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !bulkBusy) setBulkShiftModalOpen(false);
          }}
        >
          <div
            style={{
              background: "var(--surface, #ffffff)",
              borderRadius: 12,
              border: "1px solid var(--line, #e2e8f0)",
              width: "100%",
              maxWidth: 520,
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 10px 10px -5px rgba(0, 0, 0, 0.08)",
              overflow: "hidden",
            }}
          >
            {/* Modal Header */}
            <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--line, #e2e8f0)", background: "var(--surface-sunken, #f8fafc)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 18 }}></span>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--ink, #0f172a)" }}>
                    Assign Shift to {selectedEmpIds.size} Selected Employees
                  </h3>
                  <div style={{ fontSize: 11.5, color: "var(--text-3, #64748b)", marginTop: 2 }}>
                    Update shifts in bulk &amp; automatically generate their weekly commute rides
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBulkShiftModalOpen(false)}
                disabled={bulkBusy}
                style={{ background: "none", border: "none", fontSize: 18, color: "var(--text-3, #64748b)", cursor: "pointer", padding: "2px 6px" }}
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-2, #475569)", textTransform: "uppercase", letterSpacing: "0.03em", display: "block", marginBottom: 6 }}>
                  Select Registered Shift:
                </label>
                <select
                  className="etms-select"
                  value={bulkShiftCode}
                  onChange={(e) => {
                    setBulkShiftCode(e.target.value);
                    if (e.target.value) setBulkCustomTime("");
                  }}
                  style={{ width: "100%", fontSize: 12.5, fontWeight: 600, padding: "8px 10px" }}
                >
                  <option value="">-- Choose from Master Shifts --</option>
                  {registeredShifts.map((s) => (
                    <option key={s.id} value={s.code}>
                      {s.name} ({s.code}) · {s.direction?.toUpperCase()} {s.logout_time || s.login_time || ""}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ flex: 1, height: 1, background: "var(--line, #e2e8f0)" }} />
                <span style={{ fontSize: 11, color: "var(--text-3, #64748b)", fontWeight: 600, textTransform: "uppercase" }}>OR Custom Timing</span>
                <div style={{ flex: 1, height: 1, background: "var(--line, #e2e8f0)" }} />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: 10 }}>
                <div>
                  <label style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-2, #475569)", textTransform: "uppercase", letterSpacing: "0.03em", display: "block", marginBottom: 6 }}>
                    Shift Window (e.g. 10:00 to 19:00):
                  </label>
                  <input
                    type="text"
                    className="input"
                    placeholder="10:00 to 19:00 or 02:30"
                    value={bulkCustomTime}
                    onChange={(e) => {
                      setBulkCustomTime(e.target.value);
                      if (e.target.value) setBulkShiftCode("");
                    }}
                    style={{ fontSize: 12, padding: "7px 10px", width: "100%" }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-2, #475569)", textTransform: "uppercase", letterSpacing: "0.03em", display: "block", marginBottom: 6 }}>
                    Direction:
                  </label>
                  <select
                    className="etms-select"
                    value={bulkShiftDir}
                    onChange={(e) => setBulkShiftDir(e.target.value)}
                    style={{ width: "100%", fontSize: 12, padding: "7px 10px" }}
                  >
                    <option value="logout">LOGOUT (Drop Ride)</option>
                    <option value="login">LOGIN (Pickup Ride)</option>
                    <option value="both">BOTH (Pickup &amp; Drop)</option>
                  </select>
                </div>
              </div>

              {/* Smart Auto-Generate Roster Toggle */}
              <div
                style={{
                  background: "#f0fdf4",
                  border: "1px solid #bbf7d0",
                  borderRadius: 8,
                  padding: "10px 14px",
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 10,
                  marginTop: 4,
                }}
              >
                <input
                  type="checkbox"
                  id="bulkGenCheck"
                  checked={bulkGenRoster}
                  onChange={(e) => setBulkGenRoster(e.target.checked)}
                  style={{ marginTop: 2, cursor: "pointer" }}
                />
                <label htmlFor="bulkGenCheck" style={{ cursor: "pointer", fontSize: 12, color: "#166534" }}>
                  <strong style={{ display: "block", color: "#14532d", marginBottom: 2 }}>
                    Auto-Generate Monday–Friday Commute Rosters Immediately
                  </strong>
                  Automatically creates active weekday rides for these {selectedEmpIds.size} employees so they are ready in Roster &amp; Shifts Master without manual clicks.
                </label>
              </div>
            </div>

            {/* Modal Actions */}
            <div style={{ padding: "12px 20px", borderTop: "1px solid var(--line, #e2e8f0)", background: "var(--surface-sunken, #f8fafc)", display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button
                type="button"
                className="etms-btn etms-btn--ghost"
                onClick={() => setBulkShiftModalOpen(false)}
                disabled={bulkBusy}
                style={{ fontSize: 12, padding: "6px 14px" }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn"
                onClick={handleBulkAssignShift}
                disabled={bulkBusy || (!bulkShiftCode && !bulkCustomTime)}
                style={{
                  background: "#0284c7",
                  color: "#ffffff",
                  fontSize: 12.5,
                  fontWeight: 700,
                  padding: "6px 18px",
                  borderRadius: 6,
                  cursor: bulkBusy ? "wait" : "pointer",
                }}
              >
                {bulkBusy ? "Applying Shifts…" : `Apply Shift (${selectedEmpIds.size} Employees)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Import studio launched in full-page mode above */}
    </>
  );
}

// ============================================================================
// EMPLOYEE ADD / EDIT MODAL
// ============================================================================
function EmployeeFormModal({ title, initial = null, customerId, onClose, onDone, setErr }) {
  const isEdit = !!initial?.id;
  const [sites, setSites] = useState([]);
  const [f, setF] = useState({
    emp_code: initial?.emp_code || "",
    name: initial?.name || "",
    site_id: initial?.site_id ? String(initial.site_id) : "",
    gender: initial?.gender || "M",
    phone: initial?.phone || "",
    email: initial?.email || "",
    department: initial?.department || "",
    grade: initial?.grade || "",
    home_address: initial?.home_address || "",
    home_lat: initial?.home_lat != null && initial?.home_lat !== "" ? Number(initial.home_lat).toFixed(6) : "",
    home_lng: initial?.home_lng != null && initial?.home_lng !== "" ? Number(initial.home_lng).toFixed(6) : "",
    pickup_point: initial?.pickup_point || "",
    shift_code: initial?.shift_code || "",
    shift_time: initial?.shift_time || "",
    shift_direction: initial?.shift_direction || "",
    pregnant: initial?.eligibility?.pregnant || false,
    special_need: initial?.eligibility?.special_need || false,
    vip: initial?.eligibility?.vip || false,
    ec_name: initial?.emergency_contact?.name || "",
    ec_relation: initial?.emergency_contact?.relation || "",
    ec_phone: initial?.emergency_contact?.phone || "",
  });

  useEffect(() => {
    if (customerId) {
      api(`/etms/sites?customer_id=${customerId}`)
        .then((res) => {
          const list = res.sites || [];
          setSites(list);
          if (list.length > 0 && !f.site_id) {
            setF((prev) => ({ ...prev, site_id: String(list[0].id) }));
          }
        })
        .catch(() => {});
    }
  }, [customerId]);

  const selectedSite = sites.find((s) => String(s.id) === String(f.site_id)) || sites[0];

  // 3 Smart Location Methods: 'maps_link' | 'address' | 'coords'
  const [locationMethod, setLocationMethod] = useState("maps_link");
  const [mapsUrlInput, setMapsUrlInput] = useState("");
  const [coordPasteInput, setCoordPasteInput] = useState("");
  const [geoNotice, setGeoNotice] = useState(null);
  const [resolving, setResolving] = useState(false);
  const [saving, setSaving] = useState(false);

  const up = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const toggle = (k) => () => setF({ ...f, [k]: !f[k] });

  // METHOD 1: Smart Google Maps URL & Rooftop Pin Extractor
  const parseAndApplyMapsUrl = async (val) => {
    if (!val || typeof val !== "string") return;
    const clean = val.trim();
    if (!clean) return;

    // Pattern 1: !3d23.2450514!4d72.6425882 (Exact Rooftop Pin)
    const m3d = clean.match(/!3d([0-9.-]+)!4d([0-9.-]+)/);
    // Pattern 2: ?q=23.2450514,72.6425882 or /place/23.2450514,72.6425882
    const mq = clean.match(/(?:q=|\/place\/)([0-9.-]+),([0-9.-]+)/);
    // Pattern 3: @23.2450514,72.6425882
    const mat = clean.match(/@([0-9.-]+),([0-9.-]+)/);
    const lat = m3d ? m3d[1] : mq ? mq[1] : mat ? mat[1] : null;
    const lng = m3d ? m3d[2] : mq ? mq[2] : mat ? mat[2] : null;

    // Extract Clean Place Name from URL if available
    const mtitle = clean.match(/\/place\/([^/@?]+)/);
    let placeName = "";
    if (mtitle) {
      placeName = decodeURIComponent(mtitle[1].replace(/\+/g, " "));
      if (placeName.includes("|")) placeName = placeName.split("|")[0].trim() + ", Sector 24, Gandhinagar";
    }

    if (lat && lng) {
      const formattedLat = Number(lat).toFixed(6);
      const formattedLng = Number(lng).toFixed(6);
      const finalAddr = placeName || f.home_address || "Unity PG, Sector 24, Gandhinagar";
      setF((curr) => ({
        ...curr,
        home_lat: formattedLat,
        home_lng: formattedLng,
        home_address: curr.home_address || finalAddr,
        pickup_point: curr.pickup_point || finalAddr,
      }));
      setGeoNotice({
        type: "ok",
        text: `✓ Rooftop GPS Locked: ${formattedLat}, ${formattedLng}${placeName ? ` (${placeName})` : ""}`,
      });
      return;
    }

    // Server-side fallback for short links (maps.app.goo.gl, etc.)
    setResolving(true);
    setGeoNotice({ type: "info", text: "Resolving link with Google Maps service…" });
    try {
      const res = await api(`/etms/employees/resolve-address`, { method: "POST", body: { address: clean } });
      if (res?.geocoded) {
        const formattedLat = Number(res.geocoded.lat).toFixed(6);
        const formattedLng = Number(res.geocoded.lng).toFixed(6);
        setF((curr) => ({
          ...curr,
          home_lat: formattedLat,
          home_lng: formattedLng,
          home_address: curr.home_address || res.geocoded.formatted || "Unity PG, Sector 24, Gandhinagar",
          pickup_point: curr.pickup_point || res.geocoded.formatted || "Unity PG, Sector 24, Gandhinagar",
        }));
        setGeoNotice({
          type: "ok",
          text: `✓ Rooftop GPS Extracted: ${formattedLat}, ${formattedLng}`,
        });
      } else {
        setGeoNotice({
          type: "err",
          text: "Could not extract coordinates from this link. Try copying full URL or use Method 2 or 3.",
        });
      }
    } catch (e) {
      setGeoNotice({ type: "err", text: "Link resolution error: " + e.message });
    } finally {
      setResolving(false);
    }
  };

  // METHOD 2: Address Geocoding (OpenStreetMap / Google Geocode)
  const handleResolveCoords = async () => {
    if (!f.home_address.trim()) {
      alert("Please enter a street address or society name to resolve coordinates.");
      return;
    }
    // If user pasted a Google Maps link in the address field
    if (f.home_address.includes("google.com/maps") || f.home_address.includes("goo.gl") || f.home_address.includes("!3d")) {
      await parseAndApplyMapsUrl(f.home_address);
      return;
    }

    setResolving(true);
    setGeoNotice({ type: "info", text: "Geocoding address across India mapping database…" });
    try {
      const endpoint = isEdit ? `/etms/employees/${initial.id}/geocode` : `/etms/employees/resolve-address`;
      const res = await api(endpoint, { method: "POST", body: { address: f.home_address } });
      if (res?.geocoded) {
        const formattedLat = Number(res.geocoded.lat).toFixed(6);
        const formattedLng = Number(res.geocoded.lng).toFixed(6);
        setF((curr) => ({
          ...curr,
          home_lat: formattedLat,
          home_lng: formattedLng,
          pickup_point: res.geocoded.formatted || curr.pickup_point || curr.home_address,
        }));
        setGeoNotice({
          type: "ok",
          text: `✓ Geocoded: ${formattedLat}, ${formattedLng} (Source: ${res.geocoded.source || "Deterministic Geocoder"})`,
        });
      } else {
        setGeoNotice({
          type: "err",
          text: "Unable to find coordinates for this address. You can paste Maps link in Method 1 or enter Lat/Lng in Method 3.",
        });
      }
    } catch (e) {
      setGeoNotice({ type: "err", text: "Geocoding notice: " + e.message });
    } finally {
      setResolving(false);
    }
  };

  // METHOD 3: Direct Latitude & Longitude Input / Quick Paste
  const handleApplyCoordPaste = () => {
    if (!coordPasteInput.trim()) return;
    const m = coordPasteInput.match(/([0-9.-]+)\s*,\s*([0-9.-]+)/);
    if (m) {
      const lat = Number(m[1]).toFixed(6);
      const lng = Number(m[2]).toFixed(6);
      setF((curr) => ({
        ...curr,
        home_lat: lat,
        home_lng: lng,
      }));
      setGeoNotice({
        type: "ok",
        text: `✓ Applied Exact Coordinates: ${lat}, ${lng}`,
      });
      setCoordPasteInput("");
    } else {
      setGeoNotice({
        type: "err",
        text: "Please enter in format: latitude, longitude (e.g. 23.245051, 72.642588)",
      });
    }
  };

  const handleSave = async () => {
    if (!f.emp_code.trim() || !f.name.trim()) {
      alert("Employee Code and Name are required.");
      return;
    }
    setSaving(true);
    const body = {
      customer_id: customerId,
      site_id: f.site_id ? Number(f.site_id) : null,
      emp_code: f.emp_code.trim(),
      name: f.name.trim(),
      gender: f.gender,
      phone: f.phone.trim() || null,
      email: f.email.trim() || null,
      department: f.department.trim() || null,
      grade: f.grade.trim() || null,
      home_address: f.home_address.trim() || null,
      home_lat: f.home_lat !== "" ? Number(f.home_lat) : null,
      home_lng: f.home_lng !== "" ? Number(f.home_lng) : null,
      pickup_point: f.pickup_point.trim() || f.home_address.trim() || null,
      pickup_lat: f.home_lat !== "" ? Number(f.home_lat) : null,
      pickup_lng: f.home_lng !== "" ? Number(f.home_lng) : null,
      shift_code: f.shift_code.trim() || null,
      shift_time: f.shift_time.trim() || null,
      shift_direction: f.shift_direction || null,
      eligibility: {
        pregnant: f.pregnant,
        special_need: f.special_need,
        vip: f.vip,
        night_eligible: f.gender === "F",
      },
      emergency_contact: f.ec_name || f.ec_phone ? {
        name: f.ec_name.trim(),
        relation: f.ec_relation.trim(),
        phone: f.ec_phone.trim(),
      } : null,
    };

    try {
      if (isEdit) {
        await api(`/etms/employees/${initial.id}`, { method: "PATCH", body });
      } else {
        await api("/etms/employees", { method: "POST", body });
      }
      onDone();
    } catch (e) {
      alert("Save failed: " + e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      wide
      actions={
        <button className="btn" style={{ background: "var(--wl-primary, var(--brand, #ea580c))", color: "var(--surface)", fontWeight: 700 }} onClick={handleSave} disabled={saving}>
          {saving ? "Saving…" : "Save Employee Profile"}
        </button>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        {/* Work Office Campus / Sub-Branch */}
        <div className="field-block" style={{ gridColumn: "1 / -1", background: "var(--surface-2)", padding: "12px 14px", borderRadius: 8, border: "1px solid var(--line)" }}>
          <label style={{ fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
            <span>Work Office Campus / Drop-off Sub-Branch *</span>
            {selectedSite && (
              <span style={{ fontSize: 11, fontWeight: 600, color: "var(--brand)" }}>
                Hub: {selectedSite.address || selectedSite.name}
              </span>
            )}
          </label>
          <select
            className="etms-select"
            value={f.site_id}
            onChange={up("site_id")}
            style={{ width: "100%", fontWeight: 600, fontSize: 13 }}
          >
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.address || "Main Campus"}
              </option>
            ))}
          </select>
          <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 4 }}>
            Morning Login Cabs will drop this employee at this office campus. Evening Logout Cabs will pick up from here.
          </div>
        </div>

        {/* Basic Info */}
        <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label>Employee Code *</label>
          <input className="etms-input" value={f.emp_code} onChange={up("emp_code")} placeholder="e.g. EMP-106" disabled={isEdit} />
        </div>

        <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label>Full Name *</label>
          <input className="etms-input" value={f.name} onChange={up("name")} placeholder="e.g. Ananya Patel" />
        </div>

        <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label>Gender & Night Safety Rule *</label>
          <select className="etms-select" value={f.gender} onChange={up("gender")}>
            <option value="M">Male (M)</option>
            <option value="F">Female (F) — Night Escort Mandated</option>
            <option value="O">Other (O)</option>
            <option value="U">Unspecified</option>
          </select>
        </div>

        <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label>Mobile Phone (10 Digits)</label>
          <input className="etms-input" value={f.phone} onChange={up("phone")} placeholder="e.g. 9876543210" />
        </div>

        <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label>Corporate Email</label>
          <input className="etms-input" type="email" value={f.email} onChange={up("email")} placeholder="e.g. user@company.com" />
        </div>

        <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label>Department</label>
          <input className="etms-input" value={f.department} onChange={up("department")} placeholder="e.g. Operations, IT, QA, Finance" />
        </div>
      </div>

      {/* =====================================================================
          SHIFT ASSIGNMENT SECTION — links employee to their shift for route auto-matching
      ===================================================================== */}
      <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
        <div style={{ marginBottom: 10 }}>
          <h4 style={{ margin: 0, fontSize: 13.5, fontWeight: 700, color: "var(--text-1)", display: "flex", alignItems: "center", gap: 6 }}>
            Shift Assignment
          </h4>
          <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
            Link this employee to their regular shift — used for auto route-matching with the schedule Excel.
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
          <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label>Shift Code</label>
            <select className="etms-select" value={f.shift_code} onChange={up("shift_code")}>
              <option value="">— Not Assigned —</option>
              <option value="MOR-0700">MOR-0700 · Morning (07:00)</option>
              <option value="GEN-0900">GEN-0900 · General (09:00)</option>
              <option value="EVE-1800">EVE-1800 · Evening (18:00)</option>
              <option value="NIGHT-2200">NIGHT-2200 · Night (22:00)</option>
              <option value="NIGHT-0230">NIGHT-0230 · Late Night (02:30)</option>
              {f.shift_code && !["MOR-0700", "GEN-0900", "EVE-1800", "NIGHT-2200", "NIGHT-0230"].includes(f.shift_code) && (
                <option value={f.shift_code}>{f.shift_code} · Assigned Shift</option>
              )}
            </select>
          </div>

          <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label>Shift Time Label</label>
            <input
              className="etms-input"
              value={f.shift_time}
              onChange={up("shift_time")}
              placeholder="e.g. 2:30, 09:00, 22:00"
              title="Must match boss's Excel 'Shift Type/Time' column exactly"
            />
            <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 3 }}>
              Must match Excel "Shift Type/Time" value exactly
            </div>
          </div>

          <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label>Direction</label>
            <select className="etms-select" value={f.shift_direction} onChange={up("shift_direction")}>
              <option value="">— Not Assigned —</option>
              <option value="login">LOGIN — Pickup from home → Office</option>
              <option value="logout">LOGOUT — Office → Drop at home</option>
              <option value="both">BOTH — Login + Logout</option>
            </select>
          </div>
        </div>
        {f.shift_code && (
          <div style={{
            marginTop: 8, padding: "7px 10px", borderRadius: 6,
            background: "rgba(37, 99, 235, 0.07)", border: "1px solid rgba(37, 99, 235, 0.2)",
            fontSize: 11, color: "var(--brand, #2563eb)", fontWeight: 600,
            display: "flex", alignItems: "center", gap: 6,
          }}>
            <span>✓</span>
            {f.shift_code}
            {f.shift_time ? ` · ${f.shift_time}` : ""}
            {f.shift_direction ? ` · ${f.shift_direction.toUpperCase()}` : ""}
            {" "}— This employee will be matched to routes with these shift parameters.
          </div>
        )}
      </div>

      {/* =====================================================================
          3 SMART LOCATION METHODS SECTION
      ===================================================================== */}
      <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
          <div>
            <h4 style={{ margin: 0, fontSize: 13.5, fontWeight: 700, color: "var(--text-1)", display: "flex", alignItems: "center", gap: 6 }}>
              Home Safe-Spot & GPS Geocoding
            </h4>
            <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>
              Choose any of 3 smart methods to lock or update the exact boarding spot. Never locked — relocate anytime!
            </div>
          </div>
        </div>

        {/* 3 Method Switcher Buttons */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 12 }}>
          <button
            type="button"
            onClick={() => setLocationMethod("maps_link")}
            style={{
              padding: "9px 12px",
              borderRadius: 8,
              border: locationMethod === "maps_link" ? "2px solid var(--brand, #2563eb)" : "1px solid var(--line)",
              background: locationMethod === "maps_link" ? "rgba(37, 99, 235, 0.08)" : "var(--surface)",
              color: locationMethod === "maps_link" ? "var(--brand, #2563eb)" : "var(--text-2)",
              cursor: "pointer",
              textAlign: "left",
              transition: "all 0.15s ease",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 12 }}>
              Method 1
            </div>
            <div style={{ fontSize: 11.5, fontWeight: 700, marginTop: 2, color: locationMethod === "maps_link" ? "var(--brand, #2563eb)" : "var(--text-1)" }}>
              Google Maps Link
            </div>
            <div style={{ fontSize: 10, color: "var(--ok, #10b981)", fontWeight: 700, marginTop: 2 }}>
              Rooftop High-Precision
            </div>
          </button>

          <button
            type="button"
            onClick={() => setLocationMethod("address")}
            style={{
              padding: "9px 12px",
              borderRadius: 8,
              border: locationMethod === "address" ? "2px solid var(--brand, #2563eb)" : "1px solid var(--line)",
              background: locationMethod === "address" ? "rgba(37, 99, 235, 0.08)" : "var(--surface)",
              color: locationMethod === "address" ? "var(--brand, #2563eb)" : "var(--text-2)",
              cursor: "pointer",
              textAlign: "left",
              transition: "all 0.15s ease",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 12 }}>
              Method 2
            </div>
            <div style={{ fontSize: 11.5, fontWeight: 700, marginTop: 2, color: locationMethod === "address" ? "var(--brand, #2563eb)" : "var(--text-1)" }}>
              Address Search
            </div>
            <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 2 }}>
              Society / Sector Geocode
            </div>
          </button>

          <button
            type="button"
            onClick={() => setLocationMethod("coords")}
            style={{
              padding: "9px 12px",
              borderRadius: 8,
              border: locationMethod === "coords" ? "2px solid var(--brand, #2563eb)" : "1px solid var(--line)",
              background: locationMethod === "coords" ? "rgba(37, 99, 235, 0.08)" : "var(--surface)",
              color: locationMethod === "coords" ? "var(--brand, #2563eb)" : "var(--text-2)",
              cursor: "pointer",
              textAlign: "left",
              transition: "all 0.15s ease",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 12 }}>
              Method 3
            </div>
            <div style={{ fontSize: 11.5, fontWeight: 700, marginTop: 2, color: locationMethod === "coords" ? "var(--brand, #2563eb)" : "var(--text-1)" }}>
              Direct Lat & Lng
            </div>
            <div style={{ fontSize: 10, color: "var(--text-3)", marginTop: 2 }}>
              Centimeter GPS Lock
            </div>
          </button>
        </div>

        {/* METHOD 1 PANEL: GOOGLE MAPS LINK */}
        {locationMethod === "maps_link" && (
          <div style={{ background: "var(--surface-sunken, rgba(0,0,0,0.02))", border: "1px solid var(--line)", borderRadius: 8, padding: 12, marginBottom: 10 }}>
            <div style={{ fontSize: 11.5, color: "var(--text-2)", marginBottom: 8 }}>
              <strong>Method 1: Direct Google Maps URL.</strong> Paste any Google Maps link from desktop or mobile share button. Rooftop coordinates and place name are extracted with centimeter precision.
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="etms-input"
                value={mapsUrlInput}
                onChange={(e) => {
                  setMapsUrlInput(e.target.value);
                  if (e.target.value.includes("google.com/maps") || e.target.value.includes("goo.gl") || e.target.value.includes("!3d")) {
                    parseAndApplyMapsUrl(e.target.value);
                  }
                }}
                placeholder="Paste Google Maps URL e.g. https://www.google.com/maps/place/Unity+PG/@23.2450514,72.6425882,16z... or maps.app.goo.gl/..."
                style={{ flex: 1, fontSize: 12 }}
              />
              <button
                type="button"
                className="btn"
                onClick={() => parseAndApplyMapsUrl(mapsUrlInput)}
                disabled={resolving || !mapsUrlInput.trim()}
                style={{
                  background: "var(--brand, #2563eb)",
                  color: "#fff",
                  whiteSpace: "nowrap",
                  fontSize: 12,
                  fontWeight: 700,
                  padding: "0 16px",
                }}
              >
                {resolving ? "Extracting…" : "Extract Rooftop Pin"}
              </button>
            </div>
            <div style={{ marginTop: 8 }}>
              <label style={{ fontSize: 11, fontWeight: 600, color: "var(--text-2)" }}>Address Label (Extracted or custom)</label>
              <input
                className="etms-input"
                value={f.home_address}
                onChange={up("home_address")}
                placeholder="e.g. Unity PG, Sector 24, Gandhinagar"
                style={{ marginTop: 2, fontSize: 12 }}
              />
            </div>
          </div>
        )}

        {/* METHOD 2 PANEL: ADDRESS GEOCODING */}
        {locationMethod === "address" && (
          <div style={{ background: "var(--surface-sunken, rgba(0,0,0,0.02))", border: "1px solid var(--line)", borderRadius: 8, padding: 12, marginBottom: 10 }}>
            <div style={{ fontSize: 11.5, color: "var(--text-2)", marginBottom: 8 }}>
              <strong>Method 2: Address Search Geocode.</strong> Type any society, landmark, sector, or city across India. OpenStreetMap / Google Geocoding resolves exact coordinates without random drift.
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="etms-input"
                value={f.home_address}
                onChange={up("home_address")}
                placeholder="e.g. Unity PG, Sector 24, Gandhinagar or Vastrapur Lake, Ahmedabad"
                style={{ flex: 1, fontSize: 12 }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleResolveCoords();
                  }
                }}
              />
              <button
                type="button"
                className="btn"
                onClick={handleResolveCoords}
                disabled={resolving || !f.home_address.trim()}
                style={{
                  background: "var(--ok-50, rgba(30, 142, 90, 0.1))",
                  border: "1px solid var(--ok, #10b981)",
                  color: "var(--ok, #059669)",
                  whiteSpace: "nowrap",
                  fontSize: 12,
                  fontWeight: 700,
                  padding: "0 16px",
                }}
              >
                {resolving ? "Geocoding…" : "Auto-Geocode"}
              </button>
            </div>
          </div>
        )}

        {/* METHOD 3 PANEL: DIRECT LAT / LNG */}
        {locationMethod === "coords" && (
          <div style={{ background: "var(--surface-sunken, rgba(0,0,0,0.02))", border: "1px solid var(--line)", borderRadius: 8, padding: 12, marginBottom: 10 }}>
            <div style={{ fontSize: 11.5, color: "var(--text-2)", marginBottom: 8 }}>
              <strong>Method 3: Direct Latitude & Longitude Input.</strong> Enter or paste GPS numbers directly. Perfect if you have GPS coordinates from mobile or site survey.
            </div>
            <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
              <input
                className="etms-input"
                value={coordPasteInput}
                onChange={(e) => setCoordPasteInput(e.target.value)}
                placeholder="Quick paste both e.g. 23.2450514, 72.6425882"
                style={{ flex: 1, fontSize: 12 }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleApplyCoordPaste();
                  }
                }}
              />
              <button
                type="button"
                className="btn"
                onClick={handleApplyCoordPaste}
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--line)",
                  fontSize: 12,
                  fontWeight: 700,
                  padding: "0 14px",
                  whiteSpace: "nowrap",
                }}
              >
                Apply
              </button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <label style={{ fontSize: 11, fontWeight: 700 }}>Safe-Spot Latitude (N)</label>
                <input
                  className="etms-input"
                  value={f.home_lat}
                  onChange={up("home_lat")}
                  placeholder="e.g. 23.245051"
                  style={{ fontSize: 12 }}
                />
              </div>
              <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <label style={{ fontSize: 11, fontWeight: 700 }}>Safe-Spot Longitude (E)</label>
                <input
                  className="etms-input"
                  value={f.home_lng}
                  onChange={up("home_lng")}
                  placeholder="e.g. 72.642588"
                  style={{ fontSize: 12 }}
                />
              </div>
            </div>
            <div style={{ marginTop: 8 }}>
              <label style={{ fontSize: 11, fontWeight: 600, color: "var(--text-2)" }}>Address Label</label>
              <input
                className="etms-input"
                value={f.home_address}
                onChange={up("home_address")}
                placeholder="e.g. Unity PG, Sector 24, Gandhinagar"
                style={{ marginTop: 2, fontSize: 12 }}
              />
            </div>
          </div>
        )}

        {/* Live Feedback Notice */}
        {geoNotice && (
          <div
            style={{
              padding: "7px 12px",
              borderRadius: 6,
              fontSize: 11.5,
              fontWeight: 600,
              marginBottom: 10,
              background:
                geoNotice.type === "ok"
                  ? "rgba(16, 185, 129, 0.1)"
                  : geoNotice.type === "err"
                  ? "rgba(239, 68, 68, 0.1)"
                  : "rgba(37, 99, 235, 0.1)",
              color:
                geoNotice.type === "ok"
                  ? "var(--ok, #059669)"
                  : geoNotice.type === "err"
                  ? "var(--bad, #dc2626)"
                  : "var(--brand, #2563eb)",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <span>{geoNotice.type === "ok" ? "✓" : geoNotice.type === "err" ? "" : ""}</span>
            <span>{geoNotice.text}</span>
          </div>
        )}

        {/* UNIFIED SAFE-SPOT STATUS & MAPS VERIFICATION BOX */}
        <div
          style={{
            padding: "11px 14px",
            borderRadius: 8,
            background: f.home_lat && f.home_lng ? "var(--ok-50, rgba(16, 185, 129, 0.08))" : "var(--warn-50, rgba(245, 158, 11, 0.08))",
            border: `1px solid ${f.home_lat && f.home_lng ? "var(--ok-50, rgba(16, 185, 129, 0.25))" : "var(--warn-50, rgba(245, 158, 11, 0.25))"}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 20 }}>
              {f.home_lat && f.home_lng ? "" : ""}
            </span>
            <div>
              <div style={{ fontWeight: 700, fontSize: 13, color: f.home_lat && f.home_lng ? "var(--ok, #059669)" : "var(--warn, #d97706)" }}>
                {f.home_lat && f.home_lng ? "Safe-Spot GPS Locked (Active Boarding Pin)" : "Safe-Spot Coordinates Required"}
              </div>
              <div style={{ fontSize: 11.5, color: "var(--text-2)", marginTop: 2 }}>
                {f.home_lat && f.home_lng
                  ? `GPS: ${Number(f.home_lat).toFixed(6)}, ${Number(f.home_lng).toFixed(6)} · ${f.home_address || "Address registered"}`
                  : "Choose any method above to lock the exact boarding spot for AI dispatch."}
              </div>
            </div>
          </div>

          {f.home_lat && f.home_lng && (
            <a
              href={`https://www.google.com/maps?q=${f.home_lat},${f.home_lng}`}
              target="_blank"
              rel="noreferrer"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 14px",
                borderRadius: 6,
                background: "var(--brand, #2563eb)",
                color: "#fff",
                fontSize: 12,
                fontWeight: 700,
                textDecoration: "none",
                boxShadow: "0 1px 3px rgba(0,0,0,0.15)",
                whiteSpace: "nowrap",
              }}
            >
              Verify on Google Maps ↗
            </a>
          )}
        </div>

        {/* Dynamic Relocation Note */}
        <div style={{ marginTop: 8, fontSize: 11, color: "var(--text-3)", display: "flex", alignItems: "center", gap: 6, lineHeight: 1.4 }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10" /><polyline points="1 20 1 14 7 14" /><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" /></svg>
          <span>
            <strong>Dynamic Relocation:</strong> Location is never locked. If this employee shifts or changes PG/house, simply update here anytime via any method. Live manifests and routing automatically sync.
          </span>
        </div>
      </div>

      {/* Special Care & Safety Flags */}
      <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
        <h4 style={{ margin: "0 0 10px 0", fontSize: 13, fontWeight: 700, color: "var(--text-1)" }}>
          Special Care & Priority Directives
        </h4>

        <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" className="etms-checkbox" checked={f.pregnant} onChange={toggle("pregnant")} />
            <span>Expectant Mother (Doorstep priority & smooth driving)</span>
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" className="etms-checkbox" checked={f.special_need} onChange={toggle("special_need")} />
            <span>Differently Abled / Medical Priority</span>
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" className="etms-checkbox" checked={f.vip} onChange={toggle("vip")} />
            <span>Executive / VIP Doorstep Routing</span>
          </label>
        </div>
      </div>

      {/* Emergency Contact */}
      <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
        <h4 style={{ margin: "0 0 10px 0", fontSize: 13, fontWeight: 700, color: "var(--text-1)" }}>
          Emergency Next-of-Kin Contact (SOS Protocol)
        </h4>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
          <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label>Contact Name</label>
            <input className="etms-input" value={f.ec_name} onChange={up("ec_name")} placeholder="e.g. Rajesh Patel" />
          </div>
          <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label>Relationship</label>
            <input className="etms-input" value={f.ec_relation} onChange={up("ec_relation")} placeholder="e.g. Father, Spouse" />
          </div>
          <div className="field-block" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label>Emergency Phone</label>
            <input className="etms-input" value={f.ec_phone} onChange={up("ec_phone")} placeholder="e.g. 9876543200" />
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ============================================================================
// QUICK GEOCODING MODAL (WITH 3 SMART LOCATION METHODS)
// ============================================================================
function GeocodeModal({ emp, onClose, onDone, setErr }) {
  const [method, setMethod] = useState("maps_link"); // 'maps_link' | 'address' | 'coords'
  const [mapsUrl, setMapsUrl] = useState("");
  const [address, setAddress] = useState(emp.home_address || "");
  const [lat, setLat] = useState(emp.home_lat != null ? Number(emp.home_lat).toFixed(6) : "");
  const [lng, setLng] = useState(emp.home_lng != null ? Number(emp.home_lng).toFixed(6) : "");
  const [coordPaste, setCoordPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  // Method 1: Google Maps URL Extractor
  const handleParseMapsUrl = async (val) => {
    if (!val || typeof val !== "string") return;
    const clean = val.trim();
    if (!clean) return;

    const m3d = clean.match(/!3d([0-9.-]+)!4d([0-9.-]+)/);
    const mq = clean.match(/(?:q=|\/place\/)([0-9.-]+),([0-9.-]+)/);
    const mat = clean.match(/@([0-9.-]+),([0-9.-]+)/);
    const mLat = m3d ? m3d[1] : mq ? mq[1] : mat ? mat[1] : null;
    const mLng = m3d ? m3d[2] : mq ? mq[2] : mat ? mat[2] : null;

    const mtitle = clean.match(/\/place\/([^/@?]+)/);
    let placeName = "";
    if (mtitle) {
      placeName = decodeURIComponent(mtitle[1].replace(/\+/g, " "));
      if (placeName.includes("|")) placeName = placeName.split("|")[0].trim() + ", Sector 24, Gandhinagar";
    }

    if (mLat && mLng) {
      const formattedLat = Number(mLat).toFixed(6);
      const formattedLng = Number(mLng).toFixed(6);
      setLat(formattedLat);
      setLng(formattedLng);
      if (placeName) setAddress(placeName);
      setNotice({ type: "ok", text: `✓ Rooftop GPS Extracted: ${formattedLat}, ${formattedLng}` });
      return;
    }

    setBusy(true);
    setNotice({ type: "info", text: "Resolving link via server…" });
    try {
      const res = await api(`/etms/employees/resolve-address`, { method: "POST", body: { address: clean } });
      if (res?.geocoded) {
        setLat(Number(res.geocoded.lat).toFixed(6));
        setLng(Number(res.geocoded.lng).toFixed(6));
        if (res.geocoded.formatted) setAddress(res.geocoded.formatted);
        setNotice({ type: "ok", text: `✓ Rooftop GPS Locked: ${Number(res.geocoded.lat).toFixed(6)}, ${Number(res.geocoded.lng).toFixed(6)}` });
      } else {
        setNotice({ type: "err", text: "Could not find coordinates in this link." });
      }
    } catch (e) {
      setNotice({ type: "err", text: "Link resolution error: " + e.message });
    } finally {
      setBusy(false);
    }
  };

  // Method 2: Address Geocoder
  const handleResolveAddress = async () => {
    if (!address.trim()) return;
    setBusy(true);
    setNotice({ type: "info", text: "Resolving address coordinates…" });
    try {
      const res = await api(`/etms/employees/${emp.id}/geocode`, { method: "POST", body: { address } });
      if (res?.geocoded) {
        setLat(Number(res.geocoded.lat).toFixed(6));
        setLng(Number(res.geocoded.lng).toFixed(6));
        setNotice({ type: "ok", text: `✓ Geocoded: ${Number(res.geocoded.lat).toFixed(6)}, ${Number(res.geocoded.lng).toFixed(6)}` });
      }
    } catch (e) {
      setNotice({ type: "err", text: "Geocoding failed: " + e.message });
    } finally {
      setBusy(false);
    }
  };

  // Method 3: Direct Lat/Lng Paste
  const handleApplyPaste = () => {
    if (!coordPaste.trim()) return;
    const m = coordPaste.match(/([0-9.-]+)\s*,\s*([0-9.-]+)/);
    if (m) {
      setLat(Number(m[1]).toFixed(6));
      setLng(Number(m[2]).toFixed(6));
      setNotice({ type: "ok", text: `✓ Applied Exact GPS: ${Number(m[1]).toFixed(6)}, ${Number(m[2]).toFixed(6)}` });
      setCoordPaste("");
    } else {
      setNotice({ type: "err", text: "Format: lat, lng (e.g. 23.245051, 72.642588)" });
    }
  };

  // Save changes to employee record
  const handleSave = async () => {
    setBusy(true);
    try {
      await api(`/etms/employees/${emp.id}`, {
        method: "PATCH",
        body: {
          home_address: address.trim() || null,
          home_lat: lat !== "" ? Number(lat) : null,
          home_lng: lng !== "" ? Number(lng) : null,
          pickup_point: address.trim() || null,
          pickup_lat: lat !== "" ? Number(lat) : null,
          pickup_lng: lng !== "" ? Number(lng) : null,
        },
      });
      onDone();
    } catch (e) {
      alert("Save failed: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Resolve Safe-Spot · ${emp.name} (${emp.emp_code})`}
      onClose={onClose}
      wide
      actions={
        <button
          className="btn"
          style={{ background: lat && lng ? "var(--ok, #10b981)" : "var(--brand, #2563eb)", color: "#fff", fontWeight: 700 }}
          onClick={handleSave}
          disabled={busy || !lat || !lng}
        >
          {busy ? "Saving…" : "✓ Save & Update Safe-Spot"}
        </button>
      }
    >
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 12, color: "var(--text-3)", marginBottom: 10 }}>
          Configure or relocate safe-spot coordinates using any of 3 smart methods.
        </div>

        {/* 3 Methods Tabs */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 12 }}>
          <button
            type="button"
            onClick={() => setMethod("maps_link")}
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              border: method === "maps_link" ? "2px solid var(--brand, #2563eb)" : "1px solid var(--line)",
              background: method === "maps_link" ? "rgba(37, 99, 235, 0.08)" : "var(--surface)",
              color: method === "maps_link" ? "var(--brand, #2563eb)" : "var(--text-2)",
              cursor: "pointer",
              textAlign: "left",
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 11.5 }}>Method 1</div>
            <div style={{ fontSize: 10.5, color: "var(--ok, #10b981)", fontWeight: 700 }}>Google Maps Link</div>
          </button>

          <button
            type="button"
            onClick={() => setMethod("address")}
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              border: method === "address" ? "2px solid var(--brand, #2563eb)" : "1px solid var(--line)",
              background: method === "address" ? "rgba(37, 99, 235, 0.08)" : "var(--surface)",
              color: method === "address" ? "var(--brand, #2563eb)" : "var(--text-2)",
              cursor: "pointer",
              textAlign: "left",
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 11.5 }}>Method 2</div>
            <div style={{ fontSize: 10.5, color: "var(--text-3)" }}>Address Search</div>
          </button>

          <button
            type="button"
            onClick={() => setMethod("coords")}
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              border: method === "coords" ? "2px solid var(--brand, #2563eb)" : "1px solid var(--line)",
              background: method === "coords" ? "rgba(37, 99, 235, 0.08)" : "var(--surface)",
              color: method === "coords" ? "var(--brand, #2563eb)" : "var(--text-2)",
              cursor: "pointer",
              textAlign: "left",
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 11.5 }}>Method 3</div>
            <div style={{ fontSize: 10.5, color: "var(--text-3)" }}>Direct Lat / Lng</div>
          </button>
        </div>

        {method === "maps_link" && (
          <div style={{ background: "var(--surface-sunken, rgba(0,0,0,0.02))", border: "1px solid var(--line)", borderRadius: 8, padding: 10, marginBottom: 10 }}>
            <label style={{ fontSize: 11, fontWeight: 700, color: "var(--text-1)" }}>Paste Google Maps Share Link</label>
            <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
              <input
                className="etms-input"
                value={mapsUrl}
                onChange={(e) => {
                  setMapsUrl(e.target.value);
                  if (e.target.value.includes("google.com/maps") || e.target.value.includes("goo.gl") || e.target.value.includes("!3d")) {
                    handleParseMapsUrl(e.target.value);
                  }
                }}
                placeholder="Paste URL e.g. https://maps.app.goo.gl/... or google.com/maps/place/..."
                style={{ flex: 1, fontSize: 12 }}
              />
              <button
                type="button"
                className="btn"
                onClick={() => handleParseMapsUrl(mapsUrl)}
                disabled={busy || !mapsUrl.trim()}
                style={{ background: "var(--brand, #2563eb)", color: "#fff", fontSize: 11.5, fontWeight: 700, whiteSpace: "nowrap" }}
              >
                Extract Pin
              </button>
            </div>
          </div>
        )}

        {method === "address" && (
          <div style={{ background: "var(--surface-sunken, rgba(0,0,0,0.02))", border: "1px solid var(--line)", borderRadius: 8, padding: 10, marginBottom: 10 }}>
            <label style={{ fontSize: 11, fontWeight: 700, color: "var(--text-1)" }}>Street / Society Address</label>
            <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
              <input
                className="etms-input"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="e.g. Unity PG, Sector 24, Gandhinagar"
                style={{ flex: 1, fontSize: 12 }}
              />
              <button
                type="button"
                className="btn"
                onClick={handleResolveAddress}
                disabled={busy || !address.trim()}
                style={{ background: "var(--ok, #10b981)", color: "#fff", fontSize: 11.5, fontWeight: 700, whiteSpace: "nowrap" }}
              >
                Geocode
              </button>
            </div>
          </div>
        )}

        {method === "coords" && (
          <div style={{ background: "var(--surface-sunken, rgba(0,0,0,0.02))", border: "1px solid var(--line)", borderRadius: 8, padding: 10, marginBottom: 10 }}>
            <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
              <input
                className="etms-input"
                value={coordPaste}
                onChange={(e) => setCoordPaste(e.target.value)}
                placeholder="Quick paste e.g. 23.2450514, 72.6425882"
                style={{ flex: 1, fontSize: 12 }}
              />
              <button
                type="button"
                className="btn"
                onClick={handleApplyPaste}
                style={{ background: "var(--surface)", border: "1px solid var(--line)", fontSize: 11.5, fontWeight: 700 }}
              >
                Apply
              </button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div>
                <label style={{ fontSize: 10.5, fontWeight: 700 }}>Latitude</label>
                <input className="etms-input" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="e.g. 23.245051" style={{ fontSize: 12 }} />
              </div>
              <div>
                <label style={{ fontSize: 10.5, fontWeight: 700 }}>Longitude</label>
                <input className="etms-input" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="e.g. 72.642588" style={{ fontSize: 12 }} />
              </div>
            </div>
          </div>
        )}

        {notice && (
          <div
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              fontSize: 11.5,
              fontWeight: 600,
              marginBottom: 10,
              background: notice.type === "ok" ? "rgba(16, 185, 129, 0.1)" : "rgba(239, 68, 68, 0.1)",
              color: notice.type === "ok" ? "var(--ok, #059669)" : "var(--bad, #dc2626)",
            }}
          >
            {notice.text}
          </div>
        )}

        {/* Status Verification Card */}
        <div
          style={{
            padding: 10,
            borderRadius: 6,
            background: lat && lng ? "var(--ok-50, rgba(16, 185, 129, 0.08))" : "var(--warn-50, rgba(245, 158, 11, 0.08))",
            border: `1px solid ${lat && lng ? "var(--ok, #10b981)" : "var(--warn, #f59e0b)"}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 12, color: lat && lng ? "var(--ok, #065f46)" : "var(--warn, #b45309)" }}>
              {lat && lng ? "Safe-Spot GPS Active" : "Safe-Spot Pending"}
            </div>
            <div style={{ fontSize: 11, color: "var(--text-2)" }}>
              {lat && lng ? `Lat: ${lat} | Lng: ${lng} · ${address}` : "Lock coordinates using any method above"}
            </div>
          </div>
          {lat && lng && (
            <a
              href={`https://www.google.com/maps?q=${lat},${lng}`}
              target="_blank"
              rel="noreferrer"
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: "var(--brand, #2563eb)",
                textDecoration: "underline",
                whiteSpace: "nowrap",
              }}
            >
              Verify on Maps ↗
            </a>
          )}
        </div>
      </div>
    </Modal>
  );
}



// ============================================================================
// FULL-PAGE DEDICATED PASSENGER IMPORT & DATA CLEANSING STUDIO (ENTERPRISE)
// ============================================================================

// (Icons hoisted to file header)

export function EmployeeImportStudio({ cust, customerId, customerName, existingEmployees = [], onClose, onDone, setErr, onDownloadTemplate }) {
  // If parent has customers list, use it; also keep clientList synced with cust.customers
  const clientList = cust?.customers && cust.customers.length > 0 ? cust.customers : [];
  const activeCustId = cust?.customerId || customerId;
  const currentClientObj = clientList.find((c) => Number(c.id) === Number(activeCustId)) || cust?.currentCustomer;
  const activeCustName = currentClientObj?.name || customerName || "UGVCL";

  const [sites, setSites] = useState([]);
  const [selectedSiteId, setSelectedSiteId] = useState("default");
  const [overrideAllBranch, setOverrideAllBranch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [showRawEditor, setShowRawEditor] = useState(false);
  const [filterTab, setFilterTab] = useState("all"); // 'all' | 'warnings' | 'ready' | 'existing'
  const [selectedShiftFilter, setSelectedShiftFilter] = useState("ALL");
  const [selectedVehicleFilter, setSelectedVehicleFilter] = useState("ALL");
  const [searchQ, setSearchQ] = useState("");
  const [pageSize, setPageSize] = useState(25); // Customizable: 10, 25, 50, 100
  const [currentPage, setCurrentPage] = useState(1);
  const [importProgress, setImportProgress] = useState(null);

  // Load campuses for the selected client
  useEffect(() => {
    const fetchUrl = activeCustId ? `/etms/sites?customer_id=${activeCustId}` : "/etms/sites";
    api(fetchUrl)
      .then((res) => {
        const list = res.sites || [];
        setSites(list);
        if (list.length > 0) {
          const match = activeCustId ? list.find((s) => Number(s.customer_id) === Number(activeCustId)) : null;
          const chosen = match || list[0];
          setSelectedSiteId(String(chosen.id));
        } else {
          // If no custom sites in DB for this customer, provide clean fallback campus
          setSelectedSiteId("default");
        }
      })
      .catch(() => {
        setSelectedSiteId("default");
      });
  }, [activeCustId]);

  const selectedSite = sites.find((s) => String(s.id) === String(selectedSiteId)) || sites[0] || {
    id: "default",
    name: "Main Campus",
  };

  // Auto-fill or override branch campus across all staged rows whenever campus is changed or loaded
  useEffect(() => {
    if (selectedSite && stagedRows.length > 0) {
      setStagedRows((prev) =>
        prev.map((r) => {
          if (!r.branch_site || overrideAllBranch) {
            return { ...r, branch_site: selectedSite.name };
          }
          return r;
        })
      );
    }
  }, [selectedSiteId, overrideAllBranch]);

  // Smart Auto-Cleansing Rules: Default FALSE (No hardcoded forced changes unless user explicitly triggers or enables them!)
  const [smartRules, setSmartRules] = useState({
    autoNames: false,
    autoCodes: false,
    autoShifts: false,
    autoDates: false,
    autoVehicleDynamic: false,
  });
  const [showRulesModal, setShowRulesModal] = useState(false);

  const companyPrefix = useMemo(() => {
    const raw = String(activeCustName || "Corp").trim();
    const firstWord = raw.split(/\s+/)[0];
    return firstWord.length <= 4 ? firstWord : firstWord.slice(0, 4);
  }, [activeCustName]);

  const [text, setText] = useState("");

  const parseRawToRows = (raw) => {
    if (!raw || !raw.trim()) return [];
    let lines = raw.trim().split(/\r?\n/);
    if (lines.length <= 1) return [];

    // Skip Color Guide / Legend banner if present at row 1
    if (lines[0].toLowerCase().includes("color guide") || lines[0].toLowerCase().includes("legend")) {
      lines = lines.slice(1);
    }
    if (lines.length <= 1) return [];

    const header = lines[0].split(",").map((h) => h.replace(/['"]+/g, "").trim().toLowerCase());

    return lines.slice(1).map((ln, idx) => {
      // Split with quotes support for comma-containing addresses
      const cells = [];
      let inQuote = false;
      let curr = "";
      for (let c = 0; c < ln.length; c++) {
        const ch = ln[c];
        if (ch === '"') {
          inQuote = !inQuote;
        } else if (ch === ',' && !inQuote) {
          cells.push(curr.trim());
          curr = "";
        } else {
          curr += ch;
        }
      }
      cells.push(curr.trim());

      const obj = { _id: "row_" + (idx + 1), _row: idx + 1 };
      header.forEach((h, i) => {
        const val = (cells[i] || "").replace(/^["']|["']$/g, "").trim();
        obj[h] = val;
      });

      const getVal = (matches) => {
        for (const m of matches) {
          for (const key of Object.keys(obj)) {
            if (key.includes(m)) return obj[key];
          }
        }
        return "";
      };

      // RED MANDATORY FIELDS: Landmark 1 & Landmark 2
      const lm1 = getVal(["landmark_1", "landmark 1", "safe-spot", "pickup_point", "pickup point", "home_address", "home address", "address"]) || obj.pickup_point || obj.home_address || "";
      const lm2 = getVal(["landmark_2", "landmark 2", "area", "locality", "city", "landmark"]) || "";
      obj.landmark_1 = lm1;
      obj.landmark_2 = lm2;
      const fullLoc = [lm1, lm2].filter(Boolean).join(", ");
      obj.home_address = lm1 || fullLoc || obj.home_address || "";
      obj.pickup_point = lm1 || fullLoc || obj.pickup_point || "";
      // Auto-fallback to selected active campus if branch column is blank in Excel
      const parsedBranch = getVal(["branch", "campus", "site"]);
      obj.branch_site = parsedBranch || (selectedSite?.name || "");

      // Smart Area Key from Landmark 2 / Landmark 1 for Human-Readable Auto Names & Codes
      const areaTag = (lm2 || lm1 || "AREA")
        .replace(/[^a-zA-Z0-9]/g, "")
        .toUpperCase()
        .slice(0, 10) || "RIDER";

      let pName = getVal(["name", "passenger name", "employee name"]) || "";
      if (!pName && smartRules.autoNames) {
        pName = lm1 ? `${lm1} Rider` : `${companyPrefix}-${areaTag}-${String(idx + 1).padStart(2, "0")}`;
      }
      obj.name = pName;

      // ORANGE RECOMMENDED & SAFETY FIELDS
      let eCode = getVal(["emp_code", "emp code", "code"]) || "";
      if ((!eCode || eCode.toLowerCase() === "auto") && smartRules.autoCodes) {
        eCode = `EMP-${areaTag}-${String(idx + 1).padStart(2, "0")}`;
      }
      obj.emp_code = eCode;

      obj.gender = (getVal(["gender", "sex"]) || "").toUpperCase().slice(0, 1);
      obj.emergency_phone = getVal(["emergency", "emg"]) || "";

      // GREEN OPTIONAL FIELDS
      const phoneVal = getVal(["phone", "mobile", "contact"]);
      obj.phone = phoneVal !== obj.emergency_phone ? phoneVal : (obj["phone"] || "");
      obj.department = getVal(["dept", "department"]) || "";
      obj.ride_date = getVal(["ride_date", "date"]) || "";

      // Auto Shift 9-Hour Commute Window
      let rawShift = getVal(["shift", "shift type/time", "shift time", "timing"]) || "";
      if (smartRules.autoShifts && /^\d{1,2}:\d{2}$/.test(rawShift)) {
        const [h, m] = rawShift.split(":");
        const hNum = parseInt(h, 10);
        const startH = (hNum - 9 + 24) % 24;
        obj.shift_time = `${String(startH).padStart(2, "0")}:${m} to ${String(hNum).padStart(2, "0")}:${m}`;
      } else {
        obj.shift_time = rawShift || "";
      }

      // Vehicle Type (e.g. 6_SEATER, 7_SEATER, 8_SEATER) - preserved directly from Excel
      const rawVeh = getVal(["vehicle type", "vehicle_type", "vehicle", "seater", "car type"]);
      let normVeh = "";
      if (rawVeh) {
        const vUp = String(rawVeh).trim().toUpperCase();
        if (vUp.includes("4")) normVeh = "4_SEATER";
        else if (vUp.includes("6")) normVeh = "6_SEATER";
        else if (vUp.includes("7")) normVeh = "7_SEATER";
        else if (vUp.includes("8")) normVeh = "8_SEATER";
        else if (vUp.includes("12")) normVeh = "12_SEATER";
        else if (vUp !== "NA") normVeh = vUp.replace(/\s+/g, "_");
      }
      obj.vehicle_type = normVeh;
      obj.shift_direction = (getVal(["direction", "commute", "type"]) || "LOGOUT").toUpperCase();

      let pPick = getVal(["planned pickup", "pickup_time", "pickup time", "pickup timestamp", "pickup"]) || "";
      let pDrop = getVal(["planned drop", "drop_time", "drop time", "drop timestamp", "drop"]) || "";
      let vDep = getVal(["vehicle deployment", "deployment time", "deployment"]) || "";
      obj.vehicle_deployment = vDep;

      if (smartRules.autoDates && obj.ride_date) {
        if (pPick && pPick.includes(" ")) {
          pPick = `${obj.ride_date} ${pPick.split(" ").slice(1).join(" ")}`;
        }
        if (pDrop && pDrop.includes(" ")) {
          pDrop = `${obj.ride_date} ${pDrop.split(" ").slice(1).join(" ")}`;
        }
      }

      obj.planned_pickup = pPick;
      obj.planned_drop = pDrop;
      obj.special_care = getVal(["special_care", "care", "shield"]) || "";

      return obj;
    });
  };

  const [stagedRows, setStagedRows] = useState(() => parseRawToRows(text));
  const [geoPreviewBusy, setGeoPreviewBusy] = useState(false);
  const [pinFixIdx, setPinFixIdx] = useState(null);

  const handleRescanFlagged = async () => {
    const flaggedIndices = [];
    const flaggedPayload = [];
    rowsWithMeta.forEach((rm) => {
      if (rm._meta && !rm._meta.isClean) {
        flaggedIndices.push(rm._idx);
        flaggedPayload.push({
          landmark_1: rm.landmark_1 || rm["landmark 1"] || "",
          landmark_2: rm.landmark_2 || rm["landmark 2"] || "",
          pickup_point: rm.pickup_point || "",
          home_address: rm.home_address || "",
        });
      }
    });
    if (!flaggedIndices.length) return;
    setGeoPreviewBusy(true);
    try {
      const res = await api("/etms/employees/geocode-preview", {
        method: "POST",
        body: { rows: flaggedPayload, bypass_cache: true },
      });
      const results = Array.isArray(res?.results) ? res.results : [];
      if (results.length) {
        setStagedRows((prev) => {
          const next = [...prev];
          flaggedIndices.forEach((rowIdx, rIdx) => {
            const gRes = results[rIdx];
            if (!next[rowIdx] || !gRes) return;
            const gLat = gRes.lat != null ? Number(gRes.lat) : null;
            const gLng = gRes.lng != null ? Number(gRes.lng) : null;
            const inBounds = gLat != null && gLng != null && !Number.isNaN(gLat) && !Number.isNaN(gLng) && gLat >= 6.0 && gLat <= 38.0 && gLng >= 68.0 && gLng <= 98.0;
            const isResolved = inBounds && gRes.geocode_precision !== "FAILED";
            next[rowIdx] = {
              ...next[rowIdx],
              home_lat: gRes.lat ?? null,
              home_lng: gRes.lng ?? null,
              pickup_lat: gRes.lat ?? null,
              pickup_lng: gRes.lng ?? null,
              geocode_precision: gRes.geocode_precision || "FAILED",
              geo_status: isResolved ? "VERIFIED" : "PENDING_PIN",
              geocode_source: gRes.source || "rescan",
              _pinManual: gRes.geocode_precision === "EXACT_SOCIETY",
            };
          });
          return next;
        });
      }
    } catch (_) {
    } finally {
      setGeoPreviewBusy(false);
    }
  };

  useEffect(() => {
    const pendingIndices = [];
    const pendingPayload = [];
    stagedRows.forEach((r, idx) => {
      if (r._pinManual || r.geocode_precision) return;
      const hasAddr = Boolean(
        (r.landmark_1 && String(r.landmark_1).trim()) ||
        (r.landmark_2 && String(r.landmark_2).trim()) ||
        (r.pickup_point && String(r.pickup_point).trim()) ||
        (r.home_address && String(r.home_address).trim())
      );
      if (!hasAddr) return;
      pendingIndices.push(idx);
      pendingPayload.push({
        landmark_1: r.landmark_1 || r["landmark 1"] || "",
        landmark_2: r.landmark_2 || r["landmark 2"] || "",
        pickup_point: r.pickup_point || "",
        home_address: r.home_address || "",
        home_lat: r.home_lat,
        home_lng: r.home_lng,
      });
    });
    if (!pendingIndices.length) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      setGeoPreviewBusy(true);
      try {
        const res = await api("/etms/employees/geocode-preview", {
          method: "POST",
          body: { rows: pendingPayload },
        });
        const results = Array.isArray(res?.results) ? res.results : [];
        if (cancelled || !results.length) return;
        setStagedRows((prev) => {
          const next = [...prev];
          pendingIndices.forEach((rowIdx, resIdx) => {
            const gRes = results[resIdx];
            if (!next[rowIdx] || !gRes) return;
            if (next[rowIdx]._pinManual) return;
            const pLat = gRes.lat != null ? Number(gRes.lat) : null;
            const pLng = gRes.lng != null ? Number(gRes.lng) : null;
            const pInIndia = pLat != null && pLng != null && !Number.isNaN(pLat) && !Number.isNaN(pLng) && pLat >= 6.0 && pLat <= 38.0 && pLng >= 68.0 && pLng <= 98.0;
            const pResolved = pInIndia && gRes.geocode_precision !== "FAILED";
            next[rowIdx] = {
              ...next[rowIdx],
              home_lat: gRes.lat ?? next[rowIdx].home_lat ?? null,
              home_lng: gRes.lng ?? next[rowIdx].home_lng ?? null,
              pickup_lat: gRes.lat ?? next[rowIdx].pickup_lat ?? null,
              pickup_lng: gRes.lng ?? next[rowIdx].pickup_lng ?? null,
              geocode_precision: gRes.geocode_precision || "FAILED",
              geo_status: pResolved ? "VERIFIED" : "PENDING_PIN",
              geocode_source: gRes.source || "preview",
            };
          });
          return next;
        });
      } catch (_) {
      } finally {
        if (!cancelled) setGeoPreviewBusy(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [stagedRows]);

  const handleRawTextChange = (newVal) => {
    setText(newVal);
    setStagedRows(parseRawToRows(newVal));
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = new Uint8Array(event.target.result);
        const wb = XLSX.read(data, { type: "array" });
        let sheetName = wb.SheetNames[0];
        if (wb.SheetNames.includes("Vehicle Schedule")) sheetName = "Vehicle Schedule";
        else if (wb.SheetNames.includes("Passenger Manifest")) sheetName = "Passenger Manifest";
        else if (wb.SheetNames.includes("ETMS Import Schedule")) sheetName = "ETMS Import Schedule";
        else if (wb.SheetNames.includes("Sheet1")) sheetName = "Sheet1";
        const ws = wb.Sheets[sheetName];
        const csv = XLSX.utils.sheet_to_csv(ws);
        handleRawTextChange(csv);
      } catch (err) {
        alert("File parse error: " + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const existingCodesSet = useMemo(() => {
    const s = new Set();
    (existingEmployees || []).forEach((e) => {
      if (e.emp_code) s.add(String(e.emp_code).trim().toUpperCase());
    });
    return s;
  }, [existingEmployees]);

  const evaluateRow = (r, collisionInfo = null) => {
    const issues = [];
    let hasDateMismatch = false;
    let isBlocking = false;
    const geoWarnings = [];

    // 1. Mandatory Landmark 1 / Safe-Spot Check (RED) - Absolute requirement for AI Routing
    const hasLocation = Boolean(
      (r.pickup_point && String(r.pickup_point).trim()) ||
      (r.home_address && String(r.home_address).trim()) ||
      (r["landmark 1"] && String(r["landmark 1"]).trim()) ||
      (r.landmark_1 && String(r.landmark_1).trim())
    );
    if (!hasLocation) {
      issues.push({ id: "loc_missing", severity: "error", label: "Mandatory: Missing Landmark 1 (Safe-Spot)" });
      isBlocking = true;
    }

    // 2. Branch Campus Check - Defaults cleanly to Main Campus if blank or no DB sites exist
    const hasBranch = true;
    if (!hasBranch) {
      issues.push({ id: "branch_missing", severity: "error", label: "Mandatory: Missing Branch Campus" });
      isBlocking = true;
    }

    // 3. Passenger Name Check (Info only - automatically generated on commit if blank)
    const hasName = Boolean(r.name && String(r.name).trim());
    if (!hasName) {
      const dummySuggestion = `${companyPrefix}-${String(r._row || 1).padStart(2, "0")}`;
      issues.push({ id: "name_missing", severity: "info", label: `Name Auto-Generated: ${dummySuggestion}` });
    }

    // 4. Recommended Emp Code (Info only - automatically generated on commit if blank)
    const hasCode = Boolean(r.emp_code && String(r.emp_code).trim() && r.emp_code.toLowerCase() !== "auto");
    if (!hasCode) {
      const codeSuggestion = `EMP-${String(r._row || 1).padStart(2, "0")}`;
      issues.push({ id: "code_missing", severity: "info", label: `Code Auto-Generated: ${codeSuggestion}` });
    }

    // 5. Recommended & Safety Gender (ORANGE - Info for audit, non-blocking for routing)
    const gen = String(r.gender || r.sex || "").trim().toUpperCase();
    if (!gen || (gen !== "M" && gen !== "F")) {
      issues.push({ id: "gender_missing", severity: "info", label: "Optional Safety: Missing Gender (Night Escort Audit)" });
    }

    // 6. Recommended & Safety Emergency Phone (ORANGE - Info for audit, non-blocking for routing)
    const emg = String(r.emergency_phone || "").replace(/\D/g, "");
    if (!emg || emg.length < 10) {
      issues.push({ id: "emg_missing", severity: "info", label: "Optional Safety: Missing/Invalid Emergency Contact" });
    }

    // 7. Optional Phone Check (GREEN)
    const rawPh = String(r.phone || r.mobile || "").replace(/\D/g, "");
    if (r.phone && rawPh.length < 10) {
      issues.push({ id: "phone_invalid", severity: "info", label: "Optional: Phone < 10 digits" });
    }

    // 8. Shift Window Format Validation (Single time like '2:30' is 100% VALID for Logout/Login trips)
    const rawShift = String(r.shift_time || r.shift || r["shift type/time"] || "").trim();
    const isWindow = /^\d{1,2}:\d{2}\s*(to|-|–)\s*\d{1,2}:\d{2}$/i.test(rawShift);
    const isSingleTime = /^\d{1,2}:\d{2}$/.test(rawShift);
    if (!rawShift) {
      issues.push({ id: "shift_missing", severity: "info", label: "Optional: Shift Time (assign in Roster)" });
    } else if (!isWindow && !isSingleTime) {
      issues.push({
        id: "shift_format_invalid",
        severity: "warn",
        label: `Invalid Shift '${rawShift}': Format must be 'HH:MM' or 'HH:MM to HH:MM'`,
      });
    }

    // 9. Optional Ride Date Check (Blank is Valid; only warn if non-empty date has invalid format or mismatches planned time)
    if (r.ride_date && String(r.ride_date).trim()) {
      const rawRide = String(r.ride_date).trim();
      const validDateFmt = /^(\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{4}-\d{1,2}-\d{1,2})$/.test(rawRide);
      if (!validDateFmt) {
        hasDateMismatch = true;
        issues.push({
          id: "date_invalid",
          severity: "warn",
          label: `Invalid Ride Date '${rawRide}': Use DD-MM-YYYY`,
        });
      }
      const cleanRide = rawRide.replace(/-20(\d{2})$/, "-$1");
      const pPick = String(r.planned_pickup || r.pickup_time || "").trim();
      const pDrop = String(r.planned_drop || r.drop_time || "").trim();
      const rawPickDate = pPick.includes(" ") ? pPick.split(" ")[0] : null;
      const rawDropDate = pDrop.includes(" ") ? pDrop.split(" ")[0] : null;
      const pickDate = rawPickDate ? rawPickDate.replace(/-20(\d{2})$/, "-$1") : null;
      const dropDate = rawDropDate ? rawDropDate.replace(/-20(\d{2})$/, "-$1") : null;

      if (pickDate && pickDate !== cleanRide) {
        hasDateMismatch = true;
        issues.push({
          id: "date_mismatch",
          severity: "warn",
          label: `Date: ${cleanRide} vs ${pickDate}`,
        });
      } else if (dropDate && dropDate !== cleanRide) {
        hasDateMismatch = true;
        issues.push({
          id: "date_mismatch",
          severity: "warn",
          label: `Date: ${cleanRide} vs ${dropDate}`,
        });
      }
    }

    const codeKey = String(r.emp_code || "").trim().toUpperCase();
    const isExisting = codeKey ? existingCodesSet.has(codeKey) : false;
    if (isExisting) {
      issues.push({ id: "exists", severity: "info", label: "Matches DB Profile" });
    }

    const isVerifiedManual = Boolean(r._pinManual || r.geo_status === "VERIFIED");
    const evalLat = r.home_lat != null && r.home_lat !== "" ? Number(r.home_lat) : null;
    const evalLng = r.home_lng != null && r.home_lng !== "" ? Number(r.home_lng) : null;
    const hasIndiaCoords =
      evalLat != null &&
      evalLng != null &&
      !Number.isNaN(evalLat) &&
      !Number.isNaN(evalLng) &&
      evalLat >= 6.0 &&
      evalLat <= 38.0 &&
      evalLng >= 68.0 &&
      evalLng <= 98.0;

    if (!isVerifiedManual) {
      const failedGeo =
        r.geocode_precision === "FAILED" ||
        (Boolean(r.geocode_precision) && !hasIndiaCoords);
      if (failedGeo) {
        issues.push({ id: "geocode_failed", severity: "warn", label: "Geocode Failed — Set Pin" });
        geoWarnings.push("Geocode Failed");
      }

    }

    const hasActionableIssue = issues.some((it) => it.severity === "error" || it.severity === "warn");

    return {
      issues,
      hasDateMismatch,
      isExisting,
      isBlocking,
      geoWarnings,
      isClean: !hasActionableIssue,
    };
  };

  const rowsWithMeta = useMemo(() => {
    const coordBuckets = new Map();
    stagedRows.forEach((r) => {
      if (r.home_lat == null || r.home_lng == null) return;
      const key = `${Number(r.home_lat).toFixed(5)},${Number(r.home_lng).toFixed(5)}`;
      if (!coordBuckets.has(key)) {
        coordBuckets.set(key, { count: 0, societies: new Set() });
      }
      const b = coordBuckets.get(key);
      b.count += 1;
      const soc = String(r.landmark_1 || r.pickup_point || r.home_address || "").trim().toLowerCase();
      if (soc) b.societies.add(soc);
    });

    return stagedRows.map((r, i) => {
      let collisionInfo = null;
      if (r.home_lat != null && r.home_lng != null) {
        const key = `${Number(r.home_lat).toFixed(5)},${Number(r.home_lng).toFixed(5)}`;
        const b = coordBuckets.get(key);
        if (b && b.count >= 5 && b.societies.size > 1) {
          collisionInfo = { count: b.count, societies: b.societies.size };
        }
      }
      const meta = evaluateRow(r, collisionInfo);
      return { ...r, _idx: i, _meta: meta };
    });
  }, [stagedRows, existingCodesSet]);

  const isAttentionRow = (r) => !r._meta.isClean;
  const isValidRow = (r) => r._meta.isClean;
  const isFlaggedRow = (r) => !r._meta.isClean;
  const isBlockedRow = (r) => r._meta.isBlocking;
  const isExistingRow = (r) => r._meta.isExisting;

  const {
    allCount,
    blockedCount,
    attentionCount,
    flaggedCount,
    dateMismatchCount,
    validCount,
    existingCount,
  } = useMemo(() => {
    let blocked = 0;
    let attention = 0;
    let flagged = 0;
    let dateMismatch = 0;
    let valid = 0;
    let existing = 0;
    for (const r of rowsWithMeta) {
      if (isBlockedRow(r)) blocked += 1;
      if (isAttentionRow(r)) attention += 1;
      if (isFlaggedRow(r)) flagged += 1;
      if (r._meta.hasDateMismatch) dateMismatch += 1;
      if (isValidRow(r)) valid += 1;
      if (isExistingRow(r)) existing += 1;
    }
    return {
      allCount: rowsWithMeta.length,
      blockedCount: blocked,
      attentionCount: attention,
      flaggedCount: flagged,
      dateMismatchCount: dateMismatch,
      validCount: valid,
      existingCount: existing,
    };
  }, [rowsWithMeta]);

  const totalCount = allCount;
  const blockingCount = blockedCount;
  const warningsCount = attentionCount;
  const cleanCount = validCount;

  // Manifest Intelligence: calculate shifts, passenger distribution, and estimated vehicle requirements
  const manifestIntel = useMemo(() => {
    if (!stagedRows.length) return null;
    const shiftMap = {};
    const vehCounts = {};

    stagedRows.forEach((r) => {
      const s = String(r.shift_time || r.shift || "Standard").trim();
      const dir = (r.shift_direction || "OUT").toUpperCase();
      const key = s;
      if (!shiftMap[key]) {
        shiftMap[key] = { shift: s, dir, total: 0, vehicles: {}, depTimes: new Set() };
      }
      shiftMap[key].total += 1;

      if (r.vehicle_deployment) {
        shiftMap[key].depTimes.add(String(r.vehicle_deployment).trim());
      }

      // Dynamic Vehicle Classification
      const rawV = String(r.vehicle_type || "").trim().toUpperCase();
      let vKey = "AUTO";
      if (rawV.includes("4") || rawV === "4_SEATER") vKey = "4_SEATER";
      else if (rawV.includes("6") || rawV === "6_SEATER") vKey = "6_SEATER";
      else if (rawV.includes("7") || rawV === "7_SEATER") vKey = "7_SEATER";
      else if (rawV.includes("8") || rawV === "8_SEATER") vKey = "8_SEATER";
      else if (rawV.includes("12") || rawV === "12_SEATER") vKey = "12_SEATER";
      else if (rawV && rawV !== "NA") vKey = rawV;

      vehCounts[vKey] = (vehCounts[vKey] || 0) + 1;
      shiftMap[key].vehicles[vKey] = (shiftMap[key].vehicles[vKey] || 0) + 1;
    });

    // Estimate fleet required per shift:
    // 12S holds ~11 pax, 8S holds ~7 pax, 7S holds ~6 pax, 6S holds ~5 pax, 4S holds ~3 pax.
    let totalEstCars = 0;
    const shiftDetails = Object.values(shiftMap).map((item) => {
      let carsForShift = 0;
      if (item.depTimes.size > 0) {
        carsForShift = item.depTimes.size;
      } else {
        const v = item.vehicles;
        const e12 = Math.ceil((v["12_SEATER"] || 0) / 11);
        const e8 = Math.ceil((v["8_SEATER"] || 0) / 7);
        const e7 = Math.ceil((v["7_SEATER"] || 0) / 6);
        const e6 = Math.ceil((v["6_SEATER"] || 0) / 5);
        const e4 = Math.ceil((v["4_SEATER"] || 0) / 3);
        const eOther = Math.ceil((v["AUTO"] || 0) / 6);
        const sum = e12 + e8 + e7 + e6 + e4 + eOther;
        carsForShift = sum > 0 ? sum : Math.ceil(item.total / 6);
      }
      totalEstCars += carsForShift;
      return { ...item, estCars: carsForShift };
    });

    return {
      totalPassengers: stagedRows.length,
      shiftCount: shiftDetails.length,
      shiftDetails,
      totalEstCars,
      vehCounts,
    };
  }, [stagedRows]);

  const updateRowField = (idx, field, val) => {
    setStagedRows((prev) => {
      const copy = [...prev];
      const nextRow = { ...copy[idx], [field]: val };
      if (field === "landmark_1" || field === "landmark_2" || field === "pickup_point" || field === "home_address") {
        nextRow.geocode_precision = undefined;
        nextRow.geo_status = undefined;
        nextRow._pinManual = false;
        nextRow.home_lat = null;
        nextRow.home_lng = null;
        nextRow.pickup_lat = null;
        nextRow.pickup_lng = null;
      }
      copy[idx] = nextRow;
      return copy;
    });
  };

  const syncRowDate = (idx) => {
    setStagedRows((prev) => {
      const copy = [...prev];
      const r = { ...copy[idx] };
      const targetDate = r.ride_date || "11-12-26";
      if (r.planned_pickup && r.planned_pickup.includes(" ")) {
        const timePart = r.planned_pickup.split(" ").slice(1).join(" ");
        r.planned_pickup = `${targetDate} ${timePart}`;
      }
      if (r.planned_drop && r.planned_drop.includes(" ")) {
        const timePart = r.planned_drop.split(" ").slice(1).join(" ");
        r.planned_drop = `${targetDate} ${timePart}`;
      }
      copy[idx] = r;
      return copy;
    });
  };

  const deleteRow = (idx) => {
    setStagedRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const bulkFixAllDates = () => {
    setStagedRows((prev) => {
      return prev.map((r) => {
        const targetDate = r.ride_date || "11-12-26";
        let pPick = r.planned_pickup;
        let pDrop = r.planned_drop;
        if (pPick && pPick.includes(" ")) {
          pPick = `${targetDate} ${pPick.split(" ").slice(1).join(" ")}`;
        }
        if (pDrop && pDrop.includes(" ")) {
          pDrop = `${targetDate} ${pDrop.split(" ").slice(1).join(" ")}`;
        }
        return { ...r, planned_pickup: pPick, planned_drop: pDrop };
      });
    });
  };

  const bulkGenerateMissingNamesAndCodes = () => {
    setStagedRows((prev) => {
      return prev.map((r, i) => {
        const rowNum = String(i + 1).padStart(2, "0");
        const next = { ...r };
        const lm1 = next.landmark_1 || next.pickup_point || "";
        const lm2 = next.landmark_2 || "";
        const areaTag = (lm2 || lm1 || "AREA")
          .replace(/[^a-zA-Z0-9]/g, "")
          .toUpperCase()
          .slice(0, 10) || "RIDER";

        if (!next.name || !String(next.name).trim()) {
          next.name = lm1 ? `${lm1} Rider` : `${companyPrefix}-${areaTag}-${rowNum}`;
        }
        if (!next.emp_code || next.emp_code.toLowerCase() === "auto" || !String(next.emp_code).trim()) {
          next.emp_code = `EMP-${areaTag}-${rowNum}`;
        }
        return next;
      });
    });
  };

  // Bulk Set Direction for all staged rows (All OUT / All IN / BOTH)
  const bulkSetDirection = (targetDir) => {
    setStagedRows((prev) =>
      prev.map((r) => {
        const next = { ...r, shift_direction: targetDir };
        const raw = String(next.shift_time || next.shift || "").trim();

        if (targetDir === "BOTH") {
          // If setting to BOTH and shift is a single time like "02:30", create 9-hr window (17:30 to 02:30)
          if (/^\d{1,2}:\d{2}$/.test(raw)) {
            const [h, m] = raw.split(":");
            const hNum = parseInt(h, 10);
            const startH = (hNum - 9 + 24) % 24;
            next.shift_time = `${String(startH).padStart(2, "0")}:${m} to ${String(hNum).padStart(2, "0")}:${m}`;
          }
        } else if (targetDir === "LOGOUT" || targetDir === "OUT") {
          // If switching back to OUT, restore clean single drop time (e.g. "17:30 to 02:30" -> "02:30" or "2:30")
          if (/^\d{1,2}:\d{2}\s*(to|-|–)\s*\d{1,2}:\d{2}$/i.test(raw)) {
            const parts = raw.split(/\s*(?:to|-|–)\s*/i);
            if (parts.length === 2) {
              next.shift_time = parts[1].replace(/^0(\d:)/, "$1"); // restore clean logout time
            }
          }
        } else if (targetDir === "LOGIN" || targetDir === "IN") {
          // If switching to IN, restore clean single pickup time (e.g. "17:30 to 02:30" -> "17:30")
          if (/^\d{1,2}:\d{2}\s*(to|-|–)\s*\d{1,2}:\d{2}$/i.test(raw)) {
            const parts = raw.split(/\s*(?:to|-|–)\s*/i);
            if (parts.length === 2) {
              next.shift_time = parts[0].replace(/^0(\d:)/, "$1");
            }
          }
        }
        return next;
      })
    );
  };

  // Bulk Set Vehicle Type for all staged rows (All 6S / All 8S / Auto)
  const bulkSetVehicleType = (vehType) => {
    setStagedRows((prev) => prev.map((r) => ({ ...r, vehicle_type: vehType })));
  };

  const bulkStandardizeShiftWindows = () => {
    setStagedRows((prev) => {
      return prev.map((r) => {
        const next = { ...r };
        const raw = String(next.shift_time || next.shift || next["shift type/time"] || "").trim();
        const isWindow = /^\d{1,2}:\d{2}\s*(to|-|–)\s*\d{1,2}:\d{2}$/i.test(raw);
        if (!isWindow && /^\d{1,2}:\d{2}$/.test(raw)) {
          const [h, m] = raw.split(":");
          const hNum = parseInt(h, 10);
          // Standard 9-hour corporate commute window:
          // If night/morning logout (00:00 to 08:30): shift started 9 hours prior
          // e.g. 02:30 logout -> 17:30 to 02:30
          // e.g. 03:30 logout -> 18:30 to 03:30
          // e.g. 10:30 logout -> 01:30 to 10:30 (or 10:30 to 19:30 if day login)
          let startH = (hNum - 9 + 24) % 24;
          const startStr = `${String(startH).padStart(2, "0")}:${m}`;
          const endStr = `${String(hNum).padStart(2, "0")}:${m}`;
          next.shift_time = `${startStr} to ${endStr}`;
        } else if (!raw) {
          next.shift_time = "10:00 to 19:00";
        }
        return next;
      });
    });
  };

  const displayedRows = useMemo(() => {
    let list = rowsWithMeta;

    if (filterTab === "warnings") {
      list = list.filter(isAttentionRow);
    } else if (filterTab === "ready") {
      list = list.filter(isValidRow);
    } else if (filterTab === "existing") {
      list = list.filter(isExistingRow);
    }

    if (selectedShiftFilter && selectedShiftFilter !== "ALL") {
      list = list.filter((r) => {
        const s = String(r.shift_time || r.shift || "").trim();
        return s === selectedShiftFilter;
      });
    }

    if (selectedVehicleFilter && selectedVehicleFilter !== "ALL") {
      list = list.filter((r) => {
        const vt = String(r.vehicle_type || "").toUpperCase();
        if (selectedVehicleFilter === "6_SEATER") return vt.includes("6") || vt === "6_SEATER";
        if (selectedVehicleFilter === "7_SEATER") return vt.includes("7") || vt === "7_SEATER";
        if (selectedVehicleFilter === "8_SEATER") return vt.includes("8") || vt === "8_SEATER";
        if (selectedVehicleFilter === "4_SEATER") return vt.includes("4") || vt === "4_SEATER";
        if (selectedVehicleFilter === "12_SEATER") return vt.includes("12") || vt === "12_SEATER";
        return vt === selectedVehicleFilter;
      });
    }

    if (searchQ.trim()) {
      const q = searchQ.trim().toLowerCase();
      list = list.filter(
        (r) =>
          r.name?.toLowerCase().includes(q) ||
          r.emp_code?.toLowerCase().includes(q) ||
          r.phone?.includes(q) ||
          r.pickup_point?.toLowerCase().includes(q)
      );
    }

    return list;
  }, [rowsWithMeta, filterTab, selectedShiftFilter, selectedVehicleFilter, searchQ]);

  // Reset pagination on filter/search change
  useEffect(() => {
    setCurrentPage(1);
  }, [filterTab, selectedShiftFilter, selectedVehicleFilter, searchQ, pageSize, stagedRows.length]);

  // Slices for high-performance pagination
  const totalFiltered = displayedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const validPage = Math.min(currentPage, totalPages);

  const paginatedRows = useMemo(() => {
    const start = (validPage - 1) * pageSize;
    return displayedRows.slice(start, start + pageSize);
  }, [displayedRows, validPage, pageSize]);

  const handleImport = async (forceCleanOnly = false) => {
    if (!stagedRows.length) {
      alert("No data rows found to import.");
      return;
    }

    const blockingRows = rowsWithMeta.filter((r) => r._meta.isBlocking);

    if (!forceCleanOnly && blockingRows.length > 0) {
      const confirmMsg = `Attention: ${blockingRows.length} passenger rows are missing mandatory fields (Name, Landmark 1, or Branch Campus)!\n\nAI Cabs cannot route without safe-spots.\n\n• Click "OK" to ONLY onboard the ${cleanCount} VALID passengers (excluding ${blockingRows.length} broken rows)\n• Click "Cancel" to go back and fix them in Studio.`;
      if (!window.confirm(confirmMsg)) {
        return;
      }
      return handleImport(true);
    }

    const rowsToProcess = forceCleanOnly
      ? rowsWithMeta.filter((r) => !r._meta.isBlocking)
      : stagedRows;

    if (!rowsToProcess.length) {
      alert("No valid rows available to commit. Please provide mandatory fields (Landmark 1, Branch).");
      return;
    }

    // Auto-fill dummy names (e.g. Vish-01) and EMP codes (e.g. EMP-01) if left blank
    const sanitizedRowsToProcess = rowsToProcess.map((r, i) => {
      let name = (r.name || "").trim();
      let emp_code = (r.emp_code || "").trim();
      const numStr = String(r._row || i + 1).padStart(2, "0");
      if (!name) name = `${companyPrefix}-${numStr}`;
      if (!emp_code || emp_code.toLowerCase() === "auto") emp_code = `EMP-${numStr}`;
      return { ...r, name, emp_code };
    });

    setBusy(true);
    setResult(null);

    const BATCH_SIZE = 40;
    const total = sanitizedRowsToProcess.length;
    const totalBatches = Math.ceil(total / BATCH_SIZE);

    let createdTotal = 0;
    let updatedTotal = 0;
    const allErrors = [];
    const startTime = Date.now();

    setImportProgress({
      total,
      processed: 0,
      created: 0,
      updated: 0,
      currentBatch: 1,
      totalBatches,
      percent: 0,
      etaText: "Calculating estimated time…",
      speedText: "Initializing ingestion & geocoding pipeline…",
    });

    try {
      for (let bIdx = 0; bIdx < totalBatches; bIdx++) {
        const batchSlice = sanitizedRowsToProcess.slice(bIdx * BATCH_SIZE, (bIdx + 1) * BATCH_SIZE);

        const res = await api("/etms/employees/import", {
          method: "POST",
          body: {
            customer_id: activeCustId,
            site_id: selectedSiteId && selectedSiteId !== "default" && Number.isFinite(Number(selectedSiteId)) ? Number(selectedSiteId) : null,
            override_branch: overrideAllBranch,
            rows: batchSlice,
          },
        });

        createdTotal += res.created || 0;
        if (res.geocodeSummary) lastGeoSummary = res.geocodeSummary;
        updatedTotal += res.updated || 0;
        if (res.errors && res.errors.length) {
          allErrors.push(...res.errors);
        }

        const processed = Math.min(total, (bIdx + 1) * BATCH_SIZE);
        const percent = Math.min(100, Math.round((processed / total) * 100));

        // Time and ETA calculations
        const elapsedSec = (Date.now() - startTime) / 1000;
        const rate = processed / Math.max(1, elapsedSec); // rows per second
        const remainingRows = total - processed;
        const estSec = Math.max(0, Math.ceil(remainingRows / rate));

        let etaText = "";
        if (remainingRows === 0) {
          etaText = "Finishing & indexing database…";
        } else if (estSec < 60) {
          etaText = `Approx. ${estSec}s remaining`;
        } else {
          const mins = Math.floor(estSec / 60);
          const secs = estSec % 60;
          etaText = `Approx. ${mins}m ${secs > 0 ? `${secs}s` : ""} remaining`;
        }

        const speedText = `${Math.round(rate * 10) / 10} passengers / sec`;

        setImportProgress({
          total,
          processed,
          created: createdTotal,
          updated: updatedTotal,
          currentBatch: Math.min(bIdx + 1, totalBatches),
          totalBatches,
          percent,
          etaText,
          speedText,
        });
      }

      setResult({
        created: createdTotal,
        updated: updatedTotal,
        errors: allErrors,
      });
      setImportProgress(null);
    } catch (e) {
      alert("Import failed: " + e.message);
      setImportProgress(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, height: "100%", minHeight: 0, overflow: "visible" }}>
      {/* 1. Ultra-Compact Linear Ribbon (Back, Client, Campus, Override, Actions) */}
      <div
        style={{
          flexShrink: 0,
          background: "var(--surface, #ffffff)",
          border: "1px solid var(--line, #e2e8f0)",
          borderRadius: 8,
          padding: "6px 14px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          position: "relative",
          zIndex: 40,
        }}
      >
        {/* Left: Back | Client | Campus | Override */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "nowrap" }}>
          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            onClick={onClose}
            style={{ fontWeight: 600, padding: "3px 10px", height: 30, display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12 }}
          >
            <IconArrowLeft /> Back
          </button>

          <div style={{ width: 1, height: 18, background: "var(--line, #e2e8f0)" }} />

          {/* Corporate Client */}
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 750, color: "var(--text-3, #64748b)", textTransform: "uppercase" }}>
              Client:
            </span>
            {clientList && clientList.length > 0 ? (
              <select
                className="etms-select"
                value={activeCustId || ""}
                onChange={(e) => {
                  const val = e.target.value ? Number(e.target.value) : "";
                  if (cust?.setCustomerId) cust.setCustomerId(val);
                }}
                style={{ height: 28, padding: "0 8px", fontSize: 11.5, fontWeight: 600, borderRadius: 5, minWidth: 140, maxWidth: 190 }}
              >
                {clientList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <strong style={{ fontSize: 11.5, color: "var(--text-1, #1e293b)" }}>
                {activeCustName}
              </strong>
            )}
          </div>

          <div style={{ width: 1, height: 18, background: "var(--line, #e2e8f0)" }} />

          {/* Target Campus */}
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 750, color: "var(--text-3, #64748b)", textTransform: "uppercase" }}>
              Campus:
            </span>
            <select
              className="etms-select"
              value={selectedSiteId || (sites[0]?.id ? String(sites[0].id) : "default")}
              onChange={(e) => {
                const newId = e.target.value;
                setSelectedSiteId(newId);
                const newSite = sites.find((s) => String(s.id) === String(newId)) || selectedSite;
                if (newSite && stagedRows.length > 0) {
                  setStagedRows((prev) => prev.map((r) => ({ ...r, branch_site: newSite.name })));
                }
              }}
              style={{ height: 28, padding: "0 8px", fontSize: 11.5, fontWeight: 600, borderRadius: 5, minWidth: 150, maxWidth: 220, background: "var(--surface, #ffffff)", color: "var(--ink, #0f172a)" }}
            >
              {sites.length > 0 ? (
                sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name.replace(/^.*?-\s*/, "")}
                  </option>
                ))
              ) : (
                <option value="default">
                  {(selectedSite?.name || `${activeCustName} Campus`).replace(/^.*?-\s*/, "")}
                </option>
              )}
            </select>
          </div>

          <div style={{ width: 1, height: 18, background: "var(--line, #e2e8f0)" }} />

          {/* Force Override Checkbox (Compact) */}
          <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer", fontSize: 11.5, fontWeight: 600, color: "var(--text-2, #334155)" }} title="Assign all passengers to this campus (Force Override)">
            <input
              type="checkbox"
              checked={overrideAllBranch}
              onChange={(e) => {
                const checked = e.target.checked;
                setOverrideAllBranch(checked);
                const campusName = selectedSite?.name || "Adalaj Corporate Campus";
                if (checked && stagedRows.length > 0) {
                  setStagedRows((prev) => prev.map((r) => ({ ...r, branch_site: campusName })));
                }
              }}
            />
            <span>Override Campus</span>
          </label>
        </div>

        {/* Right: Upload File & Primary Commit Button (Only when rows exist) */}
        {stagedRows.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "nowrap" }}>
            <label
              className="etms-btn etms-btn--ghost"
              style={{
                height: 30,
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "0 10px",
              }}
            >
              <IconUpload /> Upload File
              <input type="file" accept=".csv, .xlsx, .xls" onChange={handleFileUpload} style={{ display: "none" }} />
            </label>

            <button
              type="button"
              className="etms-btn etms-btn--primary"
              style={{
                height: 30,
                fontSize: 12,
                fontWeight: 700,
                cursor: busy ? "wait" : "pointer",
                padding: "0 14px",
              }}
              onClick={() => handleImport(false)}
              disabled={busy || !stagedRows.length}
            >
              {busy
                ? "Committing…"
                : blockingCount > 0
                ? `Commit Valid (${cleanCount}) · ${blockingCount} Blocked`
                : warningsCount > 0
                ? `Force Commit All (${cleanCount} Verified + ${warningsCount} Pending Pin)`
                : `Commit All ${cleanCount} Verified Passengers`}
            </button>
          </div>
        )}
      </div>

      {/* Smart Auto-Cleansing Rules Modal */}
      {showRulesModal && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(15, 23, 42, 0.45)",
            backdropFilter: "blur(2px)",
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={() => setShowRulesModal(false)}
        >
          <div
            style={{
              background: "var(--surface, #ffffff)",
              border: "1px solid var(--line, #e2e8f0)",
              borderRadius: 12,
              padding: "20px 24px",
              maxWidth: 500,
              width: "100%",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
              display: "flex",
              flexDirection: "column",
              gap: 16,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 16 }}></span>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--ink, #0f172a)" }}>
                  Smart Auto-Cleansing Rules
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowRulesModal(false)}
                style={{ background: "none", border: "none", fontSize: 16, cursor: "pointer", color: "var(--text-3, #64748b)" }}
              >
                ✕
              </button>
            </div>

            <p style={{ margin: 0, fontSize: 12, color: "var(--text-3, #64748b)", lineHeight: 1.5 }}>
              These rules automatically clean, standardize, and fill in missing fields during manifest ingestion to prevent broken routes.
            </p>

            {/* Rule 1: Auto Passenger Names */}
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "10px 12px", background: "var(--surface-2, #f8fafc)", borderRadius: 8, border: "1px solid var(--line, #e2e8f0)" }}>
              <input
                type="checkbox"
                id="rule-auto-names"
                checked={smartRules.autoNames}
                onChange={(e) => setSmartRules((prev) => ({ ...prev, autoNames: e.target.checked }))}
                style={{ marginTop: 2, cursor: "pointer" }}
              />
              <label htmlFor="rule-auto-names" style={{ cursor: "pointer", flex: 1 }}>
                <div style={{ fontSize: 12.5, fontWeight: 750, color: "var(--ink, #0f172a)" }}>
                  Auto-Generate Missing Passenger Names
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-3, #64748b)", marginTop: 2 }}>
                  Fills empty names as <strong>{companyPrefix}-01</strong>, <strong>{companyPrefix}-02</strong> based on company name.
                </div>
              </label>
            </div>

            {/* Rule 2: Auto Emp Codes */}
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "10px 12px", background: "var(--surface-2, #f8fafc)", borderRadius: 8, border: "1px solid var(--line, #e2e8f0)" }}>
              <input
                type="checkbox"
                id="rule-auto-codes"
                checked={smartRules.autoCodes}
                onChange={(e) => setSmartRules((prev) => ({ ...prev, autoCodes: e.target.checked }))}
                style={{ marginTop: 2, cursor: "pointer" }}
              />
              <label htmlFor="rule-auto-codes" style={{ cursor: "pointer", flex: 1 }}>
                <div style={{ fontSize: 12.5, fontWeight: 750, color: "var(--ink, #0f172a)" }}>
                  Auto-Generate Missing Employee Codes
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-3, #64748b)", marginTop: 2 }}>
                  Fills empty or "Auto" codes sequentially as <strong>EMP-01</strong>, <strong>EMP-02</strong>.
                </div>
              </label>
            </div>

            {/* Rule 3: Auto Shift 9-Hour Commute Windows */}
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "10px 12px", background: "var(--surface-2, #f8fafc)", borderRadius: 8, border: "1px solid var(--line, #e2e8f0)" }}>
              <input
                type="checkbox"
                id="rule-auto-shifts"
                checked={smartRules.autoShifts}
                onChange={(e) => setSmartRules((prev) => ({ ...prev, autoShifts: e.target.checked }))}
                style={{ marginTop: 2, cursor: "pointer" }}
              />
              <label htmlFor="rule-auto-shifts" style={{ cursor: "pointer", flex: 1 }}>
                <div style={{ fontSize: 12.5, fontWeight: 750, color: "var(--ink, #0f172a)" }}>
                  Standardize 9-Hour Commute Shift Windows
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-3, #64748b)", marginTop: 2 }}>
                  Converts single logout times (e.g. <code>2:30</code>) to standard 9-hr window <strong>17:30 to 02:30</strong>.
                </div>
              </label>
            </div>

            {/* Rule 4: Auto Sync Ride Dates */}
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "10px 12px", background: "var(--surface-2, #f8fafc)", borderRadius: 8, border: "1px solid var(--line, #e2e8f0)" }}>
              <input
                type="checkbox"
                id="rule-auto-dates"
                checked={smartRules.autoDates}
                onChange={(e) => setSmartRules((prev) => ({ ...prev, autoDates: e.target.checked }))}
                style={{ marginTop: 2, cursor: "pointer" }}
              />
              <label htmlFor="rule-auto-dates" style={{ cursor: "pointer", flex: 1 }}>
                <div style={{ fontSize: 12.5, fontWeight: 750, color: "var(--ink, #0f172a)" }}>
                  Auto-Sync Ride Dates with Timestamps
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-3, #64748b)", marginTop: 2 }}>
                  Aligns planned pickup/drop timestamps to match the employee's designated Ride Date.
                </div>
              </label>
            </div>

            {/* Rule 5: Auto Dynamic Fleet Auto-Sizing */}
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "10px 12px", background: "rgba(14, 165, 233, 0.04)", borderRadius: 8, border: "1px solid rgba(14, 165, 233, 0.2)" }}>
              <input
                type="checkbox"
                id="rule-auto-vehicles"
                checked={smartRules.autoVehicleDynamic}
                onChange={(e) => setSmartRules((prev) => ({ ...prev, autoVehicleDynamic: e.target.checked }))}
                style={{ marginTop: 2, cursor: "pointer" }}
              />
              <label htmlFor="rule-auto-vehicles" style={{ cursor: "pointer", flex: 1 }}>
                <div style={{ fontSize: 12.5, fontWeight: 750, color: "var(--ink, #0f172a)", display: "flex", alignItems: "center", gap: 6 }}>
                  <span>Auto-Dynamic Fleet Vehicle Sizing (Recommended)</span>
                  <span style={{ fontSize: 9.5, background: "#0284c7", color: "#fff", padding: "1px 5px", borderRadius: 4, fontWeight: 700 }}>AI SMART</span>
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-3, #64748b)", marginTop: 2 }}>
                  Sets all passengers to <strong>Auto (Blank)</strong> so the Route Planning AI dynamically selects the optimal cab size (4S, 6S, 7S, or 8S) per route to minimize fleet cost and trips.
                </div>
              </label>
            </div>

            {/* Modal Actions */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className="etms-btn etms-btn--ghost"
                onClick={() => {
                  bulkSetVehicleType("");
                  setShowRulesModal(false);
                }}
                style={{ height: 32, fontSize: 11.5, padding: "0 10px", color: "#0284c7", fontWeight: 700 }}
                title="Immediately set all 369 passengers' Vehicle Type to Auto"
              >
                Set All to Auto Now
              </button>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  onClick={() => setShowRulesModal(false)}
                  style={{ height: 32, fontSize: 12, padding: "0 14px" }}
                >
                  Close
                </button>
                <button
                  type="button"
                  className="etms-btn etms-btn--primary"
                  onClick={() => {
                    setShowRulesModal(false);
                    if (stagedRows.length > 0) {
                      if (smartRules.autoNames || smartRules.autoCodes) bulkGenerateMissingNamesAndCodes();
                      if (smartRules.autoShifts) bulkStandardizeShiftWindows();
                      if (smartRules.autoDates) bulkFixAllDates();
                      if (smartRules.autoVehicleDynamic) bulkSetVehicleType("");
                    }
                  }}
                  style={{ height: 32, fontSize: 12, padding: "0 16px" }}
                >
                  Apply Rules
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. Real-Time Smart Progress Loading Animation (Compact Enterprise Theme) */}
      {importProgress && (
        <div
          style={{
            flexShrink: 0,
            background: "var(--surface, #ffffff)",
            color: "var(--text-1, #1e293b)",
            borderRadius: 8,
            padding: "10px 16px",
            border: "1px solid rgba(234, 88, 12, 0.35)",
            boxShadow: "0 4px 12px rgba(234, 88, 12, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {/* Header row: Spinner, Status & Progress */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: "50%",
                  background: "rgba(234, 88, 12, 0.1)",
                  border: "1px solid rgba(234, 88, 12, 0.2)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <svg
                  className="zf-spin"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="var(--brand, #ea580c)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
              </div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--ink, #0f172a)" }}>
                  Importing &amp; Auto-Geocoding Passengers…
                </span>
                <span style={{ fontSize: 11, color: "var(--text-3, #64748b)" }}>
                  (Batch {importProgress.currentBatch} of {importProgress.totalBatches})
                </span>
              </div>
            </div>

            {/* Right: Percent, count & ETA badge */}
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 11.5, color: "var(--text-2, #475569)" }}>
                <strong>{importProgress.processed}</strong> / {importProgress.total} ({importProgress.percent}%)
              </span>
              <span
                style={{
                  background: "rgba(234, 88, 12, 0.08)",
                  border: "1px solid rgba(234, 88, 12, 0.2)",
                  color: "var(--brand, #ea580c)",
                  padding: "2px 8px",
                  borderRadius: 4,
                  fontSize: 11,
                  fontWeight: 650,
                }}
              >
                {importProgress.etaText}
              </span>
            </div>
          </div>

          {/* Slim Modern Progress Bar */}
          <div
            style={{
              width: "100%",
              height: 5,
              background: "var(--surface-2, #f1f5f9)",
              borderRadius: 3,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${importProgress.percent}%`,
                height: "100%",
                background: "linear-gradient(90deg, #ea580c, #f97316, #fb923c)",
                borderRadius: 3,
                transition: "width 0.3s ease-out",
              }}
            />
          </div>
        </div>
      )}

      {/* 3. Success Banner */}
      {result && (
        <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 8, padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontWeight: 700, color: "#166534", fontSize: 14 }}>
              Passenger Manifest Imported Successfully
            </div>
            <div style={{ fontSize: 12, color: "#15803d", marginTop: 2 }}>
              Created: <strong>{result.created}</strong> · Updated: <strong>{result.updated}</strong>
            </div>
          </div>
          <button
            type="button"
            className="etms-btn etms-btn--primary"
            style={{ fontSize: 12, padding: "6px 14px" }}
            onClick={onDone}
          >
            Return to Master
          </button>
        </div>
      )}

      {/* 4. Direct Raw CSV Editor (Collapsible) */}
      {showRawEditor && (
        <div style={{ background: "var(--surface-sunken, #f8fafc)", padding: "10px 14px", borderRadius: 8, border: "1px solid var(--line, #e2e8f0)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <span style={{ fontSize: 11.5, color: "var(--text-2, #475569)", fontWeight: 600 }}>
              Direct Raw CSV Editor
            </span>
            <span style={{ fontSize: 11, color: "var(--text-3, #64748b)" }}>
              Changes reflect instantly in table
            </span>
          </div>
          <textarea
            className="input"
            style={{ width: "100%", minHeight: 100, maxHeight: 160, fontFamily: "monospace", fontSize: 11, resize: "vertical" }}
            value={text}
            onChange={(e) => handleRawTextChange(e.target.value)}
          />
        </div>
      )}

      {/* 5. Staging Manifest Area */}
      {stagedRows.length === 0 ? (
        <div
          style={{
            border: "2px dashed var(--line, #cbd5e1)",
            borderRadius: 12,
            padding: "48px 24px",
            textAlign: "center",
            background: "var(--surface, #ffffff)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
          }}
        >
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: "50%",
              background: "var(--surface-2, #f1f5f9)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text-2, #475569)",
            }}
          >
            <IconUpload />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--ink, #0f172a)" }}>
              No passenger manifest staged
            </h3>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--text-3, #64748b)", maxWidth: 460, lineHeight: 1.5 }}>
              Upload an Excel (.xlsx / .xls) schedule sheet or CSV file to review passenger landmarks and timings before committing.
            </p>
          </div>

          {/* Smart Auto-Cleansing Active Pill */}
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 12px", background: "var(--surface-2, #f8fafc)", border: "1px solid var(--line, #e2e8f0)", borderRadius: 6, fontSize: 11.5, color: "var(--text-2, #475569)" }}>
            <span>Smart Auto-Cleansing active: Blank names ({companyPrefix}-01), Codes (EMP-01), 9-Hr Shifts, and Dates auto-applied.</span>
            <button
              type="button"
              onClick={() => setShowRulesModal(true)}
              style={{ background: "none", border: "none", color: "var(--brand, #ea580c)", fontWeight: 700, cursor: "pointer", fontSize: 11.5, textDecoration: "underline", padding: 0 }}
            >
              Configure
            </button>
          </div>
          <div style={{ display: "flex", gap: 10, marginTop: 6, flexWrap: "wrap", justifyContent: "center", alignItems: "center" }}>
            <label
              className="etms-btn etms-btn--primary"
              style={{
                cursor: "pointer",
                height: 36,
                padding: "0 18px",
                fontSize: 12.5,
                fontWeight: 650,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <IconUpload /> Select Excel / CSV File
              <input type="file" accept=".csv, .xlsx, .xls" onChange={handleFileUpload} style={{ display: "none" }} />
            </label>

            {onDownloadTemplate && (
              <button
                type="button"
                className="etms-btn etms-btn--ghost"
                style={{ height: 36, fontSize: 12, padding: "0 14px", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6 }}
                onClick={() => onDownloadTemplate("xlsx")}
              >
                <IconDownload /> Excel Template (.xlsx)
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
      {/* Sub-toolbar: Quick Stats, Clean Auto-Actions & Search */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {/* Filter Tabs */}
          <button
            type="button"
            className={`etms-btn ${filterTab === "all" ? "etms-btn--primary" : "etms-btn--ghost"}`}
            style={{ fontSize: 11.5, padding: "3px 10px", height: 28, borderRadius: 5 }}
            onClick={() => setFilterTab("all")}
          >
            All ({totalCount})
          </button>
          <button
            type="button"
            className={`etms-btn ${filterTab === "warnings" ? "etms-btn--primary" : "etms-btn--ghost"}`}
            style={{ fontSize: 11.5, padding: "3px 10px", height: 28, borderRadius: 5 }}
            onClick={() => setFilterTab("warnings")}
          >
            Attention ({warningsCount})
          </button>
          {warningsCount > 0 && (
            <button
              type="button"
              className="etms-btn etms-btn--ghost"
              disabled={geoPreviewBusy}
              onClick={handleRescanFlagged}
              style={{
                fontSize: 11,
                padding: "3px 9px",
                height: 28,
                borderRadius: 5,
                border: "1px solid #f59e0b",
                background: "#fffbeb",
                color: "#b45309",
                fontWeight: 700,
              }}
              title="Re-geocode all currently flagged Attention rows"
            >
              {geoPreviewBusy ? "Scanning…" : `Re-Scan Flagged (${flaggedCount})`}
            </button>
          )}
          <button
            type="button"
            className={`etms-btn ${filterTab === "ready" ? "etms-btn--primary" : "etms-btn--ghost"}`}
            style={{ fontSize: 11.5, padding: "3px 10px", height: 28, borderRadius: 5 }}
            onClick={() => setFilterTab("ready")}
          >
            Valid ({cleanCount})
          </button>
          <button
            type="button"
            className={`etms-btn ${filterTab === "existing" ? "etms-btn--primary" : "etms-btn--ghost"}`}
            style={{ fontSize: 11.5, padding: "3px 10px", height: 28, borderRadius: 5 }}
            onClick={() => setFilterTab("existing")}
          >
            Updates ({existingCount})
          </button>

          <div style={{ width: 1, height: 18, background: "var(--line, #cbd5e1)" }} />

          {/* Bulk Direction Quick Buttons */}
          <div style={{ display: "inline-flex", alignItems: "center", gap: 3, border: "1px solid var(--line, #e2e8f0)", padding: "1px 5px", borderRadius: 5, background: "#f8fafc" }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text-3, #64748b)" }}>Direction:</span>
            <button
              type="button"
              onClick={() => bulkSetDirection("LOGOUT")}
              style={{
                fontSize: 10,
                fontWeight: 700,
                padding: "1px 6px",
                borderRadius: 3,
                border: "1px solid #fed7aa",
                cursor: "pointer",
                background: "#ffedd5",
                color: "#c2410c",
              }}
              title="Set all rows direction to OUT (Logout / Drop)"
            >
              All OUT
            </button>
            <button
              type="button"
              onClick={() => bulkSetDirection("LOGIN")}
              style={{
                fontSize: 10,
                fontWeight: 700,
                padding: "1px 6px",
                borderRadius: 3,
                border: "1px solid #cbd5e1",
                cursor: "pointer",
                background: "#f1f5f9",
                color: "#0f172a",
              }}
              title="Set all rows direction to IN (Login / Pickup)"
            >
              All IN
            </button>
            <button
              type="button"
              onClick={() => bulkSetDirection("BOTH")}
              style={{
                fontSize: 10,
                fontWeight: 700,
                padding: "1px 6px",
                borderRadius: 3,
                border: "1px solid #bbf7d0",
                cursor: "pointer",
                background: "#f0fdf4",
                color: "#166534",
              }}
              title="Set all rows direction to BOTH (Auto 9-Hour Commute Window)"
            >
              BOTH (IN+OUT)
            </button>
          </div>

          {dateMismatchCount > 0 && (
            <button
              type="button"
              className="etms-btn etms-btn--ghost"
              style={{ height: 28, fontSize: 11, padding: "0 10px", fontWeight: 600 }}
              onClick={bulkFixAllDates}
              title="Sync planned pickup/drop timestamps with Ride Date"
            >
              Align Dates ({dateMismatchCount})
            </button>
          )}

          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            style={{ height: 28, fontSize: 11, padding: "0 8px" }}
            onClick={() => setShowRawEditor((prev) => !prev)}
          >
            {showRawEditor ? "Hide CSV" : "Edit CSV"}
          </button>

          {/* Smart Auto-Rules Configuration Trigger */}
          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            onClick={() => setShowRulesModal(true)}
            style={{
              height: 28,
              fontSize: 11,
              fontWeight: 650,
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "0 8px",
              borderRadius: 5,
              color: "var(--text-1, #1e293b)",
            }}
            title="Configure auto-generation of names, employee codes, 9-hr shift windows, and dates"
          >
            <span>Smart Rules</span>
            <span style={{ fontSize: 10, background: "#f1f5f9", padding: "0 5px", borderRadius: 8, border: "1px solid #e2e8f0", fontWeight: 700, color: "var(--brand, #ea580c)" }}>
              {Object.values(smartRules).filter(Boolean).length}
            </span>
          </button>
        </div>

        {/* Search */}
        <div style={{ position: "relative", minWidth: 220 }}>
          <input
            type="text"
            className="etms-input"
            placeholder="Search name, code, landmark…"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            style={{ height: 28, fontSize: 11.5, width: "100%", paddingLeft: 10, borderRadius: 5 }}
          />
        </div>
      </div>

      {/* Manifest Intelligence & Vehicle Requirement Card */}
      {manifestIntel && (
        <div
          style={{
            background: "var(--surface-sunken, #f8fafc)",
            border: "1px solid var(--line, #e2e8f0)",
            borderRadius: 8,
            padding: "8px 14px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
            boxShadow: "0 1px 2px rgba(0,0,0,0.03)",
          }}
        >
          {/* Left: Overall Passenger & Fleet Overview */}
          <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 13 }}></span>
              <div>
                <span style={{ fontSize: 10, textTransform: "uppercase", fontWeight: 700, color: "var(--text-3, #64748b)" }}>Total Passengers:</span>
                <span style={{ fontSize: 12, fontWeight: 750, color: "var(--ink, #0f172a)", marginLeft: 5 }}>{manifestIntel.totalPassengers}</span>
              </div>
            </div>

            <div style={{ width: 1, height: 16, background: "var(--line, #cbd5e1)" }} />

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 13 }}></span>
              <div>
                <span style={{ fontSize: 10, textTransform: "uppercase", fontWeight: 700, color: "var(--text-3, #64748b)" }}>Est. Fleet Required:</span>
                <span style={{ fontSize: 12, fontWeight: 750, color: "var(--brand, #ea580c)", marginLeft: 5 }}>
                  ~{manifestIntel.totalEstCars} Cabs
                </span>
                <span style={{ fontSize: 10.5, color: "var(--text-3, #64748b)", marginLeft: 4 }}>
                  {Object.entries(manifestIntel.vehCounts || {})
                    .filter(([k]) => k !== "AUTO")
                    .map(([k, count]) => `${count} pax in ${k.replace(/_SEATER$/, "S")}`)
                    .join(" · ")}
                </span>
              </div>
            </div>
          </div>

          {/* Right: Interactive Shift & Vehicle Selectors */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {/* Dynamic Filter Vehicle Dropdown */}
            <div style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "var(--surface, #ffffff)", border: "1px solid var(--line, #cbd5e1)", padding: "2px 8px", borderRadius: 6 }}>
              <span style={{ fontSize: 10.5, fontWeight: 750, color: "var(--text-3, #64748b)", textTransform: "uppercase" }}>
                Vehicle:
              </span>
              <select
                className="etms-select"
                value={selectedVehicleFilter}
                onChange={(e) => setSelectedVehicleFilter(e.target.value)}
                style={{
                  height: 26,
                  padding: "0 4px",
                  fontSize: 11,
                  fontWeight: 700,
                  borderRadius: 4,
                  border: "none",
                  background: "transparent",
                  color: "var(--ink, #0f172a)",
                  cursor: "pointer",
                }}
              >
                <option value="ALL">All Vehicles ({manifestIntel.totalPassengers} pax)</option>
                {Object.entries(manifestIntel.vehCounts || {})
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([vType, count]) => {
                    const cap = vType.includes("12") ? 11 : vType.includes("8") ? 7 : vType.includes("7") ? 6 : vType.includes("6") ? 5 : vType.includes("4") ? 3 : 6;
                    const est = Math.ceil(count / cap);
                    const label = vType === "AUTO" ? "Other / Unassigned" : vType;
                    return (
                      <option key={vType} value={vType}>
                        {label} ({count} pax · ~{est} cabs)
                      </option>
                    );
                  })}
              </select>
            </div>

            {/* Filter Shift Dropdown */}
            <div style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "var(--surface, #ffffff)", border: "1px solid var(--line, #cbd5e1)", padding: "2px 8px", borderRadius: 6 }}>
              <span style={{ fontSize: 10.5, fontWeight: 750, color: "var(--text-3, #64748b)", textTransform: "uppercase" }}>
                Shift:
              </span>
              <select
                className="etms-select"
                value={selectedShiftFilter}
                onChange={(e) => setSelectedShiftFilter(e.target.value)}
                style={{
                  height: 26,
                  padding: "0 4px",
                  fontSize: 11,
                  fontWeight: 700,
                  borderRadius: 4,
                  border: "none",
                  background: "transparent",
                  color: "var(--ink, #0f172a)",
                  cursor: "pointer",
                }}
              >
                <option value="ALL">All Shifts ({manifestIntel.totalPassengers} pax · ~{manifestIntel.totalEstCars} cabs)</option>
                {manifestIntel.shiftDetails.map((s, idx) => (
                  <option key={idx} value={s.shift}>
                    Shift {s.shift} {s.dir} ({s.total} pax · ~{s.estCars} cabs)
                  </option>
                ))}
              </select>
            </div>

            {(selectedShiftFilter !== "ALL" || selectedVehicleFilter !== "ALL") && (
              <button
                type="button"
                onClick={() => {
                  setSelectedShiftFilter("ALL");
                  setSelectedVehicleFilter("ALL");
                }}
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "2px 6px",
                  borderRadius: 4,
                  background: "#f1f5f9",
                  border: "1px solid #cbd5e1",
                  color: "#475569",
                  cursor: "pointer",
                }}
              >
                Reset Filters
              </button>
            )}
          </div>
        </div>
      )}

      {/* 7. High-Density Enterprise Staging Table */}
      <div className="table-wrap" style={{ border: "1px solid var(--line, #e2e8f0)", borderRadius: 8, background: "var(--surface, #ffffff)", flex: 1, minHeight: 0, overflowY: "auto", overflowX: "auto" }}>
        <table className="table" style={{ fontSize: 11.5, width: "100%", borderCollapse: "collapse" }}>
          <thead style={{ position: "sticky", top: 0, zIndex: 10, background: "var(--surface-sunken, #f8fafc)", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
            <tr>
              <th style={{ width: 35, textAlign: "center" }}>#</th>
              <th style={{ width: 65, textAlign: "center" }}>Status</th>
              <th style={{ width: 85 }}>Emp Code</th>
              <th style={{ minWidth: 120 }}>Passenger Name</th>
              <th style={{ width: 100 }}>Phone</th>
              <th style={{ width: 105 }}>Emergency No</th>
              <th style={{ width: 55, textAlign: "center" }}>Gender</th>
              <th style={{ minWidth: 125 }}>Branch Campus</th>
              <th style={{ minWidth: 150 }}>Landmark 1 (Society)</th>
              <th style={{ minWidth: 120 }}>Landmark 2 (Area)</th>
              <th style={{ width: 105, textAlign: "center" }}>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
                  <span>Vehicle</span>
                  <select
                    title="Bulk Change All Passengers' Vehicle Type"
                    defaultValue=""
                    onChange={(e) => {
                      bulkSetVehicleType(e.target.value);
                    }}
                    style={{
                      fontSize: 9.5,
                      fontWeight: 700,
                      padding: "1px 2px",
                      borderRadius: 3,
                      border: "1px solid var(--line, #cbd5e1)",
                      background: "#f0f9ff",
                      color: "#0284c7",
                      cursor: "pointer",
                      maxWidth: "100%",
                    }}
                  >
                    <option value="" disabled selected>Bulk</option>
                    <option value="">Set All: Auto</option>
                    <option value="4_SEATER">Set All: 4S</option>
                    <option value="6_SEATER">Set All: 6S</option>
                    <option value="7_SEATER">Set All: 7S</option>
                    <option value="8_SEATER">Set All: 8S</option>
                  </select>
                </div>
              </th>
              <th style={{ width: 85, textAlign: "center" }}>Ride Date</th>
              <th style={{ width: 110, textAlign: "center" }}>Shift Window</th>
              <th style={{ minWidth: 125, textAlign: "center" }}>Validation &amp; Status</th>
              <th style={{ width: 35, textAlign: "center" }}></th>
            </tr>
          </thead>
          <tbody>
            {displayedRows.length === 0 ? (
              <tr>
                <td colSpan={14} style={{ textAlign: "center", padding: 32, color: "var(--text-3, #64748b)" }}>
                  No passenger rows match the selected filter.
                </td>
              </tr>
            ) : (
              paginatedRows.map((r, pIdx) => {
                const idx = r._idx;
                const meta = r._meta;
                const isWarn = meta.issues.some((it) => it.severity === "warn");
                const rowNum = (validPage - 1) * pageSize + pIdx + 1;

                return (
                  <tr
                    key={r._id || idx}
                    style={{
                      borderBottom: "1px solid var(--line, #e2e8f0)",
                      background: isWarn ? "rgba(245, 158, 11, 0.02)" : undefined,
                    }}
                  >
                    {/* Index */}
                    <td style={{ textAlign: "center", color: "var(--text-3, #64748b)", fontWeight: 500, fontSize: 11 }}>
                      {rowNum}
                    </td>

                    {/* Status Pill */}
                    <td style={{ textAlign: "center" }}>
                      {meta.isExisting ? (
                        <span style={{ fontSize: 9.5, padding: "1px 5px", borderRadius: 3, background: "#fffbeb", color: "#92400e", border: "1px solid #fde68a", fontWeight: 700 }}>
                          UPDATE
                        </span>
                      ) : (
                        <span style={{ fontSize: 9.5, padding: "1px 5px", borderRadius: 3, background: "#f0fdf4", color: "#166534", border: "1px solid #bbf7d0", fontWeight: 700 }}>
                          NEW
                        </span>
                      )}
                    </td>

                    {/* Emp Code (Editable) */}
                    <td>
                      <input
                        type="text"
                        value={r.emp_code}
                        onChange={(e) => updateRowField(idx, "emp_code", e.target.value)}
                        placeholder="Auto"
                        style={{
                          width: "100%",
                          fontSize: 11,
                          fontWeight: 600,
                          padding: "2px 5px",
                          border: "1px solid var(--line, #e2e8f0)",
                          borderRadius: 4,
                          color: "var(--ink, #0f172a)",
                          background: "var(--surface, #ffffff)",
                        }}
                      />
                    </td>

                    {/* Name (Editable) */}
                    <td>
                      <input
                        type="text"
                        value={r.name}
                        onChange={(e) => updateRowField(idx, "name", e.target.value)}
                        placeholder="— (Optional)"
                        style={{
                          width: "100%",
                          fontSize: 11.5,
                          fontWeight: 600,
                          padding: "2px 5px",
                          border: "1px solid var(--line, #e2e8f0)",
                          borderRadius: 4,
                          background: "var(--surface, #ffffff)",
                        }}
                      />
                    </td>

                    {/* Phone (Editable) */}
                    <td>
                      <input
                        type="text"
                        value={r.phone || ""}
                        onChange={(e) => updateRowField(idx, "phone", e.target.value)}
                        placeholder="Mobile No"
                        style={{
                          width: "100%",
                          fontSize: 11,
                          padding: "2px 5px",
                          border: "1px solid var(--line, #e2e8f0)",
                          borderRadius: 4,
                          background: "var(--surface, #ffffff)",
                        }}
                      />
                    </td>

                    {/* Emergency Phone (Editable) */}
                    <td>
                      <input
                        type="text"
                        value={r.emergency_phone || ""}
                        onChange={(e) => updateRowField(idx, "emergency_phone", e.target.value)}
                        placeholder="Emergency No"
                        style={{
                          width: "100%",
                          fontSize: 11,
                          padding: "2px 5px",
                          border: "1px solid var(--line, #e2e8f0)",
                          borderRadius: 4,
                          background: "var(--surface, #ffffff)",
                        }}
                      />
                    </td>

                    {/* Gender Pill (Typographic M / F / —) */}
                    <td style={{ textAlign: "center" }}>
                      <button
                        type="button"
                        onClick={() => {
                          const nextG = r.gender === "M" ? "F" : r.gender === "F" ? "" : "M";
                          updateRowField(idx, "gender", nextG);
                        }}
                        style={{
                          padding: "1px 8px",
                          borderRadius: 4,
                          border: "1px solid var(--line, #e2e8f0)",
                          fontSize: 10.5,
                          fontWeight: 700,
                          cursor: "pointer",
                          background: r.gender === "F" ? "#fdf2f8" : r.gender === "M" ? "#f1f5f9" : "#ffffff",
                          color: r.gender === "F" ? "#be185d" : r.gender === "M" ? "#0f172a" : "#94a3b8",
                        }}
                        title="Click to toggle: M / F / Unspecified"
                      >
                        {r.gender === "F" ? "F" : r.gender === "M" ? "M" : "—"}
                      </button>
                    </td>

                    {/* Branch Campus */}
                    <td style={{ width: 135, maxWidth: 150 }}>
                      <select
                        value={r.branch_site || selectedSite?.name || ""}
                        onChange={(e) => updateRowField(idx, "branch_site", e.target.value)}
                        style={{
                          width: "100%",
                          fontSize: 10.5,
                          fontWeight: 600,
                          padding: "2px 4px",
                          border: "1px solid var(--line, #e2e8f0)",
                          borderRadius: 4,
                          background: "var(--surface, #ffffff)",
                          color: "var(--ink, #0f172a)",
                          cursor: "pointer",
                        }}
                      >
                        {sites.length > 0 ? (
                          sites.map((s) => (
                            <option key={s.id} value={s.name}>
                              {s.name.replace(/^.*?-\s*/, "")}
                            </option>
                          ))
                        ) : (
                          <option value={r.branch_site || activeCustName || "Corporate Campus"}>
                            {(r.branch_site || activeCustName || "Corporate Campus").replace(/^.*?-\s*/, "")}
                          </option>
                        )}
                        {r.branch_site &&
                          !sites.some(
                            (s) =>
                              s.name === r.branch_site ||
                              s.name.replace(/^.*?-\s*/, "") === r.branch_site.replace(/^.*?-\s*/, "")
                          ) && (
                            <option value={r.branch_site}>{r.branch_site.replace(/^.*?-\s*/, "")}</option>
                          )}
                      </select>
                    </td>

                    {/* Landmark 1 (Society) */}
                    <td>
                      <input
                        type="text"
                        value={r.landmark_1 || r.pickup_point || r.home_address || ""}
                        onChange={(e) => {
                          updateRowField(idx, "landmark_1", e.target.value);
                          updateRowField(idx, "pickup_point", e.target.value);
                          updateRowField(idx, "home_address", e.target.value);
                        }}
                        placeholder="Society / Landmark 1"
                        style={{
                          width: "100%",
                          fontSize: 11,
                          padding: "2px 5px",
                          border: "1px solid var(--line, #e2e8f0)",
                          borderRadius: 4,
                          background: "var(--surface, #ffffff)",
                        }}
                      />
                    </td>

                    {/* Landmark 2 (Area) */}
                    <td>
                      <input
                        type="text"
                        value={r.landmark_2 || ""}
                        onChange={(e) => updateRowField(idx, "landmark_2", e.target.value)}
                        placeholder="Area / Locality"
                        style={{
                          width: "100%",
                          fontSize: 11,
                          padding: "2px 5px",
                          border: "1px solid var(--line, #e2e8f0)",
                          borderRadius: 4,
                          background: "var(--surface, #ffffff)",
                        }}
                      />
                    </td>

                    {/* Vehicle Type */}
                    <td>
                      <select
                        value={r.vehicle_type || ""}
                        onChange={(e) => updateRowField(idx, "vehicle_type", e.target.value)}
                        style={{
                          width: "100%",
                          fontSize: 10.5,
                          fontWeight: 600,
                          padding: "2px 3px",
                          border: "1px solid var(--line, #e2e8f0)",
                          borderRadius: 4,
                          background: "var(--surface, #ffffff)",
                          color: "var(--text-1, #0f172a)",
                        }}
                      >
                        <option value="">Auto</option>
                        <option value="4_SEATER">4S</option>
                        <option value="6_SEATER">6S</option>
                        <option value="7_SEATER">7S</option>
                        <option value="8_SEATER">8S</option>
                        <option value="12_SEATER">12S</option>
                      </select>
                    </td>

                    {/* Ride Date */}
                    <td>
                      <input
                        type="text"
                        value={r.ride_date}
                        onChange={(e) => updateRowField(idx, "ride_date", e.target.value)}
                        placeholder="DD-MM-YYYY"
                        style={{
                          width: "100%",
                          fontSize: 11,
                          fontWeight: 500,
                          padding: "2px 4px",
                          border: "1px solid var(--line, #e2e8f0)",
                          borderRadius: 4,
                          background: "var(--surface, #ffffff)",
                          textAlign: "center",
                        }}
                      />
                    </td>

                    {/* Shift Window & Direction */}
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
                        <input
                          type="text"
                          value={r.shift_time}
                          onChange={(e) => updateRowField(idx, "shift_time", e.target.value)}
                          placeholder="17:30 to 02:30"
                          style={{
                            width: 82,
                            fontSize: 10.5,
                            fontWeight: 600,
                            padding: "2px 3px",
                            border: "1px solid var(--line, #e2e8f0)",
                            borderRadius: 4,
                            textAlign: "center",
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const cur = (r.shift_direction || "OUT").toUpperCase();
                            const nextDir = cur === "OUT" || cur === "LOGOUT" ? "LOGIN" : cur === "LOGIN" || cur === "IN" ? "BOTH" : "OUT";
                            updateRowField(idx, "shift_direction", nextDir);
                            if (nextDir === "BOTH") {
                              const raw = String(r.shift_time || r.shift || "").trim();
                              if (/^\d{1,2}:\d{2}$/.test(raw)) {
                                const [h, m] = raw.split(":");
                                const hNum = parseInt(h, 10);
                                const startH = (hNum - 9 + 24) % 24;
                                updateRowField(idx, "shift_time", `${String(startH).padStart(2, "0")}:${m} to ${String(hNum).padStart(2, "0")}:${m}`);
                              }
                            }
                          }}
                          style={{
                            fontSize: 9.5,
                            fontWeight: 700,
                            padding: "2px 4px",
                            borderRadius: 3,
                            border: "1px solid var(--line, #e2e8f0)",
                            cursor: "pointer",
                            background:
                              (r.shift_direction || "").toUpperCase() === "LOGIN" || (r.shift_direction || "").toUpperCase() === "IN"
                                ? "#f1f5f9"
                                : (r.shift_direction || "").toUpperCase() === "BOTH"
                                ? "#dcfce7"
                                : "#ffedd5",
                            color:
                              (r.shift_direction || "").toUpperCase() === "LOGIN" || (r.shift_direction || "").toUpperCase() === "IN"
                                ? "#0f172a"
                                : (r.shift_direction || "").toUpperCase() === "BOTH"
                                ? "#166534"
                                : "#c2410c",
                          }}
                          title="Toggle Direction: OUT ➔ IN ➔ BOTH"
                        >
                          {(r.shift_direction || "").toUpperCase() === "LOGIN" || (r.shift_direction || "").toUpperCase() === "IN"
                            ? "IN"
                            : (r.shift_direction || "").toUpperCase() === "BOTH"
                            ? "BOTH"
                            : "OUT"}
                        </button>
                      </div>
                    </td>

                    {/* Validation & Status */}
                    <td style={{ textAlign: "center" }}>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "wrap", justifyContent: "center" }}>
                      {meta.isBlocking ? (
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            color: "#dc2626",
                            background: "#fee2e2",
                            padding: "2px 6px",
                            borderRadius: 4,
                          }}
                          title={meta.issues.map((it) => it.label).join("\n")}
                        >
                          {!r.landmark_1 && !r.pickup_point && !r.home_address ? "Missing Address" : "Missing Branch"}
                        </span>
                      ) : meta.geoWarnings && meta.geoWarnings.length > 0 ? (
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            color: "#b45309",
                            background: "#fef3c7",
                            border: "1px solid #fcd34d",
                            padding: "2px 6px",
                            borderRadius: 4,
                          }}
                          title={meta.issues.map((it) => it.label).join("\n")}
                        >
                          {meta.geoWarnings[0]}
                        </span>
                      ) : meta.hasDateMismatch ? (
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 650,
                              color: "#b45309",
                              background: "#fef3c7",
                              padding: "2px 5px",
                              borderRadius: 4,
                            }}
                            title="Planned timestamp date doesn't match Ride Date"
                          >
                            Date Mismatch
                          </span>
                          <button
                            type="button"
                            onClick={() => syncRowDate(idx)}
                            style={{
                              fontSize: 9.5,
                              padding: "1px 5px",
                              borderRadius: 3,
                              background: "#fff",
                              border: "1px solid #cbd5e1",
                              color: "var(--text-1, #1e293b)",
                              cursor: "pointer",
                              fontWeight: 700,
                            }}
                            title="Align date"
                          >
                            Sync
                          </button>
                        </div>
                      ) : (!r.name || !String(r.name).trim() || !r.emp_code || !String(r.emp_code).trim() || r.emp_code.toLowerCase() === "auto") ? (
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 650,
                            color: "var(--text-2, #475569)",
                            background: "var(--surface-sunken, #f1f5f9)",
                            padding: "2px 6px",
                            borderRadius: 4,
                          }}
                          title={meta.issues.map((it) => it.label).join("\n") || "Will auto-generate name & code on commit"}
                        >
                          Ready (Auto)
                        </span>
                      ) : (
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            color: "#166534",
                            background: "#dcfce7",
                            padding: "2px 6px",
                            borderRadius: 4,
                          }}
                          title={meta.issues.map((it) => it.label).join("\n") || "All fields verified & valid"}
                        >
                          Ready
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setPinFixIdx(idx)}
                        style={{
                          fontSize: 9.5,
                          padding: "2px 6px",
                          borderRadius: 4,
                          background: meta.geoWarnings?.length ? "#fffbeb" : "#f8fafc",
                          border: meta.geoWarnings?.length ? "1px solid #f59e0b" : "1px solid #cbd5e1",
                          color: meta.geoWarnings?.length ? "#b45309" : "#334155",
                          cursor: "pointer",
                          fontWeight: 700,
                        }}
                        title={r.home_lat != null ? `Pin: ${Number(r.home_lat).toFixed(5)}, ${Number(r.home_lng).toFixed(5)}` : "Set map pin"}
                      >
                        Fix Pin
                      </button>
                      </div>
                    </td>

                    {/* Row Delete */}
                    <td style={{ textAlign: "center" }}>
                      <button
                        type="button"
                        onClick={() => deleteRow(idx)}
                        style={{
                          background: "none",
                          border: "none",
                          color: "#94a3b8",
                          cursor: "pointer",
                          padding: "2px 4px",
                        }}
                        title="Remove row"
                      >
                        <IconTrash />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* SMART PAGINATION CONTROLS (Identical to Employee Master) */}
      {totalFiltered > 0 && (
        <div
          style={{
            flexShrink: 0,
            marginTop: 6,
            padding: "8px 16px",
            background: "var(--surface, #ffffff)",
            border: "1px solid var(--line, #e2e8f0)",
            borderRadius: 10,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
            boxShadow: "0 1px 4px rgba(0,0,0,0.02)",
          }}
        >
          {/* Left: Summary text */}
          <div style={{ fontSize: 12.5, color: "var(--text-2, #475569)" }}>
            Showing <strong>{(validPage - 1) * pageSize + 1}</strong> to <strong>{Math.min(validPage * pageSize, totalFiltered)}</strong> of <strong>{totalFiltered}</strong> passenger(s)
            {totalFiltered !== stagedRows.length && (
              <span style={{ color: "var(--text-3, #64748b)", marginLeft: 6 }}>
                (filtered from {stagedRows.length} total staged)
              </span>
            )}
          </div>

          {/* Right: Page Size Selector & Navigation Buttons */}
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            {/* Page Size Selector */}
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 11.5, color: "var(--text-3, #64748b)", fontWeight: 700 }}>Show:</span>
              <select
                className="etms-select"
                style={{
                  padding: "4px 8px",
                  fontSize: 12,
                  fontWeight: 700,
                  height: 32,
                  minWidth: 72,
                  borderRadius: 6,
                }}
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              <span style={{ fontSize: 11.5, color: "var(--text-3, #64748b)" }}>per page</span>
            </div>

            {/* Navigation Buttons */}
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button
                type="button"
                className="etms-btn etms-btn--ghost"
                style={{ padding: "4px 9px", fontSize: 11.5, height: 32, fontWeight: 700 }}
                disabled={validPage <= 1}
                onClick={() => setCurrentPage(1)}
                title="First Page"
              >
                ⏮ First
              </button>
              <button
                type="button"
                className="etms-btn etms-btn--ghost"
                style={{ padding: "4px 9px", fontSize: 11.5, height: 32, fontWeight: 700 }}
                disabled={validPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                title="Previous Page"
              >
                ◀ Prev
              </button>

              {/* Page Number Chips */}
              <div style={{ display: "flex", alignItems: "center", gap: 3, margin: "0 4px" }}>
                {Array.from({ length: totalPages }).map((_, idx) => {
                  const pageNum = idx + 1;
                  if (
                    pageNum === 1 ||
                    pageNum === totalPages ||
                    Math.abs(pageNum - validPage) <= 1
                  ) {
                    const isActive = pageNum === validPage;
                    return (
                      <button
                        key={pageNum}
                        type="button"
                        onClick={() => setCurrentPage(pageNum)}
                        style={{
                          minWidth: 30,
                          height: 32,
                          padding: "0 6px",
                          borderRadius: 6,
                          border: isActive ? "1px solid var(--ink, #0f172a)" : "1px solid var(--line, #e2e8f0)",
                          background: isActive ? "var(--ink, #0f172a)" : "var(--surface-2, #f8fafc)",
                          color: isActive ? "#ffffff" : "var(--ink, #0f172a)",
                          fontWeight: isActive ? 800 : 600,
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        {pageNum}
                      </button>
                    );
                  } else if (
                    pageNum === validPage - 2 ||
                    pageNum === validPage + 2
                  ) {
                    return (
                      <span key={pageNum} style={{ padding: "0 3px", color: "var(--text-3, #64748b)", fontSize: 12 }}>
                        …
                      </span>
                    );
                  }
                  return null;
                })}
              </div>

              <button
                type="button"
                className="etms-btn etms-btn--ghost"
                style={{ padding: "4px 9px", fontSize: 11.5, height: 32, fontWeight: 700 }}
                disabled={validPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                title="Next Page"
              >
                Next ▶
              </button>
              <button
                type="button"
                className="etms-btn etms-btn--ghost"
                style={{ padding: "4px 9px", fontSize: 11.5, height: 32, fontWeight: 700 }}
                disabled={validPage >= totalPages}
                onClick={() => setCurrentPage(totalPages)}
                title="Last Page"
              >
                Last ⏭
              </button>
            </div>
          </div>
        </div>
      )}

      {pinFixIdx != null && stagedRows[pinFixIdx] && (
        <StagingPinFixModal
          row={stagedRows[pinFixIdx]}
          sameLandmarkCount={stagedRows.filter((sr) => {
            const a = String(sr.landmark_1 || sr.pickup_point || "").trim().toLowerCase();
            const b = String(stagedRows[pinFixIdx]?.landmark_1 || stagedRows[pinFixIdx]?.pickup_point || "").trim().toLowerCase();
            return a && b && a === b;
          }).length}
          onClose={() => setPinFixIdx(null)}
          onApply={(lat, lng, applyToSameLandmark) => {
            const targetLm1 = String(stagedRows[pinFixIdx]?.landmark_1 || stagedRows[pinFixIdx]?.pickup_point || "").trim().toLowerCase();
            setStagedRows((prev) =>
              prev.map((sr, i) => {
                const srLm1 = String(sr.landmark_1 || sr.pickup_point || "").trim().toLowerCase();
                const match = i === pinFixIdx || (applyToSameLandmark && targetLm1 && srLm1 === targetLm1);
                if (!match) return sr;
                return {
                  ...sr,
                  home_lat: lat,
                  home_lng: lng,
                  pickup_lat: lat,
                  pickup_lng: lng,
                  geocode_precision: "EXACT_SOCIETY",
                  geo_status: "VERIFIED",
                  geocode_source: "manual_pin",
                  _pinManual: true,
                };
              })
            );
            const curRow = stagedRows[pinFixIdx];
            api("/etms/employees/geocode-cache", {
              method: "POST",
              body: {
                lat,
                lng,
                landmark_1: curRow?.landmark_1 || curRow?.["landmark 1"] || "",
                landmark_2: curRow?.landmark_2 || curRow?.["landmark 2"] || "",
                address: curRow?.pickup_point || curRow?.home_address || "",
              },
            }).catch(() => {});
            setPinFixIdx(null);
          }}
        />
      )}
        </>
      )}
    </div>
  );
}

function StagingPinFixModal({ row, sameLandmarkCount, onClose, onApply }) {
  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markerRef = useRef(null);
  const [coords, setCoords] = useState(() => ({
    lat: Number(row.home_lat || 23.2156),
    lng: Number(row.home_lng || 72.6369),
  }));
  const [searchQ, setSearchQ] = useState(() => [row.landmark_1, row.landmark_2].filter(Boolean).join(", "));
  const [searching, setSearching] = useState(false);
  const [applyAllSame, setApplyAllSame] = useState(sameLandmarkCount > 1);
  const [pinMapStyle, setPinMapStyle] = useState("street");
  const pinTileRef = useRef(null);

  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return;
    const map = L.map(mapRef.current, { center: [coords.lat, coords.lng], zoom: 15 });
    const tileLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);
    pinTileRef.current = tileLayer;
    const pinIcon = L.divIcon({
      className: "",
      html: `<div style="width:18px;height:18px;border-radius:50%;background:#dc2626;border:3px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.45);"></div>`,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    });
    const marker = L.marker([coords.lat, coords.lng], { draggable: true, icon: pinIcon }).addTo(map);
    marker.on("dragend", () => {
      const p = marker.getLatLng();
      setCoords({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) });
    });
    map.on("click", (ev) => {
      marker.setLatLng(ev.latlng);
      setCoords({ lat: Number(ev.latlng.lat.toFixed(6)), lng: Number(ev.latlng.lng.toFixed(6)) });
    });
    mapInstanceRef.current = map;
    markerRef.current = marker;
    requestAnimationFrame(() => map.invalidateSize());
    setTimeout(() => map.invalidateSize(), 150);
    return () => {
      map.remove();
      mapInstanceRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (pinTileRef.current) {
      map.removeLayer(pinTileRef.current);
    }
    const nextUrl =
      pinMapStyle === "satellite"
        ? "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
        : "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
    const nextAttr =
      pinMapStyle === "satellite"
        ? "Tiles &copy; Esri"
        : "&copy; OpenStreetMap contributors";
    pinTileRef.current = L.tileLayer(nextUrl, { attribution: nextAttr, maxZoom: 19 }).addTo(map);
  }, [pinMapStyle]);

  const handleSearch = async () => {
    if (!searchQ.trim()) return;
    setSearching(true);
    try {
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(searchQ.trim().toLowerCase().includes("india") ? searchQ.trim() : searchQ.trim() + ", India")}&format=json&limit=1&countrycodes=in`;
      const r = await fetch(url);
      const j = await r.json();
      if (Array.isArray(j) && j[0]?.lat && j[0]?.lon) {
        const lat = Number(Number(j[0].lat).toFixed(6));
        const lng = Number(Number(j[0].lon).toFixed(6));
        setCoords({ lat, lng });
        markerRef.current?.setLatLng([lat, lng]);
        mapInstanceRef.current?.setView([lat, lng], 16);
      }
    } catch (_) {
    } finally {
      setSearching(false);
    }
  };

  return (
    <Modal title={`Fix Pin: ${row.name || row.landmark_1 || "Passenger"}`} onClose={onClose} width={560}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", gap: 6 }}>
          <input
            type="text"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSearch(); } }}
            placeholder="Search society, gate, or sector..."
            style={{ flex: 1, height: 32, padding: "0 10px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12 }}
          />
          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            onClick={handleSearch}
            disabled={searching}
            style={{ height: 32, padding: "0 12px", fontSize: 11.5 }}
          >
            {searching ? "Searching..." : "Search"}
          </button>
          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            onClick={() => setPinMapStyle((m) => (m === "street" ? "satellite" : "street"))}
            style={{ height: 32, padding: "0 10px", fontSize: 11, fontWeight: 700 }}
          >
            {pinMapStyle === "street" ? "Satellite" : "Street"}
          </button>
        </div>

        <div ref={mapRef} style={{ width: "100%", height: 290, borderRadius: 8, border: "1px solid #e2e8f0", overflow: "hidden" }} />

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5, color: "#475569" }}>
          <span>Drag marker or click map to set exact society gate</span>
          <span style={{ fontFamily: "monospace", fontWeight: 700, color: "#0f172a" }}>
            {coords.lat.toFixed(6)}, {coords.lng.toFixed(6)}
          </span>
        </div>

        {sameLandmarkCount > 1 && (
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 600, color: "#1e293b", cursor: "pointer", background: "#f8fafc", padding: "6px 10px", borderRadius: 6, border: "1px solid #e2e8f0" }}>
            <input type="checkbox" checked={applyAllSame} onChange={(e) => setApplyAllSame(e.target.checked)} />
            Apply to all {sameLandmarkCount} riders with same Landmark 1
          </label>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <button type="button" className="etms-btn etms-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="etms-btn etms-btn--primary"
            onClick={() => onApply(coords.lat, coords.lng, applyAllSame)}
          >
            Apply to Row
          </button>
        </div>
      </div>
    </Modal>
  );
}
