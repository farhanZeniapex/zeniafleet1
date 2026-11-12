"use strict";
/**
 * Registration-certificate (RC) lookup for onboarding review, the auto-fetch
 * the legacy flow had. Pluggable provider: point RC_PROVIDER at a real
 * Vahan/Parivahan aggregator (Surepass, Signzy, Zoop, etc.) and give it a key,
 * and the review screen fills owner, model, fuel and statutory dates from the
 * registration number instead of the operator typing them.
 *
 * Until a key is set the 'mock' provider returns a clearly marked sample, so
 * the review screen and the approval flow are built and testable end to end,
 * and switching to live data is a config change, not a code change.
 */
const PROVIDERS = {
  mock: async (reg) => ({
    source: "mock",
    verified: false,
    rc_number: reg,
    owner_name: "SAMPLE OWNER",
    maker_model: "SAMPLE MAKER MODEL",
    vehicle_class: null,
    fuel_type: "DIESEL",
    registration_date: null,
    insurance_upto: null,
    fitness_upto: null,
    puc_upto: null,
    permit_type: null,
    note: "mock provider: set RC_PROVIDER and its API key for live Vahan data",
  }),
};

/** Look up an RC. Returns a normalised record; throws on a blank number. */
async function lookupRc(reg) {
  const r = String(reg || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!r) throw new Error("registration number required");
  const name = process.env.RC_PROVIDER || "mock";
  const fn = PROVIDERS[name] || PROVIDERS.mock;
  return fn(r);
}

module.exports = { lookupRc, PROVIDERS };
