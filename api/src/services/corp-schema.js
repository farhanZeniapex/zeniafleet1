"use strict";
/**
 * QA-2026-11: columns the corporate trip lifecycle needs (cancel trail and the
 * driver's extra-day request), added if missing. Idempotent and cheap: one
 * DESCRIBE per table, run once per process when routes/corporate.js loads, so
 * a deploy that skips the migrate chain still gets them. The same columns are
 * declared on models/corporate_trips.js.
 *
 * Run by hand: node src/services/corp-schema.js
 */
const COLUMNS = (S) => [
  ["corporate_trips", "cancel_reason", { type: S.STRING(255), allowNull: true }],
  ["corporate_trips", "cancelled_at", { type: S.DATE, allowNull: true }],
  ["corporate_trips", "cancelled_by", { type: S.STRING(120), allowNull: true }],
  // the driver logged a day beyond the booked end date on the public slip:
  // the office approves it (POST /trips/:id/approve-extra-day) before it bills
  ["corporate_trips", "extra_day_requested", { type: S.BOOLEAN, allowNull: false, defaultValue: false }],
];

let done = null;
function ensureCorpColumns(sequelize) {
  if (done) return done;
  done = (async () => {
    const S = sequelize.Sequelize;
    const q = sequelize.getQueryInterface();
    const added = [];
    const cache = {};
    for (const [table, col, spec] of COLUMNS(S)) {
      cache[table] = cache[table] || (await q.describeTable(table).catch(() => null));
      if (!cache[table] || cache[table][col]) continue;
      await q.addColumn(table, col, spec);
      cache[table][col] = true;
      added.push(`${table}.${col}`);
    }
    if (added.length) console.log(`[corp-schema] added ${added.join(", ")}`);
    return added;
  })().catch((e) => { done = null; console.warn("[corp-schema] could not ensure columns:", e.message); return []; });
  return done;
}

module.exports = { ensureCorpColumns };

if (require.main === module) {
  require("../env");
  const { sequelize } = require("../db");
  ensureCorpColumns(sequelize).then((a) => { console.log("[corp-schema]", a.length ? a.join(", ") : "already up to date"); return sequelize.close(); });
}
