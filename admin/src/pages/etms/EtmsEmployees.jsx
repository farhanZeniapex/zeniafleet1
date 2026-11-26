import React, { useState, useEffect, useMemo, useRef } from "react";
import * as XLSX from "xlsx";
import ExcelJS from "exceljs";
import { useVirtualizer } from "@tanstack/react-virtual";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { useCustomer, CustomerBar, g } from "./_shared.jsx";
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
  const [deptFilter, setDeptFilter] = useState("all");
  const [genderFilter, setGenderFilter] = useState("all");
  const [geoFilter, setGeoFilter] = useState("all"); // 'all' | 'geocoded' | 'missing'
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
    const map = new Map();
    (allEmployees || []).forEach((e) => {
      if (e.shift_time) {
        const timePart = e.shift_time.trim();
        const dirPart = (e.shift_direction || "logout").toUpperCase();
        const label = `${timePart} ${dirPart}`;
        map.set(label, (map.get(label) || 0) + 1);
      }
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [allEmployees]);

  // Natural comparison for employee codes (e.g. 1, 2, 10, EMP-1, EMP-2, EMP-101, EMP-107)
  const naturalCompareEmp = (a, b) => {
    const codeA = String(a?.emp_code || "").trim();
    const codeB = String(b?.emp_code || "").trim();
    return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: "base" });
  };

  // Filtered & naturally sorted employees (Emp Code 1, 2... on top)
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
      // Shift
      if (shiftFilter !== "all") {
        const fullKey = `${e.shift_time || ""} ${(e.shift_direction || "logout").toUpperCase()}`.trim();
        if (fullKey !== shiftFilter && e.shift_code !== shiftFilter && e.shift_time !== shiftFilter) return false;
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
      setSuccessMsg(`✓ Smart Geocoding complete: ${res.geocoded_count} employee address coordinates resolved!`);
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
          "COLOR GUIDE:  🟥 SOFT RED = MANDATORY (Must Fill)   |   🟧 SOFT ORANGE = RECOMMENDED & SAFETY (Code, Gender, Contacts)   |   🟩 SOFT GREEN = OPTIONAL (Can Leave Blank)"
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
          // 🟥 RED (Mandatory)
          { label: "name * [MANDATORY]", width: 24, type: "mandatory" },
          { label: "landmark_1 * [MANDATORY]", width: 42, type: "mandatory" },
          { label: "branch_site * [MANDATORY]", width: 30, type: "mandatory" },

          // 🟧 ORANGE (Recommended & Safety)
          { label: "emp_code [RECOMMENDED]", width: 26, type: "recommended" },
          { label: "gender (M/F) [SAFETY]", width: 22, type: "recommended" },
          { label: "phone [RECOMMENDED]", width: 22, type: "recommended" },
          { label: "emergency_phone [SAFETY]", width: 26, type: "recommended" },

          // 🟩 GREEN (Optional / Can Leave Blank)
          { label: "landmark_2 [OPTIONAL AREA]", width: 32, type: "optional" },
          { label: "shift (e.g. 10:00 to 19:00)", width: 26, type: "optional" },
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
            // 🟥 Soft Light Red Fill (#FEE2E2), Dark Red Text (#991B1B)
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
            // 🟧 Soft Light Orange Fill (#FFEDD5), Dark Orange Text (#C2410C)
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
            // 🟩 Soft Light Green Fill (#DCFCE7), Dark Green Text (#15803D)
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
            "Aarav Sharma",
            "Sector 21 Shopping Center Gandhinagar",
            "Adalaj Corporate Campus",
            "EMP-101",
            "M",
            "9876500001",
            "9876500901",
            "Sector 21 Gandhinagar",
            "10:00 to 19:00",
            "Technology",
            "11-12-2026",
            "",
          ],
          [
            "Priya Patel",
            "Sargasan Cross Roads Gandhinagar",
            "Adalaj Corporate Campus",
            "EMP-102",
            "F",
            "9876500002",
            "9876500902",
            "Sargasan Circle Gandhinagar",
            "10:00 to 19:00",
            "Operations",
            "11-12-2026",
            "night_shield",
          ],
          [
            "Rohan Mehta",
            "Prahlad Nagar SG Highway Ahmedabad",
            "Adalaj Corporate Campus",
            "EMP-103",
            "M",
            "9876500003",
            "9876500903",
            "Prahlad Nagar Garden Ahmedabad",
            "10:30 to 17:20",
            "DevOps",
            "11-12-2026",
            "",
          ],
          [
            "Ananya Iyer",
            "Bopal Cross Road Ahmedabad",
            "Adalaj Corporate Campus",
            "EMP-104",
            "F",
            "9876500004",
            "9876500904",
            "Bopal Circle Ahmedabad",
            "10:30 to 17:20",
            "Design UI",
            "11-12-2026",
            "night_shield",
          ],
          [
            "Vikram Singh",
            "Kalupur Railway Station Ahmedabad",
            "Adalaj Corporate Campus",
            "EMP-105",
            "M",
            "9876500005",
            "9876500905",
            "Kalupur Station Gate 1 Ahmedabad",
            "02:30 to 11:30",
            "Finance",
            "11-12-2026",
            "",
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
      "name * [MANDATORY]",
      "landmark_1 * [MANDATORY]",
      "branch_site * [MANDATORY]",
      "emp_code [RECOMMENDED]",
      "gender (M/F) [SAFETY]",
      "phone [RECOMMENDED]",
      "emergency_phone [SAFETY]",
      "landmark_2 [OPTIONAL AREA]",
      "shift (e.g. 10:00 to 19:00)",
      "department",
      "ride_date (DD-MM-YYYY)",
      "special_care (night_shield/pregnant)",
    ];
    const sampleRows = [
      ["Aarav Sharma", "Sector 21 Shopping Center Gandhinagar", "Adalaj Corporate Campus", "EMP-101", "M", "9876500001", "9876500901", "Sector 21 Gandhinagar", "10:00 to 19:00", "Technology", "11-12-2026", ""],
      ["Priya Patel", "Sargasan Cross Roads Gandhinagar", "Adalaj Corporate Campus", "EMP-102", "F", "9876500002", "9876500902", "Sargasan Circle Gandhinagar", "10:00 to 19:00", "Operations", "11-12-2026", "night_shield"],
      ["Rohan Mehta", "Prahlad Nagar SG Highway Ahmedabad", "Adalaj Corporate Campus", "EMP-103", "M", "9876500003", "9876500903", "Prahlad Nagar Garden Ahmedabad", "10:30 to 17:20", "DevOps", "11-12-2026", ""],
      ["Ananya Iyer", "Bopal Cross Road Ahmedabad", "Adalaj Corporate Campus", "EMP-104", "F", "9876500004", "9876500904", "Bopal Circle Ahmedabad", "10:30 to 17:20", "Design UI", "11-12-2026", "night_shield"],
      ["Vikram Singh", "Kalupur Railway Station Ahmedabad", "Adalaj Corporate Campus", "EMP-105", "M", "9876500005", "9876500905", "Kalupur Station Gate 1 Ahmedabad", "02:30 to 11:30", "Finance", "11-12-2026", ""],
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
      <div className="etms-page" style={{ padding: "16px 24px", maxWidth: 1720, margin: "0 auto", minHeight: "100vh" }}>
        <CustomerBar cust={cust} />
        <EmployeeImportStudio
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

      {/* 4. Customer Bar & Filter Controls */}
      <CustomerBar {...cust}>
        {/* Search */}
        <div className="field-block" style={{ marginBottom: 0, flex: 1, minWidth: 200, maxWidth: 300 }}>
          <label>Search Directory</label>
          <input
            className="etms-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Name, Emp code, phone, address…"
          />
        </div>

        {/* Department Filter */}
        <div className="field-block" style={{ marginBottom: 0, minWidth: 160 }}>
          <label>Department</label>
          <select className="etms-select" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
            <option value="all">All Departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </div>

        {/* Gender Filter */}
        <div className="field-block" style={{ marginBottom: 0, minWidth: 120 }}>
          <label>Gender</label>
          <select className="etms-select" value={genderFilter} onChange={(e) => setGenderFilter(e.target.value)}>
            <option value="all">All</option>
            <option value="F">Female (F)</option>
            <option value="M">Male (M)</option>
            <option value="O">Other (O)</option>
          </select>
        </div>

        {/* Geocode Filter */}
        <div className="field-block" style={{ marginBottom: 0, minWidth: 140 }}>
          <label>Geocode Status</label>
          <select className="etms-select" value={geoFilter} onChange={(e) => setGeoFilter(e.target.value)}>
            <option value="all">All Locations</option>
            <option value="geocoded">Geocoded Safe-Spots</option>
            <option value="missing">Missing Coordinates</option>
          </select>
        </div>

        {/* Shift Filter - Fixed Downward Opening */}
        <div className="field-block" ref={shiftDropdownRef} style={{ marginBottom: 0, minWidth: 180, position: "relative" }}>
          <label>Shift Schedule</label>
          <button
            type="button"
            onClick={() => setShiftDropdownOpen(!shiftDropdownOpen)}
            className="etms-select"
            style={{
              width: "100%",
              height: 36,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              textAlign: "left",
              padding: "0 10px",
              fontSize: 12,
              fontWeight: 600,
              background: "var(--surface)",
              border: shiftDropdownOpen ? "1.5px solid var(--brand, #0284c7)" : "1px solid var(--line)",
              borderRadius: 8,
              boxShadow: shiftDropdownOpen ? "0 0 0 3px var(--brand-50, rgba(2, 132, 199, 0.15))" : "none",
              cursor: "pointer",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              <span style={{ fontSize: 12 }}>⏱️</span>
              <span style={{ color: shiftFilter === "all" ? "var(--text-2)" : "var(--text-1)", fontWeight: shiftFilter === "all" ? 600 : 700 }}>
                {shiftFilter === "all" ? `All Shifts (${allEmployees.length})` : shiftFilter}
              </span>
            </div>
            <span style={{ fontSize: 9, color: "var(--text-3)", transform: shiftDropdownOpen ? "rotate(180deg)" : "none", transition: "transform 0.15s ease" }}>
              ▼
            </span>
          </button>

          {/* Guaranteed Downward-Opening Popover */}
          {shiftDropdownOpen && (
            <div
              style={{
                position: "absolute",
                top: "calc(100% + 4px)",
                left: 0,
                width: "100%",
                minWidth: 240,
                maxHeight: 280,
                overflowY: "auto",
                background: "var(--surface, #ffffff)",
                border: "1px solid var(--line, #e2e8f0)",
                borderRadius: 8,
                boxShadow: "0 10px 25px -5px rgba(0,0,0,0.18), 0 8px 10px -6px rgba(0,0,0,0.1)",
                zIndex: 9999,
                padding: 4,
              }}
            >
              <div
                onClick={() => {
                  setShiftFilter("all");
                  setShiftDropdownOpen(false);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 10px",
                  borderRadius: 6,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: shiftFilter === "all" ? 700 : 500,
                  background: shiftFilter === "all" ? "var(--surface-2, #f1f5f9)" : "transparent",
                  color: shiftFilter === "all" ? "var(--brand, #0284c7)" : "var(--text-1)",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2, #f1f5f9)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = shiftFilter === "all" ? "var(--surface-2, #f1f5f9)" : "transparent")}
              >
                <span>All Shifts</span>
                <span style={{ fontSize: 11, color: "var(--text-3)", background: "var(--surface)", border: "1px solid var(--line)", padding: "1px 6px", borderRadius: 10 }}>
                  {allEmployees.length}
                </span>
              </div>

              <div style={{ height: 1, background: "var(--line, #e2e8f0)", margin: "4px 0" }} />

              {availableShifts.map(([sLabel, count]) => {
                const isSelected = shiftFilter === sLabel;
                const isNight = sLabel.includes("OUT") || sLabel.includes("NGT") || sLabel.includes("02:") || sLabel.includes("03:") || sLabel.includes("04:") || sLabel.includes("05:");
                return (
                  <div
                    key={sLabel}
                    onClick={() => {
                      setShiftFilter(sLabel);
                      setShiftDropdownOpen(false);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "7px 10px",
                      borderRadius: 6,
                      cursor: "pointer",
                      fontSize: 12,
                      fontWeight: isSelected ? 700 : 500,
                      background: isSelected ? "var(--surface-2, #f1f5f9)" : "transparent",
                      color: isSelected ? "var(--brand, #0284c7)" : "var(--text-1)",
                      transition: "background 0.1s ease",
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2, #f1f5f9)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = isSelected ? "var(--surface-2, #f1f5f9)" : "transparent")}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span>{isNight ? "🌙" : "☀️"}</span>
                      <span style={{ fontFamily: "var(--mono, monospace)", fontWeight: 700 }}>{sLabel}</span>
                    </div>
                    <span style={{ fontSize: 10.5, fontWeight: 700, color: "#0284c7", background: "rgba(2, 132, 199, 0.1)", padding: "1px 6px", borderRadius: 10 }}>
                      {count} pax
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </CustomerBar>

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
                  <span>⚡ Assign Shift ({selectedEmpIds.size})</span>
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
                <th style={{ width: 75, textAlign: "center", padding: "6px 4px" }}>Shift</th>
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
                      <tr aria-hidden="true"><td colSpan={11} style={{ height: padTop, padding: 0, border: 0 }} /></tr>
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

                          {/* Shift */}
                          <td style={{ width: 75, textAlign: "center", padding: "4px 4px", fontSize: 11 }}>
                            {e.shift_time ? (
                              <span style={{ fontWeight: 600, fontFamily: "monospace" }}>{e.shift_time}</span>
                            ) : (
                              <span style={{ color: "var(--text-3)" }}>—</span>
                            )}
                            {e.shift_direction && (
                              <span style={{ marginLeft: 3, fontSize: 8.5, padding: "1px 3px", borderRadius: 3, background: "#f1f5f9", color: "#475569", fontWeight: 700, textTransform: "uppercase" }}>
                                {e.shift_direction === "login" ? "IN" : e.shift_direction === "logout" ? "OUT" : e.shift_direction}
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
                <span style={{ fontSize: 18 }}>⚡</span>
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
        <button className="btn" style={{ background: "var(--indigo, var(--brand))", color: "var(--surface)", fontWeight: 700 }} onClick={handleSave} disabled={saving}>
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
        <div className="field-block">
          <label>Employee Code *</label>
          <input className="etms-input" value={f.emp_code} onChange={up("emp_code")} placeholder="e.g. EMP-106" disabled={isEdit} />
        </div>

        <div className="field-block">
          <label>Full Name *</label>
          <input className="etms-input" value={f.name} onChange={up("name")} placeholder="e.g. Ananya Patel" />
        </div>

        <div className="field-block">
          <label>Gender & Night Safety Rule *</label>
          <select className="etms-select" value={f.gender} onChange={up("gender")}>
            <option value="M">Male (M)</option>
            <option value="F">Female (F) — Night Escort Mandated</option>
            <option value="O">Other (O)</option>
            <option value="U">Unspecified</option>
          </select>
        </div>

        <div className="field-block">
          <label>Mobile Phone (10 Digits)</label>
          <input className="etms-input" value={f.phone} onChange={up("phone")} placeholder="e.g. 9876543210" />
        </div>

        <div className="field-block">
          <label>Corporate Email</label>
          <input className="etms-input" type="email" value={f.email} onChange={up("email")} placeholder="e.g. user@company.com" />
        </div>

        <div className="field-block">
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
          <div className="field-block">
            <label>Shift Code</label>
            <select className="etms-select" value={f.shift_code} onChange={up("shift_code")}>
              <option value="">— Not Assigned —</option>
              <option value="MOR-0700">MOR-0700 · Morning (07:00)</option>
              <option value="GEN-0900">GEN-0900 · General (09:00)</option>
              <option value="EVE-1800">EVE-1800 · Evening (18:00)</option>
              <option value="NIGHT-2200">NIGHT-2200 · Night (22:00)</option>
              <option value="NIGHT-0230">NIGHT-0230 · Late Night (02:30)</option>
            </select>
          </div>

          <div className="field-block">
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

          <div className="field-block">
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
              <div className="field-block">
                <label style={{ fontSize: 11, fontWeight: 700 }}>Safe-Spot Latitude (N)</label>
                <input
                  className="etms-input"
                  value={f.home_lat}
                  onChange={up("home_lat")}
                  placeholder="e.g. 23.245051"
                  style={{ fontSize: 12 }}
                />
              </div>
              <div className="field-block">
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
            <span>{geoNotice.type === "ok" ? "✓" : geoNotice.type === "err" ? "⚠️" : "ℹ️"}</span>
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
              {f.home_lat && f.home_lng ? "🎯" : "⚠️"}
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
          <span>💡</span>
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
          <div className="field-block">
            <label>Contact Name</label>
            <input className="etms-input" value={f.ec_name} onChange={up("ec_name")} placeholder="e.g. Rajesh Patel" />
          </div>
          <div className="field-block">
            <label>Relationship</label>
            <input className="etms-input" value={f.ec_relation} onChange={up("ec_relation")} placeholder="e.g. Father, Spouse" />
          </div>
          <div className="field-block">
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

export function EmployeeImportStudio({ customerId, customerName, existingEmployees = [], onClose, onDone, setErr, onDownloadTemplate }) {
  const [sites, setSites] = useState([]);
  const [selectedSiteId, setSelectedSiteId] = useState("");
  const [overrideAllBranch, setOverrideAllBranch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [showRawEditor, setShowRawEditor] = useState(false);
  const [filterTab, setFilterTab] = useState("all"); // 'all' | 'warnings' | 'ready' | 'existing'
  const [searchQ, setSearchQ] = useState("");
  const [pageSize, setPageSize] = useState(25); // Customizable: 10, 25, 50, 100
  const [currentPage, setCurrentPage] = useState(1);
  const [importProgress, setImportProgress] = useState(null);

  useEffect(() => {
    if (customerId) {
      api(`/etms/sites?customer_id=${customerId}`)
        .then((res) => {
          const list = res.sites || [];
          setSites(list);
          if (list.length > 0 && !selectedSiteId) {
            setSelectedSiteId(String(list[0].id));
          }
        })
        .catch(() => {});
    }
  }, [customerId]);

  const selectedSite = sites.find((s) => String(s.id) === String(selectedSiteId)) || sites[0];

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

      // 🟥 RED MANDATORY FIELDS
      obj.name = getVal(["name", "passenger name", "employee name"]) || "";
      const lm1 = getVal(["landmark_1", "landmark 1", "safe-spot", "pickup_point", "pickup point", "home_address", "home address"]) || obj.pickup_point || obj.home_address || "";
      const lm2 = getVal(["landmark_2", "landmark 2", "area"]) || "";
      const fullLoc = [lm1, lm2].filter(Boolean).join(", ");
      obj.home_address = lm1 || fullLoc || obj.home_address || "";
      obj.pickup_point = lm1 || fullLoc || obj.pickup_point || "";
      obj.branch_site = getVal(["branch", "campus", "site"]) || "";

      // 🟧 ORANGE RECOMMENDED & SAFETY FIELDS
      obj.emp_code = getVal(["emp_code", "emp code", "code"]) || "";
      obj.gender = (getVal(["gender", "sex"]) || "").toUpperCase().slice(0, 1);
      obj.emergency_phone = getVal(["emergency", "emg"]) || "";

      // 🟩 GREEN OPTIONAL FIELDS
      // Match phone if column is not emergency phone
      const phoneVal = getVal(["phone", "mobile", "contact"]);
      obj.phone = phoneVal !== obj.emergency_phone ? phoneVal : (obj["phone"] || "");
      obj.department = getVal(["dept", "department"]) || "";
      obj.ride_date = getVal(["ride_date", "date"]) || "";
      obj.shift_time = getVal(["shift"]) || "10:00 to 19:00";
      obj.vehicle_type = getVal(["vehicle"]) || "6_SEATER";
      obj.shift_direction = (getVal(["direction"]) || "LOGOUT").toUpperCase();
      obj.planned_pickup = getVal(["planned pickup", "pickup_time"]) || "";
      obj.planned_drop = getVal(["planned drop", "drop_time"]) || "";
      obj.special_care = getVal(["special_care", "care", "shield"]) || "";

      return obj;
    });
  };

  const [stagedRows, setStagedRows] = useState(() => parseRawToRows(text));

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
        if (wb.SheetNames.includes("Passenger Manifest")) sheetName = "Passenger Manifest";
        else if (wb.SheetNames.includes("Vehicle Schedule")) sheetName = "Vehicle Schedule";
        else if (wb.SheetNames.includes("ETMS Import Schedule")) sheetName = "ETMS Import Schedule";
        const ws = wb.Sheets[sheetName];
        const csv = XLSX.utils.sheet_to_csv(ws);
        handleRawTextChange(csv);
      } catch (err) {
        alert("File parse error: " + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const companyPrefix = useMemo(() => {
    const raw = String(customerName || "Corp").trim();
    const firstWord = raw.split(/\s+/)[0];
    return firstWord.length <= 4 ? firstWord : firstWord.slice(0, 4);
  }, [customerName]);

  const existingCodesSet = useMemo(() => {
    const s = new Set();
    (existingEmployees || []).forEach((e) => {
      if (e.emp_code) s.add(String(e.emp_code).trim().toUpperCase());
    });
    return s;
  }, [existingEmployees]);

  const evaluateRow = (r) => {
    const issues = [];
    let hasDateMismatch = false;
    let isBlocking = false;

    // 🟥 1. Mandatory Landmark 1 / Safe-Spot Check (RED) - Absolute requirement for AI Routing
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

    // 🟥 2. Mandatory Branch Campus Check (RED)
    const hasBranch = Boolean(r.branch_site && String(r.branch_site).trim()) || Boolean(selectedSiteId);
    if (!hasBranch) {
      issues.push({ id: "branch_missing", severity: "error", label: "Mandatory: Missing Branch Campus" });
      isBlocking = true;
    }

    // 🟧 3. Passenger Name Check (Auto-generates dummy name like Vish-01 if blank)
    const hasName = Boolean(r.name && String(r.name).trim());
    if (!hasName) {
      const dummySuggestion = `${companyPrefix}-${String(r._row || 1).padStart(2, "0")}`;
      issues.push({ id: "name_missing", severity: "warn", label: `Auto-Dummy Name: ${dummySuggestion}` });
    }

    // 🟧 4. Recommended Emp Code (Auto-generates EMP-01 if blank)
    const hasCode = Boolean(r.emp_code && String(r.emp_code).trim() && r.emp_code.toLowerCase() !== "auto");
    if (!hasCode) {
      const codeSuggestion = `EMP-${String(r._row || 1).padStart(2, "0")}`;
      issues.push({ id: "code_missing", severity: "warn", label: `Auto-Code: ${codeSuggestion}` });
    }

    // 🟧 5. Recommended & Safety Gender (ORANGE)
    const gen = String(r.gender || r.sex || "").trim().toUpperCase();
    if (!gen || (gen !== "M" && gen !== "F")) {
      issues.push({ id: "gender_missing", severity: "warn", label: "Safety Alert: Missing Gender (Night Escort Audit)" });
    }

    // 🟧 6. Recommended & Safety Emergency Phone (ORANGE)
    const emg = String(r.emergency_phone || "").replace(/\D/g, "");
    if (!emg || emg.length < 10) {
      issues.push({ id: "emg_missing", severity: "warn", label: "Safety Alert: Missing/Invalid Emergency Contact" });
    }

    // 🟩 7. Optional Phone Check (GREEN)
    const rawPh = String(r.phone || r.mobile || "").replace(/\D/g, "");
    if (r.phone && rawPh.length < 10) {
      issues.push({ id: "phone_invalid", severity: "info", label: "Optional: Phone < 10 digits" });
    }

    // 🟩 8. Shift Window Check (GREEN)
    const hasShift = Boolean(r.shift_time || r.shift || r["shift type/time"]);
    if (!hasShift) {
      issues.push({ id: "shift_missing", severity: "info", label: "Optional: No Shift Window Specified" });
    }

    // 9. Date Cutover Check
    if (r.ride_date) {
      const cleanRide = String(r.ride_date).trim();
      const pPick = String(r.planned_pickup || r.pickup_time || "").trim();
      const pDrop = String(r.planned_drop || r.drop_time || "").trim();
      const pickDate = pPick.includes(" ") ? pPick.split(" ")[0] : null;
      const dropDate = pDrop.includes(" ") ? pDrop.split(" ")[0] : null;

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

    return {
      issues,
      hasDateMismatch,
      isExisting,
      isBlocking,
      isClean: issues.filter((it) => it.severity === "error").length === 0,
    };
  };

  const rowsWithMeta = useMemo(() => {
    return stagedRows.map((r, i) => {
      const meta = evaluateRow(r);
      return { ...r, _idx: i, _meta: meta };
    });
  }, [stagedRows, existingCodesSet]);

  const totalCount = stagedRows.length;
  const blockingCount = useMemo(() => rowsWithMeta.filter((r) => r._meta.isBlocking).length, [rowsWithMeta]);
  const warningsCount = useMemo(() => rowsWithMeta.filter((r) => r._meta.issues.some((it) => it.severity === "warn" || it.severity === "error")).length, [rowsWithMeta]);
  const dateMismatchCount = useMemo(() => rowsWithMeta.filter((r) => r._meta.hasDateMismatch).length, [rowsWithMeta]);
  const cleanCount = useMemo(() => rowsWithMeta.filter((r) => r._meta.isClean).length, [rowsWithMeta]);
  const existingCount = useMemo(() => rowsWithMeta.filter((r) => r._meta.isExisting).length, [rowsWithMeta]);

  const updateRowField = (idx, field, val) => {
    setStagedRows((prev) => {
      const copy = [...prev];
      copy[idx] = { ...copy[idx], [field]: val };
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
        if (!next.name || !String(next.name).trim()) {
          next.name = `${companyPrefix}-${rowNum}`;
        }
        if (!next.emp_code || next.emp_code.toLowerCase() === "auto" || !String(next.emp_code).trim()) {
          next.emp_code = `EMP-${rowNum}`;
        }
        return next;
      });
    });
  };

  const displayedRows = useMemo(() => {
    let list = rowsWithMeta;

    if (filterTab === "warnings") {
      list = list.filter((r) => r._meta.issues.some((it) => it.severity === "warn"));
    } else if (filterTab === "ready") {
      list = list.filter((r) => r._meta.isClean);
    } else if (filterTab === "existing") {
      list = list.filter((r) => r._meta.isExisting);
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
  }, [rowsWithMeta, filterTab, searchQ]);

  // Reset pagination on filter/search change
  useEffect(() => {
    setCurrentPage(1);
  }, [filterTab, searchQ, pageSize, stagedRows.length]);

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
      const confirmMsg = `⚠️ Attention: ${blockingRows.length} passenger rows are missing mandatory fields (Name, Landmark 1, or Branch Campus)!\n\nAI Cabs cannot route without safe-spots.\n\n• Click "OK" to ONLY onboard the ${cleanCount} VALID passengers (excluding ${blockingRows.length} broken rows)\n• Click "Cancel" to go back and fix them in Studio.`;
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
            customer_id: customerId,
            site_id: selectedSiteId ? Number(selectedSiteId) : null,
            override_branch: overrideAllBranch,
            rows: batchSlice,
          },
        });

        createdTotal += res.created || 0;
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
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* 1. Sleek Enterprise Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, borderBottom: "1px solid var(--line, #e2e8f0)", paddingBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            onClick={onClose}
            style={{ fontWeight: 600, padding: "6px 12px", display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}
          >
            <IconArrowLeft /> Back
          </button>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h1 style={{ fontSize: 18, margin: 0, fontWeight: 700, color: "var(--ink, #0f172a)", letterSpacing: "-0.01em" }}>
                Import &amp; Data Cleansing Studio
              </h1>
              <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 6px", borderRadius: 4, background: "#f1f5f9", color: "#475569", border: "1px solid #e2e8f0", textTransform: "uppercase" }}>
                Staging
              </span>
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-3, #64748b)", marginTop: 2 }}>
              Client: <strong style={{ color: "var(--text-1, #1e293b)" }}>{customerName || "Corporate Account"}</strong> · Review and validate passenger rows before committing to master
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            onClick={onClose}
            disabled={busy}
            style={{ fontSize: 12, padding: "7px 14px" }}
          >
            Discard
          </button>
          <button
            type="button"
            className="btn"
            style={{
              background: blockingCount > 0 ? "#b45309" : "#0f172a",
              color: "#ffffff",
              fontWeight: 600,
              padding: "7px 18px",
              fontSize: 12.5,
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              borderRadius: 6,
              border: "1px solid #0f172a",
              cursor: busy ? "wait" : "pointer",
            }}
            onClick={() => handleImport(false)}
            disabled={busy || !stagedRows.length}
          >
            {busy
              ? "Publishing…"
              : blockingCount > 0
              ? `Commit Valid (${cleanCount}) · ${blockingCount} Blocked`
              : `Commit ${stagedRows.length} Passengers`}
          </button>
        </div>
      </div>

      {/* 2. Real-Time Smart Progress Loading Animation */}
      {importProgress && (
        <div
          style={{
            background: "#0f172a",
            color: "#ffffff",
            borderRadius: 12,
            padding: "16px 20px",
            boxShadow: "0 10px 25px -5px rgba(15, 23, 42, 0.4), 0 8px 10px -6px rgba(15, 23, 42, 0.2)",
            border: "1px solid #1e293b",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          {/* Header row: Status title & Live stats */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: "50%",
                  background: "rgba(56, 189, 248, 0.15)",
                  border: "1px solid rgba(56, 189, 248, 0.3)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <svg
                  className="zf-spin"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
              </div>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700, letterSpacing: "-0.01em", color: "#f8fafc" }}>
                  Committing Passenger Manifest &amp; Resolving Safe-Spots…
                </div>
                <div style={{ fontSize: 11.5, color: "#94a3b8", marginTop: 2 }}>
                  Batch <strong>{importProgress.currentBatch}</strong> of <strong>{importProgress.totalBatches}</strong> · {importProgress.speedText}
                </div>
              </div>
            </div>

            {/* Right: ETA Badge & Counts */}
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div
                style={{
                  background: "rgba(56, 189, 248, 0.12)",
                  border: "1px solid rgba(56, 189, 248, 0.25)",
                  color: "#38bdf8",
                  padding: "5px 12px",
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: 700,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
                {importProgress.etaText}
              </div>

              <div style={{ fontSize: 12, color: "#cbd5e1", textAlign: "right" }}>
                <strong>{importProgress.processed}</strong> / {importProgress.total} processed
                <span style={{ fontSize: 11, color: "#94a3b8", marginLeft: 6 }}>
                  ({importProgress.percent}%)
                </span>
              </div>
            </div>
          </div>

          {/* Animated Progress Bar */}
          <div
            style={{
              width: "100%",
              height: 10,
              background: "#1e293b",
              borderRadius: 5,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${importProgress.percent}%`,
                height: "100%",
                background: "linear-gradient(90deg, #38bdf8, #818cf8, #34d399)",
                borderRadius: 5,
                transition: "width 0.35s ease-in-out",
                boxShadow: "0 0 12px rgba(56, 189, 248, 0.5)",
              }}
            />
          </div>

          {/* Sub-status breakdown */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5, color: "#94a3b8" }}>
            <div>
              New Enrolled: <strong style={{ color: "#4ade80" }}>{importProgress.created}</strong> · 
              Updated Profiles: <strong style={{ color: "#38bdf8" }}>{importProgress.updated}</strong>
            </div>
            <div style={{ fontSize: 11, color: "#64748b" }}>
              Background geocoding active · please keep this screen open
            </div>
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
            className="btn"
            style={{ background: "#166534", color: "#fff", fontWeight: 600, fontSize: 12, padding: "6px 14px", borderRadius: 6 }}
            onClick={onDone}
          >
            Return to Master
          </button>
        </div>
      )}

      {/* 3. Refined KPI Summary Cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
        <div style={{ background: "var(--surface, #ffffff)", border: "1px solid var(--line, #e2e8f0)", borderRadius: 8, padding: "10px 14px" }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "var(--text-3, #64748b)", textTransform: "uppercase", letterSpacing: "0.03em" }}>
            Total Ingested
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: "var(--ink, #0f172a)", marginTop: 2 }}>
            {totalCount}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-3, #64748b)" }}>
            Schedule passengers
          </div>
        </div>

        {blockingCount > 0 && (
          <div style={{ background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8, padding: "10px 14px" }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: "#991b1b", textTransform: "uppercase", letterSpacing: "0.03em" }}>
              Blocking Issues
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, color: "#dc2626", marginTop: 2 }}>
              {blockingCount}
            </div>
            <div style={{ fontSize: 11, color: "#991b1b" }}>
              Missing mandatory (Name, Landmark 1, Branch)
            </div>
          </div>
        )}

        <div style={{ background: warningsCount > 0 ? "#fffbeb" : "var(--surface, #ffffff)", border: warningsCount > 0 ? "1px solid #fde68a" : "1px solid var(--line, #e2e8f0)", borderRadius: 8, padding: "10px 14px" }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: warningsCount > 0 ? "#92400e" : "var(--text-3, #64748b)", textTransform: "uppercase", letterSpacing: "0.03em" }}>
            Discrepancies &amp; Warnings
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: warningsCount > 0 ? "#b45309" : "var(--ink, #0f172a)", marginTop: 2 }}>
            {warningsCount}
          </div>
          <div style={{ fontSize: 11, color: warningsCount > 0 ? "#92400e" : "var(--text-3, #64748b)" }}>
            {dateMismatchCount} date cutover mismatches
          </div>
        </div>

        <div style={{ background: "var(--surface, #ffffff)", border: "1px solid var(--line, #e2e8f0)", borderRadius: 8, padding: "10px 14px" }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#166534", textTransform: "uppercase", letterSpacing: "0.03em" }}>
            Valid &amp; Ready
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: "#166534", marginTop: 2 }}>
            {cleanCount}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-3, #64748b)" }}>
            Ready for VRP routing
          </div>
        </div>

        <div style={{ background: "var(--surface, #ffffff)", border: "1px solid var(--line, #e2e8f0)", borderRadius: 8, padding: "10px 14px" }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#334155", textTransform: "uppercase", letterSpacing: "0.03em" }}>
            Database Updates
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: "#334155", marginTop: 2 }}>
            {existingCount}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-3, #64748b)" }}>
            Matches existing profile
          </div>
        </div>
      </div>

      {/* 4. Controls & Campus Setup Bar */}
      <div style={{ background: "var(--surface, #ffffff)", border: "1px solid var(--line, #e2e8f0)", borderRadius: 8, padding: "12px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1.2fr 1.6fr auto", gap: 16, alignItems: "center" }}>
          <div>
            <label style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2, #475569)", textTransform: "uppercase", letterSpacing: "0.04em", display: "block", marginBottom: 4 }}>
              Target Branch Campus:
            </label>
            <select
              className="etms-select"
              value={selectedSiteId}
              onChange={(e) => setSelectedSiteId(e.target.value)}
              style={{ width: "100%", fontSize: 12, fontWeight: 600 }}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.address || "Main Campus"})
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 12, fontWeight: 600, color: "var(--text-1, #1e293b)" }}>
              <input
                type="checkbox"
                checked={overrideAllBranch}
                onChange={(e) => setOverrideAllBranch(e.target.checked)}
              />
              <span>Assign all passengers to this campus (Force Override)</span>
            </label>
            <div style={{ fontSize: 11, color: "var(--text-3, #64748b)", marginTop: 2 }}>
              {overrideAllBranch
                ? `All ${stagedRows.length} rows will be assigned to '${selectedSite?.name || "Selected Campus"}'.`
                : `Preserves row branch if specified; empty rows default to '${selectedSite?.name || "Selected Campus"}'.`}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <label style={{ cursor: "pointer", background: "var(--surface-2, #f8fafc)", border: "1px solid var(--line, #e2e8f0)", padding: "6px 12px", borderRadius: 6, fontSize: 12, fontWeight: 600, color: "var(--text-1, #1e293b)", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <IconUpload /> Upload File
              <input type="file" accept=".csv, .xlsx, .xls" onChange={handleFileUpload} style={{ display: "none" }} />
            </label>
            <button
              type="button"
              className="etms-btn etms-btn--ghost"
              style={{ fontSize: 12, padding: "6px 12px" }}
              onClick={() => setShowRawEditor((prev) => !prev)}
            >
              {showRawEditor ? "Hide Raw CSV" : "Edit Raw CSV"}
            </button>
          </div>
        </div>

        {/* 1-Click Operational Fixes */}
        {stagedRows.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, paddingTop: 10, borderTop: "1px solid var(--line, #e2e8f0)" }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3, #64748b)", textTransform: "uppercase", letterSpacing: "0.04em", marginRight: 4 }}>
              Quick Actions:
            </span>

            {dateMismatchCount > 0 && (
              <button
                type="button"
                className="etms-btn"
                style={{ fontSize: 11.5, padding: "4px 10px", borderColor: "#fde68a", color: "#92400e", background: "#fffbeb", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 5 }}
                onClick={bulkFixAllDates}
                title="Synchronize planned pickup/drop timestamps with the Ride Date"
              >
                <IconRefresh /> Align All Dates ({dateMismatchCount})
              </button>
            )}

            <button
              type="button"
              className="etms-btn"
              style={{
                fontSize: 11.5,
                padding: "4px 12px",
                fontWeight: 700,
                background: "#0284c7",
                color: "#ffffff",
                borderColor: "#0284c7",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                cursor: "pointer",
                boxShadow: "0 1px 3px rgba(2, 132, 199, 0.25)",
              }}
              onClick={bulkGenerateMissingNamesAndCodes}
              title={`Auto-generate dummy names (${companyPrefix}-01) and employee codes (EMP-01) for all empty rows`}
            >
              <span>⚡ Auto-Generate Names ({companyPrefix}-01) &amp; Codes</span>
            </button>
          </div>
        )}
      </div>

      {/* 5. Direct Raw CSV Editor (Collapsible) */}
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

      {/* 6. Staging Manifest Area */}
      {stagedRows.length === 0 ? (
        <div
          style={{
            border: "2px dashed var(--line, #cbd5e1)",
            borderRadius: 12,
            padding: "54px 24px",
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
              width: 52,
              height: 52,
              borderRadius: "50%",
              background: "var(--surface-sunken, #f1f5f9)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text-2, #475569)",
            }}
          >
            <IconUpload />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "var(--ink, #0f172a)" }}>
              No passenger manifest staged
            </h3>
            <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "var(--text-3, #64748b)", maxWidth: 520, lineHeight: 1.5 }}>
              Upload an Excel (.xlsx / .xls) schedule sheet or CSV file to review passenger landmarks, shift timings, and validate data before committing to employee master.
            </p>
          </div>
          <div style={{ display: "flex", gap: 10, marginTop: 8, flexWrap: "wrap", justifyContent: "center" }}>
            <label
              style={{
                cursor: "pointer",
                background: "#0f172a",
                color: "#ffffff",
                padding: "8px 18px",
                borderRadius: 6,
                fontSize: 12,
                fontWeight: 600,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <IconUpload /> Select Excel / CSV File
              <input type="file" accept=".csv, .xlsx, .xls" onChange={handleFileUpload} style={{ display: "none" }} />
            </label>

            <button
              type="button"
              className="etms-btn etms-btn--ghost"
              style={{ fontSize: 12, padding: "8px 16px" }}
              onClick={() => setShowRawEditor((prev) => !prev)}
            >
              Paste Raw Manifest
            </button>

            {onDownloadTemplate && (
              <div style={{ display: "inline-flex", gap: 6 }}>
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ fontSize: 12, padding: "8px 14px", display: "inline-flex", alignItems: "center", gap: 6 }}
                  onClick={() => onDownloadTemplate("xlsx")}
                >
                  <IconDownload /> Excel Template (.xlsx)
                </button>
                <button
                  type="button"
                  className="etms-btn etms-btn--ghost"
                  style={{ fontSize: 12, padding: "8px 10px", display: "inline-flex", alignItems: "center", gap: 4 }}
                  onClick={() => onDownloadTemplate("csv")}
                >
                  .CSV
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
      {/* Filter Tabs & Search Bar */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className={`etms-btn ${filterTab === "all" ? "etms-btn--primary" : "etms-btn--ghost"}`}
            style={{ fontSize: 11.5, padding: "4px 12px", borderRadius: 5 }}
            onClick={() => setFilterTab("all")}
          >
            All ({totalCount})
          </button>
          <button
            type="button"
            className={`etms-btn ${filterTab === "warnings" ? "etms-btn--primary" : "etms-btn--ghost"}`}
            style={{ fontSize: 11.5, padding: "4px 12px", borderRadius: 5, color: filterTab === "warnings" ? undefined : (warningsCount > 0 ? "#b45309" : undefined) }}
            onClick={() => setFilterTab("warnings")}
          >
            Attention ({warningsCount})
          </button>
          <button
            type="button"
            className={`etms-btn ${filterTab === "ready" ? "etms-btn--primary" : "etms-btn--ghost"}`}
            style={{ fontSize: 11.5, padding: "4px 12px", borderRadius: 5 }}
            onClick={() => setFilterTab("ready")}
          >
            Valid ({cleanCount})
          </button>
          <button
            type="button"
            className={`etms-btn ${filterTab === "existing" ? "etms-btn--primary" : "etms-btn--ghost"}`}
            style={{ fontSize: 11.5, padding: "4px 12px", borderRadius: 5 }}
            onClick={() => setFilterTab("existing")}
          >
            Updates ({existingCount})
          </button>
        </div>

        <div style={{ width: 240 }}>
          <input
            type="text"
            className="input"
            placeholder="Search name, code, landmark…"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            style={{ fontSize: 11.5, padding: "4px 10px", width: "100%" }}
          />
        </div>
      </div>

      {/* 7. High-Density Enterprise Staging Table */}
      <div className="table-wrap" style={{ border: "1px solid var(--line, #e2e8f0)", borderRadius: 8, background: "var(--surface, #ffffff)", maxHeight: "65vh", overflowY: "auto" }}>
        <table className="table" style={{ fontSize: 11.5, width: "100%", borderCollapse: "collapse" }}>
          <thead style={{ position: "sticky", top: 0, zIndex: 3, background: "var(--surface-sunken, #f8fafc)" }}>
            <tr>
              <th style={{ width: 35, textAlign: "center" }}>#</th>
              <th style={{ width: 70 }}>Status</th>
              <th style={{ width: 95 }}>Emp Code</th>
              <th style={{ minWidth: 140 }}>Passenger Name</th>
              <th style={{ width: 70, textAlign: "center" }}>Gender</th>
              <th style={{ width: 115 }}>Phone</th>
              <th style={{ minWidth: 150 }}>Branch Campus</th>
              <th style={{ minWidth: 190 }}>Pickup Landmark</th>
              <th style={{ width: 90, textAlign: "center" }}>Ride Date</th>
              <th style={{ width: 105 }}>Shift</th>
              <th style={{ minWidth: 160 }}>Timings (Pickup ➔ Drop)</th>
              <th style={{ minWidth: 200 }}>Validation &amp; Status</th>
              <th style={{ width: 50, textAlign: "center" }}></th>
            </tr>
          </thead>
          <tbody>
            {displayedRows.length === 0 ? (
              <tr>
                <td colSpan={13} style={{ textAlign: "center", padding: 32, color: "var(--text-3, #64748b)" }}>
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
                    <td>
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

                    {/* Phone (Optional, validated if provided) */}
                    <td>
                      <input
                        type="text"
                        value={r.phone}
                        onChange={(e) => updateRowField(idx, "phone", e.target.value)}
                        placeholder="Optional"
                        style={{
                          width: "100%",
                          fontSize: 11,
                          fontFamily: "monospace",
                          padding: "2px 5px",
                          borderRadius: 4,
                          background: "var(--surface, #ffffff)",
                          border: "1px solid var(--line, #e2e8f0)",
                        }}
                      />
                    </td>

                    {/* Branch Campus */}
                    <td style={{ width: 130, maxWidth: 150 }}>
                      {overrideAllBranch ? (
                        <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-1, #1e293b)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "block" }} title={selectedSite?.address || selectedSite?.name}>
                          {(selectedSite?.name || "Selected Campus").replace(/^.*?-\s*/, "")}
                        </span>
                      ) : (
                        <select
                          value={r.branch_site || selectedSite?.name || ""}
                          onChange={(e) => updateRowField(idx, "branch_site", e.target.value)}
                          style={{
                            width: "100%",
                            fontSize: 11,
                            padding: "2px 4px",
                            border: "1px solid var(--line, #e2e8f0)",
                            borderRadius: 4,
                            background: "var(--surface, #ffffff)",
                          }}
                        >
                          {sites.map((s) => (
                            <option key={s.id} value={s.name}>
                              {s.name.replace(/^.*?-\s*/, "")}
                            </option>
                          ))}
                          {r.branch_site && !sites.some((s) => s.name === r.branch_site) && (
                            <option value={r.branch_site}>{r.branch_site.replace(/^.*?-\s*/, "")}</option>
                          )}
                        </select>
                      )}
                    </td>

                    {/* Pickup Landmark */}
                    <td>
                      <input
                        type="text"
                        value={r.pickup_point || r.home_address || ""}
                        onChange={(e) => {
                          updateRowField(idx, "pickup_point", e.target.value);
                          updateRowField(idx, "home_address", e.target.value);
                        }}
                        placeholder="Landmark or Area"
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

                    {/* Ride Date */}
                    <td>
                      <input
                        type="text"
                        value={r.ride_date}
                        onChange={(e) => updateRowField(idx, "ride_date", e.target.value)}
                        placeholder="DD-MM-YY"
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

                    {/* Shift & Direction */}
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
                        <input
                          type="text"
                          value={r.shift_time}
                          onChange={(e) => updateRowField(idx, "shift_time", e.target.value)}
                          placeholder="02:30"
                          style={{
                            width: 48,
                            fontSize: 11,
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
                            const nextDir = r.shift_direction === "LOGOUT" ? "LOGIN" : "LOGOUT";
                            updateRowField(idx, "shift_direction", nextDir);
                          }}
                          style={{
                            fontSize: 9.5,
                            fontWeight: 700,
                            padding: "2px 4px",
                            borderRadius: 3,
                            border: "1px solid var(--line, #e2e8f0)",
                            cursor: "pointer",
                            background: r.shift_direction === "LOGIN" ? "#f1f5f9" : "#fef3c7",
                            color: r.shift_direction === "LOGIN" ? "#0f172a" : "#92400e",
                          }}
                          title="Toggle Direction"
                        >
                          {r.shift_direction === "LOGIN" ? "IN" : "OUT"}
                        </button>
                      </div>
                    </td>

                    {/* Timings */}
                    <td>
                      <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                        <input
                          type="text"
                          value={r.planned_pickup}
                          onChange={(e) => updateRowField(idx, "planned_pickup", e.target.value)}
                          placeholder="Pickup timestamp"
                          style={{
                            width: "100%",
                            fontSize: 10,
                            fontFamily: "monospace",
                            padding: "1px 3px",
                            border: meta.hasDateMismatch ? "1px solid #fde68a" : "1px solid var(--line, #e2e8f0)",
                            borderRadius: 3,
                          }}
                        />
                        <input
                          type="text"
                          value={r.planned_drop}
                          onChange={(e) => updateRowField(idx, "planned_drop", e.target.value)}
                          placeholder="Drop timestamp"
                          style={{
                            width: "100%",
                            fontSize: 10,
                            fontFamily: "monospace",
                            padding: "1px 3px",
                            border: "1px solid var(--line, #e2e8f0)",
                            borderRadius: 3,
                          }}
                        />
                      </div>
                    </td>

                    {/* Validation */}
                    <td>
                      {meta.issues.length === 0 ? (
                        <span style={{ fontSize: 11, color: "#166534", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <IconCheck /> Ready
                        </span>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                          {meta.issues.map((it, iIdx) => (
                            <div
                              key={iIdx}
                              style={{
                                fontSize: 10.5,
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 4,
                                color: it.severity === "warn" ? "#92400e" : "#475569",
                                fontWeight: 500,
                              }}
                            >
                              {it.severity === "warn" && <IconAlert />}
                              <span>{it.label}</span>
                              {it.id === "date_mismatch" && (
                                <button
                                  type="button"
                                  onClick={() => syncRowDate(idx)}
                                  style={{
                                    fontSize: 9,
                                    padding: "1px 4px",
                                    borderRadius: 3,
                                    background: "#fffbeb",
                                    border: "1px solid #fde68a",
                                    color: "#92400e",
                                    cursor: "pointer",
                                    fontWeight: 700,
                                  }}
                                  title="Align timestamp date with ride date"
                                >
                                  Sync
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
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
            marginTop: 10,
            padding: "10px 16px",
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

        </>
      )}

      {/* 8. Minimalist Footer */}
      <div style={{ background: "var(--surface, #ffffff)", border: "1px solid var(--line, #e2e8f0)", borderRadius: 8, padding: "10px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 12, color: "var(--text-2, #475569)" }}>
          <span>Total: <strong>{totalCount}</strong></span>
          <span style={{ color: "#166534", fontWeight: 600 }}>{cleanCount} Valid</span>
          {warningsCount > 0 && <span style={{ color: "#b45309", fontWeight: 600 }}>{warningsCount} Need Attention</span>}
          {existingCount > 0 && <span>{existingCount} Existing</span>}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            className="etms-btn etms-btn--ghost"
            onClick={onClose}
            disabled={busy}
            style={{ fontSize: 12, padding: "6px 14px" }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn"
            style={{
              background: blockingCount > 0 ? "#b45309" : "#0f172a",
              color: "#ffffff",
              fontWeight: 600,
              padding: "7px 20px",
              fontSize: 12.5,
              borderRadius: 6,
              border: "1px solid #0f172a",
              cursor: busy ? "wait" : "pointer",
            }}
            onClick={() => handleImport(false)}
            disabled={busy || !stagedRows.length}
          >
            {busy
              ? "Committing…"
              : blockingCount > 0
              ? `Commit Valid (${cleanCount}) · ${blockingCount} Blocked`
              : `Commit ${stagedRows.length} Passengers`}
          </button>
        </div>
      </div>
    </div>
  );
}
