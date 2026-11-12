"use strict";
/**
 * Carousel module migration + seed. Idempotent: safe on every deploy.
 *
 * Creates notif_carousels (model sync = CREATE TABLE IF NOT EXISTS) and seeds
 * the built-in cab_search carousel for the website tenant only, so its admin
 * editor opens on a real row. The carousel service falls back to the SAME
 * default when no row exists, so this seed changes nothing behaviourally; it
 * only makes the config visible and editable in the Notification Center.
 *
 * The built-in carousel is the website tenant's own (its Meta template, its
 * card images), so no other company is seeded with it. Rows that already exist
 * are never deleted or changed here; this script only lists other companies
 * that still hold a copy of that template, so they can be cleaned up by hand.
 */
require("./env");
const { DataTypes } = require("sequelize");
const { sequelize, models } = require("./db");
const { DEFAULT_CONFIG } = require("./services/notify/carousel");
const { WEBSITE_TENANT_ID } = require("./services/website-tenant");

async function run() {
  await models.notif_carousels.sync(); // CREATE TABLE IF NOT EXISTS
  // sync() creates a missing table but never adds a new column to an existing
  // one: add trigger_events explicitly for boxes that already have the table.
  const q = sequelize.getQueryInterface();
  const desc = await q.describeTable("notif_carousels").catch(() => ({}));
  if (!desc.trigger_events) {
    await q.addColumn("notif_carousels", "trigger_events", { type: DataTypes.TEXT, allowNull: true });
    console.log("  + notif_carousels.trigger_events");
  }
  console.log("  ✓ notif_carousels ready");

  const site = await models.tenants.findByPk(WEBSITE_TENANT_ID, { attributes: ["id"] }).catch(() => null);
  const ids = site ? [site.id] : [];
  let seeded = 0;
  for (const tid of ids) {
    const [, created] = await models.notif_carousels.findOrCreate({
      where: { tenant_id: tid, ckey: DEFAULT_CONFIG.ckey },
      defaults: {
        tenant_id: tid,
        ckey: DEFAULT_CONFIG.ckey,
        name: DEFAULT_CONFIG.name,
        template_name: DEFAULT_CONFIG.template_name,
        language: DEFAULT_CONFIG.language,
        phone_number_id: DEFAULT_CONFIG.phone_number_id,
        cards: JSON.stringify(DEFAULT_CONFIG.cards),
        body_labels: JSON.stringify(DEFAULT_CONFIG.body_labels),
        fire_on_search: 1,
        status: 1,
        created_at: new Date(),
        updated_at: new Date(),
      },
    });
    if (created) seeded++;
  }
  // Report, never touch: other companies holding the website tenant's template.
  const foreign = await models.notif_carousels.findAll({
    where: { template_name: DEFAULT_CONFIG.template_name },
    attributes: ["id", "tenant_id", "ckey", "status", "fire_on_search"],
  }).catch(() => []);
  for (const r of foreign.filter((x) => Number(x.tenant_id) !== WEBSITE_TENANT_ID)) {
    console.log(`  ! tenant ${r.tenant_id} carousel #${r.id} (${r.ckey}) still uses ${DEFAULT_CONFIG.template_name}; status ${r.status}, fire_on_search ${r.fire_on_search}. Not changed; clean it up by hand.`);
  }
  console.log(`[migrate-carousel] done: ${seeded} carousel(s) seeded for the website tenant`);
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-carousel] failed:", e.message); process.exit(1); });
