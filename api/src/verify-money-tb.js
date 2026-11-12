"use strict";
// Local verification: replay fy_book money rows into F1, print the trial balance.
require("./env");
const { sequelize, models } = require("./db");
const ledger = require("./services/ledger");

(async () => {
  try {
    await sequelize.authenticate();
    const before = await tb();
    console.log("TB before money posting:  Dr", before.dr, " Cr", before.cr, " diff", before.diff);

    const res = await ledger.rebuildMoney(1, "consolidation", { reset: true });
    console.log(`\nrebuildMoney: ${res.posted} journals posted from ${res.money_rows} fy_book rows`);

    const after = await tb();
    console.log("\nTB after money posting:   Dr", after.dr, " Cr", after.cr, " diff", after.diff,
      Math.abs(after.diff) < 0.01 ? "  ✓ BALANCED" : "  ✗ OUT OF BALANCE");

    const [rows] = await sequelize.query(`
      SELECT a.code, a.name, a.type,
        ROUND(SUM(l.debit),0) dr, ROUND(SUM(l.credit),0) cr,
        ROUND(SUM(l.debit)-SUM(l.credit),0) bal
      FROM fin_journal_lines l JOIN fin_accounts a ON a.code=l.account_code AND a.tenant_id=l.tenant_id
      WHERE l.tenant_id=1
      GROUP BY a.code, a.name, a.type HAVING ABS(bal)>=1 ORDER BY a.code`);
    console.log("\n=== Trial balance by account ===");
    for (const r of rows) console.log(String(r.code).padEnd(6), String(r.name).padEnd(26), String(r.type).padEnd(10),
      "Dr", String(r.dr).padStart(12), "Cr", String(r.cr).padStart(12), "bal", String(r.bal).padStart(12));
  } catch (e) { console.error("ERR", e.message, e.stack); process.exitCode = 1; }
  finally { await sequelize.close(); }

  async function tb() {
    const [[r]] = await sequelize.query(
      `SELECT ROUND(SUM(debit),0) dr, ROUND(SUM(credit),0) cr, ROUND(SUM(debit)-SUM(credit),0) diff
       FROM fin_journal_lines WHERE tenant_id=1`);
    return r;
  }
})();
