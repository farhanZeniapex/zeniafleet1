import React, { useState, useEffect, useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { useCustomer, CustomerBar, g } from "./_shared.jsx";
import "./etms.css";

const mapsHref = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;

export default function EtmsEmployees() {
  const cust = useCustomer();
  const [q, setQ] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [genderFilter, setGenderFilter] = useState("all");
  const [geoFilter, setGeoFilter] = useState("all"); // 'all' | 'geocoded' | 'missing'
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
  }, [allEmployees, q, deptFilter, genderFilter, geoFilter, sortField, sortDir]);

  // Reset page to 1 when filters or page size change
  React.useEffect(() => {
    setCurrentPage(1);
  }, [q, deptFilter, genderFilter, geoFilter, pageSize, cust.customerId]);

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

  // Download Pre-Formatted Sample CSV Template with Gandhinagar/Ahmedabad Corporate Routes
  const handleDownloadTemplate = () => {
    const csvContent =
      "emp_code,name,gender,phone,email,department,branch_site,home_address,pickup_point,emergency_phone,special_care\n" +
      "EMP-101,Farhan Kureshi,M,8799046710,farhan.kureshi@zeniapex.com,Technology,Zeniapex - Capitol Icon Campus Sargasan,Unity PG Sector 24 Gandhinagar,Unity PG Sector 24 Gandhinagar,8160873271,\n" +
      "EMP-102,Om Patel,M,9773271029,om.patel@zeniapex.com,DevOps,Zeniapex - Capitol Icon Campus Sargasan,Sargasan Cross Roads Gandhinagar,Sargasan Circle Gandhinagar,9876500902,\n" +
      "EMP-103,Saurav Joshi,M,9876500103,saurav.joshi@zeniapex.com,Operations,Zeniapex - Capitol Icon Campus Sargasan,Sector 13 Gandhinagar,Sector 21 Shopping Center Gandhinagar,9876500903,\n" +
      "EMP-104,Dhruvi Dave,F,9876500104,dhruvi.dave@zeniapex.com,Design UI,Zeniapex - Capitol Icon Campus Sargasan,Sector 7 Gandhinagar,Sector 7 Main Road Gate Gandhinagar,9876500904,night_shield\n" +
      "EMP-105,Tanisha Sen,F,9876500105,tanisha.sen@zeniapex.com,Product,Zeniapex - Capitol Icon Campus Sargasan,Raysan PDPU Road Gandhinagar,Raysan Circle Gandhinagar,9876500905,night_shield\n" +
      "EMP-106,Atul Mishra,M,9876500106,atul.mishra@zeniapex.com,Finance,Zeniapex - Capitol Icon Campus Sargasan,Bopal Cross Road Ahmedabad,Bopal Circle Ahmedabad,9876500906,\n" +
      "EMP-107,Ananya Patel,F,9785324580,ananyapatel@gmail.com,Sales,Zeniapex - Capitol Icon Campus Sargasan,Kalupur Railway Station Ahmedabad,Kalupur Railway Station Gate 1 Ahmedabad,9876500907,night_shield\n" +
      "EMP-108,Pooja Sharma,F,9876500108,pooja.sharma@zeniapex.com,Human Resources,Zeniapex - Capitol Icon Campus Sargasan,Prahlad Nagar SG Highway Ahmedabad,Prahlad Nagar Garden Cross Road Ahmedabad,9876500908,night_shield\n" +
      "EMP-109,Hardik Shah,M,9876500109,hardik.shah@zeniapex.com,Quality Assurance,Zeniapex - Capitol Icon Campus Sargasan,Vastrapur Lake IIM Road Ahmedabad,Vastrapur Lake Main Gate Ahmedabad,9876500909,\n" +
      "EMP-110,Meet Trivedi,M,9876500110,meet.trivedi@zeniapex.com,Analytics,Zeniapex - Capitol Icon Campus Sargasan,Motera Stadium Road Ahmedabad,Motera Metro Station Circle Ahmedabad,9876500910,\n";

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", "zeniafleet_employees_sample_template.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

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
              <span>📍</span> {busyBatch ? "Geocoding…" : `Auto-Geocode (${missingGeoCount} pending)`}
            </button>
          )}

          <button
            className="etms-btn etms-btn--ghost"
            onClick={handleDownloadTemplate}
            title="Download Excel / CSV template with sample employees"
          >
            📥 Sample CSV
          </button>

          <button
            className="etms-btn etms-btn--ghost"
            onClick={() => setImportOpen(true)}
          >
            📤 Import CSV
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
            <option value="geocoded">✓ Geocoded Only</option>
            <option value="missing">⚠️ Missing Coords</option>
          </select>
        </div>
      </CustomerBar>

      {/* 5. Employee Master Table */}
      {loading ? (
        <div className="empty">Loading employees…</div>
      ) : !employees.length ? (
        <div className="empty" style={{ padding: 40, textAlign: "center", background: "var(--surface)", borderRadius: 8, border: "1px dashed var(--line)" }}>
          <div style={{ fontSize: 24, marginBottom: 8 }}>👥</div>
          <div style={{ fontWeight: 600, fontSize: 14, color: "var(--text-1)" }}>No employees found matching criteria</div>
          <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 4 }}>
            Try clearing filters or click "+ Add Employee" / "Import CSV" to add passengers.
          </div>
        </div>
      ) : (
        <>
          <div ref={empTableScrollRef} className="etms-table-wrap" style={{ width: "100%", maxWidth: "100%", overflowX: "auto", maxHeight: "65vh", overflowY: "auto" }}>
          <table className="etms-table" style={{ width: "100%", minWidth: 1040, borderCollapse: "separate", borderSpacing: 0 }}>
            <thead>
              <tr>
                <th
                  onClick={() => toggleSort("emp_code")}
                  style={{ width: 110, whiteSpace: "nowrap", cursor: "pointer", userSelect: "none" }}
                  title="Click to sort naturally by Employee Code (1, 2... EMP-101...)"
                >
                  Emp Code {sortIndicator("emp_code")}
                </th>
                <th
                  onClick={() => toggleSort("name")}
                  style={{ minWidth: 140, cursor: "pointer", userSelect: "none" }}
                  title="Click to sort by Employee Name"
                >
                  Employee Name {sortIndicator("name")}
                </th>
                <th
                  onClick={() => toggleSort("gender")}
                  style={{ minWidth: 130, cursor: "pointer", userSelect: "none" }}
                  title="Click to sort by Gender"
                >
                  Gender &amp; Safety {sortIndicator("gender")}
                </th>
                <th
                  onClick={() => toggleSort("department")}
                  style={{ minWidth: 110, cursor: "pointer", userSelect: "none" }}
                  title="Click to sort by Department"
                >
                  Department {sortIndicator("department")}
                </th>
                <th style={{ minWidth: 120, whiteSpace: "nowrap" }}>Contact</th>
                <th style={{ minWidth: 200, maxWidth: 280 }}>Home Safe-Spot &amp; GPS</th>
                <th style={{ minWidth: 110 }}>Special Care</th>
                <th style={{ minWidth: 130 }}>Emergency Contact</th>
                <th style={{ textAlign: "right", width: 140, minWidth: 140, position: "sticky", right: 0, background: "var(--surface-3)", zIndex: 3, borderLeft: "1px solid var(--line)", boxShadow: "-3px 0 8px rgba(0,0,0,0.05)" }}>Actions</th>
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
                      <tr aria-hidden="true"><td colSpan={8} style={{ height: padTop, padding: 0, border: 0 }} /></tr>
                    )}
                    {vItems.map((vRow) => {
                      const e = paginatedEmployees[vRow.index];
                const isGeocoded = e.home_lat != null && e.home_lng != null;
                const isFemale = e.gender === "F";
                const isPregnant = !!e.eligibility?.pregnant;
                const isVip = !!e.eligibility?.vip;
                const isMedical = !!e.eligibility?.special_need;
                const ec = e.emergency_contact || {};

                return (
                  <tr key={e.id} style={{ opacity: e.active === 0 ? 0.6 : 1 }}>
                    {/* Code */}
                    <td style={{ fontWeight: 700, fontFamily: "monospace", fontSize: 12 }}>
                      {e.emp_code}
                      {e.active === 0 && <span style={{ marginLeft: 6, fontSize: 10, color: "var(--bad)", background: "var(--bad-50, rgba(217, 54, 62, 0.08))", padding: "1px 5px", borderRadius: 3 }}>Inactive</span>}
                    </td>

                    {/* Name */}
                    <td>
                      <div style={{ fontWeight: 700, color: "var(--text-1)" }}>{e.name}</div>
                      {e.grade && <div style={{ fontSize: 10, color: "var(--text-3)" }}>Grade: {e.grade}</div>}
                    </td>

                    {/* Gender & Safety */}
                    <td>
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          padding: "2px 8px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background: isFemale ? "#fdf2f8" : "#eff6ff",
                          color: isFemale ? "#be185d" : "#1d4ed8",
                          border: isFemale ? "1px solid #fbcfe8" : "1px solid #bfdbfe",
                        }}
                      >
                        {isFemale ? "👩 Female" : e.gender === "M" ? "👨 Male" : "Other"}
                      </span>
                      {isFemale && (
                        <div style={{ fontSize: 10, color: "#be185d", marginTop: 2, fontWeight: 600 }}>
                          🛡️ Night Escort Mandate
                        </div>
                      )}
                    </td>

                    {/* Department & Office Branch */}
                    <td style={{ fontSize: 12 }}>
                      <div style={{ fontWeight: 600 }}>{e.department || <span className="muted">-</span>}</div>
                      <div
                        style={{ fontSize: 10.5, color: "var(--brand)", marginTop: 2, display: "flex", alignItems: "center", gap: 4 }}
                        title={`Office Drop Hub: ${e.etms_site?.address || "Main Campus"}`}
                      >
                        <span>🏢</span>
                        <span>{e.etms_site?.name || "Main Campus"}</span>
                      </div>
                    </td>

                    {/* Contact */}
                    <td>
                      <div style={{ fontSize: 12, fontWeight: 600 }}>
                        {e.phone ? (
                          <a href={`tel:${e.phone}`} style={{ color: "var(--text-1)", textDecoration: "none" }}>
                            📞 {e.phone}
                          </a>
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </div>
                      {e.email && <div style={{ fontSize: 11, color: "var(--text-3)" }}>{e.email}</div>}
                    </td>

                    {/* Home Safe-Spot & GPS */}
                    <td style={{ maxWidth: 280, minWidth: 200 }}>
                      <div style={{ fontSize: 12, color: "var(--text-1)", marginBottom: 2, wordBreak: "break-word" }}>
                        {e.home_address || <span className="muted">No address specified</span>}
                      </div>
                      {isGeocoded ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--ok)" }}>
                            ✓ {Number(e.home_lat).toFixed(4)}, {Number(e.home_lng).toFixed(4)}
                          </span>
                          <a
                            href={mapsHref(e.home_lat, e.home_lng)}
                            target="_blank"
                            rel="noreferrer"
                            style={{ fontSize: 11, color: "var(--brand)", fontWeight: 600 }}
                          >
                            Map ↗
                          </a>
                        </div>
                      ) : (
                        <button
                          onClick={() => setGeoEmp(e)}
                          style={{
                            background: "var(--warn-50, rgba(217, 122, 6, 0.08))",
                            color: "var(--warn)",
                            border: "1px solid var(--warn-50, rgba(217, 122, 6, 0.15))",
                            borderRadius: 4,
                            padding: "2px 8px",
                            fontSize: 10,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          ⚠️ Geocode Spot
                        </button>
                      )}
                    </td>

                    {/* Special Care Flags */}
                    <td>
                      {isPregnant ? (
                        <span style={{ background: "#fdf4ff", color: "#a21caf", border: "1px solid #f0abfc", padding: "2px 6px", borderRadius: 4, fontSize: 10, fontWeight: 700, display: "inline-block", marginRight: 4 }}>
                          🤰 Expectant
                        </span>
                      ) : null}
                      {isMedical ? (
                        <span style={{ background: "var(--warn-50, rgba(217, 122, 6, 0.08))", color: "var(--warn)", border: "1px solid var(--warn-50, rgba(217, 122, 6, 0.15))", padding: "2px 6px", borderRadius: 4, fontSize: 10, fontWeight: 700, display: "inline-block", marginRight: 4 }}>
                          ♿ Medical
                        </span>
                      ) : null}
                      {isVip ? (
                        <span style={{ background: "var(--ok-50, rgba(30, 142, 90, 0.08))", color: "var(--ok)", border: "1px solid var(--ok-50, rgba(30, 142, 90, 0.15))", padding: "2px 6px", borderRadius: 4, fontSize: 10, fontWeight: 700, display: "inline-block" }}>
                          🌟 VIP
                        </span>
                      ) : null}
                      {!isPregnant && !isMedical && !isVip ? (
                        <span className="muted" style={{ fontSize: 11 }}>Standard</span>
                      ) : null}
                    </td>

                    {/* Emergency Contact */}
                    <td>
                      {ec.name || ec.phone ? (
                        <div style={{ fontSize: 11 }}>
                          <strong>{ec.name || "Contact"}</strong>
                          {ec.relation ? ` (${ec.relation})` : ""}
                          {ec.phone && <div style={{ color: "var(--brand)" }}>{ec.phone}</div>}
                        </div>
                      ) : (
                        <span className="muted" style={{ fontSize: 11 }}>Not registered</span>
                      )}
                    </td>

                    {/* Actions */}
                    <td style={{ textAlign: "right", whiteSpace: "nowrap", position: "sticky", right: 0, background: "var(--surface)", zIndex: 2, borderLeft: "1px solid var(--line)", boxShadow: "-3px 0 8px rgba(0,0,0,0.05)", width: 140, minWidth: 140, padding: "10px 16px" }}>
                      <button
                        onClick={() => setEditEmp(e)}
                        style={{
                          background: "var(--surface-2)",
                          border: "1px solid var(--line)",
                          borderRadius: 6,
                          padding: "4px 10px",
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: "pointer",
                          marginRight: 6,
                        }}
                      >
                        ✏️ Edit
                      </button>
                      <button
                        onClick={() => handleDeactivate(e)}
                        style={{
                          background: "var(--bad-50, rgba(217, 54, 62, 0.08))",
                          border: "1px solid var(--bad-50, rgba(217, 54, 62, 0.15))",
                          color: "var(--bad)",
                          borderRadius: 6,
                          padding: "4px 8px",
                          fontSize: 11,
                          cursor: "pointer",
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
                      <tr aria-hidden="true"><td colSpan={8} style={{ height: padBottom, padding: 0, border: 0 }} /></tr>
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

      {/* 4. Bulk CSV Import Modal */}
      {importOpen && (
        <ImportEmployees
          customerId={cust.customerId}
          onClose={() => setImportOpen(false)}
          onDone={() => {
            setImportOpen(false);
            reload();
          }}
          setErr={setErr}
        />
      )}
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
            <span>🏢 Work Office Campus / Drop-off Sub-Branch *</span>
            {selectedSite && (
              <span style={{ fontSize: 11, fontWeight: 600, color: "var(--brand)" }}>
                📍 Drop Hub: {selectedSite.address || selectedSite.name}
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
                🏢 {s.name} · {s.address || "Main Campus"}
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
          3 SMART LOCATION METHODS SECTION
      ===================================================================== */}
      <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
          <div>
            <h4 style={{ margin: 0, fontSize: 13.5, fontWeight: 700, color: "var(--text-1)", display: "flex", alignItems: "center", gap: 6 }}>
              <span>📍</span> Home Safe-Spot & GPS Geocoding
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
              <span>🔗</span> Method 1
            </div>
            <div style={{ fontSize: 11.5, fontWeight: 700, marginTop: 2, color: locationMethod === "maps_link" ? "var(--brand, #2563eb)" : "var(--text-1)" }}>
              Google Maps Link
            </div>
            <div style={{ fontSize: 10, color: "var(--ok, #10b981)", fontWeight: 700, marginTop: 2 }}>
              ★ Rooftop Pin (Fastest)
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
              <span>📍</span> Method 2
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
              <span>🎯</span> Method 3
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
                {resolving ? "Extracting…" : "⚡ Extract Rooftop Pin"}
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
                {resolving ? "Geocoding…" : "🔍 Auto-Geocode"}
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
              🗺️ Verify on Google Maps ↗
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
          🛡️ Special Care & Priority Routing
        </h4>

        <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" className="etms-checkbox" checked={f.pregnant} onChange={toggle("pregnant")} />
            <span>🤰 Expectant Mother (Doorstep priority & smooth driving)</span>
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" className="etms-checkbox" checked={f.special_need} onChange={toggle("special_need")} />
            <span>♿ Differently Abled / Medical Priority</span>
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" className="etms-checkbox" checked={f.vip} onChange={toggle("vip")} />
            <span>🌟 Executive / VIP Doorstep Routing</span>
          </label>
        </div>
      </div>

      {/* Emergency Contact */}
      <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
        <h4 style={{ margin: "0 0 10px 0", fontSize: 13, fontWeight: 700, color: "var(--text-1)" }}>
          🚨 Emergency Next-of-Kin Contact (SOS Protocol)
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
            <div style={{ fontWeight: 700, fontSize: 11.5 }}>🔗 Method 1</div>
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
            <div style={{ fontWeight: 700, fontSize: 11.5 }}>📍 Method 2</div>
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
            <div style={{ fontWeight: 700, fontSize: 11.5 }}>🎯 Method 3</div>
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
                ⚡ Extract Pin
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
                🔍 Geocode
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
              {lat && lng ? "✓ Safe-Spot GPS Active" : "⚠️ Safe-Spot Pending"}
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
// BULK CSV / EXCEL IMPORT MODAL
// ============================================================================
function ImportEmployees({ customerId, onClose, onDone, setErr }) {
  const [text, setText] = useState(
    "emp_code,name,gender,phone,email,department,branch_site,home_address,pickup_point,emergency_phone,special_care\n" +
    "EMP-101,Farhan Kureshi,M,8799046710,farhan.kureshi@zeniapex.com,Technology,Zeniapex - Capitol Icon Campus Sargasan,Unity PG Sector 24 Gandhinagar,Unity PG Sector 24 Gandhinagar,8160873271,\n" +
    "EMP-102,Om Patel,M,9773271029,om.patel@zeniapex.com,DevOps,Zeniapex - Capitol Icon Campus Sargasan,Sargasan Cross Roads Gandhinagar,Sargasan Circle Gandhinagar,9876500902,\n" +
    "EMP-103,Saurav Joshi,M,9876500103,saurav.joshi@zeniapex.com,Operations,Zeniapex - Capitol Icon Campus Sargasan,Sector 13 Gandhinagar,Sector 21 Shopping Center Gandhinagar,9876500903,\n" +
    "EMP-104,Dhruvi Dave,F,9876500104,dhruvi.dave@zeniapex.com,Design UI,Zeniapex - Capitol Icon Campus Sargasan,Sector 7 Gandhinagar,Sector 7 Main Road Gate Gandhinagar,9876500904,night_shield\n" +
    "EMP-105,Tanisha Sen,F,9876500105,tanisha.sen@zeniapex.com,Product,Zeniapex - Capitol Icon Campus Sargasan,Raysan PDPU Road Gandhinagar,Raysan Circle Gandhinagar,9876500905,night_shield\n" +
    "EMP-106,Atul Mishra,M,9876500106,atul.mishra@zeniapex.com,Finance,Zeniapex - Capitol Icon Campus Sargasan,Bopal Cross Road Ahmedabad,Bopal Circle Ahmedabad,9876500906,\n" +
    "EMP-107,Ananya Patel,F,9785324580,ananyapatel@gmail.com,Sales,Zeniapex - Capitol Icon Campus Sargasan,Kalupur Railway Station Ahmedabad,Kalupur Railway Station Gate 1 Ahmedabad,9876500907,night_shield\n" +
    "EMP-108,Pooja Sharma,F,9876500108,pooja.sharma@zeniapex.com,Human Resources,Zeniapex - Capitol Icon Campus Sargasan,Prahlad Nagar SG Highway Ahmedabad,Prahlad Nagar Garden Cross Road Ahmedabad,9876500908,night_shield\n" +
    "EMP-109,Hardik Shah,M,9876500109,hardik.shah@zeniapex.com,Quality Assurance,Zeniapex - Capitol Icon Campus Sargasan,Vastrapur Lake IIM Road Ahmedabad,Vastrapur Lake Main Gate Ahmedabad,9876500909,\n" +
    "EMP-110,Meet Trivedi,M,9876500110,meet.trivedi@zeniapex.com,Analytics,Zeniapex - Capitol Icon Campus Sargasan,Motera Stadium Road Ahmedabad,Motera Metro Station Circle Ahmedabad,9876500910,"
  );
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      setText(event.target.result);
    };
    reader.readAsText(file);
  };

  // Parse lines for live preview
  const parsedRows = useMemo(() => {
    const lines = text.trim().split(/\r?\n/);
    if (lines.length <= 1) return [];
    const header = lines[0].split(",").map((h) => h.trim().toLowerCase());
    return lines.slice(1).map((ln, idx) => {
      const cells = ln.split(",");
      const obj = { _row: idx + 1 };
      header.forEach((h, i) => {
        obj[h] = (cells[i] || "").trim();
      });
      return obj;
    });
  }, [text]);

  const handleImport = async () => {
    if (!parsedRows.length) {
      alert("No data rows found to import.");
      return;
    }
    setBusy(true);
    try {
      const r = await api("/etms/employees/import", {
        method: "POST",
        body: { customer_id: customerId, rows: parsedRows },
      });
      setResult(r);
    } catch (e) {
      alert("Import failed: " + e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      wide
      title="Smart Bulk Employee Import with Auto-Geocoding"
      onClose={onClose}
      actions={
        result ? (
          <button className="btn" style={{ background: "var(--indigo, var(--brand))", color: "var(--surface)" }} onClick={onDone}>
            ✓ Done & Return to Master
          </button>
        ) : (
          <button className="btn" style={{ background: "var(--indigo, var(--brand))", color: "var(--surface)", fontWeight: 700 }} onClick={handleImport} disabled={busy || !parsedRows.length}>
            {busy ? "Auto-Geocoding & Importing…" : `Import ${parsedRows.length} Passengers`}
          </button>
        )
      }
    >
      <div style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
          <p className="sub" style={{ margin: 0 }}>
            Upload a CSV file or paste rows below. Addresses will automatically geocode to map safe-spots.
          </p>
          <label style={{ cursor: "pointer", background: "var(--surface-2)", border: "1px solid var(--line)", padding: "4px 10px", borderRadius: 6, fontSize: 11, fontWeight: 700, color: "var(--brand)" }}>
            📁 Select CSV File
            <input type="file" accept=".csv" onChange={handleFileUpload} style={{ display: "none" }} />
          </label>
        </div>

        <div style={{ padding: "6px 10px", borderRadius: 6, background: "rgba(14, 165, 233, 0.08)", border: "1px solid rgba(14, 165, 233, 0.2)", fontSize: 11, color: "#0369a1", marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
          <span>⚡</span>
          <strong>Auto-Geocoding Active:</strong> Gandhinagar (Sargasan, Kudasan, Infocity, GIFT City) &amp; Ahmedabad addresses will auto-resolve to latitude/longitude.
        </div>

        <textarea
          className="input"
          style={{ minHeight: 120, fontFamily: "monospace", fontSize: 11 }}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>

      {/* Live Table Preview */}
      {parsedRows.length > 0 && !result && (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)" }}>
              Pre-Import Verification ({parsedRows.length} passengers ready)
            </div>
            <span style={{ fontSize: 10, color: "var(--ok)", fontWeight: 700 }}>
              ✓ Auto-Geocode &amp; Special Care Priority Ready
            </span>
          </div>
          <div className="table-wrap" style={{ maxHeight: 180, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 6 }}>
            <table className="table" style={{ fontSize: 11 }}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Emp Code</th>
                  <th>Name</th>
                  <th>Gender</th>
                  <th>Phone</th>
                  <th>Department</th>
                  <th>Branch Site</th>
                  <th>Address &amp; Pickup Point</th>
                  <th>Special Care</th>
                </tr>
              </thead>
              <tbody>
                {parsedRows.slice(0, 10).map((r, i) => (
                  <tr key={i}>
                    <td>{r._row}</td>
                    <td style={{ fontWeight: 700 }}>{r.emp_code || <span style={{ color: "red" }}>Missing</span>}</td>
                    <td>{r.name || <span style={{ color: "red" }}>Missing</span>}</td>
                    <td>{r.gender === "F" ? "👩 F" : "👨 M"}</td>
                    <td>{r.phone || <span style={{ color: "red" }}>Missing</span>}</td>
                    <td>{r.department || "-"}</td>
                    <td>{r.branch_site || "-"}</td>
                    <td style={{ maxWidth: 220 }}>
                      <div style={{ fontWeight: 600 }}>{r.pickup_point || r.home_address || "-"}</div>
                      {r.pickup_point && r.home_address && <div style={{ fontSize: 10, color: "var(--text-3)" }}>{r.home_address}</div>}
                    </td>
                    <td>
                      {r.special_care?.toLowerCase().includes("preg") ? (
                        <span className="etms-badge etms-badge--brand" style={{ fontSize: 9 }}>🤰 Pregnant</span>
                      ) : r.special_care?.toLowerCase().includes("med") ? (
                        <span className="etms-badge etms-badge--warn" style={{ fontSize: 9 }}>♿ Medical</span>
                      ) : r.special_care ? (
                        <span className="etms-badge" style={{ fontSize: 9 }}>⭐ {r.special_care}</span>
                      ) : (
                        <span style={{ color: "var(--text-3)" }}>-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Import Result Summary */}
      {result && (
        <div style={{ background: "var(--ok-50, rgba(30, 142, 90, 0.08))", border: "1px solid var(--ok-50, rgba(30, 142, 90, 0.15))", borderRadius: 8, padding: 14, marginTop: 14 }}>
          <div style={{ fontWeight: 800, color: "#065f46", fontSize: 14, marginBottom: 4 }}>
            ✓ Bulk Import Processed Successfully!
          </div>
          <div style={{ fontSize: 13, color: "var(--ok)" }}>
            Created: <strong>{result.created}</strong> new passengers | Updated: <strong>{result.updated}</strong> existing records
          </div>
          {result.errors?.length > 0 && (
            <div style={{ marginTop: 8, color: "var(--bad)", fontSize: 12 }}>
              ⚠️ {result.errors.length} rows had issues:
              <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
                {result.errors.slice(0, 5).map((er, idx) => (
                  <li key={idx}>Row {er.row}: {er.error}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}