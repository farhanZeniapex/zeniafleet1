"use strict";
/**
 * THE LOGBOOK AS THE PAPER SHEET ACTUALLY IS.
 *
 * The digital logbook recorded a date, start/end KM and two photo flags. The
 * printed Pulpit sheet the department signs has eleven columns, and the four it
 * was missing are the ones that make a day auditable:
 *   From / To     : where the cab actually went
 *   Purpose       : why, in the officer's words
 *   User's name   : who used it, and their signature
 *   Driver's sign : the driver's own acknowledgement
 *
 * A day is also not always a duty. "On Leave", "Rest", "Vehicle at HQ", "No
 * use" are all real entries on the paper sheet, and a month of zero-KM days
 * with no reason reads as a gap in the evidence pack. `day_status` records the
 * reason; `gov_day_options` holds the list, seeded with what the sheet uses and
 * open for the operator to add their own: the doc asks for exactly that.
 *
 * Photos and signatures go in `gov_logbook_media` as data URLs, the same shape
 * the corporate duty slip already uses, so a driver's phone can post one
 * without the office having to be involved.
 *
 * `log_token` on the deployment is the driver's link: one URL per vehicle, so
 * the man driving it can enter his own KM daily instead of the office
 * transcribing a paper sheet at month end.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize } = require("./db");
const S = sequelize.Sequelize;

const q = sequelize.getQueryInterface();

async function addColumnIfMissing(table, column, spec) {
  const desc = await q.describeTable(table).catch(() => null);
  if (!desc || desc[column]) return false;
  await q.addColumn(table, column, spec);
  console.log(`  + ${table}.${column}`);
  return true;
}
async function hasTable(name) {
  const tables = await q.showAllTables();
  return tables.map((t) => (typeof t === "string" ? t : t.tableName)).includes(name);
}

// short, unguessable, and readable over the phone if it has to be
const token = () => "LG" + Math.random().toString(36).slice(2, 10).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-logbook-day] starting");

  // ---- the columns the paper sheet has and the screen did not ----
  await addColumnIfMissing("gov_logbook_entries", "from_place", { type: S.STRING(120), allowNull: true });
  await addColumnIfMissing("gov_logbook_entries", "to_place", { type: S.STRING(120), allowNull: true });
  await addColumnIfMissing("gov_logbook_entries", "purpose", { type: S.STRING(200), allowNull: true });
  await addColumnIfMissing("gov_logbook_entries", "day_status", { type: S.STRING(40), allowNull: true }); // Duty | On Leave | Rest | …
  await addColumnIfMissing("gov_logbook_entries", "used_by", { type: S.STRING(120), allowNull: true });
  await addColumnIfMissing("gov_logbook_entries", "user_signed", { type: S.TINYINT, allowNull: false, defaultValue: 0 });
  await addColumnIfMissing("gov_logbook_entries", "driver_signed", { type: S.TINYINT, allowNull: false, defaultValue: 0 });
  await addColumnIfMissing("gov_logbook_entries", "remarks", { type: S.STRING(255), allowNull: true });
  // who put the row in: the office typing a sheet and the driver logging from
  // his phone are different levels of evidence and shouldn't look identical
  await addColumnIfMissing("gov_logbook_entries", "entered_by", { type: S.STRING(16), allowNull: true }); // office | driver
  await addColumnIfMissing("gov_logbook_entries", "entered_at", { type: S.DATE, allowNull: true });

  // ---- the driver's own link ----
  await addColumnIfMissing("gov_vehicle_deployments", "log_token", { type: S.STRING(40), allowNull: true });
  await addColumnIfMissing("gov_vehicle_deployments", "driver_id", { type: S.INTEGER, allowNull: true });

  // ---- media: odometer photos + the two signatures ----
  if (!(await hasTable("gov_logbook_media"))) {
    await q.createTable("gov_logbook_media", {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: S.INTEGER, allowNull: false, defaultValue: 1 },
      entry_id: { type: S.INTEGER, allowNull: false },
      kind: { type: S.STRING(24), allowNull: false }, // start_odo | end_odo | user_sign | driver_sign
      data_url: { type: S.TEXT("medium"), allowNull: true },
      lat: { type: S.FLOAT, allowNull: true },
      lng: { type: S.FLOAT, allowNull: true },
      captured_at: { type: S.DATE, allowNull: true },
      label: { type: S.STRING(120), allowNull: true },
      created_at: { type: S.DATE, allowNull: false, defaultValue: S.NOW },
    });
    await q.addIndex("gov_logbook_media", ["entry_id"]);
    console.log("  + gov_logbook_media");
  }

  // ---- the day-status / purpose lists, extendable by the operator ----
  if (!(await hasTable("gov_day_options"))) {
    await q.createTable("gov_day_options", {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: S.INTEGER, allowNull: false, defaultValue: 1 },
      kind: { type: S.STRING(12), allowNull: false },   // status | purpose
      label: { type: S.STRING(80), allowNull: false },
      counts_as_duty: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
      sort_order: { type: S.INTEGER, allowNull: false, defaultValue: 100 },
      is_seed: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
      status: { type: S.TINYINT, allowNull: false, defaultValue: 1 },
      created_at: { type: S.DATE, allowNull: false, defaultValue: S.NOW },
      updated_at: { type: S.DATE, allowNull: false, defaultValue: S.NOW },
    });
    await q.addIndex("gov_day_options", ["tenant_id", "kind"]);
    console.log("  + gov_day_options");
  }

  // Seed the statuses the paper sheet already uses. `counts_as_duty` decides
  // whether a day belongs in the KM total: a rest day with 0 km is complete,
  // not missing, and the billing summary should stop calling it a gap.
  const SEED = [
    ["status", "Duty", true, 10],
    ["status", "On Leave", false, 20],
    ["status", "Rest", false, 30],
    ["status", "Vehicle at HQ", false, 40],
    ["status", "No use", false, 50],
    ["status", "Under maintenance", false, 60],
    ["purpose", "Official duty", true, 10],
    ["purpose", "Site visit", true, 20],
    ["purpose", "Officer pick-up / drop", true, 30],
    ["purpose", "Station run", true, 40],
  ];
  const [existing] = await sequelize.query("SELECT kind, label FROM gov_day_options");
  const have = new Set(existing.map((r) => `${r.kind}|${r.label.toLowerCase()}`));
  let seeded = 0;
  for (const [kind, label, duty, sort] of SEED) {
    if (have.has(`${kind}|${label.toLowerCase()}`)) continue;
    await sequelize.query(
      `INSERT INTO gov_day_options (tenant_id, kind, label, counts_as_duty, sort_order, is_seed, status, created_at, updated_at)
       VALUES (1, ?, ?, ?, ?, 1, 1, NOW(), NOW())`,
      { replacements: [kind, label, duty ? 1 : 0, sort] }
    );
    seeded++;
  }
  if (seeded) console.log(`  ~ ${seeded} day/purpose option(s) seeded`);

  // Every deployment gets its driver link. Existing rows keep whatever token
  // they already have: a link handed to a driver must not change under him.
  const [rows] = await sequelize.query("SELECT id FROM gov_vehicle_deployments WHERE log_token IS NULL OR log_token = ''");
  for (const r of rows) {
    await sequelize.query("UPDATE gov_vehicle_deployments SET log_token = ? WHERE id = ?", { replacements: [token(), r.id] });
  }
  if (rows.length) console.log(`  ~ driver logbook link issued for ${rows.length} deployment(s)`);

  // A day already logged came from the office: say so, rather than leaving it
  // ambiguous once drivers start posting their own.
  const [marked] = await sequelize.query("UPDATE gov_logbook_entries SET entered_by = 'office' WHERE entered_by IS NULL");
  if (marked?.affectedRows) console.log(`  ~ ${marked.affectedRows} existing day(s) marked as office-entered`);

  // A logged day with KM on it was a duty day; that much is safe to state.
  const [duty] = await sequelize.query("UPDATE gov_logbook_entries SET day_status = 'Duty' WHERE day_status IS NULL AND total_km > 0");
  if (duty?.affectedRows) console.log(`  ~ ${duty.affectedRows} day(s) with KM marked as Duty`);

  console.log("[migrate-logbook-day] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-logbook-day] FAILED", err); process.exit(1); });
