"use strict";
/**
 * PUBLIC GPS tracker webhook - /gps/v1/:tenant/:provider. Real trackers (or a
 * provider's cloud) push positions here instead of through an admin session.
 *
 *   POST /gps/v1/<tenant id or slug>/<generic|traccar|wialon|loconav>
 *   X-Device-Key: <the tenant's GPS key, set in Rental > Configuration>
 *   body: one provider payload, or { positions: [...] } / an array (max 200)
 *
 * Every position goes through the same control-tower engine as the console
 * (rental-gps.ingest): normalisation, auto-registration of unknown devices,
 * live position, overspeed / geofence / unauthorised-ignition alerts. A tenant
 * with no key set has this door closed.
 */
const router = require("express").Router();
const crypto = require("crypto");
const { models } = require("../db");

const MAX_BATCH = 200;

async function tenantFor(ref) {
  const s = String(ref || "").trim();
  if (!s) return null;
  return /^\d+$/.test(s) ? models.tenants.findByPk(Number(s)) : models.tenants.findOne({ where: { slug: s.toLowerCase() } });
}
function sameKey(a, b) {
  const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || ""));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

router.post("/:tenant/:provider", async (req, res) => {
  try {
    const t = await tenantFor(req.params.tenant);
    if (!t) return res.status(404).json({ ok: false, message: "unknown tenant" });
    const cfg = await require("../services/rental-config").getConfig(t.id);
    const key = cfg.flags && cfg.flags.gps_ingest_key;
    if (!key) return res.status(403).json({ ok: false, message: "GPS webhook is not enabled for this tenant" });
    if (!sameKey(req.headers["x-device-key"], key)) return res.status(401).json({ ok: false, message: "bad device key" });

    const gps = require("../services/rental-gps");
    const provider = String(req.params.provider || "generic").toLowerCase();
    if (!gps.ADAPTERS[provider]) return res.status(400).json({ ok: false, message: `unknown provider; use one of ${Object.keys(gps.ADAPTERS).join(", ")}` });
    const b = req.body;
    const list = Array.isArray(b) ? b : Array.isArray(b && b.positions) ? b.positions : [b];
    if (list.length > MAX_BATCH) return res.status(413).json({ ok: false, message: `send at most ${MAX_BATCH} positions per request` });

    let accepted = 0, alerts = 0; const errors = [];
    for (const payload of list) {
      try { const r = await gps.ingest({ tenantId: t.id, provider, payload }); accepted++; alerts += (r.alerts || []).length; }
      catch (e) { errors.push(e.message); if (errors.length > 20) break; }
    }
    return res.status(errors.length && !accepted ? 400 : 200).json({ ok: accepted > 0, accepted, rejected: errors.length, alerts, errors: errors.slice(0, 5) });
  } catch (e) {
    return res.status(500).json({ ok: false, message: e.message });
  }
});

module.exports = router;
