# ZeniaFleets console · "Ledger Light" reference lock

Chosen by Yogesh on 2026-10-08 from three Refero-researched directions. This file is the
build target and the visual-QA source of truth for every console screen. Change it only
on purpose, and say why in the ledger below.

## Reference lock

**Primary reference:** Brex style `7471a4ea-ab61-4281-8f19-2d65352efc44` (brex.com).
A precision-engineered fintech system: paper white, quiet grey bands, one vivid orange
used only for action.

**Preserve (must not drift):**
1. **Canvas:** Paper White `#ffffff` content areas. Zones are separated by Soft Gray
   `#f3f3f7` bands (sidebar, toolbars, table headers), never by drop shadows.
2. **No shadows on cards or buttons.** Cards are white, 1px bordered, 12px radius.
   Shadows exist only on things that float: popovers, menus, modals, drawers.
3. **One accent, one job.** The tenant accent (ZeniaFleets orange `#F94F10` by default,
   Brex's Action Orange role) fills the primary action button, marks the active nav item
   and draws the focus ring. Nothing else: no orange text links, tinted fills, icon
   backgrounds, top borders or glows.
4. **Inter only** (400 / 500 / 600) with Brex's hierarchy: Dark Charcoal `#15191e` for
   primary text, Cool Stone `#60646c` for supporting text. Negative tracking only at 20px+.
5. **Radii from the set 0 / 6 / 8 / 12:** inputs 0 with an underline, buttons 6,
   nav items 8, cards 12. No pills on surfaces.

**Borrow only (bounded jobs):**
- Linear style `554b801c`: **compact data rows** (36px) and a **mono face for
  identifiers** (vehicle numbers, trip, slip and invoice numbers), inside data tables only.
- Vercel `8c510eb3` / Attio `4230ed22` screens: **status = 6px dot + word on a neutral
  tint**. This is the only place colour other than the accent appears.

**Role rules:**
- Accent: primary CTA fill, active-nav bar, focus ring, selected checkbox. CTA only.
- Status colours (green / amber / red / blue) only as the 6px status dot and short status
  words. Never as fills or borders, never on headings.
- Midnight Ink `#000710` is the dark surface (tooltips, toasts, TV wall, dark theme base).
- Mono face: identifiers only, never prose or labels.

**Media strategy:** product UI is code-native (tables, maps, charts). No illustration or
photography in the console. Charts use neutrals plus the accent for the one series that
matters, as Brex does with its single colour.

**Reject (defaults that would collapse the direction):** glass/blur, gradients, glow
shadows, lifted hover cards, tinted orange washes, pill-shaped surfaces, decorative icon
tiles, more than one accent, serif or display fonts inside the app.

## Token commitments

| Token | Value | Role |
|---|---|---|
| `--bg`, `--surface` | `#ffffff` | Paper White canvas and cards |
| `--surface-3` | `#f3f3f7` | Soft Gray bands: sidebar, toolbars, table heads |
| `--surface-2` | `#f8f8fa` | Hover rows, quiet fills (derived) |
| `--line-strong` | `#b9bbc6` | Muted Slate: structural borders, input underline |
| `--line` / `--line-2` | `#e4e5ea` / `#eeeef2` | Row dividers (derived from Muted Slate) |
| `--text-1..4` | `#15191e` `#60646c` `#6f737b` `#8b8d98` | Charcoal, Cool Stone, Ash Gray, Silver Pine |
| `--brand` | tenant accent, default `#F94F10` | CTA, active nav, focus |
| `--ink` | `#000710` | Midnight Ink dark surface |
| radii | 0 / 6 / 8 / 12 | inputs / buttons / nav / cards |
| type | Inter 400/500/600; 11, 12, 13, 14, 16, 20, 24, 32 | console scale (Brex scale minus marketing sizes) |
| spacing | 4, 8, 12, 16, 24, 32, 48 | `--sp-1..7` |
| row height | 36px | data tables (Linear borrow) |

## Decision ledger

| Decision | Source | Source rule / role | Why |
|---|---|---|---|
| Paper white canvas, grey bands for zones | Brex style | "Sections alternate Paper White and Soft Gray bands" | Finance-grade calm; zones read without shadows |
| Remove card and button shadows | Brex style | "Never use shadows on buttons or cards" | Sharp, engineered surfaces; less visual noise in dense ops |
| Accent only on CTA, active nav, focus | Brex style; Linear style | Action Orange "never for decorative elements"; Linear single-role accent | Tenant colour can change without changing meaning (white-label) |
| Ghost / soft / link buttons become neutral | Brex style | Ghost button: transparent, Primary Text colour | Orange text links would break accent discipline |
| Status = dot + word on neutral tint | Vercel `8c510eb3`, Attio `4230ed22` | Dot plus label | Ops needs states; colour confined to a 6px dot keeps the page achromatic |
| Inputs underlined, 0 radius | Brex style | "Text Input (Underlined)", input radius 0 | Signature Brex trait; forms read like a ledger |
| Inter only in the app | Brex style | Inter for UI and "most headings" | Brex's Flecha is a marketing display face; omitted rather than repurposed |
| 36px rows, mono IDs in tables | Linear style `554b801c` | Compact rows; Berkeley Mono for data | Brex density is marketing-comfortable; ops tables need density |
| Masters as a nav group above workspaces | Linear screen `c1592a36` | "Workspace" group above per-team groups | Expresses one master, many workspaces |
| Attention counters link to saved views | Mercury `8fd6e234`, Aboard `a0a318b7` | Stat strip drills into filtered tables | Every home-screen number leads to an action |
| Drawer with "Used in" workspace chips | Attio `705e033f`, Mercury `8fd6e234` | Record details column; side sheet | Makes cross-workspace reuse visible per record |
| Floating bulk bar with count | Ballpark `9b7c45c3`, Marathon flow `4864` | "1 selected" bar; "Update 2 items" | Safe bulk work on dense tables |
| Destructive copy names count and consequence | n8n `b0c27d71`, Fibery `4750bf5b` | "delete 3 rows?"; names what else goes | Deleting a master cascades into workspaces |
| Dispatch tower: 400px list + synced map | DoorDash `e2728034` | List plus map, anchored preview | Proven pairing for live operations |

## Change 9 Oct 2026: ZeniaFleets logo palette + tenant theme

Yogesh's direction: the near-black Midnight Ink (#000710) on selected chips,
badges, toasts and the bulk bar "does not look proper"; use the Zenia logo
colours as the default and let each company change the colours by hex code.

| Decision | Source | Rule | Why |
|---|---|---|---|
| Default palette = logo: orange #F94F10, charcoal #191922, off-white #FBF9F6, stone #E4E1DC | `admin/public/brand/zeniafleets.svg` | page = off-white, cards white, bands #F4F1EC, borders = stone, text = charcoal | brand recognition; warmer than the cool Brex greys |
| Selection = primary tint (brand-50 bg, brand-200 border, brand-700 text), never near-black | user direction | chips, tabs, settings nav, selected rows, calendar picks | black selection read as heavy |
| Counts, progress bars, done steps = primary | user direction | nav badges tint, active badge filled | one colour carries "this is yours / active" |
| Toasts and bulk bar = white card with border (+ primary edge for bulk) | user direction | dark surfaces only for tooltips, TV wall, optional dark menu | consistent light surfaces |
| Tenant theme: 11 hex colours + menu style (light / dark / tint), presets, contrast checks | white-label requirement | `theme/brand.js` derives every step; values in tokens.css = `themeVars(THEME_DEFAULT)` | white-label without a rebuild |
| Derived greys mixed to pass WCAG (text-3 5.2:1 on white, 4.6:1 on bands) | WCAG AA | `--text-3` mix 0.36, `--text-4` 0.52 | supporting text stays readable for any palette |

Storage: `tenant_settings.extra.theme` (no migration). API: GET/PUT
`/admin/v1/settings/branding` (`theme` field, validated `#RRGGBB`, `null` resets);
public `/branding` also returns `theme`. UI: Settings > White-label & SaaS > Theme.
Cached in `localStorage.zf_theme` and applied in `main.jsx` before first paint.
