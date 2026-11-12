"use strict";
/**
 * How money moved, and how to prove it: shared by the customer settlement and
 * the driver payout, because "which UPI, whose number, what UTR" is the same
 * question whichever direction the cash goes.
 *
 * A payment is only as trustworthy as its reference. Cash needs a name against
 * it; a bank transfer needs a UTR; a Razorpay payment needs its id (and the UTR
 * the bank issues later). This normalises whatever the desk typed into one
 * shape, so a screen never has to know which of eight fields a given mode fills.
 */
const rzp = require("./razorpay");

// The methods the desk actually uses, and what each one must carry to be a
// record rather than a guess.
// Labels are kept short: they land in a STRING(20) column and a pill, and a
// full "NEFT / IMPS" sentence helps neither. The longer description lives in `desc`.
const METHODS = {
  razorpay:      { label: "Razorpay", desc: "Razorpay (online gateway)", needs: ["razorpay_payment_id"], gateway: true },
  upi:           { label: "UPI", desc: "UPI transfer", needs: ["upi_id"] },
  cash:          { label: "Cash", desc: "Cash in hand", needs: [] },
  card:          { label: "Card", desc: "Card on a machine", needs: [] },
  bank_transfer: { label: "Bank transfer", desc: "NEFT / IMPS / RTGS", needs: ["reference"] },
  cheque:        { label: "Cheque", desc: "Cheque", needs: ["reference"] },
  wallet:        { label: "Wallet", desc: "Wallet", needs: [] },
  // For driver payouts specifically.
  razorpayx:     { label: "RazorpayX", desc: "RazorpayX payout", needs: [], gateway: true, payout: true },
};

const clean = (s) => (s == null ? null : String(s).trim() || null);
const normPhone = (p) => {
  const d = String(p || "").replace(/\D/g, "");
  if (!d) return null;
  const ten = d.length > 10 ? d.slice(-10) : d;
  return ten.length === 10 ? `+91 ${ten.slice(0, 5)} ${ten.slice(5)}` : `+${d}`;
};

/**
 * Build the stored reference object from a raw settlement/payout body.
 * Deliberately keeps ONLY the fields that matter for the chosen method, so the
 * record does not carry a stray "payer name" against a Razapay id.
 */
function build(body = {}, actor = null) {
  const method = String(body.method || body.payment_mode || "cash").toLowerCase();
  const spec = METHODS[method] || METHODS.cash;
  const ref = {
    method,
    method_label: spec.label,
    recorded_by: actor || null,
    recorded_at: new Date().toISOString(),
  };

  if (method === "razorpay" || method === "razorpayx") {
    ref.gateway = method === "razorpayx" ? "razorpayx" : "razorpay";
    if (body.razorpay_payment_id) ref.razorpay_payment_id = clean(body.razorpay_payment_id);
    if (body.razorpay_payout_id) ref.razorpay_payout_id = clean(body.razorpay_payout_id);
    if (body.utr) ref.utr = clean(body.utr);
  } else if (method === "upi") {
    ref.upi_id = clean(body.upi_id);          // which UPI it went to / came from
    ref.payer_name = clean(body.payer_name);
    ref.payer_phone = normPhone(body.payer_phone);
    if (body.reference) ref.utr = clean(body.reference); // UPI txn ref / UTR
  } else if (method === "bank_transfer" || method === "cheque") {
    ref.reference = clean(body.reference);    // UTR / cheque no
    ref.payer_name = clean(body.payer_name);
    if (body.bank) ref.bank = clean(body.bank);
  } else if (method === "cash") {
    // Cash's whole audit trail is a name: who handed it over or took it.
    ref.counterparty = clean(body.received_by || body.payer_name);
  }
  if (body.note) ref.note = clean(body.note);
  return ref;
}

/**
 * Enrich a Razorpay reference from the gateway: verify the id, pull the method,
 * the UTR and the captured amount. Best-effort: a failure returns the ref
 * unchanged with `verify_error`, because a payment the desk saw happen should
 * still be recordable when Razorpay is briefly unreachable.
 */
async function enrich(ref) {
  if (ref.method !== "razorpay" || !ref.razorpay_payment_id || !rzp.isLive()) return ref;
  try {
    const p = await rzp.getPayment(ref.razorpay_payment_id);
    return {
      ...ref,
      verified: true,
      gateway_method: p.method || null,
      gateway_status: p.status || null,
      captured: !!p.captured,
      utr: rzp.utrOf(p) || ref.utr || null,
      vpa: p.vpa || null,
      bank: p.bank || ref.bank || null,
      card_last4: p.card?.last4 || null,
      gateway_amount: (Number(p.amount) || 0) / 100,
    };
  } catch (err) {
    return { ...ref, verified: false, verify_error: err.message };
  }
}

/** One-line human summary of a reference, for a table cell. */
function summarise(ref) {
  if (!ref) return null;
  switch (ref.method) {
    case "razorpay":
    case "razorpayx":
      return [ref.razorpay_payment_id || ref.razorpay_payout_id, ref.utr && `UTR ${ref.utr}`].filter(Boolean).join(" · ") || "Razorpay";
    case "upi":
      return [ref.upi_id, ref.payer_name, ref.utr && `UTR ${ref.utr}`].filter(Boolean).join(" · ") || "UPI";
    case "bank_transfer":
      return [ref.reference && `UTR ${ref.reference}`, ref.bank].filter(Boolean).join(" · ") || "Bank transfer";
    case "cheque":
      return [ref.reference && `Cheque ${ref.reference}`, ref.bank].filter(Boolean).join(" · ") || "Cheque";
    case "cash":
      return ref.counterparty ? `Cash · ${ref.counterparty}` : "Cash";
    default:
      return ref.method_label || ref.method;
  }
}

/** Parse a stored paymemt_response into a display reference (legacy-tolerant). */
function parse(raw) {
  if (!raw) return null;
  let j; try { j = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return null; }
  if (!j || typeof j !== "object") return null;
  // Legacy website rows stored { gateway, razorpay_payment_id, via } with no method.
  if (!j.method && j.razorpay_payment_id) {
    return { method: "razorpay", method_label: "Razorpay (online)", gateway: j.gateway || "razorpay",
      razorpay_payment_id: j.razorpay_payment_id, razorpay_order_id: j.razorpay_order_id || null, via: j.via || "checkout" };
  }
  return j;
}

module.exports = { METHODS, build, enrich, summarise, parse, normPhone };
