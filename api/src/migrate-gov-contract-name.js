"use strict";
/**
 * Government contracts: give a contract an editable name, and stop the detail
 * page showing the same fleet / vendor many times.
 *
 * The duplication was genuine duplicate ROWS: gov_vehicle_deployments and
 * gov_contract_vendors had no uniqueness guard, and the real-data import and
 * the "add vendor" button both did a bare create, so the same cab or stint
 * could be written several times under one contract. This collapses the
 * existing duplicates to the earliest row (repointing logbook entries first,
 * so no day's log is orphaned) and adds a unique guard on deployments.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize } = require("./db");

async function hasColumn(table, col) {
  const [[r]] = await sequelize.query(
    "SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?",
    { replacements: [table, col] }
  );
  return Number(r.n) > 0;
}
async function hasIndex(table, name) {
  const [[r]] = await sequelize.query(
    "SELECT COUNT(*) n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?",
    { replacements: [table, name] }
  );
  return Number(r.n) > 0;
}
async function tableExists(table) {
  const [[r]] = await sequelize.query(
    "SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?",
    { replacements: [table] }
  );
  return Number(r.n) > 0;
}

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-gov-contract-name] starting");

  // 1) editable contract name
  if (await tableExists("gov_contracts")) {
    if (!(await hasColumn("gov_contracts", "name"))) {
      await sequelize.query("ALTER TABLE gov_contracts ADD COLUMN name VARCHAR(160) NULL AFTER gemc_no");
      console.log("  + gov_contracts.name");
    }
  }

  // 2) collapse duplicate vehicle deployments (same tenant+contract+vehicle)
  if (await tableExists("gov_vehicle_deployments")) {
    const [groups] = await sequelize.query(
      `SELECT tenant_id, contract_id, vehicle_id, MIN(id) keep_id, COUNT(*) n
         FROM gov_vehicle_deployments
        WHERE contract_id IS NOT NULL AND vehicle_id IS NOT NULL
        GROUP BY tenant_id, contract_id, vehicle_id HAVING COUNT(*) > 1`
    );
    let merged = 0;
    const logbook = await tableExists("gov_logbook_entries");
    for (const g of groups) {
      const [losers] = await sequelize.query(
        "SELECT id FROM gov_vehicle_deployments WHERE tenant_id=? AND contract_id=? AND vehicle_id=? AND id<>?",
        { replacements: [g.tenant_id, g.contract_id, g.vehicle_id, g.keep_id] }
      );
      const ids = losers.map((r) => r.id);
      if (!ids.length) continue;
      if (logbook) {
        await sequelize.query(
          `UPDATE gov_logbook_entries SET deployment_id=? WHERE deployment_id IN (${ids.map(() => "?").join(",")})`,
          { replacements: [g.keep_id, ...ids] }
        );
      }
      await sequelize.query(
        `DELETE FROM gov_vehicle_deployments WHERE id IN (${ids.map(() => "?").join(",")})`,
        { replacements: ids }
      );
      merged += ids.length;
    }
    if (merged) console.log(`  ~ collapsed ${merged} duplicate vehicle deployment(s)`);

    if (!(await hasIndex("gov_vehicle_deployments", "uq_gvd_contract_vehicle"))) {
      // after the collapse there are no duplicates left, so the guard installs
      try {
        await sequelize.query("ALTER TABLE gov_vehicle_deployments ADD UNIQUE KEY uq_gvd_contract_vehicle (tenant_id, contract_id, vehicle_id)");
        console.log("  + unique (tenant_id, contract_id, vehicle_id) on gov_vehicle_deployments");
      } catch (e) {
        console.log("  ! unique guard on gov_vehicle_deployments skipped:", e.message);
      }
    }
  }

  // 3) collapse duplicate vendor stints (same tenant+contract+name+cab+start)
  if (await tableExists("gov_contract_vendors")) {
    const [groups] = await sequelize.query(
      `SELECT MIN(id) keep_id, COUNT(*) n
         FROM gov_contract_vendors
        WHERE contract_id IS NOT NULL
        GROUP BY tenant_id, contract_id, name, COALESCE(vehicle_no,''), COALESCE(from_date,'1900-01-01')
       HAVING COUNT(*) > 1`
    );
    let merged = 0;
    for (const g of groups) {
      const [[meta]] = await sequelize.query("SELECT tenant_id, contract_id, name, vehicle_no, from_date FROM gov_contract_vendors WHERE id=?", { replacements: [g.keep_id] });
      const [losers] = await sequelize.query(
        `SELECT id FROM gov_contract_vendors
          WHERE tenant_id=? AND contract_id=? AND name<=>? AND vehicle_no<=>? AND from_date<=>? AND id<>?`,
        { replacements: [meta.tenant_id, meta.contract_id, meta.name, meta.vehicle_no, meta.from_date, g.keep_id] }
      );
      const ids = losers.map((r) => r.id);
      if (!ids.length) continue;
      await sequelize.query(`DELETE FROM gov_contract_vendors WHERE id IN (${ids.map(() => "?").join(",")})`, { replacements: ids });
      merged += ids.length;
    }
    if (merged) console.log(`  ~ collapsed ${merged} duplicate vendor stint(s)`);
  }

  console.log("[migrate-gov-contract-name] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-gov-contract-name] FAILED", err); process.exit(1); });
