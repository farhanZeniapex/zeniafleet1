"use strict";
/**
 * DEFAULT TEMPLATES: the actual messages, for every priority-1 event whose
 * producer exists today.
 *
 * These are seeded per tenant so a fresh workspace is useful on day one instead
 * of being an empty rules matrix. They are ordinary rows once seeded: editing
 * one is editing a tenant's copy, and re-seeding never overwrites an edit.
 *
 * Written to survive WhatsApp's shape: short lines, no markdown tables, the
 * decisive fact first. Every {{variable}} here is checked against the catalogue
 * by the seeder, so this file cannot drift from the event contract silently.
 *
 * `rd` = the recipient roles this body is written FOR. One event often needs two
 * different messages: what you tell a customer about a cancellation is not what
 * you tell the driver whose day just changed.
 */

// w() whatsapp · e() email
const w = (name, body, rd) => ({ channel: "whatsapp", name, body, roles: rd });
const e = (name, subject, body, rd) => ({ channel: "email", name, subject, body, roles: rd });
const sm = (name, body, rd) => ({ channel: "sms", name, body, roles: rd });

const TEMPLATES = {
  /* ------------------------------------------------------------ FLEET OPS */
  "fleet.enquiry_created": [
    w("Enquiry received", `Hi {{customer_name}}, thanks for checking fares with {{tenant_name}}.

{{from_city}} → {{to_city}} · {{trip_type}}
Travel date: {{travel_date}}
{{vehicle_type}}: ₹{{quoted_fare}}

Our team will call you shortly to confirm. Questions? {{support_phone}}`, ["customer"]),
    w("New enquiry (ops)", `🔔 {{customer_status}}
Enquiry #{{enquiry_id}}
{{customer_name}} · {{customer_phone}}
{{customer_email}}
{{from_city}} → {{to_city}} · {{trip_type}} · {{travel_date}}
{{vehicle_type}}: ₹{{quoted_fare}}
Times used: {{times_used}}`, ["ops"]),
    e("New customer enquiry (ops)", "New enquiry: {{from_city}} → {{to_city}} ({{customer_status}})",
      `{{customer_status}} just checked fares on {{tenant_name}}.

  Name          {{customer_name}}
  Contact       {{customer_phone}}
  Email         {{customer_email}}
  Route         {{from_city}} → {{to_city}}
  Trip type     {{trip_type}}
  Travel date   {{travel_date}}
  Cab selected  {{vehicle_type}}
  Quoted fare   ₹{{quoted_fare}}
  Times used    {{times_used}}
  Enquiry       #{{enquiry_id}}

Call them back while the intent is hot.

{{tenant_name}}`, ["ops"]),
    e("Enquiry received", "Your {{from_city}} → {{to_city}} quote from {{tenant_name}}",
      `Hi {{customer_name}},

Thanks for your enquiry with {{tenant_name}}.

  Route         {{from_city}} → {{to_city}}
  Trip type     {{trip_type}}
  Travel date   {{travel_date}}
  Vehicle       {{vehicle_type}}
  Fare          ₹{{quoted_fare}}

We will call you shortly to confirm availability. If you would like to book
right away, reply to this email or call {{support_phone}}.

{{tenant_name}}
{{support_email}} · {{support_phone}}`, ["customer"]),
  ],

  "fleet.quote_sent": [
    w("Payment link", `Hi {{customer_name}}, your cab is ready to confirm.

{{from_city}} → {{to_city}} · {{travel_date}}
{{vehicle_type}}: ₹{{quoted_fare}}
Pay ₹{{advance_amount}} to confirm: {{payment_link}}

Link valid till {{valid_till}}.`, ["customer"]),
    e("Payment link", "Confirm your {{from_city}} → {{to_city}} cab: {{tenant_name}}",
      `Hi {{customer_name}},

Your quote is ready.

  Route      {{from_city}} → {{to_city}}
  Date       {{travel_date}}
  Vehicle    {{vehicle_type}}
  Total      ₹{{quoted_fare}}
  To confirm ₹{{advance_amount}}

Pay here: {{payment_link}}
This link is valid till {{valid_till}}.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],

  "fleet.booking_confirmed": [
    w("Booking confirmed", `Booking confirmed ✅
{{booking_id}} · {{tenant_name}}

{{from_city}} → {{to_city}} · {{trip_type}}
{{travel_date}} at {{pickup_time}}
Pickup: {{pickup_address}}
Vehicle: {{vehicle_type}}

Paid ₹{{amount_paid}} · Balance ₹{{balance_due}}
Driver details will be shared before pickup.`, ["customer"]),
    w("Booking confirmed (ops)", `Booking {{booking_id}} confirmed
{{customer_name}} · {{from_city}} → {{to_city}}
{{travel_date}} {{pickup_time}} · {{vehicle_type}}
₹{{grand_total}} (paid ₹{{amount_paid}})
Driver not yet allotted.`, ["ops"]),
    e("Booking confirmed", "Booking {{booking_id}} confirmed: {{from_city}} to {{to_city}}",
      `Hi {{customer_name}},

Your booking is confirmed.

  Booking     {{booking_id}}
  Route       {{from_city}} → {{to_city}}
  Trip type   {{trip_type}}
  Date        {{travel_date}} at {{pickup_time}}
  Pickup      {{pickup_address}}
  Vehicle     {{vehicle_type}}

  Total       ₹{{grand_total}}
  Paid        ₹{{amount_paid}}
  Balance     ₹{{balance_due}}

We will share your driver and vehicle details before pickup.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],

  "fleet.driver_assigned": [
    w("Driver allotted", `Your driver for {{travel_date}} 🚗

{{driver_name}} · {{driver_phone}}
{{vehicle_model}} · {{vehicle_number}}

Reporting {{pickup_time}} at {{pickup_address}}
Booking {{booking_id}}`, ["customer"]),
    w("Trip allotted (driver)", `New trip allotted: {{booking_id}}

Guest: {{customer_name}}
{{travel_date}} at {{pickup_time}}
Pickup: {{pickup_address}}
Drop: {{drop_address}}
Cab: {{vehicle_number}}`, ["driver"]),
    e("Driver & cab details", "Your driver for {{travel_date}}: booking {{booking_id}}",
      `Hi {{customer_name}},

Your driver and cab for booking {{booking_id}} are confirmed.

  Driver        {{driver_name}}
  Phone         {{driver_phone}}
  Vehicle       {{vehicle_model}} · {{vehicle_number}}
  Reporting     {{pickup_time}} on {{travel_date}}
  Pickup        {{pickup_address}}
  Drop          {{drop_address}}

Your driver will call you before pickup. Have a safe trip.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],

  "fleet.pickup_reminder": [
    w("Pickup reminder", `Reminder: your cab is in {{hours_to_pickup}} hours.

{{driver_name}} · {{driver_phone}}
{{vehicle_number}}
Pickup {{pickup_time}} · {{pickup_address}}
Booking {{booking_id}}`, ["customer"]),
    w("Pickup reminder (driver)", `Trip in {{hours_to_pickup}} hours: {{booking_id}}
Guest {{customer_name}}
Report {{pickup_time}} at {{pickup_address}}`, ["driver"]),
  ],

  "fleet.trip_completed": [
    // the name is the seed key (event|channel|name); renaming it re-seeds a duplicate for every tenant
    e("Trip completed — feedback", "How was your trip with {{tenant_name}}?",
      `Hi {{customer_name}},

Thanks for travelling with {{tenant_name}}. We hope booking {{booking_id}} went well.

  Distance      {{distance_km}} km
  Trip total    ₹{{grand_total}}
  Balance       ₹{{balance_due}}

We would love your feedback: it takes less than a minute:
{{feedback_link}}

Thank you for choosing {{tenant_name}}.
{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],

  "fleet.booking_cancelled": [
    w("Booking cancelled", `Booking {{booking_id}} has been cancelled.

{{from_city}} → {{to_city}} · {{travel_date}}
Reason: {{cancel_reason}}

Cancellation policy: {{policy_label}}
Amount received ₹{{received_amount}}
Refund due ₹{{refund_amount}} ({{refund_pct}}%)
Expected in {{refund_eta}}.`, ["customer"]),
    w("Trip cancelled (driver)", `Trip {{booking_id}} on {{travel_date}} is cancelled.
{{from_city}} → {{to_city}}
No need to report.
{{tenant_name}}`, ["driver"]),
    e("Booking cancelled", "Booking {{booking_id}} cancelled: refund {{refund_amount}}",
      `Hi {{customer_name}},

Booking {{booking_id}} ({{from_city}} → {{to_city}}, {{travel_date}}) has been
cancelled.

  Reason              {{cancel_reason}}
  Policy applied      {{policy_label}}
  Amount received     ₹{{received_amount}}
  Refund due          ₹{{refund_amount}} ({{refund_pct}}%)
  Expected            {{refund_eta}}

You will receive a separate confirmation with the transaction reference once the
refund is processed by the bank.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],

  "fleet.refund_processed": [
    w("Refund processed", `Refund processed ✅

₹{{refund_amount}} for booking {{booking_id}}
Refunded on {{refunded_on}}
UTR / reference: {{utr}}
Back to your {{payment_method}}.

Banks usually credit within 5-7 working days.`, ["customer"]),
    e("Refund processed", "Refund of ₹{{refund_amount}}: booking {{booking_id}}",
      `Hi {{customer_name}},

Your refund has been processed.

  Booking     {{booking_id}}
  Amount      ₹{{refund_amount}}
  Date        {{refunded_on}}
  Reference   {{utr}}
  Credited to {{payment_method}}

Banks typically credit within 5-7 working days. Quote the reference above if you
need to check with your bank.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],

  "fleet.document_expiring": [
    w("Document expiring", `⚠️ {{document_type}} expiring

{{holder_name}} {{vehicle_number}}
{{document_type}} {{document_number}}
Expires {{expires_on}}: {{days_left}} days left.

Please send the renewed copy to keep taking trips.`, ["driver", "vendor"]),
    e("Document expiring", "{{document_type}} for {{holder_name}} expires in {{days_left}} days",
      `{{document_type}} {{document_number}} for {{holder_name}} {{vehicle_number}}
expires on {{expires_on}}: {{days_left}} days from today.

A driver or vehicle with an expired document is blocked from assignment
automatically, so please collect the renewed copy before that date.

{{tenant_name}}`, ["compliance"]),
  ],

  "fleet.driver_blocked": [
    w("Driver blocked", `{{driver_name}} has been blocked from assignment.

Reason: {{reason}}
Blocked on {{blocked_on}}

Trips cannot be allotted until this is cleared.`, ["ops", "driver"]),
  ],

  "fleet.invoice_generated": [
    w("Invoice raised", `Invoice {{invoice_number}} · ₹{{invoice_total}}

Dated {{invoice_date}}, due {{due_date}}
Balance ₹{{balance_due}}
{{invoice_link}}`, ["customer"]),
    e("Invoice raised", "Invoice {{invoice_number}} from {{tenant_name}}: ₹{{invoice_total}}",
      `Hi {{customer_name}},

Please find invoice {{invoice_number}} raised on {{invoice_date}}.

  Invoice total   ₹{{invoice_total}}
  Balance due     ₹{{balance_due}}
  Due date        {{due_date}}

{{invoice_link}}

{{tenant_name}} · {{support_email}}`, ["customer"]),
  ],

  "fleet.payment_received": [
    w("Payment received", `Payment received ✅ ₹{{amount}}

Booking {{booking_id}}
Mode {{payment_mode}} · Ref {{reference}}
Received {{received_on}}
Balance now ₹{{balance_due}}`, ["customer"]),
    e("Payment received", "Received ₹{{amount}}: thank you",
      `Hi {{customer_name}},

We have received ₹{{amount}} against booking {{booking_id}}.

  Mode        {{payment_mode}}
  Reference   {{reference}}
  Received    {{received_on}}
  Balance     ₹{{balance_due}}

{{tenant_name}}`, ["customer"]),
  ],

  "fleet.payment_overdue": [
    w("Payment overdue", `Reminder: invoice {{invoice_number}} is {{days_overdue}} days overdue.

Total ₹{{invoice_total}}
Outstanding ₹{{balance_due}}
Was due {{due_date}}

Please arrange payment or call {{support_phone}}.`, ["customer"]),
    e("Payment overdue", "Overdue: invoice {{invoice_number}}: ₹{{balance_due}}",
      `Hi {{customer_name}},

Invoice {{invoice_number}} was due on {{due_date}} and is now {{days_overdue}}
days overdue.

  Invoice total   ₹{{invoice_total}}
  Outstanding     ₹{{balance_due}}

If payment is already on the way, please ignore this note and share the
reference so we can mark it off.

{{tenant_name}} · {{support_email}}`, ["customer", "accounts"]),
  ],

  /* ------------------------------------------------------------ CORPORATE */
  "corp.trip_assigned": [
    w("Trip assigned (guest)", `Hi {{guest_name}}, your cab for {{trip_date}} is confirmed.

{{vehicle_model}} · {{vehicle_number}}
Driver {{driver_name}} · {{driver_phone}}
Reporting {{reporting_time}} at {{pickup_address}}

Trip {{trip_code}} · {{client_name}}
Duty slip: {{slip_url}}`, ["guest"]),
    w("Trip assigned (driver)", `Duty allotted: {{trip_code}}

Guest {{guest_name}} ({{client_name}})
Report {{reporting_time}}
Pickup {{pickup_address}}
Drop {{drop_address}}
Cab {{vehicle_number}}

Open your duty slip: {{slip_url}}`, ["driver"]),
    e("Trip assigned", "{{trip_code}}: cab assigned for {{guest_name}} on {{trip_date}}",
      `Trip {{trip_code}} for {{client_name}} is dispatched.

  Guest        {{guest_name}}
  Date         {{trip_date}}
  Reporting    {{reporting_time}}
  Pickup       {{pickup_address}}
  Drop         {{drop_address}}
  Vehicle      {{vehicle_model}} · {{vehicle_number}}
  Driver       {{driver_name}} · {{driver_phone}}

Duty slip: {{slip_url}}

{{tenant_name}}`, ["travel_desk"]),
  ],

  "corp.duty_slip_issued": [
    w("Duty slip", `Duty slip for {{trip_code}}

Guest {{guest_name}}
Report {{reporting_time}} at {{pickup_address}}

{{slip_url}}
Open this link to start the duty, enter KM and close the trip.`, ["driver"]),
  ],

  "corp.trip_closed": [
    w("Trip closed", `Trip {{trip_code}} completed. Thank you, {{guest_name}} 🙏

Distance {{distance_km}} km
Duty slip: {{slip_url}}`, ["guest"]),
    e("Trip closed", "{{trip_code}} closed: {{distance_km}} km",
      `Trip {{trip_code}} for {{client_name}} is closed.

  Guest        {{guest_name}}
  Start KM     {{start_km}}
  End KM       {{end_km}}
  Distance     {{distance_km}} km
  Billing      ₹{{final_billing}}

Duty slip: {{slip_url}}

{{tenant_name}}`, ["travel_desk"]),
  ],

  "corp.bill_shared": [
    w("Bill ready", `Bill {{bill_no}} for trip {{trip_code}} is ready.

{{guest_name}} · {{trip_date}} · {{distance_km}} km
Amount ₹{{amount}} (incl. GST)

Signed duty slip: {{slip_url}}`, ["travel_desk"]),
    e("Bill ready", "{{client_name}}: bill {{bill_no}} for {{trip_code}}",
      `Dear {{client_name}},

Please find the bill for the trip below. The signed duty slip, the odometer
photographs and the guest's signature are attached as one PDF.

  Trip          {{trip_code}}
  Guest         {{guest_name}}
  Date          {{trip_date}}
  Distance      {{distance_km}} km
  Bill number   {{bill_no}}
  Amount        ₹{{amount}} (incl. GST)

Duty slip: {{slip_url}}

{{tenant_name}}`, ["travel_desk", "accounts"]),
  ],

  "corp.client_onboarded": [
    w("Welcome", `Welcome aboard, {{client_name}} 🎉

Your corporate account with {{tenant_name}} is active.
Billing {{billing_cycle}} · {{credit_days}} day terms
Account manager: {{account_manager}}

Book here: {{portal_link}}`, ["travel_desk"]),
    e("Welcome", "{{client_name}}: your {{tenant_name}} corporate account is live",
      `Hi {{contact_name}},

Your corporate account is now active.

  Billing cycle     {{billing_cycle}}
  Payment terms     {{credit_days}} days
  Account manager   {{account_manager}}

Raise bookings here: {{portal_link}}

{{tenant_name}} · {{support_phone}}`, ["travel_desk"]),
  ],

  "corp.contract_expiring": [
    e("Contract expiring", "{{client_name}} contract expires in {{days_left}} days",
      `The contract with {{client_name}} ({{contract_ref}}) expires on {{contract_end}}:
{{days_left}} days from today.

Account manager: {{account_manager}}

Renewal paperwork should start now to avoid a gap in service.

{{tenant_name}}`, ["sales_owner"]),
    w("Contract expiring", `⚠️ {{client_name}} contract expires {{contract_end}} ({{days_left}} days).
Ref {{contract_ref}} · AM {{account_manager}}`, ["sales_owner"]),
  ],

  "corp.invoice_generated": [
    e("Corporate invoice", "Invoice {{invoice_number}}, {{client_name}}, ₹{{invoice_total}}",
      `Dear {{client_name}} accounts team,

Invoice {{invoice_number}} for {{period}} is enclosed.

  Trips       {{trip_count}}
  Total       ₹{{invoice_total}}
  Invoice date {{invoice_date}}
  Due date    {{due_date}}

{{invoice_link}}

{{tenant_name}} · {{support_email}}`, ["accounts", "travel_desk"]),
    w("Corporate invoice", `Invoice {{invoice_number}} · ₹{{invoice_total}}
{{period}} · {{trip_count}} trips
Due {{due_date}}
{{invoice_link}}`, ["accounts"]),
  ],

  "corp.invoice_overdue": [
    w("Invoice overdue", `Invoice {{invoice_number}} is {{days_overdue}} days overdue.

{{client_name}}
Total ₹{{invoice_total}} · Outstanding ₹{{balance_due}}
Was due {{due_date}}`, ["accounts", "travel_desk"]),
    e("Invoice overdue", "Overdue {{days_overdue}} days: {{invoice_number}}: ₹{{balance_due}}",
      `Dear {{client_name}} accounts team,

Invoice {{invoice_number}} was due on {{due_date}} and is now {{days_overdue}}
days overdue.

  Invoice total   ₹{{invoice_total}}
  Outstanding     ₹{{balance_due}}

If this is already scheduled, please share the payment reference.

{{tenant_name}} · {{support_email}}`, ["accounts", "travel_desk"]),
  ],

  "corp.payment_received": [
    w("Payment received", `Received ₹{{amount}} from {{client_name}} ✅
Invoice {{invoice_number}} · Ref {{reference}}
{{received_on}} · Balance ₹{{balance_due}}`, ["accounts"]),
    e("Payment received", "Received ₹{{amount}} against {{invoice_number}}",
      `Thank you: we have received ₹{{amount}} against invoice {{invoice_number}}.

  Reference   {{reference}}
  Received    {{received_on}}
  Balance     ₹{{balance_due}}

{{tenant_name}}`, ["accounts"]),
  ],

  "corp.quotation_sent": [
    e("Quotation", "Quotation {{quotation_no}} from {{tenant_name}}: ₹{{quotation_total}}",
      `Dear {{client_name}},

Please find quotation {{quotation_no}}.

  Total        ₹{{quotation_total}}
  Valid till   {{valid_till}}

{{quotation_link}}

For any change in scope, call {{owner_name}}.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
    w("Quotation", `Quotation {{quotation_no}} · ₹{{quotation_total}}
Valid till {{valid_till}}
{{quotation_link}}`, ["customer"]),
  ],

  "corp.vendor_statement_ready": [
    w("Statement ready", `Statement for {{period}} is ready.

{{vendor_name}}
Trips {{trip_count}}
Gross ₹{{gross_amount}}
Deductions ₹{{deductions}}
Net payable ₹{{net_payable}}

{{statement_link}}`, ["vendor"]),
    e("Statement ready", "{{vendor_name}}: statement for {{period}}",
      `Dear {{vendor_name}},

Your statement for {{period}} is ready.

  Trips        {{trip_count}}
  Gross        ₹{{gross_amount}}
  Deductions   ₹{{deductions}}
  Net payable  ₹{{net_payable}}

{{statement_link}}

Please raise any dispute within the agreed window.

{{tenant_name}}`, ["vendor"]),
  ],

  "corp.vendor_payment_made": [
    w("Payment released", `Payment released ✅ ₹{{amount}}

{{vendor_name}} · {{period}}
UTR {{utr}}
Paid on {{paid_on}}`, ["vendor"]),
  ],

  /* --------------------------------------------------- GOVERNMENT CONTRACTS */
  "gov.tender_deadline_near": [
    w("Tender closing", `⚠️ Tender closes in {{days_left}} days

{{tender_no}} · {{department}}
{{title}}
Closes {{closes_at}}
EMD ₹{{emd_amount}}
Owner {{owner_name}}`, ["sales_owner", "tenant_admin"]),
    e("Tender closing", "{{tender_no}} closes in {{days_left}} days: {{department}}",
      `Tender {{tender_no}} ({{department}}) closes on {{closes_at}}: {{days_left}} days away.

  Title      {{title}}
  EMD        ₹{{emd_amount}}
  Owner      {{owner_name}}

{{tenant_name}}`, ["sales_owner", "tenant_admin"]),
  ],

  "gov.contract_awarded": [
    w("Contract awarded", `🎉 Contract awarded

{{contract_no}} · {{department}}
{{title}}
Value ₹{{contract_value}}
{{start_date}} to {{end_date}}
{{vehicle_count}} vehicles to deploy`, ["ops", "accounts"]),
    e("Contract awarded", "Awarded: {{contract_no}}: {{department}}",
      `Contract {{contract_no}} has been awarded by {{department}}.

  Title           {{title}}
  Value           ₹{{contract_value}}
  Period          {{start_date}} to {{end_date}}
  Vehicles        {{vehicle_count}}

Deployment planning and vendor allocation should begin now.

{{tenant_name}}`, ["ops", "accounts", "vendor"]),
  ],

  "gov.contract_expiring": [
    e("Contract expiring", "{{contract_no}} expires in {{days_left}} days",
      `Contract {{contract_no}} with {{department}} expires on {{end_date}}:
{{days_left}} days from today. Value ₹{{contract_value}}.

Renewal or re-tender action is needed to avoid a service gap.

{{tenant_name}}`, ["sales_owner", "tenant_admin"]),
    w("Contract expiring", `⚠️ {{contract_no}} ({{department}}) expires {{end_date}}: {{days_left}} days.`, ["sales_owner", "tenant_admin"]),
  ],

  "gov.vendor_doc_expiring": [
    w("Vendor document expiring", `⚠️ {{document_type}} expiring

{{vendor_name}}
{{document_type}} {{document_number}}
Expires {{expires_on}}: {{days_left}} days left.

Please share the renewed copy.`, ["vendor", "compliance"]),
    e("Vendor document expiring", "{{vendor_name}}: {{document_type}} expires in {{days_left}} days",
      `{{document_type}} {{document_number}} for {{vendor_name}} expires on
{{expires_on}}: {{days_left}} days from today.

Vendors with expired documents cannot be allocated against a government
contract, so please collect the renewal before that date.

{{tenant_name}}`, ["compliance"]),
  ],

  "gov.driver_verification_expiring": [
    w("Verification expiring", `⚠️ {{document_type}} expiring

{{driver_name}}: contract {{contract_no}}
Expires {{expires_on}} ({{days_left}} days)

A driver without valid verification cannot be deployed on a government contract.`, ["driver", "vendor", "compliance"]),
  ],

  "gov.vehicle_doc_expiring": [
    w("Vehicle document expiring", `⚠️ {{document_type}} expiring

{{vehicle_number}} · contract {{contract_no}}
{{document_type}} expires {{expires_on}} ({{days_left}} days)
Vendor {{vendor_name}}`, ["vendor", "compliance"]),
    e("Vehicle document expiring", "{{vehicle_number}}: {{document_type}} expires in {{days_left}} days",
      `Vehicle {{vehicle_number}} deployed on contract {{contract_no}} has
{{document_type}} expiring on {{expires_on}}: {{days_left}} days from today.

Vendor: {{vendor_name}}

An expired document on a deployed vehicle is a contract compliance failure, not
just an internal one.

{{tenant_name}}`, ["compliance"]),
  ],

  "gov.logbook_submitted": [
    e("Logbook submitted", "{{contract_no}} logbook for {{period}} submitted",
      `The digital logbook for contract {{contract_no}} ({{department}}) has been
submitted for {{period}}.

  Vehicles     {{vehicle_count}}
  Total KM     {{total_km}}
  Submitted    {{submitted_on}}

{{logbook_link}}

{{tenant_name}}`, ["dept_officer"]),
  ],

  "gov.km_over_limit": [
    w("KM over cap", `⚠️ KM over contract cap

{{vehicle_number}} · {{contract_no}}
{{period}}: {{km_run}} km run vs {{km_cap}} km allowed
Excess {{excess_km}} km · ₹{{excess_charge}}`, ["ops"]),
    e("KM over cap", "{{vehicle_number}} exceeded the KM cap for {{period}}",
      `Vehicle {{vehicle_number}} on contract {{contract_no}} has exceeded its
monthly cap for {{period}}.

  Run          {{km_run}} km
  Allowed      {{km_cap}} km
  Excess       {{excess_km}} km
  Chargeable   ₹{{excess_charge}}

{{tenant_name}}`, ["ops", "dept_officer"]),
  ],

  "gov.invoice_generated": [
    e("Government invoice", "Invoice {{invoice_number}}, {{contract_no}}, {{period}}",
      `Respected Sir / Madam,

Please find invoice {{invoice_number}} against contract {{contract_no}} for
{{period}}.

  Amount     ₹{{invoice_total}}
  Due date   {{due_date}}

{{invoice_link}}

Kindly arrange the payment at your convenience.

{{tenant_name}}`, ["dept_officer", "accounts"]),
    w("Government invoice", `Invoice {{invoice_number}} · {{contract_no}}
{{period}} · ₹{{invoice_total}}
Due {{due_date}}`, ["accounts"]),
  ],

  "gov.invoice_overdue": [
    e("Government invoice overdue", "Reminder: {{invoice_number}} outstanding {{days_overdue}} days",
      `Respected Sir / Madam,

Invoice {{invoice_number}} against contract {{contract_no}} remains outstanding
for {{days_overdue}} days.

  Invoice total   ₹{{invoice_total}}
  Outstanding     ₹{{balance_due}}

We would be grateful if the payment could be processed.

{{tenant_name}} · {{support_email}}`, ["dept_officer", "accounts"]),
    w("Government invoice overdue", `{{invoice_number}} ({{contract_no}}) overdue {{days_overdue}} days · ₹{{balance_due}}`, ["accounts"]),
  ],

  "gov.deduction_applied": [
    w("Deduction applied", `Deduction on {{contract_no}}

{{vendor_name}} · {{period}}
{{deduction_type}}: ₹{{amount}}
Reason: {{reason}}`, ["vendor", "accounts"]),
    e("Deduction applied", "{{deduction_type}} of ₹{{amount}}: {{vendor_name}}",
      `A {{deduction_type}} of ₹{{amount}} has been applied against {{vendor_name}}
for {{period}} on contract {{contract_no}}.

Reason: {{reason}}

Please raise any dispute within the agreed window.

{{tenant_name}}`, ["vendor", "accounts"]),
  ],

  "gov.bg_expiring": [
    w("Bank guarantee expiring", `🚨 BANK GUARANTEE EXPIRING

BG {{bg_number}} · {{bank_name}}
Contract {{contract_no}} · {{department}}
Amount ₹{{bg_amount}}
Expires {{expires_on}}: {{days_left}} DAYS LEFT

An expired BG can forfeit the contract. Renew now.`, ["accounts", "tenant_admin"]),
    e("Bank guarantee expiring", "URGENT: BG {{bg_number}} expires in {{days_left}} days",
      `Bank guarantee {{bg_number}} issued by {{bank_name}} against contract
{{contract_no}} ({{department}}) expires on {{expires_on}}: {{days_left}} days
from today.

  BG amount    ₹{{bg_amount}}

A lapsed bank guarantee can forfeit the contract. Renewal must be initiated with
the bank immediately; the process typically needs two weeks.

{{tenant_name}}`, ["accounts", "tenant_admin"]),
  ],

  "gov.fd_maturing": [
    e("FD maturing", "FD {{fd_number}} matures on {{matures_on}}",
      `Fixed deposit {{fd_number}} with {{bank_name}} (₹{{fd_amount}}) matures on
{{matures_on}}: {{days_left}} days from today. Linked to contract {{contract_no}}.

{{tenant_name}}`, ["accounts"]),
    w("FD maturing", `FD {{fd_number}} ({{bank_name}}) ₹{{fd_amount}} matures {{matures_on}}: {{days_left}} days.`, ["accounts"]),
  ],

  /* ----------------------------------------------------- ENTERPRISE CORE */
  // R7: the office can no longer type a renter's signature, so this code is the
  // only way an agreement gets signed. It must exist for every company by default.
  "rental.agreement_otp": [
    sm("Agreement signing code", `{{otp}} is your code to sign rental agreement {{reservation_no}} with {{tenant_name}}. Valid for {{valid_minutes}} minutes. Share it only with the rental desk in person.`, ["customer"]),
    w("Agreement signing code", `{{otp}} is your code to sign rental agreement {{reservation_no}} with {{tenant_name}}.

It is valid for {{valid_minutes}} minutes. Read it out only to the rental desk, in person.`, ["customer"]),
  ],
  "core.login_locked": [
    w("Console account locked", `Security alert from {{tenant_name}}

The console account {{email}} was locked after {{attempts}} failed sign-ins (from {{ip}}).
It unlocks by itself after {{locked_minutes}} minutes, or an admin can unlock it in Settings > Sign-in security.

If this was not your team, change that password.`, ["tenant_admin"]),
    e("Console account locked", "Account {{email}} locked after {{attempts}} failed sign-ins",
      `The console account {{email}} was locked after {{attempts}} failed sign-ins from {{ip}}.

It unlocks by itself after {{locked_minutes}} minutes, or an admin can unlock it in Settings > Sign-in security.
If this was not your team, change that password.`, ["tenant_admin"]),
  ],
  "core.vehicle_doc_expiring": [
    w("Vehicle document expiring", `⚠️ {{vehicle_number}}: {{document_type}} expiring

{{document_type}} {{document_number}}
Expires {{expires_on}} ({{days_left}} days)
Owner {{owner_name}}

The vehicle is blocked from assignment once this lapses.`, ["vendor", "compliance"]),
    e("Vehicle document expiring", "{{vehicle_number}}: {{document_type}} expires in {{days_left}} days",
      `Vehicle {{vehicle_number}} has {{document_type}} {{document_number}} expiring on
{{expires_on}}: {{days_left}} days from today.

  Owner    {{owner_name}}
  Vendor   {{vendor_name}}

Compliance blocks assignment automatically on expiry.

{{tenant_name}}`, ["compliance"]),
  ],

  "core.driver_doc_expiring": [
    w("Driver document expiring", `⚠️ {{document_type}} expiring

{{driver_name}}
{{document_type}} {{document_number}}
Expires {{expires_on}} ({{days_left}} days)

Please send the renewed copy: you will be blocked from trips once it lapses.`, ["driver", "compliance"]),
    e("Driver document expiring", "{{driver_name}}: {{document_type}} expires in {{days_left}} days",
      `Driver {{driver_name}} ({{driver_phone}}) has {{document_type}}
{{document_number}} expiring on {{expires_on}}: {{days_left}} days from today.

Compliance blocks assignment automatically on expiry.

{{tenant_name}}`, ["compliance"]),
  ],

  "core.customer_created": [
    w("Welcome", `Welcome to {{tenant_name}}, {{customer_name}} 🎉

Your account is active.
Segment {{segment}} · {{credit_days}} day terms
Account manager {{account_manager}}

{{portal_link}}`, ["customer"]),
    e("Welcome", "Welcome to {{tenant_name}}, {{customer_name}}",
      `Hi {{customer_name}},

Your account with {{tenant_name}} is now active.

  Segment           {{segment}}
  GSTIN             {{gstin}}
  Payment terms     {{credit_days}} days
  Account manager   {{account_manager}}

{{portal_link}}

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],

  "core.tariff_changed": [
    e("Tariff changed", "Tariff changed: {{tariff_name}} ({{vehicle_type}})",
      `{{tariff_name}} for {{vehicle_type}} changed from ₹{{old_rate}} to ₹{{new_rate}},
effective {{effective_from}}.

Changed by {{changed_by}}.

Live quotes on the website use this immediately.

{{tenant_name}}`, ["ops", "accounts"]),
    w("Tariff changed", `Tariff updated: {{tariff_name}} {{vehicle_type}}
₹{{old_rate}} → ₹{{new_rate}} from {{effective_from}}
by {{changed_by}}`, ["ops", "accounts"]),
  ],

  "core.compliance_breach": [
    w("Compliance breach", `🚫 {{subject_type}} blocked

{{subject_name}}
Reason: {{reason}}
{{document_type}} expired {{expired_on}}
Blocked {{blocked_on}}

Do not assign until cleared.`, ["ops", "vendor", "compliance"]),
    e("Compliance breach", "{{subject_name}} blocked: {{reason}}",
      `{{subject_type}} {{subject_name}} has been blocked from assignment.

  Reason        {{reason}}
  Document      {{document_type}}
  Expired on    {{expired_on}}
  Blocked on    {{blocked_on}}

{{tenant_name}}`, ["ops", "compliance"]),
  ],

  "core.security_event": [
    e("Security event", "Security: {{event_type}}: {{user_name}}",
      `A security-relevant event was recorded on your workspace.

  Event       {{event_type}}
  User        {{user_name}} ({{user_email}})
  IP          {{ip_address}}
  Device      {{device}}
  When        {{occurred_at}}

If this was not expected, review access under Roles & Access immediately.

{{tenant_name}}`, ["tenant_admin"]),
    w("Security event", `🔐 {{event_type}}
{{user_name}} ({{user_email}})
{{ip_address}} · {{device}}
{{occurred_at}}`, ["tenant_admin"]),
  ],

  "core.plan_limit_near": [
    w("Plan limit near", `You are at {{usage_pct}}% of your {{meter_name}} limit.

{{used}} of {{included}} used on {{plan_name}}.
Upgrade: {{upgrade_link}}`, ["tenant_admin"]),
    e("Plan limit near", "{{usage_pct}}% of your {{meter_name}} limit used",
      `Your workspace has used {{used}} of {{included}} {{meter_name}} on the
{{plan_name}} plan: {{usage_pct}}%.

Usage beyond the included limit is billed at the overage rate. To change plan:
{{upgrade_link}}

{{tenant_name}}`, ["tenant_admin"]),
  ],

  "core.plan_invoice_due": [
    e("Subscription invoice", "Subscription invoice {{invoice_number}}: ₹{{invoice_total}}",
      `Your {{plan_name}} subscription invoice for {{period}} is ready.

  Invoice     {{invoice_number}}
  Amount      ₹{{invoice_total}}
  Due         {{due_date}}

{{pay_link}}

{{tenant_name}}`, ["tenant_admin", "accounts"]),
    w("Subscription invoice", `Subscription invoice {{invoice_number}}
{{period}} · ₹{{invoice_total}}
Due {{due_date}}
{{pay_link}}`, ["tenant_admin"]),
  ],

  "core.plan_expiring": [
    e("Subscription expiring", "Your {{plan_name}} plan expires in {{days_left}} days",
      `Your {{plan_name}} subscription expires on {{expires_on}}: {{days_left}} days
from today.

Renew here: {{renew_link}}

{{tenant_name}}`, ["tenant_admin"]),
    w("Subscription expiring", `{{plan_name}} expires {{expires_on}} ({{days_left}} days).
Renew: {{renew_link}}`, ["tenant_admin"]),
  ],

  "core.user_invited": [
    e("You have been invited", "You have been added to {{tenant_name}} on Zenia",
      `Hi {{user_name}},

{{invited_by}} has added you to {{tenant_name}} as {{role_name}}.

Set your password to sign in: {{set_password_link}}

{{tenant_name}}`, ["invited_user"]),
    w("You have been invited", `You have been added to {{tenant_name}} as {{role_name}} by {{invited_by}}.
Set your password: {{set_password_link}}`, ["invited_user"]),
  ],

  /* ------------------------------------------------- RIDER PORTAL (email) */
  "rider.welcome": [
    e("Welcome to the rider portal", "Welcome to {{tenant_name}}: your rides, one place",
      `Hi {{rider_name}},

Welcome to {{tenant_name}}! Your rider account is ready.

From your portal you can book a cab, track every trip, download GST
invoices, and manage your saved places: all in one login.

If you haven't yet, verify your email with the code we sent in a separate
message, then sign in and take it for a spin.

Need anything? We're at {{support_phone}}.

Happy travels,
{{tenant_name}}`, ["customer"]),
  ],
  "rider.verify_email": [
    e("Verify your email", "{{otp}} is your {{tenant_name}} verification code",
      `Hi {{rider_name}},

Your verification code is:

    {{otp}}

It works for the next {{valid_minutes}} minutes. Enter it on the portal to
activate your account.

Didn't create an account with {{tenant_name}}? Ignore this email and
nothing happens.`, ["customer"]),
  ],
  "rider.password_reset": [
    e("Reset your password", "{{otp}} is your {{tenant_name}} password reset code",
      `Hi {{rider_name}},

Use this code to set a new password:

    {{otp}}

It works for the next {{valid_minutes}} minutes. If you didn't ask for a
reset, you can safely ignore this: your password stays as it is.`, ["customer"]),
  ],
  "rider.booking_received": [
    e("Booking received", "Booking {{booking_id}} received: we're on it",
      `Hi {{rider_name}},

We've received your booking. Here's what we have:

Booking ID: {{booking_id}}
Trip: {{trip_type}}
Pickup: {{pickup_address}}
Drop: {{drop_address}}
Date: {{travel_date}} · {{pickup_time}}
Vehicle: {{vehicle_type}}

Our team is confirming your fare and cab now: you'll get a confirmation
with the final amount shortly. Questions? {{support_phone}}.

{{tenant_name}}`, ["customer"]),
  ],
  "rider.invoice_email": [
    e("Your invoice", "Invoice for booking {{booking_id}}: {{tenant_name}}",
      `Hi {{rider_name}},

Here's the summary for booking {{booking_id}} ({{travel_date}}):

Invoice total: ₹{{invoice_total}}
GST included: ₹{{gst_amount}}
Paid: ₹{{amount_paid}}
Balance due: ₹{{balance_due}}

Download the PDF anytime from your portal → Invoices.

{{tenant_name}}`, ["customer"]),
  ],

  /* ------------------------------------- RIDER PORTAL: booking journey (RP3) */
  "rider.booking_confirmed": [
    e("Fare confirmed", "Booking {{booking_id}} confirmed: ₹{{grand_total}}",
      `Hi {{rider_name}},

Your booking is confirmed. Here's the final word:

Booking ID: {{booking_id}}
Trip: {{trip_type}} · {{travel_date}} at {{pickup_time}}
Pickup: {{pickup_address}}
Drop: {{drop_address}}

Fare: ₹{{grand_total}} (GST ₹{{gst_amount}} included)
Paid so far: ₹{{amount_paid}}
Balance: ₹{{balance_due}}

Driver details land in your inbox before pickup. Track everything at
{{portal_link}}.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],
  "rider.driver_assigned": [
    e("Driver assigned", "Your driver for {{travel_date}}: booking {{booking_id}}",
      `Hi {{rider_name}},

Your cab is set for {{travel_date}} at {{pickup_time}}.

Driver: {{driver_name}} · {{driver_phone}}
Vehicle: {{vehicle_model}} · {{vehicle_number}}
Pickup: {{pickup_address}}

Their number works on call and WhatsApp. Trip details are always at
{{portal_link}}.

Safe travels,
{{tenant_name}}`, ["customer"]),
  ],
  "rider.trip_completed": [
    e("Trip completed", "Trip {{booking_id}} completed: thanks for riding with us",
      `Hi {{rider_name}},

Your trip on {{travel_date}} is complete. The tally:

Total fare: ₹{{grand_total}}
Paid: ₹{{amount_paid}}
Balance: ₹{{balance_due}}

Your GST tax invoice is ready in the portal → Invoices: view it, download
the PDF, or have it emailed to you: {{portal_link}}

We'd love to have you again.
{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],
  "rider.booking_cancelled": [
    e("Booking cancelled", "Booking {{booking_id}} cancelled",
      `Hi {{rider_name}},

Your booking {{booking_id}} for {{travel_date}} has been cancelled.

Reason: {{cancel_reason}}
Refund due: ₹{{refund_amount}}
Expected in: {{refund_eta}}

If this cancellation is a surprise, call us right away at {{support_phone}}.

{{tenant_name}}`, ["customer"]),
  ],
  "rider.payment_received": [
    e("Payment received", "₹{{amount}} received for booking {{booking_id}}",
      `Hi {{rider_name}},

We've received your payment. Thank you!

Booking: {{booking_id}}
Amount: ₹{{amount}} via {{payment_mode}}
Reference: {{reference}}
Balance remaining: ₹{{balance_due}}

Your receipt and invoice live in the portal: {{portal_link}}

{{tenant_name}}`, ["customer"]),
  ],
  "rider.refund_processed": [
    e("Refund sent", "Your refund of ₹{{refund_amount}} is on its way",
      `Hi {{rider_name}},

Your refund for booking {{booking_id}} has been sent.

Amount: ₹{{refund_amount}}
Sent on: {{refunded_on}}
Bank reference (UTR): {{utr}}

Quote the UTR to your bank if it hasn't appeared within a few working days.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],
  "rider.abandoned_quote": [
    e("Your quote is waiting", "Your {{from_city}} → {{to_city}} cab is one tap away",
      `Hi {{rider_name}},

You priced this trip a little while ago:

{{from_city}} → {{to_city}} · {{trip_type}}
Travel date: {{travel_date}}
Quoted fare: ₹{{quoted_fare}}

Cabs for {{travel_date}} get taken: pick yours while the fare holds:
{{resume_link}}

Prefer to talk? {{support_phone}} and we'll set it up for you.

{{tenant_name}}`, ["customer"]),
  ],
  "rider.abandoned_quote_24h": [
    e("Still thinking it over?", "Still need that {{from_city}} → {{to_city}} cab?",
      `Hi {{rider_name}},

Yesterday you checked a fare with us:

{{from_city}} → {{to_city}} · {{trip_type}} · {{travel_date}}
Quoted: ₹{{quoted_fare}}

The trip is still saved, finish it here: {{resume_link}}

If your plans changed, no problem at all; this is the last nudge from us.
And if something held you back, tell us at {{support_phone}}: we fix things.

{{tenant_name}}`, ["customer"]),
  ],
};

/* ===================================================================== */
/* QA-2026-11: templates for every event that is emitted in code but had
 * none (each emit wrote a skipped_no_template row: rental.gps_alert alone
 * logged 2,624), the new lifecycle contract keys, in-app copies for events
 * whose default channels include in-app, and the SMS DLT pack.
 *
 * SMS and DLT: under Indian DLT rules a transactional SMS must match an
 * approved template exactly, with only the variables changing. Each sm()
 * below carries, in the comment above it, the text to register with the
 * operator (##var## form). The body is that same text with our {{variables}}
 * in the SAME ORDER, so the positional mapping is simply body order:
 * VAR1/var1 is the first {{variable}} in the body, VAR2 the second, and so
 * on (variable_map is derived from the body when the row is seeded). Bind the
 * approved DLT template id and sender header in the template editor before
 * switching SMS to live.
 */
const ia = (name, body, rd) => ({ channel: "inapp", name, body, roles: rd });

const EXTRA = {
  /* ------------------------------------------------------------ FLEET OPS */
  "fleet.enquiry_followup_due": [
    w("Enquiry waiting (ops)", `⏰ Enquiry #{{enquiry_id}} has waited {{minutes_waiting}} minutes

{{customer_name}} · {{customer_phone}}
{{from_city}} → {{to_city}} · ₹{{quoted_fare}}

Call them back now.`, ["ops"]),
    ia("Enquiry waiting (ops)", `Enquiry #{{enquiry_id}} from {{customer_name}} ({{customer_phone}}) has waited {{minutes_waiting}} minutes: {{from_city}} to {{to_city}}, ₹{{quoted_fare}}.`, ["ops"]),
    e("Enquiry waiting (ops)", "Enquiry #{{enquiry_id}} still uncontacted after {{minutes_waiting}} minutes",
      `Enquiry #{{enquiry_id}} has not been called back yet.

  Name     {{customer_name}}
  Phone    {{customer_phone}}
  Route    {{from_city}} → {{to_city}}
  Fare     ₹{{quoted_fare}}
  Waiting  {{minutes_waiting}} minutes

{{tenant_name}}`, ["ops"]),
  ],
  "fleet.trip_completed": [
    w("Trip completed", `Trip completed ✅
{{booking_id}} · {{tenant_name}}

Distance {{distance_km}} km
Total ₹{{grand_total}} · Balance ₹{{balance_due}}

How was it? {{feedback_link}}
Help: {{support_phone}}`, ["customer"]),
    // DLT: ##tenant##: Trip ##id## completed, ##km## km. Total Rs##total##, balance Rs##bal##. Thank you.
    sm("Trip completed (DLT)", `{{tenant_name}}: Trip {{booking_id}} completed, {{distance_km}} km. Total Rs{{grand_total}}, balance Rs{{balance_due}}. Thank you.`, ["customer"]),
  ],
  "fleet.driver_payout_made": [
    w("Payout made", `Payment sent 💸
{{tenant_name}} paid you ₹{{amount}} on {{paid_on}}.
UTR {{utr}}
For {{trip_ref}}`, ["driver"]),
    e("Payout made", "₹{{amount}} paid to you by {{tenant_name}}",
      `Hi {{driver_name}},

{{tenant_name}} has paid you ₹{{amount}} on {{paid_on}}.

  UTR   {{utr}}
  For   {{trip_ref}}

{{tenant_name}} · {{support_phone}}`, ["driver"]),
    // DLT: ##tenant##: Rs##amt## paid to you on ##date##, UTR ##utr##, for ##ref##.
    sm("Payout made (DLT)", `{{tenant_name}}: Rs{{amount}} paid to you on {{paid_on}}, UTR {{utr}}, for {{trip_ref}}.`, ["driver"]),
  ],
  // DLT pack rows that reuse existing fleet events
  "fleet.booking_confirmed": [
    // DLT: ##tenant##: Booking ##id## confirmed. ##from## to ##to## on ##date## ##time##. Paid Rs##paid##, balance Rs##bal##. Help ##phone##
    sm("Booking confirmed (DLT)", `{{tenant_name}}: Booking {{booking_id}} confirmed. {{from_city}} to {{to_city}} on {{travel_date}} {{pickup_time}}. Paid Rs{{amount_paid}}, balance Rs{{balance_due}}. Help {{support_phone}}`, ["customer"]),
  ],
  "fleet.driver_assigned": [
    // DLT: ##tenant##: Driver ##driver## ##dphone##, cab ##veh## assigned for ##date## ##time##. Booking ##id##.
    sm("Driver assigned (DLT)", `{{tenant_name}}: Driver {{driver_name}} {{driver_phone}}, cab {{vehicle_number}} assigned for {{travel_date}} {{pickup_time}}. Booking {{booking_id}}.`, ["customer"]),
  ],
  "fleet.pickup_reminder": [
    // DLT: ##tenant##: Reminder, pickup at ##time## from ##addr##. Driver ##driver## ##dphone##, cab ##veh##.
    sm("Pickup reminder (DLT)", `{{tenant_name}}: Reminder, pickup at {{pickup_time}} from {{pickup_address}}. Driver {{driver_name}} {{driver_phone}}, cab {{vehicle_number}}.`, ["customer"]),
  ],
  "fleet.trip_started": [
    w("Trip started", `Your trip {{booking_id}} has started 🚗
Driver {{driver_name}} · {{driver_phone}}
Cab {{vehicle_number}}
Help: {{support_phone}}`, ["customer"]),
    // DLT: ##tenant##: Trip ##id## started with ##driver## in ##veh##. Track/help: ##phone##
    sm("Trip started (DLT)", `{{tenant_name}}: Trip {{booking_id}} started with {{driver_name}} in {{vehicle_number}}. Track/help: {{support_phone}}`, ["customer"]),
  ],
  "fleet.booking_cancelled": [
    // DLT: ##tenant##: Booking ##id## for ##date## cancelled. Refund Rs##refund## (##pct##%) in ##eta##.
    sm("Booking cancelled (DLT)", `{{tenant_name}}: Booking {{booking_id}} for {{travel_date}} cancelled. Refund Rs{{refund_amount}} ({{refund_pct}}%) in {{refund_eta}}.`, ["customer"]),
  ],
  "fleet.refund_processed": [
    // DLT: ##tenant##: Refund Rs##amt## for booking ##id## processed, UTR ##utr##.
    sm("Refund processed (DLT)", `{{tenant_name}}: Refund Rs{{refund_amount}} for booking {{booking_id}} processed, UTR {{utr}}.`, ["customer"]),
  ],
  "fleet.invoice_generated": [
    // DLT: ##tenant##: Invoice ##inv## of Rs##total## dated ##date## is due ##due##. View: ##link##
    sm("Invoice raised (DLT)", `{{tenant_name}}: Invoice {{invoice_number}} of Rs{{invoice_total}} dated {{invoice_date}} is due {{due_date}}. View: {{invoice_link}}`, ["customer"]),
  ],
  "fleet.payment_received": [
    // DLT: ##tenant##: Received Rs##amt## via ##mode## ref ##ref## for ##id##. Balance Rs##bal##.
    sm("Payment received (DLT)", `{{tenant_name}}: Received Rs{{amount}} via {{payment_mode}} ref {{reference}} for {{booking_id}}. Balance Rs{{balance_due}}.`, ["customer"]),
  ],
  "fleet.quote_sent": [
    // DLT: ##tenant##: Your ##from## to ##to## fare Rs##fare## (##veh##). Pay advance Rs##adv##: ##link## valid till ##till##
    sm("Payment link (DLT)", `{{tenant_name}}: Your {{from_city}} to {{to_city}} fare Rs{{quoted_fare}} ({{vehicle_type}}). Pay advance Rs{{advance_amount}}: {{payment_link}} valid till {{valid_till}}`, ["customer"]),
  ],
  "fleet.driver_blocked": [
    // DLT: ##tenant##: Your driver account is blocked on ##date##. Reason: ##reason##. Call ##phone##.
    sm("Driver blocked (DLT)", `{{tenant_name}}: Your driver account is blocked on {{blocked_on}}. Reason: {{reason}}. Call {{support_phone}}.`, ["driver"]),
  ],

  /* ------------------------------------------------------------ CORPORATE */
  "corp.trip_requested": [
    w("Trip requested (ops)", `New corporate trip request 🔔
{{client_name}} · {{trip_code}}
Guest {{guest_name}}
{{trip_date}} {{trip_time}} · {{service_type}}
From {{pickup_address}}
To {{drop_address}}`, ["travel_desk", "ops"]),
    e("Trip requested", "Trip {{trip_code}} requested for {{trip_date}}",
      `A corporate trip was requested.

  Client    {{client_name}}
  Trip      {{trip_code}}
  Guest     {{guest_name}}
  When      {{trip_date}} {{trip_time}}
  Service   {{service_type}}
  From      {{pickup_address}}
  To        {{drop_address}}

{{tenant_name}}`, ["travel_desk", "ops"]),
  ],
  "corp.trip_awaiting_driver": [
    w("Trip unassigned (ops)", `⚠️ No driver yet for {{trip_code}}
{{client_name}} · guest {{guest_name}}
{{trip_date}} {{trip_time}}: {{hours_to_pickup}} h to pickup.
Assign a driver now.`, ["ops"]),
    ia("Trip unassigned (ops)", `No driver yet for {{trip_code}} ({{client_name}}, guest {{guest_name}}) on {{trip_date}} {{trip_time}}: {{hours_to_pickup}} h to pickup.`, ["ops"]),
  ],
  "corp.trip_assigned": [
    // DLT: ##tenant##: Driver ##driver## ##dphone##, cab ##veh## assigned for ##date## ##time##. Booking ##id##.
    sm("Driver assigned (DLT)", `{{tenant_name}}: Driver {{driver_name}} {{driver_phone}}, cab {{vehicle_number}} assigned for {{trip_date}} {{reporting_time}}. Booking {{trip_code}}.`, ["guest"]),
  ],
  "corp.trip_closed": [
    // DLT (corporate variant, no balance): ##tenant##: Trip ##id## completed, ##km## km. Total Rs##total##. Thank you.
    sm("Trip closed (DLT)", `{{tenant_name}}: Trip {{trip_code}} completed, {{distance_km}} km. Total Rs{{final_billing}}. Thank you.`, ["guest"]),
  ],
  "corp.duty_slip_issued": [
    // DLT: ##tenant##: Duty slip for ##code## (guest ##guest##). Report ##time## at ##addr##. ##link##
    sm("Duty slip (DLT)", `{{tenant_name}}: Duty slip for {{trip_code}} (guest {{guest_name}}). Report {{reporting_time}} at {{pickup_address}}. {{slip_url}}`, ["driver"]),
  ],
  "corp.client_onboarded": [
    // DLT: Welcome to ##tenant##, ##name##. Your account is active. Portal: ##link##. Support ##phone##
    sm("Welcome (DLT)", `Welcome to {{tenant_name}}, {{client_name}}. Your account is active. Portal: {{portal_link}}. Support {{support_phone}}`, ["travel_desk"]),
  ],
  "corp.invoice_generated": [
    // DLT: ##tenant##: Invoice ##inv## of Rs##total## dated ##date## is due ##due##. View: ##link##
    sm("Invoice raised (DLT)", `{{tenant_name}}: Invoice {{invoice_number}} of Rs{{invoice_total}} dated {{invoice_date}} is due {{due_date}}. View: {{invoice_link}}`, ["accounts", "travel_desk"]),
  ],
  "corp.invoice_overdue": [
    // DLT: ##tenant##: Invoice ##inv## Rs##bal## is ##days## days overdue (due ##due##). Please pay.
    sm("Invoice overdue (DLT)", `{{tenant_name}}: Invoice {{invoice_number}} Rs{{balance_due}} is {{days_overdue}} days overdue (due {{due_date}}). Please pay.`, ["accounts", "travel_desk"]),
  ],
  "corp.payment_received": [
    // DLT (corporate variant, no mode): ##tenant##: Received Rs##amt## ref ##ref## for ##id##. Balance Rs##bal##.
    sm("Payment received (DLT)", `{{tenant_name}}: Received Rs{{amount}} ref {{reference}} for {{invoice_number}}. Balance Rs{{balance_due}}.`, ["accounts"]),
  ],
  "corp.trip_cancelled": [
    w("Trip cancelled", `Trip {{trip_code}} cancelled ❌
{{client_name}} · guest {{guest_name}}
Was on {{trip_date}} {{reporting_time}} from {{pickup_address}}
Reason: {{cancel_reason}}

Questions? {{support_phone}}`, ["guest", "travel_desk"]),
    w("Trip cancelled (driver)", `Duty cancelled ❌
Trip {{trip_code}} on {{trip_date}} {{reporting_time}}
Guest {{guest_name}} · {{pickup_address}}
Do not report for this duty. Reason: {{cancel_reason}}`, ["driver"]),
    e("Trip cancelled", "Trip {{trip_code}} on {{trip_date}} is cancelled",
      `Trip {{trip_code}} for {{client_name}} has been cancelled.

  Guest     {{guest_name}}
  Was on    {{trip_date}} {{reporting_time}}
  Pickup    {{pickup_address}}
  Reason    {{cancel_reason}}
  By        {{cancelled_by}}

{{tenant_name}} · {{support_phone}}`, ["guest", "travel_desk"]),
    // DLT: ##tenant##: Trip ##id## on ##date## is cancelled. Reason: ##reason##. Help ##phone##
    sm("Trip cancelled (DLT)", `{{tenant_name}}: Trip {{trip_code}} on {{trip_date}} is cancelled. Reason: {{cancel_reason}}. Help {{support_phone}}`, ["guest", "driver"]),
  ],
  "corp.trip_reassigned": [
    w("Trip reassigned (desk)", `Cab changed for trip {{trip_code}} 🚗
{{trip_date}} {{reporting_time}} · guest {{guest_name}}
New driver {{driver_name}} · {{driver_phone}}
Cab {{vehicle_number}}
Pickup {{pickup_address}}`, ["travel_desk", "guest"]),
    w("Trip reassigned (driver)", `New duty for you 🚗
Trip {{trip_code}} · {{trip_date}} {{reporting_time}}
Guest {{guest_name}}
Pickup {{pickup_address}}
Duty slip: {{slip_url}}`, ["driver"]),
    w("Trip taken off you (driver)", `Duty changed ❌
Trip {{trip_code}} on {{trip_date}} {{reporting_time}} now goes to another driver.
Do not report for it. Questions? {{support_phone}}`, ["previous_driver"]),
    e("Trip reassigned (desk)", "Trip {{trip_code}}: new driver {{driver_name}}",
      `Trip {{trip_code}} for {{client_name}} now has a different driver.

  Guest        {{guest_name}}
  When         {{trip_date}} {{reporting_time}}
  Pickup       {{pickup_address}}
  New driver   {{driver_name}} ({{driver_phone}})
  Cab          {{vehicle_number}}
  Was          {{previous_driver_name}} {{previous_vehicle}}

{{tenant_name}} · {{support_phone}}`, ["travel_desk", "guest"]),
    // DLT: ##tenant##: Trip ##id## now has driver ##driver## ##dphone##, cab ##veh## for ##date## ##time##.
    sm("Trip reassigned (DLT)", `{{tenant_name}}: Trip {{trip_code}} now has driver {{driver_name}} {{driver_phone}}, cab {{vehicle_number}} for {{trip_date}} {{reporting_time}}.`, ["travel_desk", "guest"]),
  ],
  "corp.trip_declined": [
    w("Driver declined", `⚠️ Driver declined {{trip_code}}
{{driver_name}} · {{driver_phone}} · {{vehicle_number}}
Guest {{guest_name}} · {{trip_date}} from {{pickup_address}}
Reason: {{reason}}
Another driver will be assigned.`, ["travel_desk", "ops"]),
    ia("Driver declined (ops)", `{{driver_name}} declined trip {{trip_code}} (guest {{guest_name}}, {{trip_date}}). Reason: {{reason}}. Assign another driver.`, ["ops", "travel_desk"]),
    e("Driver declined", "Driver declined trip {{trip_code}}: reassign it",
      `{{driver_name}} ({{driver_phone}}, {{vehicle_number}}) declined trip {{trip_code}}.

  Guest    {{guest_name}}
  When     {{trip_date}}
  Pickup   {{pickup_address}}
  Reason   {{reason}}

Another driver will be assigned.
{{tenant_name}}`, ["travel_desk", "ops"]),
  ],
  "corp.client_password_reset": [
    e("Client portal reset code", "{{otp}} is your {{tenant_name}} client portal reset code",
      `Hi {{user_name}},

Use this code to set a new password for the {{tenant_name}} client portal:

    {{otp}}

It works for the next {{valid_minutes}} minutes. If you did not ask for it, ignore this email: your password stays as it is.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],

  /* ----------------------------------------------------------- GOVERNMENT */
  "gov.invoice_overdue": [
    // DLT (government variant, no due date): ##tenant##: Invoice ##inv## Rs##bal## is ##days## days overdue. Please pay.
    sm("Invoice overdue (DLT)", `{{tenant_name}}: Invoice {{invoice_number}} Rs{{balance_due}} is {{days_overdue}} days overdue. Please pay.`, ["dept_officer", "accounts"]),
  ],

  /* ---------------------------------------------------- EMPLOYEE TRANSPORT */
  "etms.roster_published": [
    w("Roster published", `Hi {{employee_name}}, your {{period}} cab roster is out 🗓️
{{shift_count}} shifts booked.
See it here: {{roster_link}}`, ["employee"]),
    e("Roster published", "Your {{period}} cab roster from {{tenant_name}}",
      `Hi {{employee_name}},

Your cab roster for {{period}} is published: {{shift_count}} shifts.

See it here: {{roster_link}}

{{tenant_name}} transport desk · {{support_phone}}`, ["employee"]),
  ],
  "etms.shift_changed": [
    w("Shift changed", `Hi {{employee_name}}, your shift on {{shift_date}} changed.
Was {{old_shift}}, now {{new_shift}}.
New pickup time {{pickup_time}}.`, ["employee"]),
    e("Shift changed", "Your shift on {{shift_date}} changed",
      `Hi {{employee_name}},

Your shift on {{shift_date}} changed from {{old_shift}} to {{new_shift}}.
New pickup time: {{pickup_time}}.

{{tenant_name}} transport desk · {{support_phone}}`, ["employee"]),
  ],
  "etms.cab_allocated": [
    w("Cab allocated", `Hi {{employee_name}}, your cab for {{shift_date}} 🚗
Pickup {{pickup_time}} at {{pickup_point}}
Driver {{driver_name}} · {{driver_phone}}
Cab {{vehicle_number}}
With {{co_passengers}}`, ["employee"]),
    e("Cab allocated", "Your cab for {{shift_date}}: {{vehicle_number}} at {{pickup_time}}",
      `Hi {{employee_name}},

  Date       {{shift_date}}
  Pickup     {{pickup_time}} at {{pickup_point}}
  Driver     {{driver_name}} ({{driver_phone}})
  Cab        {{vehicle_number}}
  With       {{co_passengers}}

{{tenant_name}} transport desk · {{support_phone}}`, ["employee"]),
  ],
  "etms.no_show": [
    w("No-show", `Hi {{employee_name}}, the cab waited {{waited_minutes}} minutes at {{pickup_point}} ({{pickup_time}}, {{shift_date}}) and has left.
Call the transport desk: {{support_phone}}`, ["employee"]),
    w("No-show (desk)", `No-show: {{employee_name}}
{{shift_date}} {{pickup_time}} at {{pickup_point}}
Cab waited {{waited_minutes}} minutes.`, ["travel_desk"]),
    e("No-show", "No-show: {{employee_name}} on {{shift_date}}",
      `{{employee_name}} did not board on {{shift_date}}.

  Pickup   {{pickup_time}} at {{pickup_point}}
  Waited   {{waited_minutes}} minutes

{{tenant_name}}`, ["travel_desk", "employee"]),
  ],
  "etms.boarded": [
    w("Boarded", `{{employee_name}} boarded {{vehicle_number}} at {{boarded_at}} ({{route_name}}).`, ["employee", "travel_desk"]),
    e("Boarded", "{{employee_name}} boarded at {{boarded_at}}",
      `{{employee_name}} boarded cab {{vehicle_number}} on route {{route_name}} at {{boarded_at}}.

{{tenant_name}}`, ["employee", "travel_desk"]),
  ],
  "etms.dropped": [
    w("Dropped", `{{employee_name}} was dropped at {{dropped_at}} by {{vehicle_number}} ({{route_name}}). Reached safely ✅`, ["employee", "travel_desk"]),
    e("Dropped", "{{employee_name}} dropped at {{dropped_at}}",
      `{{employee_name}} was dropped by cab {{vehicle_number}} on route {{route_name}} at {{dropped_at}}.

{{tenant_name}}`, ["employee", "travel_desk"]),
  ],
  "etms.monthly_invoice": [
    w("Transport invoice", `{{tenant_name}}: transport invoice {{invoice_number}} for {{period}}
{{trip_count}} trips · {{employee_count}} employees
Total ₹{{invoice_total}}
{{invoice_link}}`, ["accounts"]),
    e("Transport invoice", "Transport invoice {{invoice_number}} for {{period}}",
      `Dear {{client_name}} accounts team,

Please find the employee transport invoice for {{period}}.

  Invoice     {{invoice_number}}
  Trips       {{trip_count}}
  Employees   {{employee_count}}
  Total       ₹{{invoice_total}}

View it here: {{invoice_link}}

{{tenant_name}} · {{support_email}}`, ["accounts"]),
  ],
  "etms.otp_boarding": [
    w("Boarding code", `{{otp}} is your boarding code for cab {{vehicle_number}} with {{driver_name}}.
Valid for {{valid_minutes}} minutes. Tell it only to your driver.`, ["employee"]),
    // DLT: ##otp## is your boarding code for cab ##veh##. Valid ##mins## min. Share only with your driver. ##tenant##
    sm("Boarding code (DLT)", `{{otp}} is your boarding code for cab {{vehicle_number}}. Valid {{valid_minutes}} min. Share only with your driver. {{tenant_name}}`, ["employee"]),
  ],
  "etms.sos_raised": [
    w("SOS raised", `🚨 SOS from {{employee_name}} ({{employee_phone}})
Cab {{vehicle_number}} · driver {{driver_name}} {{driver_phone}}
Raised {{raised_at}}
Location: {{location_link}}
Call them NOW.`, ["ops", "travel_desk", "emergency_contact"]),
    ia("SOS raised", `SOS from {{employee_name}} ({{employee_phone}}) in cab {{vehicle_number}}, driver {{driver_name}} {{driver_phone}}, at {{raised_at}}. Location: {{location_link}}`, ["ops", "travel_desk"]),
    // DLT: SOS: ##name## ##phone## in cab ##veh## (driver ##driver## ##dphone##). Location ##link## ##tenant##
    sm("SOS raised (DLT)", `SOS: {{employee_name}} {{employee_phone}} in cab {{vehicle_number}} (driver {{driver_name}} {{driver_phone}}). Location {{location_link}} {{tenant_name}}`, ["ops", "travel_desk", "emergency_contact"]),
    e("SOS raised", "SOS: {{employee_name}} in cab {{vehicle_number}}",
      `An SOS was raised at {{raised_at}}.

  Employee   {{employee_name}} ({{employee_phone}})
  Cab        {{vehicle_number}}
  Driver     {{driver_name}} ({{driver_phone}})
  Location   {{location_link}}

Call them now.
{{tenant_name}}`, ["ops", "travel_desk"]),
  ],

  /* ------------------------------------------------------- VEHICLE RENTAL */
  "rental.booking_confirmed": [
    w("Rental confirmed", `Your rental is confirmed ✅
{{reservation_no}} · {{tenant_name}}

{{vehicle_model}}
Pickup {{pickup_at}} at {{pickup_location}}
Return {{return_at}}
Total ₹{{total_amount}} · Deposit ₹{{deposit}}

Bring your licence and ID. Help: {{support_phone}}`, ["customer"]),
    e("Rental confirmed", "Rental {{reservation_no}} confirmed: {{vehicle_model}}",
      `Hi {{customer_name}},

Your rental is confirmed.

  Reservation  {{reservation_no}}
  Vehicle      {{vehicle_model}}
  Pickup       {{pickup_at}} at {{pickup_location}}
  Return       {{return_at}}
  Total        ₹{{total_amount}}
  Deposit      ₹{{deposit}}

Please bring your driving licence and a photo ID.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],
  "rental.handover_done": [
    w("Handover done", `Vehicle {{vehicle_number}} handed over ✅
{{reservation_no}} at {{handover_at}}
Fuel {{fuel_level}} · Odometer {{odometer}}
Checklist: {{checklist_link}}
Drive safe. Help: {{support_phone}}`, ["customer"]),
    e("Handover done", "Handover of {{vehicle_number}} for {{reservation_no}}",
      `Hi {{customer_name}},

Vehicle {{vehicle_number}} was handed over at {{handover_at}}.

  Fuel       {{fuel_level}}
  Odometer   {{odometer}}
  Checklist  {{checklist_link}}

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],
  "rental.return_charges": [
    w("Return charges", `Return charges for {{reservation_no}}
Extra km {{extra_km}}: ₹{{extra_km_charge}}
Fuel ₹{{fuel_charge}} · Damage ₹{{damage_charge}} · Late ₹{{late_charge}}
Total ₹{{total_charge}}
Questions? {{support_phone}}`, ["customer"]),
    e("Return charges", "Return charges for {{reservation_no}}: ₹{{total_charge}}",
      `Hi {{customer_name}},

These charges were raised when the vehicle came back.

  Extra km        {{extra_km}} (₹{{extra_km_charge}})
  Fuel            ₹{{fuel_charge}}
  Damage          ₹{{damage_charge}}
  Late return     ₹{{late_charge}}
  Total           ₹{{total_charge}}

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],
  "rental.deposit_refunded": [
    w("Deposit refunded", `Deposit refunded 💸
{{reservation_no}}: deposit ₹{{deposit}}, deductions ₹{{deductions}}
Refunded ₹{{refund_amount}} on {{refunded_on}}
UTR {{utr}}`, ["customer"]),
    e("Deposit refunded", "Deposit of ₹{{refund_amount}} refunded for {{reservation_no}}",
      `Hi {{customer_name}},

  Deposit      ₹{{deposit}}
  Deductions   ₹{{deductions}}
  Refunded     ₹{{refund_amount}} on {{refunded_on}}
  UTR          {{utr}}

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],
  "rental.inquiry_created": [
    w("Rental inquiry received", `Hi {{customer_name}}, thanks for your rental inquiry with {{tenant_name}}.
{{vehicle_type}} · {{pickup_at}} to {{return_at}} · {{pickup_location}}
We will call you shortly to confirm the rate.`, ["customer"]),
    w("Rental inquiry (ops)", `New rental inquiry 🔔 ({{source}})
{{customer_name}} · {{customer_phone}}
{{vehicle_type}} · {{pickup_at}} to {{return_at}}
{{pickup_location}}`, ["ops"]),
    ia("Rental inquiry (ops)", `New rental inquiry from {{customer_name}} ({{customer_phone}}): {{vehicle_type}}, {{pickup_at}} to {{return_at}}, {{pickup_location}}. Source {{source}}.`, ["ops"]),
    e("Rental inquiry received", "Your rental inquiry with {{tenant_name}}",
      `Hi {{customer_name}},

Thanks for your inquiry.

  Vehicle   {{vehicle_type}}
  From      {{pickup_at}}
  To        {{return_at}}
  Where     {{pickup_location}}

We will call you shortly to confirm the rate.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
  ],
  "rental.duty_push": [
    w("Duty offered", `New duty in {{city}} 🔔
{{vehicle_class}} · {{pickup_at}} to {{return_at}}
Your rate ₹{{vendor_rate}}
Accept within {{accept_minutes}} minutes: first partner with a car wins.`, ["vendor"]),
    // DLT: ##tenant##: New duty in ##city##, ##class## ##from## to ##to##, rate Rs##rate##. Accept in ##mins## min.
    sm("Duty offered (DLT)", `{{tenant_name}}: New duty in {{city}}, {{vehicle_class}} {{pickup_at}} to {{return_at}}, rate Rs{{vendor_rate}}. Accept in {{accept_minutes}} min.`, ["vendor"]),
    e("Duty offered", "New {{vehicle_class}} duty in {{city}}",
      `Hi {{vendor_name}},

A new duty is open.

  City      {{city}}
  Vehicle   {{vehicle_class}}
  From      {{pickup_at}}
  To        {{return_at}}
  Rate      ₹{{vendor_rate}}

Accept within {{accept_minutes}} minutes in the partner app.
{{tenant_name}}`, ["vendor"]),
  ],
  "rental.partner_approved": [
    w("Partner approved", `Welcome aboard, {{vendor_name}} 🎉
Your partner account {{vendor_code}} with {{tenant_name}} is approved.
You will now receive duties in the partner app. Help: {{support_phone}}`, ["vendor"]),
    e("Partner approved", "Your partner account with {{tenant_name}} is approved",
      `Hi {{vendor_name}},

Your partner account {{vendor_code}} is approved. You will now receive duties in the partner app.

{{tenant_name}} · {{support_phone}}`, ["vendor"]),
  ],
  "rental.partner_rejected": [
    w("Partner declined", `Hi {{vendor_name}}, your partner application {{vendor_code}} with {{tenant_name}} was not approved this time.
Call {{support_phone}} to know more.`, ["vendor"]),
    e("Partner declined", "Your partner application with {{tenant_name}}",
      `Hi {{vendor_name}},

Your partner application {{vendor_code}} was not approved this time. Call {{support_phone}} to know what is missing.

{{tenant_name}}`, ["vendor"]),
  ],
  "rental.gps_alert": [
    w("Control tower alert (ops)", `🚨 {{alert_kind}} ({{severity}})
Vehicle {{vehicle_number}}
Booking {{reservation_no}}
{{detail}}`, ["ops"]),
    ia("Control tower alert (ops)", `{{alert_kind}} ({{severity}}) on {{vehicle_number}}, booking {{reservation_no}}: {{detail}}`, ["ops"]),
    e("Control tower alert (ops)", "{{alert_kind}}: {{vehicle_number}}",
      `Control tower alert ({{severity}}).

  Alert     {{alert_kind}}
  Vehicle   {{vehicle_number}}
  Booking   {{reservation_no}}
  Detail    {{detail}}

{{tenant_name}}`, ["ops"]),
  ],
  "rental.vehicle_listed": [
    ia("Vehicle listed (ops)", `{{vehicle_number}} ({{vehicle_model}}) passed every onboarding check and is now bookable at {{home_location}}.`, ["ops"]),
    w("Vehicle listed (ops)", `✅ {{vehicle_number}} ({{vehicle_model}}) is now listed for rental at {{home_location}}.`, ["ops"]),
    e("Vehicle listed (ops)", "{{vehicle_number}} is now listed for rental",
      `{{vehicle_number}} ({{vehicle_model}}) passed every onboarding check and can now be booked at {{home_location}}.

{{tenant_name}}`, ["ops"]),
  ],
  "rental.loyalty_issued": [
    w("Loyalty code", `Thanks for renting with {{tenant_name}}, {{customer_name}} 🎁
Your next booking is {{pct}}% off with code {{code}}.
Valid till {{valid_till}}.`, ["customer"]),
    e("Loyalty code", "{{pct}}% off your next rental with {{tenant_name}}",
      `Hi {{customer_name}},

Thanks for renting with us. Use code {{code}} for {{pct}}% off your next booking.
Valid till {{valid_till}}.

{{tenant_name}}`, ["customer"]),
  ],
  "rental.booking_cancelled": [
    w("Rental cancelled", `Rental {{reservation_no}} cancelled ❌
{{vehicle_model}} · {{pickup_at}} to {{return_at}}
Cancelled on {{cancelled_on}}
Reason: {{reason}}
Any refund due will be sent to you. Help: {{support_phone}}`, ["customer"]),
    w("Rental cancelled (ops)", `Rental {{reservation_no}} cancelled
{{customer_name}} · {{vehicle_model}} {{vehicle_number}}
{{pickup_at}} to {{return_at}}
On {{cancelled_on}} · reason: {{reason}}`, ["ops"]),
    e("Rental cancelled", "Rental {{reservation_no}} is cancelled",
      `Hi {{customer_name}},

Your rental {{reservation_no}} was cancelled on {{cancelled_on}}.

  Vehicle   {{vehicle_model}}
  Was       {{pickup_at}} to {{return_at}}
  Reason    {{reason}}

Any refund due on your deposit or payment will be sent to you.

{{tenant_name}} · {{support_phone}}`, ["customer"]),
    // DLT: ##tenant##: Rental ##id## cancelled on ##date##. Help ##phone##
    sm("Rental cancelled (DLT)", `{{tenant_name}}: Rental {{reservation_no}} cancelled on {{cancelled_on}}. Help {{support_phone}}`, ["customer"]),
  ],
  "auth.login_otp": [
    // DLT pack row 1: ##otp## is your ##tenant## login code. Valid ##mins## min. Do not share.
    // (the A5 pack wrote "Valid 10 min"; the minutes are a variable here so the
    // approved text matches whatever OTP_TTL_SECS is). VAR1 otp, VAR2 tenant, VAR3 minutes.
    sm("Sign-in code (DLT)", `{{otp}} is your {{tenant_name}} login code. Valid {{valid_minutes}} min. Do not share.`, ["customer"]),
    w("Sign-in code", `{{otp}} is your {{tenant_name}} sign-in code.
It is valid for {{valid_minutes}} minutes. Do not share it with anyone.`, ["customer"]),
  ],
  "rental.incident_logged": [
    ia("Incident logged (ops)", `A rental incident was logged: {{incident_type}} ({{severity}}) on {{vehicle_number}}, booking {{reservation_no}}. {{detail}} Open Vehicle Rental to review it.`, ["ops"]),
    w("Incident logged (ops)", `⚠️ Rental incident logged
{{incident_type}} ({{severity}})
Vehicle {{vehicle_number}} · booking {{reservation_no}}
{{detail}}
Open Vehicle Rental to review it.`, ["ops"]),
    e("Incident logged (ops)", "Rental incident logged: {{vehicle_number}}",
      `A rental incident was logged.

  Type      {{incident_type}}
  Severity  {{severity}}
  Vehicle   {{vehicle_number}}
  Booking   {{reservation_no}}
  Detail    {{detail}}

Open Vehicle Rental to review it.
{{tenant_name}}`, ["ops"]),
  ],
  "rental.agreement_otp": [
    // The SMS row above ("Agreement signing code") is the DLT pack row 2:
    // ##otp## is your code to sign rental agreement ##ref## with ##tenant##. Valid ##mins## min.
    // Its body order is otp, reservation_no, tenant_name, valid_minutes = VAR1..VAR4.
  ],

  /* ------------------------------------------------------ ENTERPRISE CORE */
  "core.vendor_onboarded": [
    w("Vendor welcome", `Welcome to {{tenant_name}}, {{vendor_name}} 🎉
Vendor code {{vendor_code}} · {{city}}
Payouts on {{pay_day}}
Portal: {{portal_link}}
Questions? {{support_phone}}`, ["vendor"]),
    e("Vendor welcome", "Welcome to {{tenant_name}}, {{vendor_name}}",
      `Hi {{vendor_name}},

Your vendor account with {{tenant_name}} is active.

  Vendor code   {{vendor_code}}
  City          {{city}}
  Payout day    {{pay_day}}
  Portal        {{portal_link}}

{{tenant_name}} · {{support_phone}}`, ["vendor"]),
    // DLT: ##tenant##: Vendor account for ##vendor## is active. Contact ##phone## for duties.
    sm("Vendor welcome (DLT)", `{{tenant_name}}: Vendor account for {{vendor_name}} is active. Contact {{support_phone}} for duties.`, ["vendor"]),
  ],
  "core.customer_created": [
    // DLT: Welcome to ##tenant##, ##name##. Your account is active. Portal: ##link##. Support ##phone##
    sm("Welcome (DLT)", `Welcome to {{tenant_name}}, {{customer_name}}. Your account is active. Portal: {{portal_link}}. Support {{support_phone}}`, ["customer"]),
  ],
  "core.login_locked": [
    ia("Console account locked", `{{email}} was locked after {{attempts}} failed sign-ins from {{ip}}. It unlocks in {{locked_minutes}} minutes, or unlock it in Settings > Sign-in security.`, ["tenant_admin"]),
    // DLT (variant with minutes): ##tenant##: Your account was locked after failed logins. Try again in ##mins## minutes or call ##phone##.
    sm("Console account locked (DLT)", `{{tenant_name}}: Your account was locked after failed logins. Try again in {{locked_minutes}} minutes or call {{support_phone}}.`, ["tenant_admin"]),
  ],
  "core.driver_doc_expiring": [
    // DLT: ##tenant##: ##doc## ##num## for ##holder## expires on ##date## (##days## days). Please renew.
    sm("Driver document expiring (DLT)", `{{tenant_name}}: {{document_type}} {{document_number}} for {{driver_name}} expires on {{expires_on}} ({{days_left}} days). Please renew.`, ["driver"]),
  ],
  "core.vehicle_doc_expiring": [
    // DLT: ##tenant##: ##doc## ##num## for ##holder## expires on ##date## (##days## days). Please renew.
    sm("Vehicle document expiring (DLT)", `{{tenant_name}}: {{document_type}} {{document_number}} for {{vehicle_number}} expires on {{expires_on}} ({{days_left}} days). Please renew.`, ["vendor"]),
  ],
  "core.driver_doc_expired": [
    w("Driver document expired", `⛔ {{document_type}} expired

{{driver_name}}
{{document_type}} {{document_number}}
Expired on {{expired_on}} ({{days_expired}} days ago)

You cannot be assigned trips until the renewed copy is uploaded.`, ["driver", "compliance"]),
    e("Driver document expired", "{{driver_name}}: {{document_type}} has expired",
      `Driver {{driver_name}} ({{driver_phone}}) has {{document_type}} {{document_number}}
which expired on {{expired_on}}: {{days_expired}} days ago.

Do not assign this driver until a renewed copy is uploaded and verified.

{{tenant_name}}`, ["compliance"]),
    // DLT: ##tenant##: ##doc## ##num## for ##holder## expired on ##date##. Renew it to keep getting trips.
    sm("Driver document expired (DLT)", `{{tenant_name}}: {{document_type}} {{document_number}} for {{driver_name}} expired on {{expired_on}}. Renew it to keep getting trips.`, ["driver"]),
  ],
  "core.vehicle_doc_expired": [
    w("Vehicle document expired", `⛔ {{vehicle_number}}: {{document_type}} expired

{{document_type}} {{document_number}}
Expired on {{expired_on}} ({{days_expired}} days ago)
Owner {{owner_name}}

The vehicle cannot be assigned until it is renewed.`, ["vendor", "compliance"]),
    e("Vehicle document expired", "{{vehicle_number}}: {{document_type}} has expired",
      `Vehicle {{vehicle_number}} has {{document_type}} {{document_number}} which expired on
{{expired_on}}: {{days_expired}} days ago.

  Owner    {{owner_name}}
  Vendor   {{vendor_name}}

Do not assign this vehicle until the renewed document is uploaded and verified.

{{tenant_name}}`, ["compliance"]),
    // DLT: ##tenant##: ##doc## ##num## for ##holder## expired on ##date##. Renew it to keep the vehicle on duty.
    sm("Vehicle document expired (DLT)", `{{tenant_name}}: {{document_type}} {{document_number}} for {{vehicle_number}} expired on {{expired_on}}. Renew it to keep the vehicle on duty.`, ["vendor"]),
  ],
  "core.driver_onboarded": [
    w("Driver welcome", `Welcome to {{tenant_name}}, {{driver_name}} 🎉
Your driver profile is active.
Driver code {{driver_code}}
Get the driver app: {{app_link}}
Help: {{support_phone}}`, ["driver"]),
    w("Driver onboarded (ops)", `New driver added ✅
{{driver_name}} · {{driver_phone}}
Licence {{licence_number}}
Vendor {{vendor_name}} · Cab {{vehicle_number}}
Joined {{joined_on}}`, ["ops"]),
    e("Driver onboarded (ops)", "New driver added: {{driver_name}}",
      `A driver was added to Driver Master.

  Name      {{driver_name}}
  Phone     {{driver_phone}}
  Code      {{driver_code}}
  Licence   {{licence_number}}
  Vendor    {{vendor_name}}
  Cab       {{vehicle_number}}
  Joined    {{joined_on}}

{{tenant_name}}`, ["ops"]),
    // DLT: Welcome to ##tenant##, ##name##. Your driver profile is active. App: ##link##. Help ##phone##
    sm("Driver welcome (DLT)", `Welcome to {{tenant_name}}, {{driver_name}}. Your driver profile is active. App: {{app_link}}. Help {{support_phone}}`, ["driver"]),
  ],
  "core.driver_deactivated": [
    w("Driver deactivated", `Hi {{driver_name}}, your driver profile with {{tenant_name}} was deactivated on {{deactivated_on}}.
Reason: {{reason}}
Call {{support_phone}} if you think this is a mistake.`, ["driver"]),
    w("Driver deactivated (ops)", `Driver deactivated
{{driver_name}} · {{driver_phone}}
On {{deactivated_on}} by {{deactivated_by}}
Reason: {{reason}}
They can no longer be assigned.`, ["ops"]),
    e("Driver deactivated (ops)", "Driver deactivated: {{driver_name}}",
      `{{driver_name}} ({{driver_phone}}) was deactivated on {{deactivated_on}} by {{deactivated_by}}.

Reason: {{reason}}

They can no longer be assigned to trips.
{{tenant_name}}`, ["ops"]),
  ],
  "core.vehicle_deactivated": [
    w("Vehicle deactivated", `{{tenant_name}}: vehicle {{vehicle_number}} ({{vehicle_model}}) was deactivated on {{deactivated_on}}.
Reason: {{reason}}
It will not get duties until it is reactivated. Help: {{support_phone}}`, ["vendor"]),
    w("Vehicle deactivated (ops)", `Vehicle deactivated
{{vehicle_number}} · {{vehicle_model}}
Owner {{owner_name}} · vendor {{vendor_name}}
On {{deactivated_on}} by {{deactivated_by}}
Reason: {{reason}}`, ["ops"]),
    e("Vehicle deactivated (ops)", "Vehicle deactivated: {{vehicle_number}}",
      `{{vehicle_number}} ({{vehicle_model}}) was deactivated on {{deactivated_on}} by {{deactivated_by}}.

  Owner    {{owner_name}}
  Vendor   {{vendor_name}}
  Reason   {{reason}}

It can no longer be assigned.
{{tenant_name}}`, ["ops"]),
  ],
  "core.document_uploaded": [
    ia("Document uploaded", `{{document_type}} {{document_number}} for {{subject_name}} was uploaded by {{uploaded_by}} on {{uploaded_on}} (expires {{expires_on}}). Review it: {{review_link}}`, ["compliance"]),
    e("Document uploaded", "{{document_type}} uploaded for {{subject_name}}: review it",
      `A document is waiting for review.

  Document   {{document_type}} {{document_number}}
  For        {{subject_name}} ({{subject_type}})
  Uploaded   {{uploaded_on}} by {{uploaded_by}}
  Expires    {{expires_on}}

Review it: {{review_link}}
{{tenant_name}}`, ["compliance"]),
  ],
  "core.document_verified": [
    w("Document verified", `✅ {{document_type}} {{document_number}} for {{subject_name}} is verified by {{tenant_name}}.
Valid till {{expires_on}}.`, ["driver", "vendor"]),
    e("Document verified", "{{document_type}} verified for {{subject_name}}",
      `{{document_type}} {{document_number}} for {{subject_name}} was verified on {{verified_on}} by {{verified_by}}.
It is valid till {{expires_on}}.

{{tenant_name}}`, ["driver", "vendor"]),
  ],
  "core.document_rejected": [
    w("Document rejected", `❌ {{document_type}} for {{subject_name}} was not accepted.
Reason: {{reason}}
Please upload it again: {{reupload_link}}
Help: {{support_phone}}`, ["driver", "vendor"]),
    e("Document rejected", "{{document_type}} for {{subject_name}} was not accepted",
      `{{document_type}} {{document_number}} for {{subject_name}} was rejected by {{rejected_by}}.

Reason: {{reason}}

Please upload it again: {{reupload_link}}

{{tenant_name}} · {{support_phone}}`, ["driver", "vendor", "compliance"]),
  ],
};

for (const [key, list] of Object.entries(EXTRA)) {
  TEMPLATES[key] = (TEMPLATES[key] || []).concat(list);
}

/** Flat list of {event_key, channel, name, subject, body, roles}. */
function all() {
  const out = [];
  for (const [event_key, list] of Object.entries(TEMPLATES)) {
    for (const t of list) out.push({ event_key, ...t });
  }
  return out;
}

module.exports = { TEMPLATES, all };
