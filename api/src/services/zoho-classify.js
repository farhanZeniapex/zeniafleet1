"use strict";
/**
 * Which list does a Zoho customer belong in: Government, Corporate, or retail?
 *
 * WHY THIS EXISTS AT ALL
 * Zoho already has a `cf_type_of_customer` field, but it is filled on only a
 * third of the contacts, and the blanks hold the majority of the outstanding
 * money. Reading the field alone would silently leave most of the book out of
 * both lists: the failure mode being that everything LOOKS complete.
 *
 * THE RULE
 *   1. Zoho's own field, when set. It is a human decision and it wins outright.
 *   2. Otherwise, match the name against the marker lists below.
 *   3. Otherwise, corporate: the safe default, because a corporate row shows
 *      the full ledger anyway, while a wrongly-government row would appear
 *      under GeM contracts it has nothing to do with.
 *
 * EVERY result carries `source` ("zoho" | "inferred") and the marker that
 * matched, so the console can show which rows are a guess and let them be
 * corrected. An inferred split is never presented as fact.
 */

/**
 * Indian Railways divisional shorthand. These are real office designations, not
 * company names: DRM = Divisional Railway Manager, DSTE = Divisional Signal &
 * Telecom Engineer, CSTE = Chief Signal & Telecom Engineer, DSC = Divisional
 * Security Commissioner, SSE = Senior Section Engineer, DME = Divisional
 * Mechanical Engineer, CMM = Controller of Materials Management,
 * RWF = Rail Wheel Factory, ADI = Ahmedabad division code.
 *
 * Matched with word boundaries: "DSC" must not fire on "DISCOVERY".
 */
const RAILWAY_CODES = [
  "DRM", "DSTE", "CSTE", "DSC", "SSE", "DME", "DEE", "DEETRD", "CMM", "DYCMM",
  "RWF", "PRO", "DY.CE", "DYCE", "SR.DSC", "SRDEETRDADI",
];

/** Substrings that mean "this is a government body or a PSU". */
const GOV_MARKERS = [
  "RAILWAY", "WESTERN RAILWAY", "RAIL WHEEL",
  "SENIOR SECTION ENGINEER", "SECTION ENGINEER", "DIVISIONAL",
  "MINISTRY", "GOVERNMENT", "GOVT", "DEPARTMENT OF", "DIRECTORATE",
  "MUNICIPAL", "NAGAR PALIKA", "PANCHAYAT", "COLLECTOR",
  "POWER GRID", "POWERGRID", "RITES", "CONTAINER CORPORATION", "CONCOR",
  "NATIONAL ALUMINIUM", "NALCO", "BHARAT SANCHAR", "BSNL", "THDC",
  "ONGC", "OIL AND NATURAL GAS", "GAIL", "NTPC", "SAIL", "BHEL",
  "INDIAN OIL", "IOCL", "HPCL", "BPCL", "COAL INDIA", "NHPC", "NHAI",
  "AIRPORTS AUTHORITY", "ISRO", "DRDO", "CSIR", "GEOLOGICAL SURVEY",
  "SURVEY OF INDIA", "SOFTWARE TECHNOLOGY PARKS", "STPI",
  "UNION BANK", "CANARA BANK", "BANK OF BARODA", "STATE BANK OF INDIA",
  "PUNJAB NATIONAL BANK", "BANK OF INDIA", "RESERVE BANK",
  "GUJARAT INTERNATIONAL FINANCE TEC-CITY", "GIFT CITY",
  "AUTHORITY OF INDIA", "CORPORATION OF INDIA", "COMMISSION",
  "MICRO SMALL AND MEDIUM", "MSME",
];

/** An individual rider rather than an organisation. */
const PERSON_PREFIXES = ["MR.", "MR ", "MRS.", "MRS ", "MS.", "MS ", "MISS ", "SHRI ", "SMT."];

/**
 * Company suffixes. Checked BEFORE the person prefixes because Zoho contains
 * "Ms. THDC INDIA LIMITED": a ₹-crore PSU that a naive "starts with Ms." rule
 * would file as a walk-in passenger.
 */
const COMPANY_MARKERS = [
  "LIMITED", "LIMITE", "LTD", "PVT", "PRIVATE", "LLP", "INC", "CORP",
  "COMPANY", "INDUSTRIES", "ENTERPRISE", "SERVICES", "SOLUTIONS",
  "TECHNOLOG", "HOSPITAL", "UNIVERSITY", "INSTITUTE", "HOTEL", "RESORT",
];

const up = (s) => String(s || "").toUpperCase().trim();

function hasWord(name, code) {
  // \b won't do: these codes sit inside "SR.DSC" and "DY.CSTE/C/ADI", where the
  // neighbours are dots and slashes rather than spaces.
  return new RegExp(`(^|[^A-Z])${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Z]|$)`).test(name);
}

/**
 * @returns {{segment: "government"|"corporate"|"retail", source: "zoho"|"inferred", evidence: string|null, confident: boolean}}
 */
function classify(contact) {
  const declared = up(contact.cf_type_of_customer);
  if (declared) {
    if (declared.includes("GOVERNMENT")) {
      return { segment: "government", source: "zoho", evidence: contact.cf_type_of_customer, confident: true };
    }
    if (declared.includes("CORPORATE")) {
      return { segment: "corporate", source: "zoho", evidence: contact.cf_type_of_customer, confident: true };
    }
    if (declared.includes("RETAIL") || declared.includes("B2C")) {
      return { segment: "retail", source: "zoho", evidence: contact.cf_type_of_customer, confident: true };
    }
  }

  const name = up(contact.contact_name || contact.company_name);

  const gov = GOV_MARKERS.find((m) => name.includes(m));
  if (gov) return { segment: "government", source: "inferred", evidence: `name contains “${gov}”`, confident: true };

  const rail = RAILWAY_CODES.find((c) => hasWord(name, c));
  if (rail) return { segment: "government", source: "inferred", evidence: `Railways office code “${rail}”`, confident: true };

  const looksLikeCompany = COMPANY_MARKERS.some((m) => name.includes(m));
  if (!looksLikeCompany) {
    if (name === "B2C") return { segment: "retail", source: "inferred", evidence: "B2C account", confident: true };
    if (PERSON_PREFIXES.some((p) => name.startsWith(p))) {
      return { segment: "retail", source: "inferred", evidence: "name is a person", confident: true };
    }
    if (up(contact.customer_sub_type) === "INDIVIDUAL") {
      // Zoho's sub-type is not reliable on its own: "THE HILLOCK", a resort, is
      // filed as an individual. Taken as a hint, not a verdict: without a name
      // that also reads as a person, this lands in the review list.
      return { segment: "retail", source: "inferred", evidence: "Zoho sub-type is individual (name is not a person: check)", confident: false };
    }
  }

  // Nothing matched. Corporate is the default, but `confident:false` marks it for
  // review rather than letting a guess sit in the list looking like a decision.
  return {
    segment: "corporate",
    source: "inferred",
    evidence: looksLikeCompany ? "company name, no government marker" : "no marker matched: defaulted",
    confident: looksLikeCompany,
  };
}

module.exports = { classify, GOV_MARKERS, RAILWAY_CODES };
