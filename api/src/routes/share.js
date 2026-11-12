"use strict";
/**
 * PUBLIC vendor statement link: GET /duty/share/:token  (NO admin auth).
 *
 * The office makes the link on a government contract's Reports section and
 * sends it to the vendor, usually on WhatsApp. The token IS the auth: 32 random
 * hex characters, unique, expiring, and revocable. Mounted under /duty because
 * nginx already proxies /duty on every console host, so no server change is
 * needed to ship it.
 *
 * What the vendor sees, and nothing more:
 *   · that vendor's statement for that contract and that period, computed live
 *   · the operator's public brand (name, logo, support contact)
 *   · when it was generated and until when the link works
 * Never another vendor's rows, never margins or department money.
 */
const router = require("express").Router();
const { models } = require("../db");
const reports = require("../services/gov-contract-reports");
const tenantConfig = require("../services/tenant-config");

const TOKEN_RE = /^[a-f0-9]{32}$/;
const MSG = {
  unknown: "This link is not valid. Please ask the office to send it again.",
  stopped: "The office has stopped sharing this statement. Please ask them for a new link.",
  expired: "This link has expired. Please ask the office for a new one.",
  busy: "Too many requests from this connection. Please wait a few minutes and try again.",
};
const gone = (res, message) => res.status(404).json({ ok: false, message });

// ---- a small per-IP limit: plenty for a vendor, useless for guessing tokens ----
const WINDOW_MS = 10 * 60 * 1000;
const MAX_HITS = 60;
const hits = new Map(); // ip -> { n, start }
function limited(ip) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start > WINDOW_MS) hits.delete(k);
  const key = String(ip || "unknown");
  const h = hits.get(key);
  if (!h || now - h.start > WINDOW_MS) { hits.set(key, { n: 1, start: now }); return false; }
  h.n += 1;
  return h.n > MAX_HITS;
}

router.get("/:token", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("X-Robots-Tag", "noindex, nofollow");
  res.set("Referrer-Policy", "no-referrer");
  try {
    if (limited(req.ip)) return res.status(429).json({ ok: false, message: MSG.busy });
    const token = String(req.params.token || "").toLowerCase();
    if (!TOKEN_RE.test(token)) return gone(res, MSG.unknown);
    const share = await models.gov_report_shares.findOne({ where: { token } });
    if (!share || share.kind !== "vendor-statement") return gone(res, MSG.unknown);
    if (share.revoked_at) return gone(res, MSG.stopped);
    if (new Date(share.expires_at) <= new Date()) return gone(res, MSG.expired);

    // the contract must belong to the same company the link was made in
    const contract = await models.gov_contracts.findOne({ where: { id: share.contract_id, tenant_id: share.tenant_id } });
    if (!contract) return gone(res, MSG.unknown);

    const statement = await reports.publicVendorStatement(contract, {
      vendor: share.vendor_name, from: share.from_date, to: share.to_date,
    });
    const b = await tenantConfig.publicBranding(share.tenant_id);
    await models.gov_report_shares.update(
      { view_count: models.gov_report_shares.sequelize.literal("view_count + 1"), last_viewed_at: new Date() },
      { where: { id: share.id } },
    );
    return res.json({
      ok: true,
      brand: {
        name: b.brand_name || b.short_name || b.product_name || null,
        logo_url: b.logo || b.logo_url || null,
        support_phone: b.support_phone || null,
        support_email: b.support_email || null,
        website: (b.links && b.links.website) || null,
      },
      statement,
      generated_at: new Date().toISOString(),
      expires_at: share.expires_at,
    });
  } catch (e) {
    console.error("[share] statement failed:", e && e.message);
    return res.status(500).json({ ok: false, message: "The statement could not be opened right now. Please try again in a little while." });
  }
});

// for tests: clear the per-IP counters
router.limiter = { reset: () => hits.clear(), MAX_HITS, WINDOW_MS };

module.exports = router;
