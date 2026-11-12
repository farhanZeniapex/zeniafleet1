/**
 * Runtime theming: a tenant's colour palette (Settings > White-label & SaaS >
 * Theme) becomes the CSS variables every screen reads.
 *
 * tokens.css ships the ZeniaFleets logo palette as the default. A saved theme
 * overrides the same variables on <html>, so buttons, active nav, selected
 * chips, tables, toasts and status dots all follow the tenant without a
 * rebuild. Every colour is a plain #RRGGBB the operator types or picks; the
 * lighter and darker steps (tints for selection, hover, dividers, muted text)
 * are derived here so a tenant only chooses the colours that matter.
 */

/** The ZeniaFleets logo palette: orange wheel, charcoal Z, off-white disc, stone ring. */
export const THEME_DEFAULT = {
  primary: "#F94F10",   // logo orange: primary action, active nav, focus, selection
  secondary: "#191922", // logo charcoal: headings, dark surfaces (tooltips, TV wall)
  canvas: "#FBF9F6",    // logo off-white: page background
  surface: "#FFFFFF",   // cards, tables, modals, toasts
  band: "#F4F1EC",      // sidebar, toolbars, table header (between off-white and stone)
  border: "#E4E1DC",    // logo stone: card borders and row dividers
  text: "#191922",      // body and data text
  success: "#1E8E5A",
  warning: "#D97A06",
  danger: "#D9363E",
  info: "#2F6FDB",
  sidebar: "light",     // light | dark | tint
};

export const THEME_FIELDS = [
  { key: "primary", label: "Primary", hint: "Main buttons, active menu item, focus ring, selected chips" },
  { key: "secondary", label: "Secondary", hint: "Headings, dark menu option, tooltips, TV wall" },
  { key: "canvas", label: "Page background", hint: "Behind the cards" },
  { key: "surface", label: "Cards and panels", hint: "Cards, tables, dialogs, toasts" },
  { key: "band", label: "Bands", hint: "Sidebar, table header, toolbars" },
  { key: "border", label: "Borders", hint: "Card outlines and row dividers" },
  { key: "text", label: "Text", hint: "Body copy and table data" },
  { key: "success", label: "Success", hint: "Available, paid, verified dots" },
  { key: "warning", label: "Warning", hint: "Expiring, maintenance dots" },
  { key: "danger", label: "Danger", hint: "Overdue, expired, cancelled dots, delete" },
  { key: "info", label: "Info", hint: "Pending, confirmed dots" },
];

export const THEME_PRESETS = [
  { id: "zenia", name: "ZeniaFleets", theme: THEME_DEFAULT },
  { id: "zenia-dark-nav", name: "ZeniaFleets, dark menu", theme: { ...THEME_DEFAULT, sidebar: "dark" } },
  { id: "zeniapex", name: "ZeniaPex blue", theme: { ...THEME_DEFAULT, primary: "#1172BA", secondary: "#0D2C47", canvas: "#F7FAFC", band: "#EEF3F8", border: "#DCE5EE", text: "#14212E" } },
  { id: "yug", name: "Yug orange", theme: { ...THEME_DEFAULT, primary: "#E4761B", secondary: "#1C2430", canvas: "#FAF9F6", band: "#F3F1EC", border: "#E3DFD7", text: "#1C2430" } },
  { id: "forest", name: "Forest", theme: { ...THEME_DEFAULT, primary: "#13795B", secondary: "#14261F", canvas: "#F8FAF8", band: "#EEF3EF", border: "#DCE5DE", text: "#16211C" } },
  { id: "graphite", name: "Graphite", theme: { ...THEME_DEFAULT, primary: "#F94F10", secondary: "#15191E", canvas: "#FFFFFF", band: "#F3F3F7", border: "#E4E5EA", text: "#15191E" } },
];

const HEX = /^#?([0-9a-f]{6})$/i;
export const isHex = (v) => HEX.test(String(v || "").trim());
export const normHex = (v) => { const m = HEX.exec(String(v || "").trim()); return m ? "#" + m[1].toUpperCase() : null; };

function rgb(v) { const h = normHex(v); return h ? [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) : null; }
const mix = (c, t, a) => c.map((v, i) => Math.round(v + (t[i] - v) * a));
const toHex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
const W = [255, 255, 255], K = [0, 0, 0];

/** WCAG relative luminance and contrast ratio, for the editor's warnings. */
function lum(c) { const s = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2]; }
export function contrast(a, b) { const x = rgb(a), y = rgb(b); if (!x || !y) return 0; const [l1, l2] = [lum(x), lum(y)].sort((p, q) => q - p); return (l1 + 0.05) / (l2 + 0.05); }
/** Text colour that reads on a filled background: white unless the fill is light. */
export const onColor = (bg) => (contrast(bg, "#FFFFFF") >= 3 ? "#FFFFFF" : "#15191E");

/** Merge a saved (possibly partial or junk) theme onto the default; invalid colours fall back. */
export function resolveTheme(saved) {
  const t = { ...THEME_DEFAULT };
  if (saved && typeof saved === "object") {
    for (const f of THEME_FIELDS) { const h = normHex(saved[f.key]); if (h) t[f.key] = h; }
    if (["light", "dark", "tint"].includes(saved.sidebar)) t.sidebar = saved.sidebar;
  }
  return t;
}

/** Every CSS variable a theme drives. */
export function themeVars(theme) {
  const t = resolveTheme(theme);
  const p = rgb(t.primary), s = rgb(t.secondary), cv = rgb(t.canvas), sf = rgb(t.surface), bd = rgb(t.band), ln = rgb(t.border), tx = rgb(t.text);
  const v = {
    "--brand": toHex(p), "--brand-600": toHex(mix(p, K, 0.12)), "--brand-700": toHex(mix(p, K, 0.30)),
    "--brand-50": toHex(mix(p, sf, 0.93)), "--brand-100": toHex(mix(p, sf, 0.85)), "--brand-200": toHex(mix(p, sf, 0.68)),
    "--brand-rgb": p.join(", "), "--on-brand": onColor(t.primary),
    "--ink": toHex(s), "--ink-900": toHex(s), "--ink-rgb": s.join(", "), "--on-ink": onColor(t.secondary),
    "--bg": toHex(cv), "--surface": toHex(sf), "--surface-2": toHex(mix(bd, sf, 0.55)), "--surface-3": toHex(bd),
    "--line": toHex(ln), "--line-2": toHex(mix(ln, sf, 0.5)), "--line-strong": toHex(mix(ln, tx, 0.22)),
    "--text-1": toHex(tx), "--text-2": toHex(tx), "--text-3": toHex(mix(tx, sf, 0.36)), "--text-4": toHex(mix(tx, sf, 0.52)),
    "--text-placeholder": toHex(mix(tx, sf, 0.46)),
    "--ok": t.success, "--ok-700": toHex(mix(rgb(t.success), K, 0.25)),
    "--warn": t.warning, "--warn-700": toHex(mix(rgb(t.warning), K, 0.3)),
    "--bad": t.danger, "--bad-700": toHex(mix(rgb(t.danger), K, 0.2)),
    "--info": t.info, "--info-700": toHex(mix(rgb(t.info), K, 0.2)),
    "--c2": toHex(s), "--c3": toHex(mix(tx, sf, 0.36)), "--c4": toHex(mix(ln, tx, 0.22)), "--c-grid": toHex(mix(ln, sf, 0.5)),
  };
  // sidebar style: a light band (default), the secondary colour, or a tint of the primary
  if (t.sidebar === "dark") {
    Object.assign(v, { "--side-bg": toHex(s), "--side-fg": toHex(mix(s, W, 0.72)), "--side-fg-active": "#FFFFFF", "--side-hover": toHex(mix(s, W, 0.07)), "--side-active-bg": toHex(mix(s, W, 0.12)), "--side-line": toHex(mix(s, W, 0.14)), "--side-muted": toHex(mix(s, W, 0.45)) });
  } else if (t.sidebar === "tint") {
    Object.assign(v, { "--side-bg": toHex(mix(p, sf, 0.94)), "--side-fg": toHex(mix(tx, sf, 0.2)), "--side-fg-active": toHex(tx), "--side-hover": toHex(mix(p, sf, 0.88)), "--side-active-bg": toHex(sf), "--side-line": toHex(mix(p, sf, 0.82)), "--side-muted": toHex(mix(tx, sf, 0.55)) });
  } else {
    Object.assign(v, { "--side-bg": toHex(bd), "--side-fg": toHex(mix(tx, sf, 0.2)), "--side-fg-active": toHex(tx), "--side-hover": toHex(mix(bd, tx, 0.05)), "--side-active-bg": toHex(sf), "--side-line": toHex(ln), "--side-muted": toHex(mix(tx, sf, 0.55)) });
  }
  return v;
}

const APPLIED = new Set();

/** Apply a theme to the whole console. The default theme clears every override. */
export function applyTheme(theme) {
  const root = document.documentElement;
  APPLIED.forEach((k) => root.style.removeProperty(k));
  APPLIED.clear();
  const t = resolveTheme(theme);
  const isDefault = THEME_FIELDS.every((f) => t[f.key] === THEME_DEFAULT[f.key]) && t.sidebar === THEME_DEFAULT.sidebar;
  root.dataset.sidebar = t.sidebar;
  if (!isDefault) for (const [k, v] of Object.entries(themeVars(t))) { root.style.setProperty(k, v); APPLIED.add(k); }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t.primary);
  return !isDefault;
}

/** Back-compat: older callers pass only the primary colour. */
export function applyBrandColor(color) { return applyTheme({ primary: color }); }

/** Kept for any caller that wants just the --brand scale of a colour. */
export function brandScale(color) {
  if (!isHex(color)) return null;
  const v = themeVars({ primary: color });
  return Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith("--brand")));
}
