import React from "react";

export const SvgSearch = ({ size = 13, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="7" cy="7" r="5" />
    <path d="M11 11l3.5 3.5" />
  </svg>
);

export const SvgRefresh = ({ size = 13, color = "currentColor", spinning = false }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke={color}
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={spinning ? { animation: "etms-spin 0.8s linear infinite" } : undefined}
  >
    <path d="M2.5 7.5A5 5 0 1 1 3.5 11" />
    <path d="M2.5 3v4.5H7" />
  </svg>
);

export const SvgPin = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 1a4.5 4.5 0 0 0-4.5 4.5C3.5 9 8 15 8 15s4.5-6 4.5-9.5A4.5 4.5 0 0 0 8 1z" />
    <circle cx="8" cy="5.5" r="1.5" />
  </svg>
);

export const SvgShield = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 1.5l5 2.5v4.5c0 3.5-2.5 6-5 6.5-2.5-.5-5-3-5-6.5V4l5-2.5z" />
  </svg>
);

export const SvgBolt = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="9 1 3 9 8 9 7 15 13 7 8 7 9 1" fill="currentColor" fillOpacity="0.2" />
  </svg>
);

export const SvgPlay = ({ size = 11, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor">
    <polygon points="4 2 13 8 4 14 4 2" />
  </svg>
);

export const SvgFlag = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 1v14M3 2h9l-2 4 2 4H3" />
  </svg>
);

export const SvgKey = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="5" cy="8" r="3" />
    <path d="M8 8h6v2.5M11 8v2" />
  </svg>
);

export const SvgClock = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8" cy="8" r="6.5" />
    <polyline points="8 4 8 8 11 9.5" />
  </svg>
);

export const SvgCheck = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 8 6.5 11.5 13 4" />
  </svg>
);

export const SvgCross = ({ size = 11, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="3" y1="3" x2="13" y2="13" />
    <line x1="13" y1="3" x2="3" y2="13" />
  </svg>
);

export const SvgWarning = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 2l6 11H2L8 2zM8 6.5v3M8 11.5v.5" />
  </svg>
);

export const SvgMap = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="1 3 5 1 11 3 15 1 15 13 11 15 5 13 1 15" />
    <line x1="5" y1="1" x2="5" y2="13" />
    <line x1="11" y1="3" x2="11" y2="15" />
  </svg>
);

export const SvgCar = ({ size = 13, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2.5 9l1.5-4h8l1.5 4v4H12v-1.5H4V13H2.5V9z" />
    <circle cx="4.5" cy="10.5" r="1" fill={color} />
    <circle cx="11.5" cy="10.5" r="1" fill={color} />
  </svg>
);

export const SvgBuilding = ({ size = 13, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="2" width="12" height="12" rx="1.5" />
    <line x1="5" y1="5" x2="6.5" y2="5" />
    <line x1="9.5" y1="5" x2="11" y2="5" />
    <line x1="5" y1="8" x2="6.5" y2="8" />
    <line x1="9.5" y1="8" x2="11" y2="8" />
    <path d="M6 14v-3h4v3" />
  </svg>
);

export const SvgCalendar = ({ size = 13, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="3" width="12" height="11" rx="1.5" />
    <line x1="2" y1="6.5" x2="14" y2="6.5" />
    <line x1="5" y1="1.5" x2="5" y2="3.5" />
    <line x1="11" y1="1.5" x2="11" y2="3.5" />
  </svg>
);

export const SvgChevronDown = ({ size = 10, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="4 6 8 10 12 6" />
  </svg>
);

export const SvgFilter = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="1.5 2.5 14.5 2.5 9.5 8.5 9.5 13.5 6.5 14.5 6.5 8.5 1.5 2.5" />
  </svg>
);

export const SvgRadar = ({ size = 13, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8" cy="8" r="6.5" />
    <circle cx="8" cy="8" r="3.5" />
    <line x1="8" y1="8" x2="13" y2="5" />
  </svg>
);

export const SvgUser = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8" cy="5" r="3" />
    <path d="M2.5 14a5.5 5.5 0 0 1 11 0" />
  </svg>
);

export const SvgSun = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8" cy="8" r="3" />
    <line x1="8" y1="1.5" x2="8" y2="3" />
    <line x1="8" y1="13" x2="8" y2="14.5" />
    <line x1="1.5" y1="8" x2="3" y2="8" />
    <line x1="13" y1="8" x2="14.5" y2="8" />
    <line x1="3.4" y1="3.4" x2="4.5" y2="4.5" />
    <line x1="11.5" y1="11.5" x2="12.6" y2="12.6" />
    <line x1="3.4" y1="12.6" x2="4.5" y2="11.5" />
    <line x1="11.5" y1="4.5" x2="12.6" y2="3.4" />
  </svg>
);

export const SvgMoon = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M13.5 9.5A5.5 5.5 0 0 1 6.5 2.5a5.5 5.5 0 1 0 7 7z" />
  </svg>
);

export const SvgPhone = ({ size = 11, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3.5 2.5h2.5l1.2 3-1.5 1.5a9.5 9.5 0 0 0 3.3 3.3l1.5-1.5 3 1.2v2.5a1.5 1.5 0 0 1-1.5 1.5A12 12 0 0 1 2 4a1.5 1.5 0 0 1 1.5-1.5z" />
  </svg>
);

export const SvgPlus = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="8" y1="3" x2="8" y2="13" />
    <line x1="3" y1="8" x2="13" y2="8" />
  </svg>
);

export const SvgGrid = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="2" width="5" height="5" rx="1" />
    <rect x="9" y="2" width="5" height="5" rx="1" />
    <rect x="2" y="9" width="5" height="5" rx="1" />
    <rect x="9" y="9" width="5" height="5" rx="1" />
  </svg>
);

export const SvgTable = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <line x1="2" y1="6.5" x2="14" y2="6.5" />
    <line x1="6.5" y1="6.5" x2="6.5" y2="13.5" />
  </svg>
);

export const SvgArrowUp = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="8" y1="13" x2="8" y2="3" />
    <polyline points="4 7 8 3 12 7" />
  </svg>
);

export const SvgArrowDown = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="8" y1="3" x2="8" y2="13" />
    <polyline points="4 9 8 13 12 9" />
  </svg>
);

export const SvgEdit = ({ size = 11, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5z" />
  </svg>
);

export const SvgCompass = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8" cy="8" r="6.5" />
    <polygon points="10.5 5.5 9 10 5.5 10.5 7 6" fill={color} fillOpacity="0.25" />
  </svg>
);

export const SvgCopy = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <path d="M3.5 10.5H2.5a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v1" />
  </svg>
);

export const SvgMessage = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 10.5a2 2 0 0 1-2 2H5l-3 2.5V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6.5z" />
  </svg>
);

export const SvgSos = ({ size = 12, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8" cy="8" r="6.5" />
    <line x1="8" y1="5" x2="8" y2="8.5" />
    <circle cx="8" cy="11" r="0.75" fill={color} />
  </svg>
);

export const SvgUpload = ({ size = 13, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2.5 11.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" />
    <polyline points="5 5.5 8 2.5 11 5.5" />
    <line x1="8" y1="2.5" x2="8" y2="10" />
  </svg>
);

export const SvgFile = ({ size = 13, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9.5 2H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.5L9.5 2z" />
    <polyline points="9.5 2 9.5 5.5 13 5.5" />
  </svg>
);


