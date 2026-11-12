/**
 * Runtime white-label: turn a tenant's primary colour (Enterprise Core >
 * White-label & SaaS) into the --brand scale every screen themes from.
 *
 * tokens.css ships the ZeniaFleets orange as the default; applying a tenant
 * colour overrides the same seven variables on <html>, so buttons, active nav,
 * charts and focus rings all follow the tenant without a rebuild. The mixing
 * rules match the ones used to generate the defaults in tokens.css.
 */
const DEFAULT = "#F94F10";
const VARS = ["--brand", "--brand-600", "--brand-700", "--brand-50", "--brand-100", "--brand-200", "--brand-rgb"];

function parse(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return null;
  const h = m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
const mix = (c, t, a) => c.map((v, i) => Math.round(v + (t[i] - v) * a));
const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();

/** The seven --brand variables for a colour (null if the colour is not #rrggbb). */
export function brandScale(color) {
  const c = parse(color);
  if (!c) return null;
  const W = [255, 255, 255], K = [0, 0, 0];
  return {
    "--brand": hex(c),
    "--brand-600": hex(mix(c, K, 0.12)),
    "--brand-700": hex(mix(c, K, 0.28)),
    "--brand-50": hex(mix(c, W, 0.94)),
    "--brand-100": hex(mix(c, W, 0.86)),
    "--brand-200": hex(mix(c, W, 0.70)),
    "--brand-rgb": c.join(", "),
  };
}

/** Apply a tenant colour to the whole console; the default colour (or junk) clears the override. */
export function applyBrandColor(color) {
  const root = document.documentElement;
  const scale = brandScale(color);
  if (!scale || hex(parse(color)) === DEFAULT) { VARS.forEach((v) => root.style.removeProperty(v)); return false; }
  for (const [k, v] of Object.entries(scale)) root.style.setProperty(k, v);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", scale["--brand"]);
  return true;
}
