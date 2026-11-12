"use strict";
/**
 * CONTRACT REPORTS: vendor statement share links.
 * Creates gov_report_shares (one row per link sent to a vendor) with a unique
 * index on the token. Additive and idempotent: safe to run on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-gov-report-shares] starting");
  const q = sequelize.getQueryInterface();
  const S = sequelize.Sequelize;

  const tables = (await q.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tables.includes("gov_report_shares")) {
    await models.gov_report_shares.sync();
    console.log("  + gov_report_shares created");
  } else {
    console.log("  = gov_report_shares present");
    // a table made by an earlier draft gets any column it is missing
    const cols = await q.describeTable("gov_report_shares").catch(() => ({}));
    const add = async (name, spec) => {
      if (!cols[name]) { await q.addColumn("gov_report_shares", name, spec); console.log(`  + gov_report_shares.${name}`); }
    };
    await add("kind", { type: S.STRING(24), allowNull: false, defaultValue: "vendor-statement" });
    await add("vendor_name", { type: S.STRING(160), allowNull: false, defaultValue: "" });
    await add("from_date", { type: S.DATEONLY, allowNull: true });
    await add("to_date", { type: S.DATEONLY, allowNull: true });
    await add("expires_at", { type: S.DATE, allowNull: false, defaultValue: S.NOW });
    await add("created_by", { type: S.STRING(160), allowNull: true });
    await add("revoked_at", { type: S.DATE, allowNull: true });
    await add("view_count", { type: S.INTEGER, allowNull: false, defaultValue: 0 });
    await add("last_viewed_at", { type: S.DATE, allowNull: true });
    await add("created_at", { type: S.DATE, allowNull: false, defaultValue: S.NOW });
  }

  // the token must be unique: it is the only thing a public request carries
  const idx = await q.showIndex("gov_report_shares").catch(() => []);
  const names = new Set(idx.map((i) => i.name));
  const tokenUnique = idx.some((i) => i.unique && (i.fields || []).length === 1 && i.fields[0].attribute === "token");
  if (!tokenUnique) {
    await q.addIndex("gov_report_shares", ["token"], { name: "gov_report_shares_token_uq", unique: true });
    console.log("  + unique index on token");
  }
  if (!names.has("gov_report_shares_contract_ix")) {
    await q.addIndex("gov_report_shares", ["tenant_id", "contract_id"], { name: "gov_report_shares_contract_ix" });
    console.log("  + index on tenant_id, contract_id");
  }

  console.log("[migrate-gov-report-shares] done");
  await sequelize.close();
}
run().catch((e) => { console.error("[migrate-gov-report-shares] FAILED", e); process.exit(1); });
