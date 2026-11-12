"use strict";
/**
 * THE EVENT CATALOGUE - every announceable thing on the platform.
 *
 * This is data, not code, and it is the contract in both directions:
 *   · a producer may only emit a key that exists here;
 *   · a template may only reference a variable this file publishes.
 *
 * `module_key` joins the 74-module registry in modules.js, which means the
 * Notification Center can group events the way the console groups screens, and
 * an entitlement check can tell a tenant why an event will never fire for them.
 *
 * `live: true` means the emitting module exists and runs TODAY. The ones marked
 * false are catalogued deliberately - Employee Transport and Vehicle Rental are
 * built in Phase D, and having their events already listed is what stops the
 * template library from being retrofitted later.
 */

// ch shorthand keeps the table readable; a wall of ["whatsapp","email"] does not.
const W = "whatsapp", E = "email", S = "sms", P = "inapp";

const EVENTS = [];
/**
 * @param key            stable event id - never rename, only add
 * @param module_key     joins modules.js
 * @param label          what an operator sees in the rules matrix
 * @param o.trigger      action | schedule | threshold
 * @param o.roles        recipient ROLES (never contacts) - resolved from the masters
 * @param o.ch           default channels
 * @param o.vars         the variables a template may use. THE contract.
 * @param o.pri          1 = revenue/safety/compliance, ships first
 * @param o.live         does the emitting module exist today
 */
function ev(key, module_key, workspace, label, o) {
  EVENTS.push({
    key, module_key, workspace, label,
    description: o.desc || null,
    trigger_kind: o.trigger || "action",
    recipient_roles: o.roles,
    default_channels: o.ch,
    variables: o.vars,
    category: o.category || "utility",
    priority: o.pri || 2,
    severity: o.severity || "info",
    bypass_quiet_hours: !!o.bypass,
    producer_live: !!o.live,
  });
}

// Variables every event carries - injected by emit(), so no template has to be
// told about them and no producer has to remember to pass them.
const BASE_VARS = ["tenant_name", "support_phone", "support_email", "now_date", "now_time"];

/* ──────────────────────────────────────────────────────────────── FLEET OPS */
ev("fleet.enquiry_created", "fleet.enquiries", "fleet_ops", "Enquiry created", {
  desc: "A visitor priced a trip on the website.", roles: ["customer", "ops"], ch: [W, E], pri: 1, live: true,
  vars: ["customer_name", "customer_phone", "customer_email", "from_city", "to_city", "trip_type", "travel_date", "vehicle_type", "quoted_fare", "times_used", "customer_status", "enquiry_id"],
});
ev("fleet.quote_sent", "fleet.enquiries", "fleet_ops", "Quote / payment link sent", {
  desc: "A payment link was generated for an enquiry.", roles: ["customer"], ch: [W, E, S], pri: 1, bypass: true, live: true,
  vars: ["customer_name", "from_city", "to_city", "travel_date", "vehicle_type", "quoted_fare", "advance_amount", "payment_link", "valid_till"],
});
ev("fleet.enquiry_followup_due", "fleet.enquiries", "fleet_ops", "Enquiry follow-up due", {
  trigger: "schedule", desc: "Still uncontacted 30 minutes after it landed.", roles: ["ops"], ch: [W, P], pri: 2, live: true,
  vars: ["customer_name", "customer_phone", "from_city", "to_city", "quoted_fare", "minutes_waiting", "enquiry_id"],
});
ev("fleet.booking_confirmed", "fleet.bookings", "fleet_ops", "Booking confirmed", {
  desc: "Payment captured - the trip is real.", roles: ["customer", "ops"], ch: [W, E], pri: 1, bypass: true, live: true,
  vars: ["customer_name", "booking_id", "order_id", "from_city", "to_city", "trip_type", "travel_date", "pickup_time", "pickup_address", "vehicle_type", "grand_total", "amount_paid", "balance_due"],
});
ev("fleet.driver_assigned", "fleet.bookings", "fleet_ops", "Driver assigned", {
  desc: "A driver and cab were attached to a booking.", roles: ["customer", "driver"], ch: [W, E], pri: 1, bypass: true, live: true,
  vars: ["customer_name", "booking_id", "driver_name", "driver_phone", "vehicle_number", "vehicle_model", "pickup_time", "pickup_address", "drop_address", "travel_date", "customer_mobile", "trip_type", "grand_total", "driver_action", "payment_status"],
});
ev("fleet.pickup_reminder", "fleet.bookings", "fleet_ops", "Pickup reminder (T-2h)", {
  trigger: "schedule", roles: ["customer", "driver"], ch: [W, S], pri: 1, bypass: true, live: true,
  vars: ["customer_name", "booking_id", "driver_name", "driver_phone", "vehicle_number", "pickup_time", "pickup_address", "hours_to_pickup"],
});
ev("fleet.trip_started", "fleet.bookings", "fleet_ops", "Trip started", {
  roles: ["customer"], ch: [W], pri: 2, bypass: true, live: true,
  vars: ["customer_name", "booking_id", "driver_name", "driver_phone", "vehicle_number", "started_at"],
});
ev("fleet.trip_completed", "fleet.bookings", "fleet_ops", "Trip completed", {
  roles: ["customer"], ch: [W, E], pri: 2, bypass: true, live: true,
  vars: ["customer_name", "booking_id", "distance_km", "grand_total", "balance_due", "feedback_link"],
});
ev("fleet.booking_cancelled", "fleet.bookings", "fleet_ops", "Booking cancelled", {
  desc: "Includes the refund decision and the policy that produced it.", roles: ["customer", "driver", "ops"], ch: [W, E], pri: 1, bypass: true, live: true, severity: "warn",
  vars: ["customer_name", "booking_id", "from_city", "to_city", "travel_date", "cancel_reason", "policy_label", "refund_amount", "refund_pct", "received_amount", "refund_eta"],
});
ev("fleet.refund_processed", "fleet.bookings", "fleet_ops", "Refund processed", {
  desc: "Money actually moved - carries the UTR.", roles: ["customer"], ch: [W, E], pri: 1, bypass: true, live: true,
  vars: ["customer_name", "booking_id", "refund_amount", "utr", "refunded_on", "payment_method"],
});
ev("fleet.document_expiring", "fleet.fleet", "fleet_ops", "Driver / vehicle document expiring", {
  trigger: "schedule", desc: "T-30 / 15 / 7 / 1 day on any master expiry date.", roles: ["driver", "vendor", "compliance"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["holder_name", "document_type", "document_number", "expires_on", "days_left", "vehicle_number"],
});
ev("fleet.driver_blocked", "fleet.fleet", "fleet_ops", "Driver blocked", {
  roles: ["driver", "ops"], ch: [W], pri: 1, bypass: true, live: true, severity: "warn",
  vars: ["driver_name", "driver_phone", "reason", "blocked_on"],
});
ev("fleet.rate_card_changed", "fleet.rates", "fleet_ops", "Rate card changed", {
  roles: ["ops", "accounts"], ch: [E], pri: 3, live: true,
  vars: ["card_name", "changed_by", "changed_on", "summary"],
});
ev("fleet.invoice_generated", "fleet.settlements", "fleet_ops", "Invoice raised", {
  roles: ["customer"], ch: [E, W], pri: 1, live: true,
  vars: ["customer_name", "invoice_number", "invoice_date", "due_date", "invoice_total", "balance_due", "invoice_link"],
});
ev("fleet.payment_received", "fleet.settlements", "fleet_ops", "Payment received", {
  roles: ["customer"], ch: [W, E], pri: 1, bypass: true, live: true,
  vars: ["customer_name", "booking_id", "amount", "payment_mode", "reference", "balance_due", "received_on"],
});
ev("fleet.payment_overdue", "fleet.settlements", "fleet_ops", "Payment overdue", {
  trigger: "schedule", roles: ["customer", "accounts"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["customer_name", "invoice_number", "invoice_total", "balance_due", "due_date", "days_overdue"],
});
ev("fleet.driver_payout_made", "fleet.settlements", "fleet_ops", "Driver payout made", {
  roles: ["driver"], ch: [W], pri: 2, live: true,
  vars: ["driver_name", "amount", "utr", "paid_on", "trip_ref"],
});
ev("fleet.commission_posted", "fleet.commission", "fleet_ops", "Commission posted", {
  roles: ["vendor", "driver"], ch: [W], pri: 3, live: false,
  vars: ["party_name", "amount", "period", "trip_count"],
});

/* ──────────────────────────────────────────────────────────────── CORPORATE */
ev("corp.trip_requested", "corp.pipeline", "corporate", "Corporate trip requested", {
  roles: ["travel_desk", "ops"], ch: [W, E], pri: 2, live: true,
  vars: ["client_name", "trip_code", "guest_name", "pickup_address", "drop_address", "trip_date", "trip_time", "service_type"],
});
ev("corp.trip_assigned", "corp.pipeline", "corporate", "Corporate trip assigned", {
  desc: "Driver dispatched. Replaces the hardcoded dispatch automation.", roles: ["driver", "guest", "travel_desk"], ch: [W, E], pri: 1, bypass: true, live: true,
  vars: ["client_name", "trip_code", "guest_name", "driver_name", "driver_phone", "vehicle_number", "vehicle_model", "reporting_time", "pickup_address", "drop_address", "trip_date", "slip_url"],
});
ev("corp.duty_slip_issued", "corp.pipeline", "corporate", "Duty slip issued", {
  roles: ["driver"], ch: [W], pri: 1, bypass: true, live: true,
  vars: ["driver_name", "trip_code", "guest_name", "slip_url", "reporting_time", "pickup_address"],
});
ev("corp.trip_closed", "corp.pipeline", "corporate", "Corporate trip closed", {
  desc: "Closed with KM. Replaces the hardcoded trip-closed automation.", roles: ["guest", "travel_desk"], ch: [W, E], pri: 1, bypass: true, live: true,
  vars: ["client_name", "trip_code", "guest_name", "distance_km", "start_km", "end_km", "final_billing", "slip_url"],
});
ev("corp.bill_shared", "corp.pipeline", "corporate", "Trip bill shared with the client", {
  desc: "The duty slip, signatures and fare go to the client as one document.",
  roles: ["travel_desk", "guest", "accounts"], ch: [W, E], pri: 1, live: true,
  vars: ["client_name", "trip_code", "bill_no", "guest_name", "trip_date", "distance_km", "amount", "slip_url"],
});
ev("corp.trip_awaiting_driver", "corp.pipeline", "corporate", "Trip still unassigned (SLA)", {
  trigger: "threshold", roles: ["ops"], ch: [W, P], pri: 2, bypass: true, live: true, severity: "warn",
  vars: ["client_name", "trip_code", "guest_name", "trip_date", "trip_time", "hours_to_pickup"],
});
ev("corp.client_onboarded", "corp.clients", "corporate", "Client onboarded", {
  roles: ["travel_desk", "sales_owner"], ch: [W, E], pri: 1, live: true,
  vars: ["client_name", "contact_name", "billing_cycle", "credit_days", "account_manager", "portal_link"],
});
ev("corp.contract_expiring", "corp.clients", "corporate", "Contract expiring (T-30d)", {
  trigger: "schedule", roles: ["sales_owner", "travel_desk"], ch: [E, W], pri: 1, live: true, severity: "warn",
  vars: ["client_name", "contract_ref", "contract_end", "days_left", "account_manager"],
});
ev("corp.guest_first_trip", "corp.guests", "corporate", "Guest's first trip", {
  roles: ["guest"], ch: [W], pri: 3, live: true, category: "marketing",
  vars: ["guest_name", "client_name", "trip_code", "support_phone"],
});
ev("corp.guest_feedback_request", "corp.guests", "corporate", "Feedback request (T+2h)", {
  trigger: "schedule", roles: ["guest"], ch: [W], pri: 2, live: true,
  vars: ["guest_name", "trip_code", "driver_name", "feedback_link"],
});
ev("corp.invoice_generated", "corp.invoicing", "corporate", "Corporate invoice raised", {
  roles: ["accounts", "travel_desk"], ch: [E, W], pri: 1, live: true,
  vars: ["client_name", "invoice_number", "invoice_date", "due_date", "period", "trip_count", "invoice_total", "invoice_link"],
});
ev("corp.invoice_overdue", "corp.invoicing", "corporate", "Corporate invoice overdue", {
  trigger: "schedule", desc: "T+7 / 15 / 30 days - the worked cascade example.", roles: ["accounts", "travel_desk"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["client_name", "invoice_number", "invoice_total", "balance_due", "due_date", "days_overdue"],
});
ev("corp.payment_received", "corp.invoicing", "corporate", "Corporate payment received", {
  roles: ["accounts"], ch: [W, E], pri: 1, live: true,
  vars: ["client_name", "invoice_number", "amount", "reference", "received_on", "balance_due"],
});
ev("corp.lead_created", "corp.leads", "corporate", "Lead created", {
  roles: ["sales_owner"], ch: [P, W], pri: 2, live: true,
  vars: ["lead_name", "company", "phone", "source", "owner_name", "estimated_value"],
});
ev("corp.lead_stage_changed", "corp.leads", "corporate", "Lead stage changed", {
  roles: ["sales_owner"], ch: [P], pri: 2, live: true,
  vars: ["lead_name", "company", "from_stage", "to_stage", "owner_name"],
});
ev("corp.followup_due", "corp.leads", "corporate", "Lead follow-up due", {
  trigger: "schedule", roles: ["sales_owner"], ch: [W, P], pri: 2, live: true,
  vars: ["lead_name", "company", "phone", "followup_at", "owner_name", "last_note"],
});
ev("corp.quotation_sent", "corp.quotations", "corporate", "Quotation sent", {
  roles: ["customer", "sales_owner"], ch: [E, W], pri: 1, live: true,
  vars: ["client_name", "quotation_no", "quotation_total", "valid_till", "quotation_link", "owner_name"],
});
ev("corp.quotation_accepted", "corp.quotations", "corporate", "Quotation accepted", {
  roles: ["sales_owner", "ops"], ch: [W, P], pri: 2, live: true,
  vars: ["client_name", "quotation_no", "quotation_total", "accepted_on"],
});
ev("corp.quotation_expiring", "corp.quotations", "corporate", "Quotation expiring (T-2d)", {
  trigger: "schedule", roles: ["customer", "sales_owner"], ch: [W], pri: 2, live: true,
  vars: ["client_name", "quotation_no", "quotation_total", "valid_till", "days_left"],
});
ev("corp.visit_scheduled", "corp.calls_visits", "corporate", "Visit scheduled", {
  roles: ["sales_owner", "customer"], ch: [W], pri: 2, live: true,
  vars: ["client_name", "contact_name", "visit_at", "purpose", "owner_name"],
});
ev("corp.visit_reminder", "corp.calls_visits", "corporate", "Visit reminder (T-1h)", {
  trigger: "schedule", roles: ["sales_owner", "customer"], ch: [W], pri: 2, live: true,
  vars: ["client_name", "contact_name", "visit_at", "purpose", "owner_name"],
});
ev("corp.vendor_statement_ready", "corp.vendor_recon", "corporate", "Vendor statement ready", {
  roles: ["vendor"], ch: [W, E], pri: 1, live: true,
  vars: ["vendor_name", "period", "trip_count", "gross_amount", "deductions", "net_payable", "statement_link"],
});
ev("corp.vendor_payment_made", "corp.vendor_recon", "corporate", "Vendor payment made", {
  roles: ["vendor"], ch: [W], pri: 1, live: true,
  vars: ["vendor_name", "amount", "utr", "paid_on", "period"],
});
ev("corp.rate_card_shared", "corp.rate_cards", "corporate", "Rate card shared with client", {
  roles: ["customer"], ch: [E], pri: 3, live: true,
  vars: ["client_name", "card_name", "effective_from", "card_link"],
});
// QA-2026-11: trip lifecycle gaps (cancel, reassign, driver declines). Emitted
// by routes/corporate.js with the same hints/direct shape as corp.trip_assigned.
const CORP_TRIP_VARS = ["client_name", "trip_code", "guest_name", "trip_date", "trip_time", "reporting_time", "pickup_address", "drop_address", "driver_name", "driver_phone", "vehicle_number", "vehicle_model", "slip_url"];
ev("corp.trip_cancelled", "corp.pipeline", "corporate", "Corporate trip cancelled", {
  desc: "The trip was cancelled: the guest, the travel desk and the allotted driver hear it.",
  roles: ["guest", "travel_desk", "driver"], ch: [W, E], pri: 1, bypass: true, live: true, severity: "warn",
  vars: [...CORP_TRIP_VARS, "cancel_reason", "cancelled_by"],
});
ev("corp.trip_reassigned", "corp.pipeline", "corporate", "Corporate trip reassigned", {
  desc: "A different driver or cab now runs the trip. The new driver, the driver taken off it (direct contact, only when the driver changed) and the travel desk hear it.",
  roles: ["driver", "previous_driver", "travel_desk"], ch: [W, E], pri: 1, bypass: true, live: true,
  vars: [...CORP_TRIP_VARS, "previous_driver_name", "previous_vehicle", "reason"],
});
ev("corp.trip_declined", "corp.pipeline", "corporate", "Driver declined a corporate trip", {
  desc: "The allotted driver turned the trip down on the duty slip: dispatch has to assign someone else.",
  roles: ["travel_desk", "ops"], ch: [W, E, P], pri: 1, bypass: true, live: true, severity: "warn",
  vars: [...CORP_TRIP_VARS, "reason"],
});
// QA-2026-11: client portal password reset code (services/corp-client-otp.js).
// An authentication event: never held by the manual gate, ignores quiet
// hours, and the code is masked in the outbox once delivery is attempted.
ev("corp.client_password_reset", "corp.clients", "corporate", "Client portal password reset", {
  desc: "The one-time code a client portal user types to set a new password.",
  roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true, category: "authentication",
  vars: ["user_name", "otp", "valid_minutes"],
});

/* ─────────────────────────────────────────────────── GOVERNMENT CONTRACTS */
ev("gov.tender_deadline_near", "gov.tenders", "gov_contracts", "Tender deadline near", {
  trigger: "schedule", desc: "T-3d / T-1d before the bid closes.", roles: ["sales_owner", "tenant_admin"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["tender_no", "department", "title", "closes_at", "days_left", "emd_amount", "owner_name"],
});
ev("gov.bid_submitted", "gov.tenders", "gov_contracts", "Bid submitted", {
  roles: ["sales_owner", "tenant_admin"], ch: [W, E], pri: 2, live: true,
  vars: ["tender_no", "department", "submitted_on", "bid_value", "owner_name"],
});
ev("gov.bid_result", "gov.tenders", "gov_contracts", "Bid result", {
  roles: ["sales_owner", "tenant_admin"], ch: [W, E], pri: 2, live: true,
  vars: ["tender_no", "department", "result", "bid_value", "l1_value", "announced_on"],
});
ev("gov.contract_awarded", "gov.contracts", "gov_contracts", "Contract awarded", {
  roles: ["ops", "accounts", "vendor"], ch: [W, E], pri: 1, live: true,
  vars: ["contract_no", "department", "title", "contract_value", "start_date", "end_date", "vehicle_count"],
});
ev("gov.contract_expiring", "gov.contracts", "gov_contracts", "Government contract expiring", {
  trigger: "schedule", desc: "T-60 / T-30 days.", roles: ["sales_owner", "tenant_admin"], ch: [E, W], pri: 1, live: true, severity: "warn",
  vars: ["contract_no", "department", "end_date", "days_left", "contract_value"],
});
ev("gov.deployment_due", "gov.contracts", "gov_contracts", "Vehicles due on site", {
  trigger: "schedule", roles: ["vendor", "ops"], ch: [W], pri: 2, live: true,
  vars: ["contract_no", "department", "site", "vehicle_count", "due_on", "vendor_name"],
});
ev("gov.dept_contact_added", "gov.departments", "gov_contracts", "Department contact added", {
  roles: ["dept_officer"], ch: [E], pri: 3, live: true,
  vars: ["contact_name", "department", "designation", "contract_no"],
});
ev("gov.vendor_enrolled", "gov.vendors", "gov_contracts", "Vendor enrolled", {
  roles: ["vendor"], ch: [W, E], pri: 2, live: true,
  vars: ["vendor_name", "contract_no", "department", "enrolled_on", "portal_link"],
});
ev("gov.vendor_doc_expiring", "gov.vendors", "gov_contracts", "Vendor document expiring", {
  trigger: "schedule", desc: "T-30 / T-7 days.", roles: ["vendor", "compliance"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["vendor_name", "document_type", "document_number", "expires_on", "days_left"],
});
ev("gov.driver_enrolment_approved", "gov.drivers", "gov_contracts", "Driver enrolled on contract", {
  roles: ["driver", "vendor"], ch: [W], pri: 2, live: true,
  vars: ["driver_name", "contract_no", "department", "approved_on", "vehicle_number"],
});
ev("gov.driver_verification_expiring", "gov.drivers", "gov_contracts", "Police verification expiring", {
  trigger: "schedule", roles: ["driver", "vendor", "compliance"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["driver_name", "document_type", "expires_on", "days_left", "contract_no"],
});
ev("gov.vehicle_deployed", "gov.vehicles", "gov_contracts", "Vehicle deployed", {
  roles: ["vendor", "dept_officer"], ch: [W, E], pri: 2, live: true,
  vars: ["vehicle_number", "vehicle_type", "contract_no", "department", "site", "deployed_on", "driver_name"],
});
ev("gov.vehicle_doc_expiring", "gov.vehicles", "gov_contracts", "Deployed vehicle document expiring", {
  trigger: "schedule", desc: "Reads Vehicle Master - one expiry date, every workspace.", roles: ["vendor", "compliance"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["vehicle_number", "document_type", "expires_on", "days_left", "contract_no", "vendor_name"],
});
ev("gov.logbook_submitted", "gov.logbook", "gov_contracts", "Monthly logbook submitted", {
  roles: ["dept_officer"], ch: [E], pri: 1, live: true,
  vars: ["contract_no", "department", "period", "vehicle_count", "total_km", "submitted_on", "logbook_link"],
});
ev("gov.km_over_limit", "gov.logbook", "gov_contracts", "KM over contract cap", {
  trigger: "threshold", roles: ["ops", "dept_officer"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["vehicle_number", "contract_no", "period", "km_run", "km_cap", "excess_km", "excess_charge"],
});
ev("gov.invoice_generated", "gov.billing", "gov_contracts", "Government invoice raised", {
  roles: ["dept_officer", "accounts"], ch: [E, W], pri: 1, live: true,
  vars: ["contract_no", "department", "invoice_number", "period", "invoice_total", "due_date", "invoice_link"],
});
ev("gov.invoice_overdue", "gov.billing", "gov_contracts", "Government invoice overdue", {
  trigger: "schedule", desc: "T+30 days - government payment terms, not commercial ones.", roles: ["dept_officer", "accounts"], ch: [E, W], pri: 1, live: true, severity: "warn",
  vars: ["contract_no", "department", "invoice_number", "invoice_total", "balance_due", "days_overdue"],
});
ev("gov.payment_received", "gov.recon", "gov_contracts", "Government payment received", {
  roles: ["accounts"], ch: [E, P], pri: 2, live: true,
  vars: ["department", "invoice_number", "amount", "utr", "received_on", "balance_due"],
});
ev("gov.deduction_applied", "gov.recon", "gov_contracts", "Deduction / penalty applied", {
  roles: ["vendor", "accounts"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["vendor_name", "contract_no", "deduction_type", "amount", "reason", "period"],
});
ev("gov.bg_expiring", "gov.bg", "gov_contracts", "Bank guarantee expiring", {
  trigger: "schedule",
  desc: "T-45 / T-15 days. The highest-consequence event on the platform - a lapsed BG can forfeit the contract, so it escalates.",
  roles: ["accounts", "tenant_admin"], ch: [W, E], pri: 1, live: true, severity: "critical",
  vars: ["bg_number", "bank_name", "contract_no", "department", "bg_amount", "expires_on", "days_left"],
});
ev("gov.fd_maturing", "gov.bg", "gov_contracts", "Fixed deposit maturing (T-15d)", {
  trigger: "schedule", roles: ["accounts"], ch: [E, W], pri: 1, live: true,
  vars: ["fd_number", "bank_name", "fd_amount", "matures_on", "days_left", "contract_no"],
});

/* ─────────────────────────────────────────────────────── EMPLOYEE TRANSPORT */
ev("etms.trip_delayed", "etms.tower", "corporate_live", "Trip delayed", {
  roles: ["employee", "travel_desk"], ch: [W], pri: 1, bypass: true, live: false, severity: "warn",
  vars: ["employee_name", "route_name", "delay_minutes", "new_eta", "driver_name", "vehicle_number"],
});
ev("etms.employee_onboarded", "etms.employees", "corporate_live", "Employee onboarded", {
  roles: ["employee"], ch: [W, E], pri: 2, live: false,
  vars: ["employee_name", "employee_code", "client_name", "app_link", "transport_desk_phone"],
});
ev("etms.roster_published", "etms.roster", "corporate_live", "Roster published", {
  roles: ["employee"], ch: [W], pri: 1, live: false,
  vars: ["employee_name", "period", "shift_count", "roster_link"],
});
ev("etms.shift_changed", "etms.roster", "corporate_live", "Shift changed", {
  roles: ["employee"], ch: [W], pri: 1, bypass: true, live: false,
  vars: ["employee_name", "shift_date", "old_shift", "new_shift", "pickup_time"],
});
ev("etms.route_changed", "etms.routes", "corporate_live", "Route changed", {
  roles: ["employee"], ch: [W], pri: 2, live: false,
  vars: ["employee_name", "route_name", "new_pickup_point", "new_pickup_time", "effective_from"],
});
ev("etms.cab_allocated", "etms.allocation", "corporate_live", "Cab allocated", {
  roles: ["employee"], ch: [W], pri: 1, bypass: true, live: false,
  vars: ["employee_name", "shift_date", "pickup_time", "pickup_point", "driver_name", "driver_phone", "vehicle_number", "co_passengers"],
});
ev("etms.no_show", "etms.allocation", "corporate_live", "Employee no-show", {
  roles: ["employee", "travel_desk"], ch: [W], pri: 2, bypass: true, live: false, severity: "warn",
  vars: ["employee_name", "shift_date", "pickup_time", "pickup_point", "waited_minutes"],
});
ev("etms.driver_arriving", "etms.dispatcher", "corporate_live", "Driver arriving (T-10m)", {
  trigger: "schedule", roles: ["employee"], ch: [W, S], pri: 1, bypass: true, live: false,
  vars: ["employee_name", "driver_name", "driver_phone", "vehicle_number", "eta_minutes", "pickup_point"],
});
ev("etms.boarded", "etms.dispatcher", "corporate_live", "Employee boarded", {
  roles: ["employee", "travel_desk"], ch: [W], pri: 2, bypass: true, live: false,
  vars: ["employee_name", "boarded_at", "vehicle_number", "route_name"],
});
ev("etms.dropped", "etms.dispatcher", "corporate_live", "Employee dropped", {
  roles: ["employee", "travel_desk"], ch: [W], pri: 2, bypass: true, live: false,
  vars: ["employee_name", "dropped_at", "vehicle_number", "route_name"],
});
ev("etms.monthly_invoice", "etms.billing", "corporate_live", "Transport monthly invoice", {
  trigger: "schedule", roles: ["accounts"], ch: [E, W], pri: 1, live: false,
  vars: ["client_name", "invoice_number", "period", "trip_count", "employee_count", "invoice_total", "invoice_link"],
});
ev("etms.otp_boarding", "etms.sos", "corporate_live", "Boarding OTP", {
  roles: ["employee"], ch: [W, S], pri: 1, bypass: true, live: false, category: "authentication",
  vars: ["employee_name", "otp", "vehicle_number", "driver_name", "valid_minutes"],
});
ev("etms.sos_raised", "etms.sos", "corporate_live", "SOS raised", {
  desc: "The only event that ignores quiet hours, ignores dedupe, fans out to every channel at once and escalates until acknowledged.",
  roles: ["ops", "travel_desk", "emergency_contact"], ch: [W, S, P], pri: 1, live: false, severity: "critical", bypass: true,
  vars: ["employee_name", "employee_phone", "vehicle_number", "driver_name", "driver_phone", "location_link", "raised_at"],
});

/* ─────────────────────────────────────────────────────────── VEHICLE RENTAL */
ev("rental.booking_confirmed", "rental.reservations", "vehicle_rental", "Rental booking confirmed", {
  roles: ["customer"], ch: [W, E], pri: 1, bypass: true, live: true,
  vars: ["customer_name", "reservation_no", "vehicle_model", "pickup_at", "return_at", "pickup_location", "total_amount", "deposit"],
});
ev("rental.pickup_reminder", "rental.reservations", "vehicle_rental", "Rental pickup reminder (T-2h)", {
  trigger: "schedule", roles: ["customer"], ch: [W], pri: 1, bypass: true, live: false,
  vars: ["customer_name", "reservation_no", "vehicle_model", "pickup_at", "pickup_location", "documents_needed"],
});
ev("rental.agreement_ready", "rental.agreements", "vehicle_rental", "Agreement ready to sign", {
  roles: ["customer"], ch: [W, E], pri: 1, bypass: true, live: false,
  vars: ["customer_name", "reservation_no", "agreement_no", "sign_link", "valid_till"],
});
ev("rental.handover_done", "rental.handover", "vehicle_rental", "Handover complete", {
  roles: ["customer"], ch: [W, E], pri: 2, live: true,
  vars: ["customer_name", "reservation_no", "vehicle_number", "handover_at", "fuel_level", "odometer", "checklist_link"],
});
ev("rental.return_reminder", "rental.returns", "vehicle_rental", "Return reminder (T-4h)", {
  trigger: "schedule", roles: ["customer"], ch: [W, S], pri: 1, bypass: true, live: false,
  vars: ["customer_name", "reservation_no", "vehicle_number", "return_at", "return_location", "late_fee_per_hour"],
});
ev("rental.return_charges", "rental.returns", "vehicle_rental", "Return charges raised", {
  roles: ["customer"], ch: [W, E], pri: 1, live: true,
  vars: ["customer_name", "reservation_no", "extra_km", "extra_km_charge", "fuel_charge", "damage_charge", "late_charge", "total_charge"],
});
ev("rental.deposit_refunded", "rental.returns", "vehicle_rental", "Deposit refunded", {
  roles: ["customer"], ch: [W], pri: 1, live: true,
  vars: ["customer_name", "reservation_no", "deposit", "deductions", "refund_amount", "utr", "refunded_on"],
});
ev("rental.claim_raised", "rental.claims", "vehicle_rental", "Damage claim raised", {
  roles: ["customer"], ch: [E, W], pri: 2, live: false, severity: "warn",
  vars: ["customer_name", "reservation_no", "claim_no", "damage_summary", "claim_amount", "insurer"],
});
ev("rental.challan_received", "rental.claims", "vehicle_rental", "Traffic challan linked", {
  roles: ["customer"], ch: [W], pri: 1, live: false, severity: "warn",
  vars: ["customer_name", "vehicle_number", "challan_no", "offence", "challan_date", "amount", "pay_link"],
});
ev("rental.lease_invoice", "rental.leasing", "vehicle_rental", "Lease invoice", {
  trigger: "schedule", roles: ["accounts"], ch: [E, W], pri: 2, live: false,
  vars: ["client_name", "invoice_number", "period", "vehicle_count", "invoice_total", "due_date"],
});
ev("rental.lease_expiring", "rental.leasing", "vehicle_rental", "Lease expiring (T-30d)", {
  trigger: "schedule", roles: ["accounts", "sales_owner"], ch: [E, W], pri: 2, live: false,
  vars: ["client_name", "lease_no", "vehicle_count", "expires_on", "days_left"],
});
// ---- R6: the inquiry desk, the partner network and the control tower ----
ev("rental.inquiry_created", "rental.reservations", "vehicle_rental", "Rental inquiry received", {
  desc: "A website, app or phone inquiry landed in the rental queue. Rates are confirmed on the call.",
  roles: ["customer", "ops"], ch: [W, P], pri: 1, live: true,
  vars: ["customer_name", "customer_phone", "vehicle_type", "pickup_at", "return_at", "pickup_location", "source"],
});
ev("rental.agreement_otp", "rental.agreements", "vehicle_rental", "Agreement signing code", {
  desc: "The one time code a renter reads out (or types) to sign the rental agreement.",
  roles: ["customer"], ch: [S, W], pri: 1, bypass: true, live: true, category: "authentication",
  vars: ["customer_name", "reservation_no", "otp", "valid_minutes"],
});
ev("rental.duty_push", "rental.reservations", "vehicle_rental", "Duty offered to partners", {
  desc: "The buzzer: a duty goes to every eligible partner in the city; the first to accept with a car wins.",
  roles: ["vendor"], ch: [W, S], pri: 1, bypass: true, live: true,
  vars: ["vendor_name", "city", "vehicle_class", "pickup_at", "return_at", "vendor_rate", "accept_minutes"],
});
ev("rental.partner_approved", "rental.reservations", "vehicle_rental", "Partner approved", {
  roles: ["vendor"], ch: [W, E], pri: 2, live: true,
  vars: ["vendor_name", "vendor_code"],
});
ev("rental.partner_rejected", "rental.reservations", "vehicle_rental", "Partner application declined", {
  roles: ["vendor"], ch: [W, E], pri: 3, live: true,
  vars: ["vendor_name", "vendor_code"],
});
ev("rental.gps_alert", "rental.reservations", "vehicle_rental", "Control tower alert", {
  desc: "Overspeed, geofence, unauthorised ignition, device offline, overdue, duplicate booking or partner no-show.",
  trigger: "threshold", roles: ["ops"], ch: [W, P], pri: 1, bypass: true, live: true, severity: "warn",
  vars: ["alert_kind", "vehicle_number", "reservation_no", "detail", "severity"],
});
ev("rental.vehicle_listed", "rental.availability", "vehicle_rental", "Vehicle listed for rental", {
  desc: "A vehicle passed every onboarding check and can now be booked.",
  roles: ["ops"], ch: [P], pri: 3, live: true,
  vars: ["vehicle_number", "vehicle_model", "home_location"],
});
ev("rental.loyalty_issued", "rental.reservations", "vehicle_rental", "Loyalty code issued", {
  desc: "A completed rental earns the renter a single-use discount code for the next booking.",
  roles: ["customer"], ch: [W], pri: 3, live: true, category: "marketing",
  vars: ["customer_name", "code", "pct", "valid_till"],
});
// QA-2026-11: cancelling a reservation had no event at all.
// Emitted by services/rental-ops.js with { reason, cancelled_on } on top of the
// booking variables rental-ops fire() adds (reservation_no, vehicle_*, pickup_*, ...).
ev("rental.booking_cancelled", "rental.reservations", "vehicle_rental", "Rental booking cancelled", {
  desc: "A reservation was cancelled.",
  roles: ["customer", "ops"], ch: [W, E], pri: 1, bypass: true, live: true, severity: "warn",
  vars: ["customer_name", "reservation_no", "booking_no", "vehicle_model", "vehicle_number", "pickup_at", "return_at", "pickup_location", "return_location", "total_amount", "deposit", "reason", "cancelled_on"],
});
// QA-2026-11: services/rental-compliance.js already emits this; without a
// catalogue entry the emit was a silent no-op.
ev("rental.incident_logged", "rental.claims", "vehicle_rental", "Rental incident logged", {
  desc: "Damage, accident, theft or a breakdown was logged against a rental vehicle.",
  roles: ["ops"], ch: [P, W], pri: 2, live: true, severity: "warn",
  vars: ["incident_type", "severity", "vehicle_number", "reservation_no", "detail"],
});

/* ───────────────────────────────────────────────────────── ENTERPRISE CORE */
ev("core.geofence_breach", "core.live_tracking", "enterprise_core", "Geofence breach", {
  trigger: "threshold", roles: ["ops", "driver"], ch: [W, P], pri: 2, live: false, severity: "warn",
  vars: ["vehicle_number", "driver_name", "geofence_name", "breached_at", "location_link"],
});
ev("core.overspeed", "core.live_tracking", "enterprise_core", "Overspeeding", {
  trigger: "threshold", roles: ["ops", "driver"], ch: [W, P], pri: 2, live: false, severity: "warn",
  vars: ["vehicle_number", "driver_name", "speed", "speed_limit", "at_time", "location_link"],
});
ev("core.panic", "core.live_tracking", "enterprise_core", "Driver panic button", {
  roles: ["ops"], ch: [W, S, P], pri: 1, live: false, severity: "critical", bypass: true,
  vars: ["driver_name", "driver_phone", "vehicle_number", "location_link", "raised_at"],
});
ev("core.vehicle_doc_expiring", "core.vehicles", "enterprise_core", "Vehicle document expiring", {
  trigger: "schedule", desc: "Insurance / PUC / fitness / permit / road tax, from Vehicle Master.",
  roles: ["vendor", "compliance"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["vehicle_number", "document_type", "document_number", "expires_on", "days_left", "owner_name", "vendor_name"],
});
ev("core.driver_doc_expiring", "core.drivers", "enterprise_core", "Driver document expiring", {
  trigger: "schedule", desc: "Licence / PSV badge / police verification, from Driver Master.",
  roles: ["driver", "compliance"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["driver_name", "driver_phone", "document_type", "document_number", "expires_on", "days_left"],
});
ev("core.login_locked", "core.roles", "enterprise_core", "Console account locked", {
  trigger: "threshold", desc: "Five failed sign-ins in 30 minutes locked a console account. Unlock it in Settings > Sign-in security if it was you.",
  roles: ["tenant_admin"], ch: [W, E, P], pri: 1, live: true, severity: "critical", bypass: true,
  vars: ["email", "ip", "attempts", "locked_minutes"],
});
ev("core.fleet_capacity_alert", "core.fleets", "enterprise_core", "Fleet utilisation threshold", {
  trigger: "threshold", roles: ["ops"], ch: [P, E], pri: 3, live: true,
  vars: ["fleet_name", "utilisation_pct", "available_count", "total_count"],
});
ev("core.vendor_onboarded", "core.vendors", "enterprise_core", "Vendor onboarded", {
  roles: ["vendor"], ch: [W, E], pri: 2, live: true,
  vars: ["vendor_name", "vendor_code", "city", "portal_link", "pay_day"],
});
ev("core.vendor_doc_expiring", "core.vendors", "enterprise_core", "Vendor document expiring", {
  trigger: "schedule", roles: ["vendor", "compliance"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["vendor_name", "document_type", "document_number", "expires_on", "days_left"],
});
ev("core.customer_created", "core.customers", "enterprise_core", "Customer created", {
  roles: ["customer", "sales_owner"], ch: [W, E], pri: 1, live: true,
  vars: ["customer_name", "segment", "gstin", "credit_days", "account_manager", "portal_link"],
});
ev("core.customer_kyc_pending", "core.customers", "enterprise_core", "Customer KYC pending", {
  trigger: "threshold", roles: ["customer", "accounts"], ch: [W, E], pri: 2, live: true, severity: "warn",
  vars: ["customer_name", "missing_documents", "upload_link"],
});
ev("core.tariff_changed", "core.pricing", "enterprise_core", "Tariff changed", {
  desc: "Changes live quotes, so accounts hears about it the moment ops does.", roles: ["ops", "accounts"], ch: [E, W], pri: 1, live: true,
  vars: ["tariff_name", "vehicle_type", "old_rate", "new_rate", "effective_from", "changed_by"],
});
ev("core.period_closed", "core_acc", "enterprise_core", "Accounting period closed", {
  roles: ["accounts"], ch: [E], pri: 3, live: false,
  vars: ["period", "closed_by", "closed_on", "revenue", "expenses"],
});
ev("core.invoice_generated", "core_billing", "enterprise_core", "Core invoice raised", {
  roles: ["customer"], ch: [E, W], pri: 1, live: false,
  vars: ["customer_name", "invoice_number", "invoice_date", "due_date", "invoice_total", "invoice_link"],
});
ev("core.invoice_overdue", "core_billing", "enterprise_core", "Core invoice overdue", {
  trigger: "schedule", roles: ["customer", "accounts"], ch: [W, E], pri: 1, live: false, severity: "warn",
  vars: ["customer_name", "invoice_number", "balance_due", "due_date", "days_overdue", "ageing_bucket"],
});
ev("core.credit_note_issued", "core_billing", "enterprise_core", "Credit note issued", {
  roles: ["customer"], ch: [E, W], pri: 2, live: false,
  vars: ["customer_name", "credit_note_no", "against_invoice", "amount", "reason", "issued_on"],
});
ev("core.payment_received", "core_pay", "enterprise_core", "Core payment received", {
  roles: ["customer"], ch: [W, E], pri: 1, bypass: true, live: false,
  vars: ["customer_name", "amount", "payment_mode", "reference", "received_on", "balance_due"],
});
ev("core.payment_failed", "core_pay", "enterprise_core", "Payment failed", {
  roles: ["customer", "accounts"], ch: [W], pri: 1, bypass: true, live: false, severity: "warn",
  vars: ["customer_name", "amount", "payment_mode", "failure_reason", "retry_link"],
});
ev("core.payout_released", "core_pay", "enterprise_core", "Payout released", {
  roles: ["vendor", "driver"], ch: [W], pri: 1, live: false,
  vars: ["party_name", "amount", "utr", "paid_on", "period"],
});
ev("core.expense_submitted", "core_exp", "enterprise_core", "Expense claim submitted", {
  roles: ["approver"], ch: [W, P], pri: 2, live: false,
  vars: ["claimant_name", "claim_no", "amount", "category", "submitted_on"],
});
ev("core.expense_approved", "core_exp", "enterprise_core", "Expense approved", {
  roles: ["claimant"], ch: [W], pri: 2, live: false,
  vars: ["claimant_name", "claim_no", "amount", "approved_by", "approved_on"],
});
ev("core.expense_rejected", "core_exp", "enterprise_core", "Expense rejected", {
  roles: ["claimant"], ch: [W], pri: 2, live: false, severity: "warn",
  vars: ["claimant_name", "claim_no", "amount", "rejected_by", "reason"],
});
ev("core.fuel_anomaly", "fuel", "enterprise_core", "Fuel anomaly", {
  trigger: "threshold", roles: ["ops", "driver"], ch: [W], pri: 2, live: false, severity: "warn",
  vars: ["vehicle_number", "driver_name", "expected_mileage", "actual_mileage", "fill_date", "fill_litres"],
});
ev("core.service_due", "core_maint", "enterprise_core", "Service due", {
  trigger: "threshold", roles: ["driver", "ops"], ch: [W], pri: 1, live: false, severity: "warn",
  vars: ["vehicle_number", "service_type", "due_km", "current_km", "due_date", "workshop"],
});
ev("core.job_card_closed", "core_maint", "enterprise_core", "Job card closed", {
  roles: ["ops", "driver"], ch: [W], pri: 2, live: false,
  vars: ["vehicle_number", "job_card_no", "work_done", "cost", "closed_on"],
});
ev("core.breakdown_reported", "core_maint", "enterprise_core", "Breakdown reported", {
  roles: ["ops", "driver", "customer"], ch: [W, S], pri: 1, bypass: true, live: false, severity: "critical",
  vars: ["vehicle_number", "driver_name", "driver_phone", "location", "issue", "reported_at", "trip_ref"],
});
ev("core.stock_low", "core_inv", "enterprise_core", "Stock below reorder level", {
  trigger: "threshold", roles: ["ops"], ch: [P, E], pri: 2, live: false, severity: "warn",
  vars: ["item_name", "on_hand", "reorder_level", "store"],
});
ev("core.po_raised", "core_proc", "enterprise_core", "Purchase order raised", {
  roles: ["vendor"], ch: [E, W], pri: 2, live: false,
  vars: ["vendor_name", "po_number", "po_value", "raised_on", "delivery_by", "po_link"],
});
ev("core.po_approved", "core_proc", "enterprise_core", "Purchase order approved", {
  roles: ["vendor"], ch: [E, W], pri: 2, live: false,
  vars: ["vendor_name", "po_number", "po_value", "approved_by", "approved_on"],
});
ev("core.grn_received", "core_proc", "enterprise_core", "Goods received", {
  roles: ["vendor", "accounts"], ch: [E], pri: 3, live: false,
  vars: ["vendor_name", "grn_no", "po_number", "received_on", "item_count"],
});
ev("core.lead_assigned", "core_crm", "enterprise_core", "Lead assigned", {
  roles: ["sales_owner"], ch: [W, P], pri: 2, live: false,
  vars: ["lead_name", "company", "owner_name", "assigned_by", "source"],
});
ev("core.followup_due", "core_crm", "enterprise_core", "CRM follow-up due", {
  trigger: "schedule", roles: ["sales_owner"], ch: [W, P], pri: 2, live: false,
  vars: ["lead_name", "company", "followup_at", "owner_name", "last_note"],
});
ev("core.compliance_breach", "core_comp", "enterprise_core", "Compliance breach", {
  desc: "A vehicle or driver moved to blocked - the trip desk must stop assigning them.",
  roles: ["ops", "vendor", "compliance"], ch: [W, E], pri: 1, bypass: true, live: true, severity: "critical",
  vars: ["subject_type", "subject_name", "reason", "document_type", "expired_on", "blocked_on"],
});
// QA-2026-11: the document lifecycle (upload, verify, reject) is a contract
// with the core agent's producers. "uploader" resolved to nobody (there is no
// master to ask), so the people who act on a document are addressed instead:
// compliance reviews an upload; the driver or vendor hears the verdict.
const DOC_VARS = ["document_type", "document_number", "subject_type", "subject_name", "driver_name", "vehicle_number", "vendor_name", "expires_on"];
ev("core.document_uploaded", "core_docs", "enterprise_core", "Document uploaded", {
  desc: "A driver, vehicle or vendor document was uploaded and waits for review.",
  roles: ["compliance"], ch: [P, E], pri: 2, live: true,
  vars: [...DOC_VARS, "uploaded_by", "uploaded_on", "review_link"],
});
ev("core.document_verified", "core_docs", "enterprise_core", "Document verified", {
  desc: "Compliance accepted the document.",
  roles: ["driver", "vendor"], ch: [W, E], pri: 1, live: true,
  vars: [...DOC_VARS, "verified_by", "verified_on"],
});
ev("core.document_rejected", "core_docs", "enterprise_core", "Document rejected", {
  desc: "Compliance refused the document: the holder has to upload it again.",
  roles: ["driver", "vendor", "compliance"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: [...DOC_VARS, "rejected_by", "reason", "reupload_link"],
});
ev("core.approval_requested", "core_flow", "enterprise_core", "Approval requested", {
  roles: ["approver"], ch: [W, P], pri: 1, live: false,
  vars: ["request_type", "requester_name", "summary", "amount", "requested_on", "approve_link"],
});
ev("core.approval_granted", "core_flow", "enterprise_core", "Approval granted", {
  roles: ["requester"], ch: [W, P], pri: 1, live: false,
  vars: ["request_type", "approver_name", "summary", "approved_on"],
});
ev("core.approval_denied", "core_flow", "enterprise_core", "Approval denied", {
  roles: ["requester"], ch: [W, P], pri: 1, live: false, severity: "warn",
  vars: ["request_type", "approver_name", "summary", "reason", "denied_on"],
});
ev("core.report_ready", "core_bi", "enterprise_core", "Report ready", {
  roles: ["requester"], ch: [E, P], pri: 3, live: false,
  vars: ["report_name", "period", "generated_on", "report_link"],
});
ev("core.scheduled_report", "core_reports", "enterprise_core", "Scheduled digest", {
  trigger: "schedule", roles: ["ops", "tenant_admin"], ch: [E, W], pri: 2, live: false,
  vars: ["report_name", "period", "headline_metric", "report_link"],
});
ev("core.anomaly_detected", "core_ai", "enterprise_core", "Anomaly detected", {
  trigger: "threshold", roles: ["ops"], ch: [P, W], pri: 3, live: false, severity: "warn",
  vars: ["anomaly_type", "subject_name", "detail", "confidence", "detected_on"],
});
ev("core.api_key_created", "core_api", "enterprise_core", "API key created", {
  roles: ["tenant_admin"], ch: [E], pri: 2, live: false,
  vars: ["key_name", "key_prefix", "scopes", "created_by", "created_on"],
});
ev("core.api_key_revoked", "core_api", "enterprise_core", "API key revoked", {
  roles: ["tenant_admin"], ch: [E], pri: 2, live: false, severity: "warn",
  vars: ["key_name", "key_prefix", "revoked_by", "revoked_on"],
});
ev("core.webhook_failing", "core_api", "enterprise_core", "Webhook failing", {
  trigger: "threshold", roles: ["tenant_admin"], ch: [E, W], pri: 2, live: false, severity: "warn",
  vars: ["endpoint_url", "consecutive_failures", "last_error", "last_attempt_at"],
});
ev("core.security_event", "core_audit", "enterprise_core", "Security event", {
  desc: "New-device login, role change, permission escalation.", roles: ["tenant_admin"], ch: [E, W], pri: 1, live: true, severity: "warn",
  vars: ["event_type", "user_name", "user_email", "ip_address", "device", "occurred_at"],
});
ev("core.plan_limit_near", "core.subscription", "enterprise_core", "Plan limit near", {
  trigger: "threshold", roles: ["tenant_admin"], ch: [W, E], pri: 1, live: true, severity: "warn",
  vars: ["meter_name", "used", "included", "usage_pct", "plan_name", "upgrade_link"],
});
ev("core.plan_invoice_due", "core.subscription", "enterprise_core", "Subscription invoice due", {
  trigger: "schedule", roles: ["tenant_admin", "accounts"], ch: [E, W], pri: 1, live: true,
  vars: ["plan_name", "invoice_number", "period", "invoice_total", "due_date", "pay_link"],
});
ev("core.plan_expiring", "core.subscription", "enterprise_core", "Subscription expiring", {
  trigger: "schedule", roles: ["tenant_admin"], ch: [E, W], pri: 1, live: true, severity: "warn",
  vars: ["plan_name", "expires_on", "days_left", "renew_link"],
});
ev("core.user_invited", "core.roles", "enterprise_core", "User invited", {
  roles: ["invited_user"], ch: [E, W], pri: 1, live: true,
  vars: ["user_name", "user_email", "role_name", "invited_by", "set_password_link"],
});
ev("core.role_changed", "core.roles", "enterprise_core", "Role changed", {
  roles: ["invited_user", "tenant_admin"], ch: [E], pri: 2, live: true,
  vars: ["user_name", "old_role", "new_role", "changed_by", "changed_on"],
});

// QA-2026-11: master lifecycle (onboard, deactivate) and EXPIRED documents.
// The expiring sweep stopped at T-1, so a document that lapsed was never
// announced; the scheduler now emits the *_doc_expired pair on the day of
// expiry and weekly after it.
ev("core.driver_onboarded", "core.drivers", "enterprise_core", "Driver onboarded", {
  desc: "A driver was added to Driver Master: a welcome for the driver, a note for ops.",
  roles: ["driver", "ops"], ch: [W, E], pri: 1, live: true,
  vars: ["driver_name", "driver_phone", "driver_code", "licence_number", "vendor_name", "vehicle_number", "joined_on", "app_link"],
});
ev("core.driver_deactivated", "core.drivers", "enterprise_core", "Driver deactivated", {
  desc: "A driver was switched off in Driver Master and can no longer be assigned.",
  roles: ["driver", "ops"], ch: [W, E], pri: 1, bypass: true, live: true, severity: "warn",
  vars: ["driver_name", "driver_phone", "reason", "deactivated_on", "deactivated_by"],
});
ev("core.vehicle_deactivated", "core.vehicles", "enterprise_core", "Vehicle deactivated", {
  desc: "A vehicle was switched off in Vehicle Master and can no longer be assigned.",
  roles: ["vendor", "ops"], ch: [W, E], pri: 1, bypass: true, live: true, severity: "warn",
  vars: ["vehicle_number", "vehicle_model", "vendor_name", "owner_name", "reason", "deactivated_on", "deactivated_by"],
});
ev("core.driver_doc_expired", "core.drivers", "enterprise_core", "Driver document expired", {
  trigger: "schedule", desc: "On the day a licence or PSV badge lapses, then weekly until it is renewed.",
  roles: ["driver", "compliance"], ch: [W, E], pri: 1, live: true, severity: "critical",
  vars: ["driver_name", "driver_phone", "document_type", "document_number", "expired_on", "days_expired"],
});
ev("core.vehicle_doc_expired", "core.vehicles", "enterprise_core", "Vehicle document expired", {
  trigger: "schedule", desc: "On the day insurance, PUC, fitness, permit or RC lapses, then weekly until it is renewed.",
  roles: ["vendor", "compliance"], ch: [W, E], pri: 1, live: true, severity: "critical",
  vars: ["vehicle_number", "document_type", "document_number", "expired_on", "days_expired", "owner_name", "vendor_name"],
});

// ------------------------- Rider Portal (Phase 1 - email only) -------------------------
// Account emails always send (bypass) - a verification code that waits for a
// rules-matrix toggle is a locked front door.
// QA-2026-11: the one-time sign-in code for the rental customer and owner
// apps (services/rental-ops.js via routes/cust.js and owner.js). Authentication:
// never held by the manual gate, ignores quiet hours, masked after delivery.
ev("auth.login_otp", "rental.reservations", "vehicle_rental", "Sign-in code (customer and owner apps)", {
  desc: "The OTP a renter or vehicle owner types to sign in to the app.",
  roles: ["customer"], ch: [S, W], pri: 1, bypass: true, live: true, category: "authentication",
  vars: ["otp", "valid_minutes"],
});

ev("rider.welcome", "fleet.bookings", "fleet_ops", "Rider welcome", {
  desc: "A new rider account was created on the portal.", roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true,
  vars: ["rider_name"],
});
ev("rider.verify_email", "fleet.bookings", "fleet_ops", "Rider email verification", {
  desc: "The OTP that proves the inbox belongs to the rider.", roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true,
  vars: ["rider_name", "otp", "valid_minutes"],
});
ev("rider.password_reset", "fleet.bookings", "fleet_ops", "Rider password reset", {
  desc: "Forgot-password OTP.", roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true,
  vars: ["rider_name", "otp", "valid_minutes"],
});
ev("rider.booking_received", "fleet.bookings", "fleet_ops", "Rider booking received", {
  desc: "A booking submitted on the rider portal, before the desk confirms fare.", roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true,
  vars: ["rider_name", "booking_id", "trip_type", "pickup_address", "drop_address", "travel_date", "pickup_time", "vehicle_type"],
});
// pri 1, deliberately: the rider EXPLICITLY asked for this email (or the desk
// clicked resend). Seeding it disabled - the original pri-2 mistake - made the
// portal's "Email me this" button a silent no-op.
ev("rider.invoice_email", "fleet.bookings", "fleet_ops", "Rider invoice by email", {
  desc: "The rider asked for their invoice in their inbox.", roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true,
  vars: ["rider_name", "booking_id", "travel_date", "invoice_total", "gst_amount", "amount_paid", "balance_due"],
});

// Booking-journey emails (RP3). Emitted from the SAME producer sites as the
// fleet.* events, but as a separate rider.* emission that fires only when the
// booking maps to a rider account (rider_user_id, or the rider's own phone or
// email). Guests keep the fleet.* messages; riders get portal-aware copy, and
// the fleet WhatsApp plan is never disturbed by rider email edits.
ev("rider.booking_confirmed", "fleet.bookings", "fleet_ops", "Rider fare confirmed", {
  desc: "The desk confirmed the fare (or an online payment minted the booking).", roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true,
  vars: ["rider_name", "booking_id", "trip_type", "travel_date", "pickup_time", "pickup_address", "drop_address", "grand_total", "gst_amount", "amount_paid", "balance_due", "portal_link"],
});
ev("rider.driver_assigned", "fleet.bookings", "fleet_ops", "Rider driver assigned", {
  desc: "Driver and cab attached to a rider's booking.", roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true,
  vars: ["rider_name", "booking_id", "driver_name", "driver_phone", "vehicle_number", "vehicle_model", "travel_date", "pickup_time", "pickup_address", "portal_link"],
});
ev("rider.trip_completed", "fleet.bookings", "fleet_ops", "Rider trip completed", {
  desc: "Trip closed - totals plus where the invoice lives.", roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true,
  vars: ["rider_name", "booking_id", "travel_date", "grand_total", "amount_paid", "balance_due", "portal_link"],
});
ev("rider.booking_cancelled", "fleet.bookings", "fleet_ops", "Rider booking cancelled", {
  desc: "Cancellation with the refund decision.", roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true, severity: "warn",
  vars: ["rider_name", "booking_id", "travel_date", "cancel_reason", "refund_amount", "refund_eta", "portal_link"],
});
ev("rider.payment_received", "fleet.bookings", "fleet_ops", "Rider payment received", {
  desc: "A payment was recorded against the rider's booking.", roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true,
  vars: ["rider_name", "booking_id", "amount", "payment_mode", "reference", "balance_due", "portal_link"],
});
ev("rider.refund_processed", "fleet.bookings", "fleet_ops", "Rider refund processed", {
  desc: "The refund actually moved - carries the UTR.", roles: ["customer"], ch: [E], pri: 1, bypass: true, live: true,
  vars: ["rider_name", "booking_id", "refund_amount", "utr", "refunded_on", "portal_link"],
});

// Abandoned-quote drip: a priced quote that never became a booking. Two steps
// (~30 minutes, then ~24 hours), each sent at most once per enquiry - the
// scheduler checks the outbox for the step before emitting.
ev("rider.abandoned_quote", "fleet.enquiries", "fleet_ops", "Abandoned quote: first nudge", {
  trigger: "schedule", desc: "Priced a trip ~30 minutes ago, hasn't booked.", roles: ["customer"], ch: [E], pri: 1, live: true,
  vars: ["rider_name", "from_city", "to_city", "trip_type", "travel_date", "quoted_fare", "resume_link"],
});
ev("rider.abandoned_quote_24h", "fleet.enquiries", "fleet_ops", "Abandoned quote: day-after nudge", {
  trigger: "schedule", desc: "Still unbooked a day later. The last automated touch.", roles: ["customer"], ch: [E], pri: 1, live: true,
  vars: ["rider_name", "from_city", "to_city", "trip_type", "travel_date", "quoted_fare", "resume_link"],
});

// ---------------------------------------------------------------- accessors
const BY_KEY = new Map(EVENTS.map((e) => [e.key, e]));
const get = (key) => BY_KEY.get(key) || null;
const has = (key) => BY_KEY.has(key);

/** Every variable a template for this event may legally reference. */
function variablesFor(key) {
  const e = get(key);
  return e ? [...e.variables, ...BASE_VARS] : [...BASE_VARS];
}

// QA-2026-11: is any code actually emitting this key? Computed from api/src
// once per process (producers.js); lazy so requiring the catalogue stays cheap.
const isEmitted = (key) => { try { return require("./producers").isEmitted(key); } catch { return true; } };
const emittedIn = (key) => { try { return require("./producers").emittedIn(key); } catch { return []; } };

const stats = () => ({
  events: EVENTS.length,
  priority1: EVENTS.filter((e) => e.priority === 1).length,
  live_producers: EVENTS.filter((e) => e.producer_live).length,
  modules: new Set(EVENTS.map((e) => e.module_key)).size,
  emitted: EVENTS.filter((e) => isEmitted(e.key)).length,
});

module.exports = { EVENTS, BASE_VARS, BY_KEY, get, has, variablesFor, stats, isEmitted, emittedIn };
