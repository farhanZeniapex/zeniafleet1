const fs = require('fs');

const filePath = 'd:/ZeniaFleet/admin/src/pages/tv/UnifiedFleetTvWall.jsx';
let content = fs.readFileSync(filePath, 'utf8');

// 1. Add handleClientFilterChange function and remove the rogue useEffect that was re-fitting bounds every 15s
const oldEffectTarget = `  // Center / Zoom map smoothly when corporate client changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (clientFilter === "all") {
      const validPts = allCompanySites.filter((s) => s.lat && s.lng).map((s) => [Number(s.lat), Number(s.lng)]);
      if (validPts.length > 1) {
        map.fitBounds(validPts, { padding: [80, 80], maxZoom: 14 });
      }
    } else {
      const match = allCompanySites.find((s) => String(s.customer_id) === String(clientFilter));
      if (match && match.lat && match.lng) {
        map.flyTo([Number(match.lat), Number(match.lng)], 14, { duration: 1.0 });
      }
    }
  }, [clientFilter, allCompanySites]);`;

const newFunctionReplacement = `  // Handle explicit manual corporate client filter change (Smooth Fly/Zoom only on user click, never on 15s background poll)
  const handleClientFilterChange = (newClientId) => {
    setClientFilter(newClientId);
    userInteractedRef.current = false;
    const map = mapInstanceRef.current;
    if (!map) return;
    if (newClientId === "all") {
      const validPts = allCompanySites.filter((s) => s.lat && s.lng).map((s) => [Number(s.lat), Number(s.lng)]);
      if (validPts.length > 1) {
        map.fitBounds(validPts, { padding: [80, 80], maxZoom: 14 });
      } else if (validPts.length === 1) {
        map.flyTo(validPts[0], 13, { duration: 0.8 });
      }
    } else {
      const match = allCompanySites.find((s) => String(s.customer_id) === String(newClientId));
      if (match && match.lat && match.lng) {
        map.flyTo([Number(match.lat), Number(match.lng)], 14, { duration: 1.0 });
      }
    }
  };`;

if (!content.includes(oldEffectTarget)) {
  console.error('Could not find oldEffectTarget in UnifiedFleetTvWall.jsx!');
  process.exit(1);
}
content = content.replace(oldEffectTarget, newFunctionReplacement);

// 2. Remove floating duplicate quick-chips on map (lines ~1190 to ~1265)
const chipsMarkerStart = '{/* Floating Company Quick-Chips on Map (Top-Left) */}';
const chipsMarkerEnd = '{/* Floating Map Legend HUD (Bottom Left) */}';

const chipsStartIdx = content.indexOf(chipsMarkerStart);
const chipsEndIdx = content.indexOf(chipsMarkerEnd);

if (chipsStartIdx === -1 || chipsEndIdx === -1) {
  console.error('Could not find chips markers in UnifiedFleetTvWall.jsx!');
  process.exit(1);
}

// Remove the floating company quick-chips
content = content.slice(0, chipsStartIdx) + content.slice(chipsEndIdx);

// 3. Update the header client dropdown to use handleClientFilterChange, remove emoji, and clean up labels
const oldClientDropdown = `<span style={{ fontSize: 10, fontWeight: 800, color: "#38bdf8", textTransform: "uppercase", letterSpacing: "0.04em", display: "flex", alignItems: "center", gap: 3 }}>
              🏢 Client:
            </span>
            <select
              value={clientFilter}
              onChange={(e) => setClientFilter(e.target.value)}
              style={{
                background: "transparent",
                border: "none",
                color: "#ffffff",
                fontSize: 11,
                fontWeight: 700,
                outline: "none",
                cursor: "pointer",
              }}
            >
              <option value="all" style={{ background: "#0b0f19", color: "#38bdf8" }}>
                🏢 All Corporate Clients ({allCompanySites.length} Locations)
              </option>`;

const newClientDropdown = `<span style={{ fontSize: 10, fontWeight: 800, color: "#38bdf8", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Client:
            </span>
            <select
              value={clientFilter}
              onChange={(e) => handleClientFilterChange(e.target.value)}
              style={{
                background: "transparent",
                border: "none",
                color: "#ffffff",
                fontSize: 11,
                fontWeight: 700,
                outline: "none",
                cursor: "pointer",
              }}
            >
              <option value="all" style={{ background: "#0b0f19", color: "#38bdf8" }}>
                All Corporate Clients ({allCompanySites.length} Locations)
              </option>`;

if (!content.includes(oldClientDropdown)) {
  console.error('Could not find oldClientDropdown in UnifiedFleetTvWall.jsx!');
  process.exit(1);
}
content = content.replace(oldClientDropdown, newClientDropdown);

// 4. Update the Exit button and header styling so the exit button is completely visible and never squeezed/cut off
const oldExitBtn = `<a
            href="/w/corporate_live/transport-control-tower"
            onClick={(e) => {
              e.preventDefault();
              if (window.history.length > 1) {
                window.history.back();
              } else {
                window.location.href = "/w/corporate_live/transport-control-tower";
              }
            }}
            style={{
              background: "rgba(239, 68, 68, 0.1)",
              color: "#f87171",
              border: "1px solid rgba(239, 68, 68, 0.25)",
              borderRadius: 6,
              padding: "5px 9px",
              fontSize: 10.5,
              fontWeight: 700,
              textDecoration: "none",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <IconClose size={12} color="#f87171" />
            <span>Exit</span>
          </a>`;

const newExitBtn = `<a
            href="/w/corporate_live/transport-control-tower"
            onClick={(e) => {
              e.preventDefault();
              if (window.history.length > 1) {
                window.history.back();
              } else {
                window.location.href = "/w/corporate_live/transport-control-tower";
              }
            }}
            style={{
              background: "rgba(239, 68, 68, 0.18)",
              color: "#fca5a5",
              border: "1.5px solid #ef4444",
              borderRadius: 6,
              padding: "5px 12px",
              fontSize: 11,
              fontWeight: 800,
              textDecoration: "none",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              flexShrink: 0,
              marginLeft: 4,
              boxShadow: "0 0 10px rgba(239, 68, 68, 0.25)",
              transition: "all 0.15s ease",
            }}
            title="Exit NOC TV & Return to Transport Control Tower"
          >
            <IconClose size={12} color="#fca5a5" />
            <span>Exit</span>
          </a>`;

if (!content.includes(oldExitBtn)) {
  console.error('Could not find oldExitBtn in UnifiedFleetTvWall.jsx!');
  process.exit(1);
}
content = content.replace(oldExitBtn, newExitBtn);

// 5. Adjust header padding & right section flex so Exit button has plenty of space
content = content.replace(
  'padding: "0 18px",',
  'padding: "0 20px",\n          overflowX: "auto",'
);

content = content.replace(
  '<div style={{ display: "flex", alignItems: "center", gap: 8 }}>\n          {/* Corporate Client Selector Dropdown */}',
  '<div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>\n          {/* Corporate Client Selector Dropdown */}'
);

fs.writeFileSync(filePath, content, 'utf8');
console.log('Successfully updated UnifiedFleetTvWall.jsx!');
