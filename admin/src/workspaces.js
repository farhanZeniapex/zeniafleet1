// Workspace + nav map - mirrors the Zenia screen inventory (blueprint 01-product).
// Fleet Ops modules point at REAL routes; other workspaces are informative stubs
// at /w/:workspace/:module until each is wired to the API.
//
// `icon` values are keys into ICON_PATHS in ./icons.jsx - the design handoff's own
// 24-box stroke icons, not glyph stand-ins.
import { currentUser } from "./api.js";

/*
 * The website tenant: the one company whose retail website runs on the shared
 * /website API, the rider portal and the cab carousel. Mirrors
 * api/src/services/website-tenant.js (WEBSITE_TENANT_ID, default 1); set
 * VITE_WEBSITE_TENANT_ID at build time if the server's value ever changes.
 */
export const WEBSITE_TENANT_ID = Number(import.meta.env?.VITE_WEBSITE_TENANT_ID) || 1;
export const isWebsiteTenantId = (id) => id != null && Number(id) === WEBSITE_TENANT_ID;

/** May the signed-in user open the website tenant's own screens? Its staff, or platform staff. */
export function websiteTenantUser(user = currentUser()) {
  return !!user && (user.role === "platform_admin" || isWebsiteTenantId(user.tenant_id));
}

/**
 * The name a company's customers know it by, for customer-facing text such as
 * a WhatsApp follow-up: brand_name from the company's public branding
 * (GET /branding?tenant_id=, from tenant_settings, else its company name).
 * Pass the /branding answer's `branding` object; "" when it names no company.
 */
export function customerBrandName(branding) {
  return (branding && branding.is_tenant !== false && branding.brand_name) || "";
}

export const WORKSPACES = {
  fleet_ops: {
    label: "Fleet Ops",
    sub: "Bookings · Fleet · Dispatch",
    icon: "wsFleet",
    nav: [
      { label: "Dashboard", to: "/", key: "fleet.dashboard", real: true, icon: "dash" },
      // Setup lives in ONE place now: the Getting started item at the top of the
      // sidebar (App.jsx, pages/GettingStarted.jsx), shown only while setup is
      // open. The per-workspace "Onboarding & Setup" pages (/fleet/onboarding,
      // /corporate/onboarding, /gov/onboarding) left the menus; their URLs still work.
      { label: "Enquiries", to: "/visitors", key: "fleet.enquiries", real: true, icon: "globe", badgeKey: "enquiriesToday" },
      { label: "Vendor Registrations", to: "/vendor-registrations", key: "fleet.vendor_reg", real: true, icon: "store" },
      { label: "Booking Management", to: "/bookings", key: "fleet.bookings", real: true, icon: "board", badgeKey: "unassigned" },
      // One allotment queue over website / phone / WhatsApp bookings AND corporate
      // trips (pages/dispatch/AllotmentBoard.jsx); Corporate lists it too.
      { label: "Allotment Board", to: "/dispatch", key: "fleet.bookings", real: true, icon: "route", badgeKey: "allotment" },
      // RP4 - rider portal members. Same module key as bookings: a desk that may
      // work the booking queue may also look up the rider who booked it. The
      // rider portal belongs to the website tenant, so only its staff see it.
      { label: "Riders", to: "/riders", key: "fleet.bookings", real: true, icon: "users", websiteOnly: true },
      // Drivers & Vehicles now lives in Enterprise Core › Masters. Fleet Ops
      // allots from the master rather than keeping its own thinner copy of it -
      // /fleet redirects there so old links still land somewhere sensible.
      { label: "Drivers & Vehicles", to: "/core/drivers?ws=fleet_ops", key: "core.drivers", real: true, icon: "car" },
      { label: "Rate Cards", to: "/rates", key: "fleet.rates", real: true, icon: "receipt" },
      { label: "Fare Simulator", to: "/simulator", key: "fleet.simulator", real: true, icon: "sliders" },
      { label: "Invoices & Settlements", to: "/settlements", key: "fleet.settlements", real: true, icon: "invoice" },
      { label: "Promo Codes", to: "/promos", key: "fleet.promos", real: true, icon: "rupee" },
      { label: "Commission Rules", to: "/w/fleet_ops/commission-rules", key: "fleet.commission", icon: "rupee" },
    ],
  },
  corporate: {
    label: "Corporate",
    sub: "Clients · Contracts · Billing",
    icon: "wsCorporate",
    accent: "indigo",
    nav: [
      { label: "Dashboard", to: "/corporate", key: "corp.dashboard", real: true, icon: "dash" },
      // ONE screen for a trip. "Bookings Pipeline" was the same trips on a
      // kanban board, and working one meant hopping between the two - allot and
      // close lived only on the board, the money only on the list. Booking
      // Management now carries all of it, with List and Calendar views inside
      // it, and /corporate/pipeline redirects here.
      { label: "Booking Management", to: "/corporate/bookings", key: "corp.pipeline", real: true, icon: "invoice" },
      { label: "Allotment Board", to: "/dispatch", key: "corp.pipeline", real: true, icon: "route", badgeKey: "allotment" },
      { label: "Clients & Contracts", to: "/corporate/clients", key: "corp.clients", real: true, icon: "building" },
      { label: "Guests 360", to: "/corporate/guests", key: "corp.guests", real: true, icon: "users" },
      { label: "Invoicing", to: "/corporate/invoicing", key: "corp.invoicing", real: true, icon: "contract" },
      { label: "Customers & Invoices", to: "/corporate/customers", key: "corp.invoicing", real: true, icon: "contract" },
      { label: "Leads Pipeline", to: "/corporate/leads", key: "corp.leads", real: true, icon: "board" },
      { label: "Quotations", to: "/corporate/quotations", key: "corp.quotations", real: true, icon: "contract" },
      { label: "State Rate Master", to: "/corporate/state-rates", key: "corp.state_rates", real: true, icon: "receipt" },
      { label: "Calls & Visits", to: "/corporate/calls-visits", key: "corp.calls_visits", real: true, icon: "calendar" },
      { label: "Vendor Reconciliation", to: "/corporate/vendor-recon", key: "corp.vendor_recon", real: true, icon: "recon" },
      { label: "Profit Analytics", to: "/corporate/profit", key: "corp.profit", real: true, icon: "sliders" },
      { label: "Margin Register", to: "/corporate/margin", key: "corp.profit", real: true, icon: "sliders" },
      { label: "Rate Cards", to: "/corporate/rate-cards", key: "corp.rate_cards", real: true, icon: "receipt" },
    ],
  },
  corporate_live: {
    label: "Employee Transport",
    sub: "ETMS Suite",
    icon: "users",
    nav: [
      {
        group: "Command & Control",
        icon: "activity",
        items: [
          { label: "Transport Control Tower", to: "/w/corporate_live/transport-control-tower", key: "etms.tower", real: true, icon: "activity" },
          { label: "Executive Scorecard", to: "/w/corporate_live/sla-scorecard", key: "etms.scorecard", real: true, icon: "chart" },
        ],
      },
      {
        group: "Planning & Roster",
        icon: "calendar",
        items: [
          { label: "Employee Master", to: "/w/corporate_live/employee-master", key: "etms.employees", real: true, icon: "users" },
          { label: "Roster & Shifts", to: "/w/corporate_live/roster-shifts", key: "etms.roster", real: true, icon: "calendar" },
          { label: "Route Master (Studio)", to: "/w/corporate_live/route-master", key: "etms.route_master", real: true, icon: "route" },
          { label: "Route Planning (AI)", to: "/w/corporate_live/route-planning", key: "etms.routes", real: true, icon: "route" },
        ],
      },
      {
        group: "Dispatch & Cockpit",
        icon: "navigation",
        items: [
          { label: "Cab Allocation", to: "/w/corporate_live/cab-allocation", key: "etms.allocation", real: true, icon: "car" },
          { label: "Dispatcher Tower", to: "/w/corporate_live/dispatcher-tower", key: "etms.dispatcher", real: true, icon: "monitor" },
          { label: "Driver Mobile Cockpit", to: "/w/corporate_live/driver-cockpit", key: "etms.driver_app", real: true, icon: "phone" },
          { label: "Employee Commute App", to: "/w/corporate_live/employee-tracking", key: "etms.passenger_app", real: true, icon: "pin" },
        ],
      },
      {
        group: "Safety & Compliance",
        icon: "shield",
        items: [
          { label: "SOS & Incident Desk", to: "/w/corporate_live/sos-otp-boarding", key: "etms.sos", real: true, icon: "alert" },
          { label: "Escort Guard Desk", to: "/w/corporate_live/escort-desk", key: "etms.escort_desk", real: true, icon: "shield" },
        ],
      },
      {
        group: "Billing & Finance",
        icon: "rupee",
        items: [
          { label: "Transport Billing", to: "/w/corporate_live/transport-billing", key: "etms.billing", real: true, icon: "invoice" },
          { label: "Vendor Settlements", to: "/w/corporate_live/vendor-settlement", key: "etms.vendor_settlement", real: true, icon: "recon" },
        ],
      },
    ],
  },
  gov_contracts: {
    label: "Government Contracts",
    sub: "GeM · Tenders · BG",
    icon: "wsGov",
    // QA-2026-11b: four plain groups, one job per item. Money has ONE home: an invoice and its
    // receipt are recorded on the contract (Cycles & money) or raised in Invoices; "Bill
    // submission" tracks the paperwork of a bill, not money; Reports reads the live money;
    // the last group is reference only (the old payment sheet and the Zoho mirror).
    nav: [
      { group: "Contracts", icon: "dash", items: [
        { label: "Dashboard", to: "/gov", key: "gov.dashboard", real: true },
        { label: "Tenders", to: "/gov/tenders", key: "gov.tenders", real: true },
        { label: "Contracts", to: "/gov/contracts", key: "gov.contracts", real: true },
        { label: "Departments", to: "/gov/departments", key: "gov.departments", real: true },
      ] },
      { group: "Fleet and people", icon: "store", items: [
        { label: "Vendors", to: "/gov/vendors", key: "gov.vendors", real: true },
        { label: "Drivers", to: "/gov/drivers", key: "gov.drivers", real: true },
        { label: "Vehicles", to: "/gov/vehicles", key: "gov.vehicles", real: true },
        { label: "Logbook", to: "/gov/logbook", key: "gov.logbook", real: true },
      ] },
      { group: "Money", icon: "invoice", items: [
        { label: "Invoices", to: "/invoices?segment=government", key: "gov.billing", real: true },
        { label: "Bill submission", to: "/gov/billing", key: "gov.billing", real: true },
        { label: "Reports", to: "/gov/reports", key: "gov.recon", real: true },
        { label: "Bank guarantees", to: "/gov/bg", key: "gov.bg", real: true },
      ] },
      { group: "Archive (read only)", icon: "receipt", items: [
        { label: "Old payment sheet", to: "/gov/recon", key: "gov.recon", real: true },
        { label: "Zoho invoice mirror", to: "/gov/customers", key: "gov.billing", real: true },
      ] },
    ],
  },
  vehicle_rental: {
    label: "Vehicle Rental",
    sub: "Self-drive · Reservations",
    icon: "wsRental",
    nav: [
      { group: "Reservations", icon: "calendar", items: [
        { label: "Operations Board", to: "/w/vehicle_rental/ops-board", key: "rental.reservations", real: true, icon: "dash" },
        { label: "Inquiries", to: "/w/vehicle_rental/inquiries", key: "rental.reservations", real: true, icon: "inbox" },
        { label: "Rate Card", to: "/w/vehicle_rental/rate-card", key: "rental.availability", real: true, icon: "receipt" },
        { label: "Reservations", to: "/w/vehicle_rental/reservations", key: "rental.reservations", real: true, icon: "calendar" },
        { label: "Availability Calendar", to: "/w/vehicle_rental/availability-calendar", key: "rental.availability", real: true, icon: "board" },
      ] },
      { group: "Live Tracking", icon: "monitor", items: [
        { label: "Control Tower", to: "/w/vehicle_rental/tracking", key: "rental.reservations", real: true, icon: "navigation" },
        { label: "TV Wall", to: "/w/vehicle_rental/tv", key: "rental.reservations", real: true, icon: "tv" },
      ] },
      { group: "Fleet & Onboarding", icon: "store", items: [
        { label: "Customers", to: "/w/vehicle_rental/customers", key: "rental.reservations", real: true, icon: "users" },
        { label: "Locations", to: "/w/vehicle_rental/locations", key: "rental.availability", real: true, icon: "pin" },
        { label: "Onboarding & Compliance", to: "/w/vehicle_rental/compliance", key: "rental.availability", real: true, icon: "shield" },
      ] },
      { group: "Operations", icon: "check", items: [
        { label: "Handover / Inspection", to: "/w/vehicle_rental/handover-inspection", key: "rental.handover", real: true, icon: "key" },
        { label: "Returns & Charges", to: "/w/vehicle_rental/returns-charges", key: "rental.returns", real: true, icon: "recon" },
      ] },
      { group: "Partner Network", icon: "store", items: [
        { label: "Partners & Wallets", to: "/w/vehicle_rental/vendors", key: "rental.reservations", real: true, icon: "wallet" },
      ] },
      { group: "Contracts", icon: "contract", items: [
        { label: "Rental Agreements", to: "/w/vehicle_rental/rental-agreements", key: "rental.agreements", real: true, icon: "fileText" },
        { label: "Corporate Leasing", to: "/w/vehicle_rental/corporate-leasing", key: "rental.leasing", real: true, icon: "building" },
      ] },
      { group: "Finance", icon: "rupee", items: [
        { label: "Loyalty & Referrals", to: "/w/vehicle_rental/loyalty", key: "rental.claims", real: true, icon: "gift" },
        { label: "Finance 360", to: "/w/vehicle_rental/finance", key: "rental.returns", real: true, icon: "rupee" },
        { label: "Claims & Recovery", to: "/w/vehicle_rental/claims-recovery", key: "rental.claims", real: true, icon: "alert" },
      ] },
      { group: "Configuration", icon: "sliders", items: [
        { label: "Team & Access", to: "/w/vehicle_rental/team", key: "rental.availability", real: true, icon: "userPlus" },
        { label: "Configuration", to: "/w/vehicle_rental/settings", key: "rental.availability", real: true, icon: "settings" },
      ] },
    ],
  },
  finance: {
    label: "Finance",
    sub: "Books · GST · Statements",
    icon: "rupee",
    accent: "emerald",
    nav: [
      { label: "Overview", to: "/finance", key: "fin.overview", real: true, icon: "dash" },
      { label: "Invoices", to: "/invoices", key: "fin.invoices", real: true, icon: "invoice" },
      { label: "Receivables", to: "/finance/receivables", key: "fin.receivables", real: true, icon: "rupee" },
      { label: "Expenses", to: "/finance/expenses", key: "fin.expenses", real: true, icon: "recon" },
      { label: "Driver Wallet", to: "/finance/wallet", key: "fin.wallet", real: true, icon: "person" },
      { label: "Banking", to: "/finance/banking", key: "fin.banking", real: true, icon: "landmark" },
      { label: "Settlement Book", to: "/finance/settlement", key: "fin.banking", real: true, icon: "recon" },
      { label: "GST Returns", to: "/finance/gst", key: "fin.gst", real: true, icon: "govShield" },
      { label: "Journal", to: "/finance/journal", key: "fin.journal", real: true, icon: "invoice" },
      { label: "Ledger", to: "/finance/ledger", key: "fin.ledger", real: true, icon: "recon" },
      { label: "Chart of Accounts", to: "/finance/accounts", key: "fin.coa", real: true, icon: "board" },
      { label: "Trial Balance", to: "/finance/trial-balance", key: "fin.statements", real: true, icon: "sliders" },
      { label: "Profit & Loss", to: "/finance/pnl", key: "fin.statements", real: true, icon: "rupee" },
      { label: "Balance Sheet", to: "/finance/balance-sheet", key: "fin.statements", real: true, icon: "contract" },
      { label: "Day Book", to: "/finance/daybook", key: "fin.statements", real: true, icon: "calendar" },
    ],
  },
  enterprise_core: {
    label: "Enterprise Core",
    sub: "Masters · Finance · Platform",
    icon: "wsCore",
    nav: [
      { label: "Overview", to: "/core", key: "core.overview", real: true, icon: "dash" },
      { label: "Live Tracking", to: "/w/enterprise_core/live-tracking", key: "core.live_tracking", real: true, icon: "pin" },
      { group: "Masters", icon: "sliders", items: [
        { label: "Vehicle Master", to: "/core/vehicles", key: "core.vehicles", real: true },
        { label: "Driver Master", to: "/core/drivers", key: "core.drivers", real: true },
        { label: "Fleet Master", to: "/core/fleets", key: "core.fleets", real: true },
        { label: "Vendor Master", to: "/core/vendors", key: "core.vendors", real: true },
        { label: "Customer Master", to: "/core/customers", key: "core.customers", real: true },
      ] },
      { group: "Pricing & Fares", icon: "rupee", items: [
        { label: "Fare Management", to: "/core/pricing/fare-management", key: "core.pricing", real: true },
        { label: "Fare Logic", to: "/core/pricing/fare-logic", key: "core.pricing", real: true },
        { label: "Outstation Cities", to: "/core/pricing/outstation", key: "core.pricing", real: true },
        { label: "Fixed Cities", to: "/core/pricing/fixed", key: "core.pricing", real: true },
        { label: "Bid Requests", to: "/core/pricing/bid-requests", key: "core.pricing", real: true },
      ] },
      { group: "Finance", icon: "receipt", items: [
        { label: "Accounting & GL", to: "/core/m/core_acc", key: "core_acc", real: true },
        { label: "Billing & Invoices", to: "/core/m/core_billing", key: "core_billing", real: true },
        { label: "Payments", to: "/core/m/core_pay", key: "core_pay", real: true },
        { label: "Expense Management", to: "/core/m/core_exp", key: "core_exp", real: true },
      ] },
      { group: "Operations", icon: "wrench", items: [
        { label: "Fuel Management", to: "/core/m/fuel", key: "fuel", real: true },
        { label: "Maintenance", to: "/core/m/core_maint", key: "core_maint", real: true },
        { label: "Inventory", to: "/core/m/core_inv", key: "core_inv", real: true, preview: true },
        { label: "Procurement", to: "/core/m/core_proc", key: "core_proc", real: true, preview: true },
      ] },
      // QA-2026-11 P2: preview:true marks modules that only show a sample layout
      // (no data source yet); the sidebar tags them "Preview".
      { group: "Platform", icon: "globe", items: [
        { label: "CRM", to: "/core/m/core_crm", key: "core_crm", real: true },
        { label: "Compliance", to: "/core/m/core_comp", key: "core_comp", real: true },
        { label: "Documents", to: "/core/m/core_docs", key: "core_docs", real: true },
        { label: "Workflow Engine", to: "/core/m/core_flow", key: "core_flow", real: true, preview: true },
        { label: "Notification Center", to: "/core/notifications", key: "core_notif", real: true },
        { label: "Analytics & BI", to: "/core/m/core_bi", key: "core_bi", real: true, preview: true },
        { label: "Reports Engine", to: "/core/m/core_reports", key: "core_reports", real: true },
        { label: "AI & Automation", to: "/core/m/core_ai", key: "core_ai", real: true, preview: true },
        { label: "API Center", to: "/core/m/core_api", key: "core_api", real: true },
        { label: "Audit Logs", to: "/core/m/core_audit", key: "core_audit", real: true },
      ] },
      // Subscription & Billing deliberately has NO nav tab - the Growth-plan
      // card's "Manage ›" is the single way in, so the plan isn't listed twice.
      { label: "Roles & Access", to: "/core/roles", key: "core.roles", real: true, icon: "shield" },
      { label: "White-label & SaaS", to: "/core/white-label", key: "core.roles", real: true, icon: "settings" },
      { label: "Company details", to: "/core/company", key: "core.roles", real: true, icon: "building" },
      { label: "Sign-in security", to: "/core/security", key: "core.roles", real: true, icon: "shield" },
    ],
  },
  apps: {
    label: "Apps",
    sub: "Partner & Rider",
    icon: "monitor",
    nav: [
      { group: "Overview", icon: "dash", items: [
        { label: "App Console", to: "/apps", key: "apps.overview", real: true },
      ] },
      { group: "Partner App", icon: "car", items: [
        { label: "Registrations & Approval", to: "/vendor-registrations?ws=apps", key: "apps.partner_reg", real: true },
        { label: "Drivers", to: "/core/drivers?ws=apps", key: "apps.drivers", real: true },
        { label: "Vehicles", to: "/core/vehicles?ws=apps", key: "apps.vehicles", real: true },
      ] },
      { group: "Rider App", icon: "users", items: [
        { label: "Riders", to: "/riders?ws=apps", key: "apps.riders", real: true },
        { label: "Rider Bookings", to: "/bookings?ws=apps", key: "apps.bookings", real: true },
      ] },
    ],
  },
};

// normalize one nav entry (string shorthand → stub object)
function normalizeItem(wsKey, n) {
  if (typeof n === "string") {
    const slug = n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    return { label: n, to: `/w/${wsKey}/${slug}`, real: false };
  }
  return { real: false, ...n };
}

/**
 * Grouped nav for the sidebar: [{ label|null, icon, items:[navItem] }].
 *
 * `modules` is the caller's effective module list from GET /me (tenant
 * entitlement ∩ role grants). Items outside it are dropped, and a group that
 * ends up empty disappears with them. Pass null to show everything - only used
 * before /me has resolved.
 */
export function navSections(wsKey, modules = null) {
  const ws = WORKSPACES[wsKey];
  if (!ws) return [];
  const allowed = modules ? new Set(modules) : null;
  const siteStaff = websiteTenantUser();
  const keep = (i) => (!i.websiteOnly || siteStaff) && (!allowed || !i.key || allowed.has(i.key));
  const sections = [];
  let loose = { label: null, items: [] };
  for (const n of ws.nav) {
    if (n && n.group) {
      if (loose.items.length) { sections.push(loose); loose = { label: null, items: [] }; }
      const items = n.items.map((i) => normalizeItem(wsKey, i)).filter(keep);
      if (items.length) sections.push({ label: n.group, icon: n.icon, items });
    } else {
      const item = normalizeItem(wsKey, n);
      if (keep(item)) loose.items.push(item);
    }
  }
  if (loose.items.length) sections.push(loose);
  return sections;
}

/**
 * The module key a given path needs, or null if the path is ungated.
 *
 * LONGEST match wins. A naive first-match returns `core.overview` for
 * `/core/vehicles`, because the workspace root `/core` is also a prefix - which
 * silently unlocks every Enterprise Core screen for anyone who can see the
 * overview. Detail routes (`/gov/contracts/7`) still fall back to their list
 * route's module.
 */
export function moduleForPath(pathname) {
  let best = null;
  let bestLen = -1;
  for (const ws of Object.values(WORKSPACES)) {
    for (const n of ws.nav) {
      const items = n && n.group ? n.items : [n];
      for (const i of items) {
        if (!i || !i.to || !i.key) continue;
        const exact = i.to === pathname;
        const prefix = i.to !== "/" && pathname.startsWith(i.to + "/");
        if (!exact && !prefix) continue;
        const len = exact ? Infinity : i.to.length;
        if (len > bestLen) { bestLen = len; best = i.key; }
      }
    }
  }
  return best;
}

// normalize a nav entry (string shorthand → object with a stub path)
export function navItems(wsKey) {
  const ws = WORKSPACES[wsKey];
  if (!ws) return [];
  return ws.nav.flatMap((n) => (n && n.group ? n.items : [n])).map((n) => normalizeItem(wsKey, n));
}

// module descriptions for stub pages (from screen inventory), keyed by slug
export const MODULE_NOTES = {
  "bookings-pipeline": "Trip board: Assign pending → Assigned → On trip → Awaiting slip → Completed. Client filter, card ribbons, web-slip status.",
  "clients-contracts": "Client registry with contracts, GSTIN/PAN, credit terms, rate-card status, work orders and billing cycles.",
  "rate-cards": "Per-client, per-state contracted rate cards: class × slab matrices for Airport / Rental / Outstation.",
  "leads-pipeline": "Sales funnel (Mod 13): 7-stage Kanban, follow-ups, CSV import/export, convert-to-client.",
  "quotations": "Quotation register + 4-step wizard (Mod 12): who → what → adjust lines → terms, PDF share, lifecycle.",
  "state-rate-master": "Your own list rates by state, versioned (Mod 11): active/scheduled/archived, compare overlay.",
  "vendor-reconciliation": "Receipt → payout ledger: corporate receipt vs sub-vendor leg, Matched/Unmatched/Disputed.",
  "commission-rules": "Priority-ordered commission rule book: per_km / per_day / fixed / pct basis, condition matching, active toggle.",
  "tender-pipeline": "GeM tender-to-payment: identified → bid prepared → submitted → awarded/lost.",
  "reservations": "Self-drive rental reservations: requested → confirmed → allocated → handed over → on rent → returned.",
  "roster-shifts": "Employee transport roster & shift planning feeding route planning and cab allocation.",
};
