const fs = require('fs');

const filePath = 'd:/ZeniaFleet/admin/src/pages/etms/EtmsRoutePlanning.jsx';
let content = fs.readFileSync(filePath, 'utf8');

// 1. Replace the entire console block from `{/* 2. UNIFIED ENTERPRISE OPERATIONS COMMAND CONSOLE */}` to `{/* ERROR & SUCCESS NOTIFICATIONS */}`
const consoleStart = '{/* 2. UNIFIED ENTERPRISE OPERATIONS COMMAND CONSOLE */}';
const consoleEnd = '{/* ERROR & SUCCESS NOTIFICATIONS */}';

const startIndex = content.indexOf(consoleStart);
const endIndex = content.indexOf(consoleEnd);

if (startIndex === -1 || endIndex === -1) {
  console.error('Could not find markers in EtmsRoutePlanning.jsx!');
  process.exit(1);
}

const newConsoleBlock = `{/* 2. ENTERPRISE OPERATIONS FILTER & CONTROL BAR (CLEAN MINIMAL NO-EMOJI) */}
      <div
        className="etms-card"
        style={{
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 8,
          padding: "14px 18px",
          marginBottom: 16,
          boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
            {/* Corporate Client */}
            <div className="field-block" style={{ marginBottom: 0, minWidth: 160 }}>
              <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
                Corporate Client
              </label>
              <select
                className="etms-select"
                value={cust.customerId || ""}
                onChange={(e) => cust.setCustomerId(Number(e.target.value))}
                style={{ height: 36, fontWeight: 600 }}
              >
                {!cust.customers.length && <option value="">No clients registered</option>}
                {cust.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Campus / Site */}
            <div className="field-block" style={{ marginBottom: 0, minWidth: 180 }}>
              <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
                Campus / Site
              </label>
              <select
                className="etms-select"
                value={siteId || ""}
                onChange={(e) => {
                  setSiteId(Number(e.target.value));
                  setPlan(null);
                }}
                style={{ height: 36, fontWeight: 600 }}
              >
                {(sites.data?.sites || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Enterprise Date Stepper */}
            <div className="field-block" style={{ marginBottom: 0 }}>
              <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
                Ride Date
              </label>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                <button
                  type="button"
                  className="btn small"
                  style={{
                    padding: "0 8px",
                    fontSize: 12,
                    fontWeight: 700,
                    borderRadius: 4,
                    border: "1px solid var(--line)",
                    background: "var(--surface-2)",
                    cursor: "pointer",
                    height: 36,
                  }}
                  onClick={handlePrevDay}
                  title="Previous Day"
                >
                  ‹
                </button>
                <input
                  type="date"
                  className="etms-input"
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setPlan(null);
                  }}
                  style={{ width: 135, height: 36, fontWeight: 600, fontSize: 12.5 }}
                />
                <button
                  type="button"
                  className="btn small"
                  style={{
                    padding: "0 8px",
                    fontSize: 12,
                    fontWeight: 700,
                    borderRadius: 4,
                    border: "1px solid var(--line)",
                    background: "var(--surface-2)",
                    cursor: "pointer",
                    height: 36,
                  }}
                  onClick={handleNextDay}
                  title="Next Day"
                >
                  ›
                </button>
                <button
                  type="button"
                  className="btn small"
                  style={{
                    padding: "0 10px",
                    fontSize: 11.5,
                    fontWeight: 700,
                    borderRadius: 4,
                    background: date === new Date().toISOString().slice(0, 10) ? "var(--ink)" : "var(--surface-2)",
                    color: date === new Date().toISOString().slice(0, 10) ? "#ffffff" : "var(--text-1)",
                    border: "1px solid var(--line)",
                    cursor: "pointer",
                    height: 36,
                  }}
                  onClick={handleToday}
                >
                  Today
                </button>
              </div>
            </div>

            {/* Shift Selector */}
            <div className="field-block" style={{ marginBottom: 0, minWidth: 170 }}>
              <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
                Shift
              </label>
              <select
                className="etms-select"
                value={shiftId || ""}
                onChange={(e) => {
                  const val = e.target.value === "all" ? "all" : Number(e.target.value);
                  setShiftId(val);
                  setPlan(null);
                }}
                style={{ height: 36, fontWeight: 600 }}
              >
                <option value="all">All Shifts (Full Day)</option>
                {(shifts.data?.shifts || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name} ({s.login_time ? s.login_time.slice(0, 5) : ""}{s.login_time && s.logout_time ? " - " : ""}{s.logout_time ? s.logout_time.slice(0, 5) : ""})
                  </option>
                ))}
              </select>
            </div>

            {/* Commute Direction Selector */}
            <div className="field-block" style={{ marginBottom: 0, minWidth: 150 }}>
              <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
                Direction
              </label>
              <select
                className="etms-select"
                value={direction}
                onChange={(e) => {
                  setDirection(e.target.value);
                  setPlan(null);
                }}
                style={{ height: 36, fontWeight: 600 }}
              >
                <option value="all">All Directions</option>
                <option value="login">Login (Morning Pickup)</option>
                <option value="logout">Logout (Evening Drop)</option>
              </select>
            </div>

            {/* Fleet Auto-Sizing */}
            <div className="field-block" style={{ marginBottom: 0, minWidth: 150 }}>
              <label style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-3)" }}>
                Cab Capacity
              </label>
              <select
                className="etms-select"
                value={maxSeats}
                onChange={(e) => {
                  setMaxSeats(e.target.value === "auto" ? "auto" : Number(e.target.value));
                  setPlan(null);
                }}
                style={{ height: 36, fontWeight: 600 }}
              >
                <option value="auto">Smart Auto-Sizing</option>
                <option value={4}>4-Seater (Sedan)</option>
                <option value={6}>6-Seater (SUV)</option>
                <option value={7}>7-Seater (MUV)</option>
                <option value={8}>8-Seater (MPV)</option>
                <option value={12}>12-Seater (Traveller)</option>
              </select>
            </div>
          </div>

          {/* Action Buttons: Auto-Route and Demand Matrix */}
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="btn small"
              style={{
                height: 36,
                padding: "0 12px",
                fontSize: 12,
                fontWeight: 600,
                borderRadius: 6,
                border: "1px solid var(--line)",
                background: "var(--surface-2)",
                cursor: "pointer",
              }}
              onClick={() => setDemandMatrixOpen(true)}
              title="View full day demand matrix"
            >
              Demand Matrix
            </button>

            <button
              className="etms-btn etms-btn--primary"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "0 16px",
                height: 36,
                fontSize: 12.5,
                fontWeight: 700,
                cursor: !unassigned.length || optimizing ? "not-allowed" : "pointer",
                opacity: !unassigned.length ? 0.6 : 1,
              }}
              disabled={optimizing || !unassigned.length}
              onClick={handleOptimize}
              title={!unassigned.length ? "No unassigned roster demand found for this selection" : "Run AI Spatial Route Optimization"}
            >
              <SvgBolt size={13} color="#fff" />
              <span>{optimizing ? "Optimizing..." : \`Auto-Route (AI) · \${unassigned.length} Pax\`}</span>
            </button>
          </div>
        </div>
      </div>

      `;

content = content.slice(0, startIndex) + newConsoleBlock + content.slice(endIndex);

// 2. Remove emojis and clean up remaining strings across the file:
// Remove 🎉
content = content.replace(/<span style=\{\{ fontSize: 18 \}\}>🎉<\/span>\s*/g, '');
// Replace 📡 Track in Dispatcher Tower →
content = content.replace(/📡 Track in Dispatcher Tower →/g, 'Track in Dispatcher Tower →');
// Replace 🚕 Cab Allocation Desk ↗
content = content.replace(/🚕 Cab Allocation Desk ↗/g, 'Cab Allocation Desk ↗');
// Replace 🌙 Plan Evening Drop
content = content.replace(/🌙 Plan Evening Drop/g, 'Plan Evening Drop');
// Replace 🌅 Plan Morning Pickup
content = content.replace(/🌅 Plan Morning Pickup/g, 'Plan Morning Pickup');
// Remove <span style={{ fontSize: 16 }}>🚕</span>
content = content.replace(/<span style=\{\{ fontSize: 16 \}\}>🚕<\/span>/g, '');
// Replace ✖ Cancel Today's Trips
content = content.replace(/✖ Cancel Today's Trips/g, 'Cancel Allocated Trips');
// Replace ✖ Clear / Cancel Demand
content = content.replace(/✖ Clear \/ Cancel Demand/g, 'Cancel Unassigned Demand');
// Replace <div style={{ fontSize: 28 }}>🚕 ✓</div>
content = content.replace(/<div style=\{\{ fontSize: 28 \}\}>🚕 ✓<\/div>/g, '<div style={{ fontSize: 16, fontWeight: 700, color: "#16a34a" }}>All Passengers Allocated</div>');
// Replace 📡 Open Dispatcher Tower (Live Tracking) →
content = content.replace(/📡 Open Dispatcher Tower \(Live Tracking\) →/g, 'Open Dispatcher Tower →');
// Replace 🚕 View in Cab Allocation
content = content.replace(/🚕 View in Cab Allocation/g, 'View in Cab Allocation');
// Replace ⇄ Switch Direction to
content = content.replace(/⇄ Switch Direction to/g, 'Switch Direction to');
// Replace ⚡ View "All Day Shifts"
content = content.replace(/⚡ View "All Day Shifts"/g, 'View All Shifts');
// Replace 📅 Switch to Today
content = content.replace(/📅 Switch to Today/g, 'Switch to Today');
// Replace ✖ Discard Plan
content = content.replace(/✖ Discard Plan/g, 'Discard Proposal');

fs.writeFileSync(filePath, content, 'utf8');
console.log('Successfully updated EtmsRoutePlanning.jsx to clean minimal enterprise design!');
