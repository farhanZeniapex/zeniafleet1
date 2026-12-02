import React from "react";
import OnboardingView from "../corporate/OnboardingView.jsx";

/**
 * SaaS onboarding for the Government Contracts workspace - the GeM / tender
 * side: tenders → contracts → deployed fleet & vendors → digital logbook →
 * billing → reconciliation → bank guarantees. Layout + live checklist live in
 * OnboardingView.
 */
export default function GovOnboarding() {
  return (
    <OnboardingView
      title="Onboarding · Government Contracts"
      sub="Set the workspace up, then see how a tender becomes a contract, runs a fleet, and gets paid."
      endpoint="/gov/onboarding"
      how={HOW}
    />
  );
}

// Also shown, folded away, under Government Contracts on the Getting started page.
export const HOW = [
  {
    icon: "📋", title: "Tenders & contracts",
    body: [
      "A tender moves through a pipeline: identified → bid prepared → submitted → awarded / lost.",
      "An awarded tender becomes a contract against a department, carrying the rate (per km / per day / fixed), the period and the security terms.",
      "Everything derivable is derived, not stored - a contract's live status comes from its dates and bills, so the board and the ledger never disagree.",
    ],
  },
  {
    icon: "car", title: "Fleet & vendor deployment",
    body: [
      "A contract deploys vehicles and drivers from the masters; the workspace keeps only the enrolment, identity stays in Enterprise Core.",
      ["Vehicle compliance is derived from the four statutory expiry dates.",
        "A driver is Active or Blocked from the four mandatory document flags.",
        "Vendor cabs are enrolled against the contract and reconciled on their bills."],
      "So a vehicle that falls out of compliance drops off duty automatically, without anyone re-keying it.",
    ],
  },
  {
    icon: "📖", title: "Digital logbook & billing",
    body: [
      "Each deployed vehicle keeps a digital logbook - daily running, with photos, that becomes the supporting pack for the bill.",
      "A bill can only be submitted once its four supporting-pack flags are complete, so a claim never goes out short of proof.",
      "GST applies to the taxable service; toll and parking are pass-through reimbursements and carry no GST.",
    ],
  },
  {
    icon: "🏦", title: "Recon & bank guarantees",
    body: [
      "Reconciliation is derived from contracts and bills - what was billed vs received per department, with no duplicate ledger to keep in step.",
      ["Bank Guarantee / FD status is derived from the expiry date: Active / Expiring / Expired / Released.",
        "Expiring securities surface early so an EMD or performance BG is renewed before it lapses."],
      "Every document draws its number from the tenant's own series, so numbers never repeat or skip across accounts.",
    ],
  },
];
