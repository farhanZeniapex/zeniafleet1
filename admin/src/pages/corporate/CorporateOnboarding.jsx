import React from "react";
import OnboardingView from "./OnboardingView.jsx";

/**
 * SaaS onboarding for the Corporate workspace. Layout + live checklist live in
 * OnboardingView; this file only carries the Corporate-specific copy.
 */
export default function CorporateOnboarding() {
  return (
    <OnboardingView
      title="Onboarding · Corporate"
      sub="Set the workspace up, then see exactly how the fares, allotment and GST work."
      endpoint="/corporate/onboarding"
      how={HOW}
    />
  );
}

// Also shown, folded away, under Corporate on the Getting started page.
export const HOW = [
  {
    icon: "🧮", title: "Fare calculation",
    body: [
      "Fares come off the client's contracted rate card for the state - the desk never types a price, so the contract stays the contract.",
      ["Airport: fixed slabs by distance band (≤15 / 15-25 / 25-50 km), then ₹/km beyond.",
        "Rental / local: an 8H/80KM or 12H/120KM package, plus extra km and extra hours at the card rate.",
        "Outstation: ₹/km on the actual run with a minimum km per day, plus driver allowance per day and any night charge."],
      "At close the trip re-prices on the actual km and hours. Toll, parking and other actuals are added on top.",
    ],
  },
  {
    icon: "car", title: "Cab allotment",
    body: [
      "A confirmed booking is allotted to whoever runs it: your own driver, or a vendor's cab.",
      ["Pay the driver - your driver drove it; pay them directly.",
        "Pay the vendor - their cab and driver; they invoice you.",
        "To be billed - hold it until the vendor's bill arrives."],
      "The agreed ₹/km (or a flat amount) is stamped on the trip, so a later change to a master never re-prices a job already run. The estimated margin shows live; the final margin settles from the actual payout.",
    ],
  },
  {
    icon: "🧾", title: "GST & reimbursements",
    body: [
      "GST (default 5%) is charged on the taxable service only - the fare plus the driver allowance.",
      "Toll and parking are pass-through reimbursements: they are added to the total but carry no GST (configurable per tenant in Tax rules).",
      "For a body-corporate client under RCM, your document carries no tax and the client self-invoices the GST. CGST+SGST vs IGST follows the client's GSTIN state versus yours.",
    ],
  },
  {
    icon: "📄", title: "Documents & formats",
    body: [
      "Every document draws its own number from the tenant's series, never a row id - so numbers never repeat or skip across accounts.",
      ["Tax Invoice (INV) and Bill of Supply share the statutory series.",
        "Proforma (PF) is an estimate and reserves nothing.",
        "Credit / Debit notes (CN / DN) carry their own series."],
      "Each trip also generates a signed Duty Slip (odometer photos, receipts, guest signature) and can auto-push the invoice to Zoho Books as the statutory filing copy.",
    ],
  },
];
