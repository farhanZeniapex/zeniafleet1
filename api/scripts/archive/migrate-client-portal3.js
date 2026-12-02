"use strict";
/**
 * CP3: branded portal login. One new column: customers.portal_logo.
 *
 * Also a one-time seed: Patel Infrastructure's official logo (their real mark,
 * fetched from patelinfra.com on Yogesh's instruction) is installed for any
 * customer named like "Patel Infra" that has no logo yet. Idempotent: once a
 * logo is set (here or from the console) this never touches it again. Every
 * other client gets theirs uploaded from Corporate → Clients → Portal access.
 * Only Pulpit's own customers are matched (the website tenant, whose client
 * Patel Infrastructure is), never another company's.
 */
require("./env");
const fs = require("fs");
const path = require("path");
const { Op } = require("sequelize");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");
const { WEBSITE_TENANT_ID } = require("./services/website-tenant");

(async () => {
  const r = await ensureSchema(sequelize, [models.customers]);
  for (const t of r.created) console.log("[migrate-client-portal3] + created:", t);
  for (const c of r.columns) console.log("[migrate-client-portal3] + column:", c);
  if (!r.created.length && !r.columns.length) console.log("[migrate-client-portal3] schema up to date");

  const asset = path.join(__dirname, "data", "patel-infra-logo.png");
  if (fs.existsSync(asset)) {
    const patels = await models.customers.findAll({
      // Pulpit's client only: never put this logo on another company's customer.
      where: { tenant_id: WEBSITE_TENANT_ID, name: { [Op.like]: "%Patel Infra%" }, portal_logo: null },
    });
    for (const c of patels) {
      const { saveLogo } = require("./services/branding");
      const rel = saveLogo(c.tenant_id, c.id, fs.readFileSync(asset).toString("base64"));
      await c.update({ portal_logo: rel, updated_at: new Date() });
      console.log(`[migrate-client-portal3] + logo installed: ${c.name} (customer ${c.id})`);
    }
    if (!patels.length) console.log("[migrate-client-portal3] no Patel Infra customer awaiting a logo");
  }

  await sequelize.close();
})().catch((e) => { console.error("[migrate-client-portal3] FAILED:", e.message); process.exit(1); });
