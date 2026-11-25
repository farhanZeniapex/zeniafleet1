const fs = require('fs');

// ==========================================
// 1. UPDATE UnifiedFleetTvWall.jsx
// ==========================================
const tvPath = 'd:/ZeniaFleet/admin/src/pages/tv/UnifiedFleetTvWall.jsx';
let tvContent = fs.readFileSync(tvPath, 'utf8');

// A. Replace the auto-refreshing useEffect with handleClientFilterChange
const tvOldZoomEffect = `  // Center / Zoom map smoothly when corporate client changes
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

const tvNewZoomHandler = `  // Manual corporate client switch handler (Zoom/Fly ONLY on explicit user click, never on 15s background poll)
  const handleClientFilterChange = (newClientId) => {
    setClientFilter(newClientId);
    userInteractedRef.current = false;
    const map = mapInstanceRef.current;
    if (!map) return;
    if (newClientId === "all") {
      const validPts = allCompanySites.filter((s) => s.lat && s.lng).map((s) => [Number(s.lat), Number(s.lng)]);
      if (validPts.length > 1) {
        map.fitBounds(validPts, { padding: [70, 70], maxZoom: 14 });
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

if (!tvContent.includes(tvOldZoomEffect)) {
  console.error('Could not find tvOldZoomEffect in UnifiedFleetTvWall.jsx');
  process.exit(1);
}
tvContent = tvContent.replace(tvOldZoomEffect, tvNewZoomHandler);

// B. Update hub marker click to use handleClientFilterChange
tvContent = tvContent.replace(
  `        hubMarker.on("click", () => {\n          if (siteObj.customer_id) {\n            setClientFilter(String(siteObj.customer_id));\n          }\n        });`,
  `        hubMarker.on("click", () => {\n          if (siteObj.customer_id) {\n            handleClientFilterChange(String(siteObj.customer_id));\n          }\n        });`
);

// C. Make Header & KPI counters more compact so right-side Exit button never gets squeezed
tvContent = tvContent.replace(
  `      <header\n        style={{\n          height: 60,\n          background: "#080c16",\n          borderBottom: "1px solid rgba(255, 255, 255, 0.09)",\n          display: "flex",\n          alignItems: "center",\n          justifyContent: "space-between",\n          padding: "0 18px",\n          gap: 14,\n          flexShrink: 0,\n          boxShadow: "0 4px 18px rgba(0,0,0,0.4)",\n          zIndex: 100,\n        }}\n      >`,
  `      <header\n        style={{\n          height: 60,\n          background: "#080c16",\n          borderBottom: "1px solid rgba(255, 255, 255, 0.09)",\n          display: "flex",\n          alignItems: "center",\n          justifyContent: "space-between",\n          padding: "0 16px",\n          gap: 10,\n          flexShrink: 0,\n          boxShadow: "0 4px 18px rgba(0,0,0,0.4)",\n          zIndex: 100,\n          overflowX: "auto",\n          boxSizing: "border-box",\n        }}\n      >`
);

// Left logo minWidth
tvContent = tvContent.replace(
  `        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 230 }}>`,
  `        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 200, flexShrink: 0 }}>`
);

// Center KPI counters compact padding
tvContent = tvContent.replace(
  `        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>`,
  `        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 1 }}>`
);

// KPI padding replacements (from "5px 12px" to "4px 8px" and minWidth 70-95)
tvContent = tvContent.replace(/padding: "5px 12px",\s*textAlign: "center",\s*minWidth: 85,/g, 'padding: "4px 8px", textAlign: "center", minWidth: 70,');
tvContent = tvContent.replace(/padding: "5px 12px",\s*textAlign: "center",\s*minWidth: 105,/g, 'padding: "4px 8px", textAlign: "center", minWidth: 95,');

// D. Clean header Client selector dropdown (remove emojis, use handleClientFilterChange)
tvContent = tvContent.replace(
  `        {/* Right: Filter Pills, Auto-Cycle, Clock & TV Controls */}\n        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>`,
  `        {/* Right: Filter Pills, Auto-Cycle, Clock & TV Controls */}\n        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>`
);

const oldTvSelectBlock = `            <span style={{ fontSize: 10, fontWeight: 800, color: "#38bdf8", textTransform: "uppercase", letterSpacing: "0.04em", display: "flex", alignItems: "center", gap: 3 }}>
              ${tvContent.includes('ðŸ ¢') ? 'ðŸ ¢' : '🏢'} Client:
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
                ${tvContent.includes('ðŸ ¢') ? 'ðŸ ¢' : '🏢'} All Corporate Clients ({allCompanySites.length} Locations)
              </option>`;

const newTvSelectBlock = `            <span style={{ fontSize: 10, fontWeight: 800, color: "#38bdf8", textTransform: "uppercase", letterSpacing: "0.04em" }}>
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

tvContent = tvContent.replace(oldTvSelectBlock, newTvSelectBlock);

// E. Exit button: make it stand out, never squeezed, with explicit margin-right and red border
const oldTvExitBtn = `          {/* Exit Button */}
          <a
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

const newTvExitBtn = `          {/* Exit Button (Prominent, un-squeezed, right-padded) */}
          <a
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
              background: "rgba(239, 68, 68, 0.2)",
              color: "#ffffff",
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
              marginLeft: 6,
              marginRight: 6,
              boxShadow: "0 0 10px rgba(239, 68, 68, 0.35)",
              transition: "all 0.15s ease",
            }}
            title="Exit NOC TV Wall"
          >
            <IconClose size={12} color="#ffffff" />
            <span>Exit</span>
          </a>`;

if (!tvContent.includes(oldTvExitBtn)) {
  console.error('Could not find oldTvExitBtn in UnifiedFleetTvWall.jsx');
  process.exit(1);
}
tvContent = tvContent.replace(oldTvExitBtn, newTvExitBtn);

fs.writeFileSync(tvPath, tvContent, 'utf8');
console.log('Successfully updated UnifiedFleetTvWall.jsx!');

// ==========================================
// 2. UPDATE EtmsStreetRadarMap.jsx
// ==========================================
const radarPath = 'd:/ZeniaFleet/admin/src/pages/etms/EtmsStreetRadarMap.jsx';
let radarContent = fs.readFileSync(radarPath, 'utf8');

// Replace mojibake emojis in EtmsStreetRadarMap.jsx
radarContent = radarContent.replace(/🏢 Client:/g, 'Client:');
radarContent = radarContent.replace(/ðŸ ¢ Client:/g, 'Client:');
radarContent = radarContent.replace(/🏢 All Corporate Clients/g, 'All Corporate Clients');
radarContent = radarContent.replace(/ðŸ ¢ All Corporate Clients/g, 'All Corporate Clients');
radarContent = radarContent.replace(/ðŸ ¢ Corporate Campus/g, 'Corporate Campus');
radarContent = radarContent.replace(/🏢 Corporate Campus/g, 'Corporate Campus');
radarContent = radarContent.replace(
  `<div class="etms-hub-circle" style="background: \${highlightColor}; border: 3px solid #ffffff; box-shadow: 0 0 14px \${highlightColor}99, 0 3px 8px rgba(0,0,0,0.35); transform: \${isSingleSelected ? 'scale(1.15)' : 'scale(1)'}; transition: all 0.2s ease;">\n              ${radarContent.includes('ðŸ ¢') ? 'ðŸ ¢' : '🏢'}\n            </div>`,
  `<div class="etms-hub-circle" style="background: \${highlightColor}; border: 2.5px solid #ffffff; box-shadow: 0 0 14px \${highlightColor}99, 0 3px 8px rgba(0,0,0,0.35); transform: \${isSingleSelected ? 'scale(1.15)' : 'scale(1)'}; transition: all 0.2s ease; display:flex; align-items:center; justify-content:center;">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01M16 6h.01M8 10h.01M16 10h.01M8 14h.01M16 14h.01"/></svg>
            </div>`
);

fs.writeFileSync(radarPath, radarContent, 'utf8');
console.log('Successfully updated EtmsStreetRadarMap.jsx!');
