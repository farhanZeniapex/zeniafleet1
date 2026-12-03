"use strict";
/**
 * MODULE REGISTRY - the single list of things a tenant can buy and a role can be
 * granted. One entry per nav destination in the console.
 *
 * Two consumers:
 *   · `requireModule` middleware, which resolves an incoming request path to a
 *     module key and refuses it when the caller is not entitled;
 *   · the shell, which hides nav items the caller cannot open.
 *
 * The keys are stable strings. Changing one orphans every entitlement and grant
 * row that references it, so add rather than rename.
 */

// workspace key → the module that gates the whole workspace
const WORKSPACES = {
  fleet_ops: "Fleet Ops",
  corporate: "Corporate",
  corporate_live: "Employee Transport",
  gov_contracts: "Government Contracts",
  vehicle_rental: "Vehicle Rental",
  enterprise_core: "Enterprise Core",
  finance: "Finance",
  apps: "Apps",
};

const M = (key, workspace, label, group) => ({ key, workspace, label, group });

const MODULES = [
  // ---- Zenia Finance (F1) ----
  M("fin.overview", "finance", "Overview"),
  M("fin.invoices", "finance", "Invoices"),
  M("fin.receivables", "finance", "Receivables"),
  M("fin.expenses", "finance", "Expenses"),
  M("fin.wallet", "finance", "Driver Wallet"),
  M("fin.banking", "finance", "Banking"),
  M("fin.gst", "finance", "GST Returns"),
  M("fin.coa", "finance", "Chart of Accounts"),
  M("fin.journal", "finance", "Journal"),
  M("fin.ledger", "finance", "Ledger"),
  M("fin.statements", "finance", "Statements"),

  // ---- Fleet Ops ----
  M("fleet.dashboard", "fleet_ops", "Dashboard"),
  M("fleet.enquiries", "fleet_ops", "Enquiries"),
  M("fleet.bookings", "fleet_ops", "Booking Management"),
  M("fleet.fleet", "fleet_ops", "Drivers & Vehicles"),
  M("fleet.rates", "fleet_ops", "Rate Cards"),
  M("fleet.simulator", "fleet_ops", "Fare Simulator"),
  M("fleet.settlements", "fleet_ops", "Invoices & Settlements"),
  M("fleet.commission", "fleet_ops", "Commission Rules"),
  M("fleet.promos", "fleet_ops", "Promo Codes"),
  M("fleet.business", "fleet_ops", "Business Inquiries"),
  M("fleet.vendor_reg", "fleet_ops", "Vendor Registrations"),

  // ---- Apps (Partner & Rider app management) ----
  M("apps.overview", "apps", "App Console"),
  M("apps.partner_reg", "apps", "Partner Registrations"),
  M("apps.drivers", "apps", "Drivers"),
  M("apps.vehicles", "apps", "Vehicles"),
  M("apps.riders", "apps", "Riders"),
  M("apps.bookings", "apps", "Rider Bookings"),

  // ---- Corporate ----
  M("corp.dashboard", "corporate", "Dashboard"),
  M("corp.pipeline", "corporate", "Bookings Pipeline"),
  M("corp.clients", "corporate", "Clients & Contracts"),
  M("corp.guests", "corporate", "Guests 360"),
  M("corp.invoicing", "corporate", "Invoicing"),
  M("corp.leads", "corporate", "Leads Pipeline"),
  M("corp.quotations", "corporate", "Quotations"),
  M("corp.state_rates", "corporate", "State Rate Master"),
  M("corp.calls_visits", "corporate", "Calls & Visits"),
  M("corp.vendor_recon", "corporate", "Vendor Reconciliation"),
  M("corp.profit", "corporate", "Profit Analytics"),
  M("corp.rate_cards", "corporate", "Rate Cards"),

  // ---- Government Contracts ----
  M("gov.dashboard", "gov_contracts", "Dashboard", "Operations"),
  M("gov.tenders", "gov_contracts", "Tender Pipeline", "Operations"),
  M("gov.contracts", "gov_contracts", "Contract Management", "Operations"),
  M("gov.departments", "gov_contracts", "Clients & Departments", "Operations"),
  M("gov.vendors", "gov_contracts", "Vendor Management", "Fleet & Vendors"),
  M("gov.drivers", "gov_contracts", "Driver Management", "Fleet & Vendors"),
  M("gov.vehicles", "gov_contracts", "Vehicle Management", "Fleet & Vendors"),
  M("gov.logbook", "gov_contracts", "Digital Logbook", "Fleet & Vendors"),
  M("gov.billing", "gov_contracts", "Billing & Invoicing", "Finance"),
  M("gov.recon", "gov_contracts", "Payments & Recon", "Finance"),
  M("gov.bg", "gov_contracts", "Bank Guarantee / FD", "Finance"),

  // ---- Employee Transport (ETMS) - screens not built yet, but the workspace is
  //      sellable and must still appear in the switcher and the grant matrix ----
  M("etms.tower", "corporate_live", "Transport Control Tower"),
  M("etms.employees", "corporate_live", "Employee Master"),
  M("etms.roster", "corporate_live", "Roster & Shifts"),
  M("etms.routes", "corporate_live", "Route Planning"),
  M("etms.allocation", "corporate_live", "Cab Allocation"),
  M("etms.dispatcher", "corporate_live", "Dispatcher Tower"),
  M("etms.billing", "corporate_live", "Transport Billing"),
  M("etms.sos", "corporate_live", "SOS & OTP Boarding"),
  M("etms.driver_app", "corporate_live", "Driver Mobile Cockpit"),
  M("etms.passenger_app", "corporate_live", "Passenger Commute Tracking"),
  M("etms.escort_desk", "corporate_live", "Escort Guard Desk"),
  M("etms.vendor_settlement", "corporate_live", "Vendor Settlements & Recon"),
  M("etms.scorecard", "corporate_live", "Executive SLA Scorecard"),

  // ---- Vehicle Rental - likewise ----
  M("rental.reservations", "vehicle_rental", "Reservations"),
  M("rental.availability", "vehicle_rental", "Availability Calendar"),
  M("rental.agreements", "vehicle_rental", "Rental Agreements"),
  M("rental.handover", "vehicle_rental", "Handover / Inspection"),
  M("rental.returns", "vehicle_rental", "Returns & Charges"),
  M("rental.claims", "vehicle_rental", "Claims & Recovery"),
  M("rental.leasing", "vehicle_rental", "Corporate Leasing"),

  // ---- Enterprise Core ----
  M("core.overview", "enterprise_core", "Overview"),
  M("core.live_tracking", "enterprise_core", "Live Tracking"),
  M("core.vehicles", "enterprise_core", "Vehicle Master", "Masters"),
  M("core.drivers", "enterprise_core", "Driver Master", "Masters"),
  M("core.fleets", "enterprise_core", "Fleet Master", "Masters"),
  M("core.vendors", "enterprise_core", "Vendor Master", "Masters"),
  M("core.customers", "enterprise_core", "Customer Master", "Masters"),
  M("core.pricing", "enterprise_core", "Pricing & Fares", "Pricing & Fares"),
  M("core_acc", "enterprise_core", "Accounting & GL", "Finance"),
  M("core_billing", "enterprise_core", "Billing & Invoices", "Finance"),
  M("core_pay", "enterprise_core", "Payments", "Finance"),
  M("core_exp", "enterprise_core", "Expense Management", "Finance"),
  M("fuel", "enterprise_core", "Fuel Management", "Operations"),
  M("core_maint", "enterprise_core", "Maintenance", "Operations"),
  M("core_inv", "enterprise_core", "Inventory", "Operations"),
  M("core_proc", "enterprise_core", "Procurement", "Operations"),
  M("core_crm", "enterprise_core", "CRM", "Platform"),
  M("core_comp", "enterprise_core", "Compliance", "Platform"),
  M("core_docs", "enterprise_core", "Documents", "Platform"), // QA-2026-11: no OCR exists
  M("core_flow", "enterprise_core", "Workflow Engine", "Platform"),
  M("core_notif", "enterprise_core", "Notification Center", "Platform"),
  M("core_bi", "enterprise_core", "Analytics & BI", "Platform"),
  M("core_reports", "enterprise_core", "Reports Engine", "Platform"),
  M("core_ai", "enterprise_core", "AI & Automation", "Platform"),
  M("core_api", "enterprise_core", "API Center", "Platform"),
  M("core_audit", "enterprise_core", "Audit Logs", "Platform"),
  M("core.subscription", "enterprise_core", "Subscription & Billing"),
  M("core.roles", "enterprise_core", "Roles & Access"),
];

const MODULE_KEYS = MODULES.map((m) => m.key);
const BY_KEY = Object.fromEntries(MODULES.map((m) => [m.key, m]));

/**
 * Resolve a request (path already stripped of the /admin/v1 mount, plus its HTTP
 * method) to the permission rule that guards it. Ordered most-specific first.
 * Returns a module key, a special rule ("@open", "@admin", "@any:a,b"), or null.
 * null means unmapped, and the guard REFUSES unmapped routes (fail closed), so
 * every new admin route needs an entry here. test-route-guard.js checks that.
 */
// Modules whose holders manage the records documents hang off.
const DOC_MANAGERS = [
  "core_comp", "core.vehicles", "core.drivers", "core.vendors", "core.customers",
  "gov.vendors", "gov.drivers", "gov.vehicles", "gov.contracts",
  "corp.clients", "corp.vendor_recon", "rental.availability", "rental.handover",
  "fleet.fleet", "etms.employees", // QA-2026-11: Fleet Ops driver/vehicle desk and ETMS employee master upload too
].join(",");

const ROUTE_MAP = [
  // ---- SEC-2: every admin route resolves to a rule; anything unmapped is refused.
  // Special rules: "@open" any signed-in console user (shared lookups),
  // "@admin" a DB-checked admin role, "@any:a,b" any one of those modules
  // (routes shared by screens in several workspaces).
  [/^\/(me|auth\/profile|vehicle_types|geo|places)\b/, () => "@open"],
  [/^\/etms\/geo\/distance\b/, () => "@open"],
  [/^\/platform\b/, () => "@open"], // platform.js enforces platform_admin on every route
  [/^\/core\/vehicle-classes\b/, (m, verb) => (verb === "GET" ? "@open" : "core.vehicles")],
  [/^\/communications\b/, () => "@any:fleet.bookings,corp.pipeline,core_notif"],
  [/^\/fleet\/onboarding\b/, () => "fleet.dashboard"],
  [/^\/(refunds|cancellation_policies|riders)\b/, () => "fleet.bookings"],
  [/^\/apps\b/, () => "apps.overview"],
  [/^\/manual_quote\b/, () => "fleet.enquiries"],
  [/^\/fare_simulator\b/, () => "fleet.simulator"],
  [/^\/vehicle-vendors\b/, () => "@any:fleet.fleet,core.vendors"],
  [/^\/corporate\/portal-messages\b/, () => "@any:corp.clients,corp.dashboard"],
  [/^\/corporate\/margin\b/, () => "corp.profit"],
  [/^\/corporate\/onboarding\b/, () => "corp.dashboard"],
  [/^\/corporate\/settings\/tax-rules\b/, () => "corp.invoicing"],
  [/^\/corporate\/reimbursements\b/, (m, verb) => (verb === "GET" ? "@any:corp.vendor_recon,fleet.dashboard,corp.dashboard,gov.dashboard" : "corp.vendor_recon")],
  [/^\/corporate\/(vendor-bills|tds-payable)\b/, () => "corp.vendor_recon"],
  [/^\/corporate\/(receivables|receipts)\b/, () => "@any:corp.invoicing,fin.receivables"],
  [/^\/corporate\/(rate-options|quote)\b/, () => "@any:corp.pipeline,corp.quotations"],
  [/^\/etms\/stops\b/, () => "etms.dispatcher"],
  [/^\/settings\/branding\b/, (m, verb) => (verb === "GET" ? "@open" : "@admin")],
  [/^\/settings\/onboarding\b/, (m, verb) => (verb === "GET" ? "@open" : "@admin")], // Getting started
  [/^\/settings\/company\b/, (m, verb) => (verb === "GET" ? "@open" : "@admin")], // Company details (legal name, GSTIN, bank)
  [/^\/settings\b/, (m, verb) => (verb === "GET" ? "core.roles" : "@admin")],
  [/^\/rental\/(onboarding|analytics|reports)\b/, () => "rental.reservations"],
  [/^\/rental\/owner-settlements\b/, () => "@any:rental.leasing,rental.returns"],
  [/^\/finance\/(sb|money)\b/, () => "fin.banking"],
  [/^\/gov\/onboarding\b/, () => "gov.dashboard"],
  // Documents are tenant-scoped inside docs.js; reading and uploading is shared
  // plumbing for every workspace, but verifying, rejecting and deleting needs
  // someone who manages the record the document belongs to.
  [/^\/docs\/[^/]+\/(verify|reject)\b/, () => "@any:" + DOC_MANAGERS],
  // QA-2026-11 P1-12: reading stays shared; uploading, replacing and editing a
  // document (which can move a master's expiry date) needs a record manager.
  [/^\/docs\/[^/]+$/, (m, verb) => (verb === "GET" ? "@open" : "@any:" + DOC_MANAGERS)],
  [/^\/docs\b/, (m, verb) => (verb === "GET" ? "@open" : "@any:" + DOC_MANAGERS)],
  [/^\/rental\/config\/seed-roles\b/, () => "@admin"], // creates roles + grants
  [/^\/zoho\/sync\b/, () => "@admin"],
  [/^\/zoho\b/, () => "@any:corp.invoicing,gov.billing,fin.banking,fin.invoices"],

  // Enterprise Core - the generic module pages carry their key in the URL
  [/^\/core\/modules\/([a-z_]+)/, (m) => m[1]],
  [/^\/core\/(vehicles|drivers|fleets|vendors|customers)\b/, (m) => `core.${m[1]}`],
  [/^\/core\/pricing/, () => "core.pricing"],
  [/^\/core\/assign/, () => "core.vehicles"],
  [/^\/core\/subscription/, () => "core.subscription"],
  [/^\/core\/(roles|users)\b/, () => "core.roles"],
  [/^\/core\/overview/, () => "core.overview"],

  // Notification Center owns the messaging system for every workspace.
  [/^\/notify\b/, () => "core_notif"],

  // One invoice workspace (routes/invoices.js) for corporate, government and manual invoices
  [/^\/invoices\b/, () => "@any:fin.invoices,corp.invoicing,gov.billing,gov.recon,gov.contracts"],
  // Allotment board (routes/dispatch.js): either booking queue opens it
  [/^\/dispatch\b/, () => "@any:fleet.bookings,corp.pipeline"],

  // Government
  [/^\/gov\/(overview)/, () => "gov.dashboard"],
  // type-ahead over the masters, used by every government form's pickers
  [/^\/gov\/lookup\b/, () => "@any:gov.contracts,gov.vendors,gov.drivers,gov.vehicles,gov.recon,gov.billing"],
  // a contract's own Reports section and its vendor statement links live on the
  // contract page, so they follow Contract Management (company-wide /gov/reports stay under recon)
  [/^\/gov\/contracts\/[^/]+\/(reports|shares)\b/, () => "gov.contracts"],
  [/^\/gov\/(tenders|contracts|departments|vendors|drivers|vehicles|logbook|bills|recon|bg|invoices|payouts|cycles|terms|reports)\b/, (m) => {
    const seg = m[1] === "bills" ? "billing"
      : (m[1] === "invoices" || m[1] === "payouts" || m[1] === "cycles" || m[1] === "reports") ? "recon"  // money spine + reports under Payments & Recon
      : m[1] === "terms" ? "contracts"  // the contract file (terms/EMD/penalties) is contract management
      : m[1];
    return `gov.${seg}`;
  }],

  // Finance
  [/^\/finance\/(accounts)\b/, () => "fin.coa"],
  [/^\/finance\/(journal|opening-balances)\b/, () => "fin.journal"],
  [/^\/finance\/(ledger)\b/, () => "fin.ledger"],
  [/^\/finance\/(trial-balance|pnl|balance-sheet|daybook)\b/, () => "fin.statements"],
  [/^\/finance\/(rebuild)\b/, () => "fin.overview"],
  [/^\/finance\/(expenses)\b/, () => "fin.expenses"],
  [/^\/finance\/(driver-wallet)\b/, () => "fin.wallet"],
  [/^\/finance\/(bank)\b/, () => "fin.banking"],
  [/^\/finance\/(gst)\b/, () => "fin.gst"],

  // Employee Transport (ETMS - corporate_live). Mounted under /admin/v1/etms.
  [/^\/etms\/(tower|live|map)\b/, () => "etms.tower"],
  [/^\/etms\/(employees|sites)\b/, () => "etms.employees"],
  [/^\/etms\/(roster|rosters|shifts|calendar|leaves)\b/, () => "etms.roster"],
  [/^\/etms\/(routes|geofences)\b/, () => "etms.routes"],
  [/^\/etms\/(allocation|compliance|trips|vendor-availability|fleet|fleet-availability)\b/, () => "etms.allocation"],
  [/^\/etms\/(dispatcher|driver|commute|gps|attendance)\b/, () => "@any:etms.dispatcher,etms.driver_app,etms.passenger_app"],
  [/^\/etms\/(billing|invoices)\b/, () => "etms.billing"],
  [/^\/etms\/(vendor-recon|settlements|vendor\/settlements)\b/, () => "@any:etms.vendor_settlement,etms.billing"],
  [/^\/etms\/(analytics|scorecard|metrics)\b/, () => "@any:etms.scorecard,etms.tower"],
  [/^\/etms\/(sos|boarding|escorts|consents|incidents)\b/, () => "@any:etms.sos,etms.escort_desk"],

  // Self-Drive Rental (vehicle_rental). Mounted under /admin/v1/rental.
  // QA-2026-11 P2: money and custody steps on a booking gate on their own modules
  // (these were swallowed by the generic bookings rule below).
  [/^\/rental\/bookings\/[^/]+\/(handover|deposit)\b/, () => "rental.handover"],
  [/^\/rental\/bookings\/[^/]+\/(return|settle|extend|extension)\b/, () => "rental.returns"],
  [/^\/rental\/bookings\/[^/]+\/agreement\b/, () => "rental.agreements"],
  [/^\/rental\/(availability|calendar|bookings|inquiries|quotes)\b/, () => "rental.reservations"],
  // R6: ops board, inquiry desk, partner network, customer 360, loyalty, team
  [/^\/rental\/(ops-board|inquiry-queue|duty-push|settlements|customer-search|customer-360|identity)\b/, () => "rental.reservations"],
  [/^\/rental\/(loyalty)\b/, () => "rental.claims"],
  [/^\/rental\/(team)\b/, () => "rental.availability"],
  [/^\/rental\/(vehicles|rate-plans|pricing|addons)\b/, () => "rental.availability"],
  [/^\/rental\/(fleet-available)\b/, () => "rental.availability"],
  [/^\/rental\/(locations)\b/, () => "rental.availability"],
  [/^\/rental\/(allocation)\b/, () => "rental.reservations"],
  [/^\/rental\/(user-locations)\b/, () => "rental.reservations"],
  [/^\/rental\/(gps|geofences|alerts)\b/, () => "rental.reservations"],
  [/^\/rental\/(vehicle-onboarding|compliance)\b/, () => "rental.availability"],
  [/^\/rental\/(verifications|incidents|damage-map)\b/, () => "rental.claims"],
  [/^\/rental\/(finance)\b/, () => "rental.returns"],
  [/^\/rental\/(config)\b/, () => "rental.availability"],





  [/^\/rental\/trip-photos\b/, () => "@any:rental.handover,rental.returns,rental.reservations"], // handover + return evidence
  [/^\/rental\/(agreements)\b/, () => "rental.agreements"],
  [/^\/rental\/(handover|inspections)\b/, () => "rental.handover"],
  [/^\/rental\/(returns|fuel|km|damage|settlement|deposits|invoices|payments)\b/, () => "rental.returns"],
  [/^\/rental\/(claims|challans)\b/, () => "rental.claims"],
  [/^\/rental\/(customers|owners|vendors|maintenance)\b/, () => "rental.reservations"],

  // Corporate
  [/^\/corporate\/(dashboard)/, () => "corp.dashboard"],
  [/^\/corporate\/(trips)\b/, () => "corp.pipeline"],
  [/^\/corporate\/(clients)\b/, () => "corp.clients"],
  [/^\/corporate\/(guests)\b/, () => "corp.guests"],
  [/^\/corporate\/(invoices)\b/, () => "corp.invoicing"],
  [/^\/corporate\/(leads)\b/, () => "corp.leads"],
  [/^\/corporate\/(quotations)\b/, () => "corp.quotations"],
  [/^\/corporate\/(state-rates)\b/, () => "corp.state_rates"],
  [/^\/corporate\/(calls-visits)\b/, () => "corp.calls_visits"],
  [/^\/corporate\/(vendor-recon)\b/, () => "corp.vendor_recon"],
  [/^\/corporate\/(profit-analytics)\b/, () => "corp.profit"],
  [/^\/corporate\/(rate-cards)\b/, () => "corp.rate_cards"],

  // Fleet Ops (mounted at the root of /admin/v1)
  [/^\/dashboard/, () => "fleet.dashboard"],
  [/^\/visitors/, () => "fleet.enquiries"],
  [/^\/bookings|^\/all_trips/, () => "fleet.bookings"],
  [/^\/drivers|^\/vehicles\b/, () => "fleet.fleet"],
  [/^\/rates/, () => "fleet.rates"],
  [/^\/settlements/, () => "fleet.settlements"],
  [/^\/promos/, () => "fleet.promos"],
  [/^\/business-inquiries/, () => "fleet.business"],
  // the same inbox is reached from Fleet Ops and from the Apps workspace
  [/^\/vendor-registrations/, () => "@any:fleet.vendor_reg,apps.partner_reg"],
];

function moduleForPath(path, method) {
  const p = (path || "").split("?")[0];
  const verb = String(method || "GET").toUpperCase();
  for (const [re, pick] of ROUTE_MAP) {
    const m = re.exec(p);
    if (m) return pick(m, verb);
  }
  return null;
}

/** Every module belonging to a workspace - used when a workspace is switched on. */
function modulesForWorkspaces(workspaceKeys) {
  const set = new Set(workspaceKeys || []);
  return MODULES.filter((m) => set.has(m.workspace)).map((m) => m.key);
}

module.exports = { WORKSPACES, MODULES, MODULE_KEYS, BY_KEY, moduleForPath, modulesForWorkspaces, DOC_MANAGERS };
