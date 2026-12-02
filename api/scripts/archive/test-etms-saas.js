"use strict";
/**
 * SaaS white-label + integration config: branding, operator logo, per-tenant
 * Google Maps key (encrypted at rest), and domain binding. Real DB, throwaway
 * tenant, self-cleans.
 *
 *   node src/test-etms-saas.js
 */
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");
const cfg = require("./services/tenant-config");

const TID = 999905;
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use("/settings", (req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test" }; next(); }, require("./routes/settings"));
  // mirror the public branding route from index.js
  app.get("/branding", async (req, res) => {
    let tid = req.query.tenant_id ? Number(req.query.tenant_id) : null;
    if (!tid) tid = await cfg.tenantByHost(req.query.host || req.headers.host);
    res.json({ ok: true, branding: await cfg.publicBranding(tid) });
  });
  const server = app.listen(0);
  const port = server.address().port;
  const call = async (m, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: m, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json();
    if (!j.ok) throw new Error(`${m} ${p} -> ${r.status} ${j.message}`);
    return j;
  };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    await models.tenants.findOrCreate({ where: { id: TID }, defaults: { id: TID, name: "ZeniaFleets Default", slug: "saas-test-" + TID, workspaces: ["corporate_live"] } });

    // branding
    await call("PUT", "/settings/branding", { product_name: "Pulpit Commute", primary_color: "#0057FF", login_tagline: "Corporate transport, run right", powered_by: true, support_email: "help@pulpit.com" });
    const b = (await call("GET", "/settings/branding")).branding;
    assert(b.product_name === "Pulpit Commute" && b.primary_color === "#0057FF", "branding saved");
    out.push(`branding saved: "${b.product_name}" ${b.primary_color}`);

    // operator logo
    const logo = (await call("POST", "/settings/logo", { image: PNG })).logo;
    assert(typeof logo === "string" && logo.startsWith("data:image/"), "operator logo stored + returned as data uri");
    out.push("operator logo uploaded (stored on disk, served as data URI)");

    // per-tenant Google Maps key (encrypted at rest)
    await call("PUT", "/settings/integrations", { maps_mode: "custom", maps_key: "AIzaTENANTKEY999" });
    const integ = (await call("GET", "/settings/integrations")).maps;
    assert(integ.mode === "custom" && integ.key_masked === "****Y999", `maps key masked (${integ.key_masked})`);
    const resolved = await cfg.mapsKey(TID);
    assert(resolved === "AIzaTENANTKEY999", "mapsKey() decrypts the tenant's own key");
    const rawRow = await models.tenant_settings.findOne({ where: { tenant_id: TID } });
    assert(rawRow.maps_key_enc.startsWith("enc:v1:"), "maps key is encrypted at rest, not plaintext");
    out.push("per-tenant Google Maps key: encrypted at rest, resolved for use");

    // domain binding
    await call("PUT", "/settings/domains", { primary_domain: "Commute.Pulpit.com", domains: ["c2.pulpit.com"] });
    assert(await cfg.tenantByHost("commute.pulpit.com") === TID, "primary domain resolves to tenant");
    assert(await cfg.tenantByHost("c2.pulpit.com:443") === TID, "secondary domain (with port) resolves to tenant");
    out.push("domain binding: primary + secondary hostnames resolve to the tenant");

    // public branding resolves by host (what a login screen calls before auth)
    const pub = (await call("GET", "/branding?host=commute.pulpit.com")).branding;
    assert(pub.product_name === "Pulpit Commute" && pub.logo && pub.powered_by === true, "public branding by host");
    out.push("public /branding resolves by domain (product name + logo + powered-by)");

    // fallback: unknown host gets default ZeniaFleets branding
    const dft = (await call("GET", "/branding?host=unknown.example")).branding;
    assert(dft.product_name === "ZeniaFleets" && dft.primary_color === "#F94F10", "default branding fallback");
    out.push("unknown host falls back to default ZeniaFleets branding");

    console.log("\nSaaS white-label config smoke test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    const r = await models.tenant_settings.findOne({ where: { tenant_id: TID } }).catch(() => null);
    if (r?.logo_path) { try { require("./services/branding").deleteLogo(r.logo_path); } catch (_) {} }
    await models.tenant_settings.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.tenants.destroy({ where: { id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nSaaS config smoke test FAILED:", e.message); process.exit(1); });
