"use strict";
/**
 * CP2: the full design nav. Two new tables (cost centres, messages) and one
 * new column: corporate_trips.cost_centre, the client's chargeback tag.
 * ensureSchema adds missing columns to existing tables, so corporate_trips is
 * in the list for the column, not the table.
 */
require("./env");
const { sequelize, models } = require("./db");
const { ensureSchema } = require("./schema-sync");

(async () => {
  const r = await ensureSchema(sequelize, [
    models.client_cost_centres,
    models.client_messages,
    models.corporate_trips,
  ]);
  for (const t of r.created) console.log("[migrate-client-portal2] + created:", t);
  for (const c of r.columns) console.log("[migrate-client-portal2] + column:", c);
  if (!r.created.length && !r.columns.length) console.log("[migrate-client-portal2] nothing to do");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-client-portal2] FAILED:", e.message); process.exit(1); });
