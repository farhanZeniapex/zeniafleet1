import React from "react";
import OnboardingView from "./corporate/OnboardingView.jsx";

/**
 * SaaS onboarding for the Fleet Ops workspace - the retail / website booking
 * side: enquiries → bookings → allotment → settlement, priced off the state
 * fare cards. Layout + live checklist live in OnboardingView.
 */
export default function FleetOnboarding() {
  return (
    <OnboardingView
      title="Onboarding · Fleet Ops"
      sub="Set the workspace up, then see how enquiries turn into priced, allotted, settled trips."
      endpoint="/fleet/onboarding"
      how={HOW}
    />
  );
}

// Also shown, folded away, under Fleet Ops on the Getting started page.
export const HOW = [
  {
    icon: "🧮", title: "Fare calculation",
    body: [
      "Every trip is priced off the tenant's own state fare cards - no price is typed by hand, so quotes stay consistent across the desk.",
      ["Airport: fixed slabs by distance band, then ₹/km beyond the band.",
        "Local / rental: an hour+km package (e.g. 8H/80KM), plus extra km and extra hours at the card rate.",
        "Outstation: ₹/km on the actual run with a minimum km per day, plus driver allowance and any night charge."],
      "The Fare Simulator lets the desk price a route before quoting; the same engine backs the website's live fare.",
    ],
  },
  {
    icon: "car", title: "Cab allotment",
    body: [
      "A confirmed booking sits in Booking Management until it is allotted to a driver + vehicle from the master.",
      ["Own driver - your driver and cab run the trip.",
        "Vendor cab - a sub-vendor's cab; their bill settles later.",
        "Unassigned - held in the queue with a badge until someone picks it up."],
      "Drivers and vehicles come from the Enterprise Core masters, so compliance (permit, insurance, PUC) is checked in one place, not re-kept per workspace.",
    ],
  },
  {
    icon: "🧾", title: "Billing & settlement",
    body: [
      "When a trip closes it re-prices on the actual run; toll and parking actuals are added on top of the fare.",
      "Invoices & Settlements reconciles what the customer paid against what the trip earned, and what the driver/vendor is owed.",
      "GST (default 5%) applies to the taxable fare; toll and parking are pass-through reimbursements and carry no GST.",
    ],
  },
  {
    icon: "📄", title: "Enquiries & documents",
    body: [
      "Every website / phone enquiry lands in the Enquiries queue with the quoted fare, so nothing quoted is lost before it becomes a booking.",
      "A confirmed booking generates its own order id and, on completion, a signed duty slip with odometer photos and receipts.",
      "Riders who booked online are looked up in the Riders screen, tied to the bookings they placed.",
    ],
  },
];
