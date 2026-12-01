import React from "react";

/**
 * White-label CSS variable mapping with enterprise fallbacks.
 */
export const WL = {
  primary: "var(--wl-primary, #191922)",
  secondary: "var(--wl-secondary, #475569)",
  bgPage: "var(--wl-bg-page, var(--bg, #F8FAFC))",
  bgCard: "var(--wl-bg-card, var(--surface, #FFFFFF))",
  bgBand: "var(--wl-bg-band, var(--surface-2, #F1F5F9))",
  border: "var(--wl-border, var(--line, #E2E8F0))",
  text: "var(--wl-text, var(--ink, #0F172A))",
  textMuted: "var(--text-3, #64748B)",
  success: "var(--wl-success, #059669)",
  warning: "var(--wl-warning, #D97706)",
  danger: "var(--wl-danger, #DC2626)",
  info: "var(--wl-info, #0284C7)",
};

const iconProps = (size = 14, color = "currentColor") => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: color,
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  style: { flexShrink: 0, display: "inline-block" },
});

export const IconCar = ({ size = 14, color = "currentColor" }) => (
  <svg {...iconProps(size, color)}>
    <path d="M5 17h14v-5l-2-6H7L5 12v5z" />
    <circle cx="7.5" cy="17.5" r="1.5" />
    <circle cx="16.5" cy="17.5" r="1.5" />
  </svg>
);

export const IconAlertTriangle = ({ size = 14, color = "currentColor" }) => (
  <svg {...iconProps(size, color)}>
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);

export const IconSend = ({ size = 14, color = "currentColor" }) => (
  <svg {...iconProps(size, color)}>
    <line x1="22" y1="2" x2="11" y2="13" />
    <polygon points="22 2 15 22 11 13 2 9 22 2" />
  </svg>
);

export const IconPlus = ({ size = 14, color = "currentColor" }) => (
  <svg {...iconProps(size, color)}>
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);

export const IconTrash2 = ({ size = 14, color = "currentColor" }) => (
  <svg {...iconProps(size, color)}>
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
);

export const IconGripVertical = ({ size = 14, color = "currentColor" }) => (
  <svg {...iconProps(size, color)}>
    <circle cx="9" cy="5" r="1" />
    <circle cx="9" cy="12" r="1" />
    <circle cx="9" cy="19" r="1" />
    <circle cx="15" cy="5" r="1" />
    <circle cx="15" cy="12" r="1" />
    <circle cx="15" cy="19" r="1" />
  </svg>
);

export const IconSparkles = ({ size = 14, color = "currentColor" }) => (
  <svg {...iconProps(size, color)}>
    <path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z" />
  </svg>
);

export const IconSplit = ({ size = 14, color = "currentColor" }) => (
  <svg {...iconProps(size, color)}>
    <path d="M16 3h5v5" />
    <path d="M8 3H3v5" />
    <path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3" />
    <path d="M15 9l6-6" />
  </svg>
);

export const IconMerge = ({ size = 14, color = "currentColor" }) => (
  <svg {...iconProps(size, color)}>
    <path d="M8 6l4-4 4 4" />
    <path d="M12 2v10.3a4 4 0 0 1-1.172 2.872L4 22" />
    <path d="M20 22l-5-5" />
  </svg>
);

export const IconUndo2 = ({ size = 14, color = "currentColor" }) => (
  <svg {...iconProps(size, color)}>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11" />
  </svg>
);

export const IconShieldCheck = ({ size = 14, color = "currentColor" }) => (
  <svg {...iconProps(size, color)}>
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <path d="M9 12l2 2 4-4" />
  </svg>
);
