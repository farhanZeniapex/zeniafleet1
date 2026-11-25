"use strict";
require("./env");
const express = require("express");
require("./lib/async-errors"); // QA-2026-11 P1-1: forward async rejections to the error middleware
const cors = require("cors");
const { sequelize } = require("./db");
const docstore = require("./services/docstore");
const s3 = require("./services/s3");

const app = express();
app.disable("x-powered-by"); // QA-2026-11: do not advertise the framework

// Behind nginx on the server, so req.ip / X-Forwarded-* resolve to the real client.
app.set("trust proxy", 1);

// QA-2026-11 P2: security headers on every API answer (nginx adds them for the
// SPA shells; see deploy/nginx-security-headers.conf).
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (req.secure || req.headers["x-forwarded-proto"] === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

// CORS: wide open locally (the Vite dev server is a different origin), locked to
// the configured origin in production. In the deployed setup nginx serves the UI
// and proxies the API on ONE origin, so the browser never issues a cross-origin
// request at all - this is a second line of defence, not the primary one.
const CORS_ORIGIN = process.env.CORS_ORIGIN;
// Website keys (Control Center): a request to the public enquiry door or the
// widget that names a site key gets CORS only for that key's own website
// addresses, and skips the app-wide policy below. No key = unchanged.
const widget = require("./routes/widget");
app.use(["/intake/v1", "/widget/v1"], widget.helpers.siteKeyCors);
const appCors = cors(CORS_ORIGIN ? { origin: CORS_ORIGIN.split(",").map((s) => s.trim()), credentials: true } : {});
app.use((req, res, next) => (req._siteKeyCors ? next() : appCors(req, res, next)));

// large limit so the Digital Duty Slip can post live odometer/receipt photos +
// signatures as (downscaled) data URLs.
// Razorpay signs the webhook over the RAW bytes, so the parsed object can't be
// re-serialised to check it - key order alone would break the hash. Captured for
// that one path only; holding a 15 MB buffer for every document upload would be
// a memory leak with extra steps.
app.use(express.json({
  limit: "15mb",
  verify: (req, _res, buf) => {
    // Both of these verify an HMAC over the RAW bytes, so the parsed object is
    // useless for the check - key order alone would break the hash.
    const u = req.originalUrl || "";
    if (u.startsWith("/website/razorpay_webhook") || u.startsWith("/hooks/")) req.rawBody = buf;
  },
}));

app.get("/health", (_req, res) => res.json({
  ok: true, service: "zeniafleets-api", doc_storage: docstore.MODE,
}));

// PUBLIC white-label branding: resolves the tenant by ?tenant_id, then ?host
// (the SPA sends location.hostname, so a proxy that rewrites Host cannot change
// the answer), then the request Host header (custom-domain binding). A host that
// maps to no company answers the ZeniaFleets default. Public data only.
async function brandingRoute(req, res) {
  try {
    const cfg = require("./services/tenant-config");
    let tid = req.query.tenant_id ? Number(req.query.tenant_id) : null;
    if (!Number.isInteger(tid) || tid <= 0) tid = null;
    const qHost = typeof req.query.host === "string" ? req.query.host.slice(0, 253) : "";
    if (!tid) tid = await cfg.tenantByHost(qHost || req.headers.host);
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, branding: await cfg.publicBranding(tid) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
}
app.get("/branding", brandingRoute);
// Same answer under /admin/v1, which nginx already proxies on every console host
// (the server blocks in deploy/ do not proxy /branding). Registered before the
// admin router so its sign-in wall never sees it.
app.get("/admin/v1/branding", brandingRoute);
// Tenant routing (SaaS): if the request's host is mapped to a tenant in the
// control registry, run the rest of the request against that tenant's own
// database (db.js resolves models/sequelize from this scope). Additive and
// fail-safe: gated OFF unless TENANCY_ROUTING=on, and an unmapped host or any
// control-plane hiccup falls through to the default connection. So nothing
// changes for Pulpit until its domains are mapped and the gate is turned on.
if (process.env.TENANCY_ROUTING === "on") {
  const { dbForHost } = require("./services/tenancy/router");
  const { runWith } = require("./services/tenancy/context");
  app.use((req, _res, next) => {
    const host = req.headers["x-forwarded-host"] || req.headers.host || "";
    dbForHost(host)
      .then((resolved) => {
        if (!resolved) return next();
        req.tenant = resolved.tenant;
        req.tdb = { sequelize: resolved.sequelize, models: resolved.models };
        runWith({ sequelize: resolved.sequelize, models: resolved.models, tenant: resolved.tenant }, next);
      })
      .catch(() => next());
  });
}

app.use("/website/partner", require("./routes/partner_onboarding")); // vendor onboarding (before /website so the specific path wins)
app.use("/website", require("./routes/website"));
app.use("/salesiq", require("./routes/salesiq")); // PUBLIC SalesIQ bot bridge - a shared token IS the auth
app.use("/duty/share", require("./routes/share")); // PUBLIC vendor statement link - the token IS the auth (before /duty so the specific path wins)
app.use("/duty", require("./routes/duty")); // PUBLIC driver/guest duty slip (no auth)
app.use("/log", require("./routes/logbook")); // PUBLIC driver logbook - the token IS the auth
app.use("/hooks", require("./routes/hooks")); // PUBLIC provider callbacks - the signature IS the auth
app.use("/intake/v1", require("./routes/intake")); // PUBLIC rental inquiry intake - a tenant website's call-back form
app.use("/widget/v1", widget);                     // PUBLIC website enquiry widget - the site key + Origin IS the auth
app.use("/gps/v1", require("./routes/gps"));       // PUBLIC GPS tracker webhook - the tenant's device key IS the auth
app.use("/admin/v1", require("./lib/audit-routes").auditRoutes); // QA-2026-11 P1-13: workspace money/state changes into audit_log
app.use("/admin/v1", require("./routes/admin"));
app.use("/auth/v1", require("./routes/auth"));     // UNIFIED login - one phone number resolves across every app
app.use("/client/v1", require("./routes/client")); // customer-facing portal - its own door, its own scope
app.use("/rider/v1", require("./routes/rider"));   // retail rider portal - third identity tier, same wall discipline
app.use("/emp/v1", require("./routes/emp"));       // ETMS employee app - aud:"emp", phone-OTP
app.use("/drv/v1", require("./routes/drv"));       // ETMS driver app - aud:"drv", phone-OTP
app.use("/vendor/v1", require("./routes/vendor"));  // ETMS vendor portal - aud:"ven", phone-OTP
app.use("/cust/v1", require("./routes/cust"));      // Rental customer marketplace - aud:"cust", phone-OTP
app.use("/owner/v1", require("./routes/owner"));    // Rental owner/host portal - aud:"own", phone-OTP

// catch-all error middleware - a bad request returns 500 JSON, never a dropped socket
// QA-2026-11: DB and validation errors become clear 4xx answers; a real fault is
// a generic 500 (details stay in the server log, never in the response).
const { toHttp } = require("./lib/async-errors");
app.use((err, req, res, _next) => {
  const out = toHttp(err);
  if (out.status >= 500) console.error("[api] request error:", req.method, req.originalUrl, err && (err.stack || err.message));
  else console.warn("[api] request rejected:", req.method, req.originalUrl, out.status, err && err.message);
  if (!res.headersSent) res.status(out.status).json({ ok: false, message: out.message, ...(out.code ? { code: out.code } : {}) });
});
// last-resort guards so one unhandled async error can't take the whole API down
process.on("unhandledRejection", (e) => console.error("[api] unhandledRejection:", e && e.message));
process.on("uncaughtException", (e) => console.error("[api] uncaughtException:", e && e.message));

const PORT = Number(process.env.PORT || 5055);

(async () => {
  try {
    await sequelize.authenticate();
    await sequelize.sync(); // creates tables on first boot; no-op afterwards

    // Prove document storage works BEFORE accepting traffic. A misconfigured
    // bucket or a missing instance role otherwise stays invisible until the
    // first officer tries to upload an RC copy and gets a 500 - by which point
    // the failure looks like an application bug, not a deploy step nobody ran.
    if (docstore.MODE === "s3") {
      await s3.selfTest();
      console.log(`[api] documents -> s3://${s3.cfg().bucket}/${docstore.ROOT_PREFIX}/ (verified)`);
    } else {
      console.log(`[api] documents -> local disk (${docstore.UPLOAD_ROOT})`);
    }

    const server = app.listen(PORT, () => console.log(`[api] listening on http://localhost:${PORT}`));
    try {
      require("./services/etms-ws").attach(server);
    } catch (e) { console.error("[ws] attach failed:", e.message); }

    // Time- and threshold-triggered notifications: document expiry, invoice
    // ageing, pickup reminders, bank guarantees. Started after listen() so a
    // slow first sweep can never delay the port opening.
    require("./services/notify/scheduler").start();

    // R2: rental GPS control tower. Overdue + device-offline are the ABSENCE of
    // an event, so a clock has to look for them. Every 5 minutes, all tenants.
    try {
      const rgps = require("./services/rental-gps");
      const rcomp = require("./services/rental-compliance");
      const runSweep = () => Promise.all([
        rgps.sweepAll().then((r) => { if (r.overdue || r.offline) console.log(`[rental-gps] sweep: ${r.overdue} overdue, ${r.offline} offline across ${r.tenants} tenant(s)`); }),
        rcomp.sweepAllCompliance().then((r) => { if (r.raised) console.log(`[rental-compliance] doc-expiry sweep: ${r.raised} alert(s) across ${r.tenants} tenant(s)`); }),
      ]).catch((e) => console.error("[rental-gps] sweep failed:", e.message));
      setInterval(runSweep, 5 * 60 * 1000).unref();
      setTimeout(runSweep, 30 * 1000).unref();
      console.log("[rental-gps] control-tower sweep on - every 5m (overdue + offline + doc expiry)");
    } catch (e) { console.error("[rental-gps] scheduler init failed:", e.message); }
  } catch (err) {
    console.error("[api] failed to start:", err.message);
    process.exit(1);
  }
})();
