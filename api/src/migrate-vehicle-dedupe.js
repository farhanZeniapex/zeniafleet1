"use strict";
/**
 * ONE CAB IS ONE ROW.
 *
 * A registration is the cab's identity, but the master stored it as free text,
 * so the same plate typed two ways became two vehicles. GJ18-BT-9767 and
 * GJ18BT9767 were one Bolero Neo of Nileshbhai's, entered twice by two imports:
 * the money (35 payment lines, ~₹16L) and three deployments landed on one row,
 * a deployment and the driver assignment on the other. Nothing joined them, so
 * his cab looked like two half-used cabs, and `migrate-vendor-defaults` skipped
 * him entirely: it only fills a default for a vendor supplying exactly one.
 *
 * Two halves of the same fix, and the order matters:
 *
 *   1. MERGE what is already split. The surviving row is the one the ledger
 *      already believes: most references wins, payment lines counting heaviest,
 *      because rewriting 35 financial rows to satisfy a nicer-looking plate is
 *      how a reconciliation gets broken. Merging is only safe where the group
 *      belongs to ONE vendor: two vendors sharing a normalised plate is a
 *      typo against a real vehicle, not a duplicate, and that needs a human.
 *
 *   2. GUARD so it cannot happen again: a stored normalised registration with
 *      a unique index on (tenant_id, registration_norm). Normalisation strips
 *      every non-alphanumeric, the same rule the vendor screen already applies
 *      when it matches a plate (routes/core.js). The index is the real guard;
 *      the check in POST/PATCH /vehicles exists to turn its 1062 into a
 *      sentence the operator can act on.
 *
 * The index goes on only when no duplicates remain. If a group survives step 1
 * (multi-vendor), it is printed and the index is skipped rather than the deploy
 * being failed or the rows being merged on a guess.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize } = require("./db");
const S = sequelize.Sequelize;

const q = sequelize.getQueryInterface();

// the plate as identity: what routes/core.js already compares on
const NORM_SQL = "UPPER(REGEXP_REPLACE(registration_number, '[^A-Za-z0-9]', ''))";

async function addColumnIfMissing(table, column, spec) {
  const desc = await q.describeTable(table).catch(() => null);
  if (!desc || desc[column]) return false;
  await q.addColumn(table, column, spec);
  console.log(`  + ${table}.${column}`);
  return true;
}
async function hasColumn(table, column) {
  const desc = await q.describeTable(table).catch(() => null);
  return !!(desc && desc[column]);
}
async function hasIndex(table, name) {
  const [rows] = await sequelize.query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = ?`, { replacements: [name] });
  return rows.length > 0;
}

// Every place a vehicle id is written down. `weight` is what that reference is
// worth when deciding which row the business already treats as the real cab:
// a payment line is settled money, a booking is an intention.
const REFS = [
  { table: "gov_vehicle_deployments", column: "vehicle_id", weight: 5 },
  { table: "gov_payment_lines", column: "vehicle_id", weight: 10 },
  { table: "drivers", column: "assigned_vehicle_id", weight: 2 },
  { table: "trip_bookings_offline", column: "assign_vehicle_id", weight: 1 },
  { table: "trip_bookings_offline", column: "vehicle_id", weight: 1 },
  { table: "trip_bookings_offline_visitor", column: "vehicle_id", weight: 1 },
  { table: "vendors", column: "default_vehicle_id", weight: 3 },
];

async function refCount(table, column, id) {
  if (!(await hasColumn(table, column))) return null;
  const [[row]] = await sequelize.query(`SELECT COUNT(*) n FROM \`${table}\` WHERE \`${column}\` = ?`, { replacements: [id] });
  return Number(row.n);
}

async function repoint(table, column, from, to) {
  if (!(await hasColumn(table, column))) return 0;
  const [res] = await sequelize.query(`UPDATE \`${table}\` SET \`${column}\` = ? WHERE \`${column}\` = ?`, { replacements: [to, from] });
  return res?.affectedRows || 0;
}

/**
 * Two deployments of what turned out to be the same cab on the same contract is
 * an artefact of the split, not two postings. Collapse to the widest span the
 * pair actually evidences, the earlier start and the later end, and keep the
 * row the driver's logbook link and entries already hang off.
 */
async function collapseDeployments(vehicleId) {
  const [groups] = await sequelize.query(
    `SELECT contract_id, COUNT(*) n FROM gov_vehicle_deployments
      WHERE vehicle_id = ? AND contract_id IS NOT NULL
      GROUP BY contract_id HAVING COUNT(*) > 1`,
    { replacements: [vehicleId] }
  );
  let collapsed = 0;
  for (const g of groups) {
    const [rows] = await sequelize.query(
      `SELECT d.*, (SELECT COUNT(*) FROM gov_logbook_entries l WHERE l.deployment_id = d.id) AS logs
         FROM gov_vehicle_deployments d
        WHERE d.vehicle_id = ? AND d.contract_id = ? ORDER BY d.id`,
      { replacements: [vehicleId, g.contract_id] }
    );
    // the row carrying the most logged days wins; nothing logged either side
    // means the id already on the surviving vehicle keeps its driver link
    const keep = rows.slice().sort((a, b) => Number(b.logs) - Number(a.logs) || a.id - b.id)[0];
    const drop = rows.filter((r) => r.id !== keep.id);

    const dates = (f) => rows.map((r) => r[f]).filter(Boolean).map((d) => new Date(d));
    const froms = dates("deployed_from");
    const tos = dates("deployed_to");
    const from = froms.length ? new Date(Math.min(...froms)) : null;
    // The widest span the pair evidences: earliest start, latest end. A missing
    // deployed_to is an absence, not a claim that the cab is still out: these
    // rows came off imports that left it blank: so one row carrying a real end
    // date closes the merged span rather than being outvoted by the blank.
    const to = tos.length ? new Date(Math.max(...tos)) : null;
    const firstNonNull = (f) => rows.map((r) => r[f]).find((v) => v !== null && v !== undefined && v !== "");

    await sequelize.query(
      `UPDATE gov_vehicle_deployments
          SET deployed_from = ?, deployed_to = ?, km_limit = ?, seats_override = ?, updated_at = NOW()
        WHERE id = ?`,
      {
        replacements: [
          from ? from.toISOString().slice(0, 10) : null,
          to ? to.toISOString().slice(0, 10) : null,
          firstNonNull("km_limit") ?? null,
          firstNonNull("seats_override") ?? null,
          keep.id,
        ],
      }
    );
    for (const d of drop) {
      await sequelize.query("UPDATE gov_logbook_entries SET deployment_id = ? WHERE deployment_id = ?", { replacements: [keep.id, d.id] });
      await sequelize.query("DELETE FROM gov_vehicle_deployments WHERE id = ?", { replacements: [d.id] });
      collapsed++;
      console.log(`    · contract ${g.contract_id}: deployment ${d.id} folded into ${keep.id}`);
    }
  }
  return collapsed;
}

async function mergeDuplicates() {
  const [groups] = await sequelize.query(`
    SELECT ${NORM_SQL} AS norm, tenant_id, COUNT(*) n
      FROM fleet_vehicles
     GROUP BY tenant_id, norm
    HAVING COUNT(*) > 1
  `);
  if (!groups.length) return { merged: 0, skipped: [] };

  let merged = 0;
  const skipped = [];
  for (const g of groups) {
    const [rows] = await sequelize.query(
      `SELECT * FROM fleet_vehicles WHERE tenant_id = ? AND ${NORM_SQL} = ? ORDER BY id`,
      { replacements: [g.tenant_id, g.norm] }
    );
    const vendorIds = [...new Set(rows.map((r) => r.vendor_id).filter((v) => v != null))];
    if (vendorIds.length > 1) {
      // different vendors cannot be running the same plate: one of these is a
      // mistyped registration standing for a real, different cab
      skipped.push({ norm: g.norm, ids: rows.map((r) => r.id), vendors: vendorIds });
      continue;
    }

    const scored = [];
    for (const r of rows) {
      let score = 0;
      const detail = [];
      for (const ref of REFS) {
        const n = await refCount(ref.table, ref.column, r.id);
        if (n) { score += n * ref.weight; detail.push(`${ref.table}.${ref.column}=${n}`); }
      }
      scored.push({ row: r, score, detail });
    }
    // heaviest evidence wins; a tie goes to the older row rather than a coin toss
    scored.sort((a, b) => b.score - a.score || a.row.id - b.row.id);
    const keep = scored[0];
    const losers = scored.slice(1);

    console.log(`  ~ ${g.norm}: keeping #${keep.row.id} "${keep.row.registration_number}" (score ${keep.score}; ${keep.detail.join(", ") || "no references"})`);
    for (const l of losers) {
      console.log(`      merging #${l.row.id} "${l.row.registration_number}" (score ${l.score}; ${l.detail.join(", ") || "no references"})`);
      for (const ref of REFS) {
        const n = await repoint(ref.table, ref.column, l.row.id, keep.row.id);
        if (n) console.log(`    · ${n} × ${ref.table}.${ref.column} → #${keep.row.id}`);
      }
      await sequelize.query("DELETE FROM fleet_vehicles WHERE id = ?", { replacements: [l.row.id] });
      merged++;
    }

    // the plate as written on the surviving row is now the only spelling; the
    // free-text mirrors carried on other rows should say the same thing
    const reg = keep.row.registration_number;
    for (const [table, column] of [["drivers", "vehicle_label"], ["gov_payment_lines", "vehicle_no"]]) {
      if (!(await hasColumn(table, column))) continue;
      const idCol = table === "drivers" ? "assigned_vehicle_id" : "vehicle_id";
      const [res] = await sequelize.query(
        `UPDATE \`${table}\` SET \`${column}\` = ? WHERE \`${idCol}\` = ? AND \`${column}\` <> ?`,
        { replacements: [reg, keep.row.id, reg] }
      );
      if (res?.affectedRows) console.log(`    · ${res.affectedRows} × ${table}.${column} spelt "${reg}"`);
    }

    const n = await collapseDeployments(keep.row.id);
    if (n) console.log(`    · ${n} duplicate deployment(s) collapsed`);

    // he supplies exactly one cab again, so the thing the vendor-defaults
    // backfill could not say is now simply true
    if (await hasColumn("vendors", "default_vehicle_id")) {
      const [res] = await sequelize.query(
        `UPDATE vendors SET default_vehicle_id = ?
          WHERE id = ? AND (default_vehicle_id IS NULL
             OR default_vehicle_id NOT IN (SELECT id FROM (SELECT id FROM fleet_vehicles) f))`,
        { replacements: [keep.row.id, keep.row.vendor_id] }
      );
      if (res?.affectedRows) console.log(`    · vendor ${keep.row.vendor_id} default vehicle → #${keep.row.id}`);
    }
  }
  return { merged, skipped };
}

/**
 * The merge keeps the row the ledger points at, which is not always the row
 * with the right description of the cab. For GJ18BT9767 the surviving row said
 * "ERTIGA 2023"; its RC and its Bajaj Allianz policy both say a Mahindra Bolero
 * Neo N4, 7-seat diesel, built January 2022: an Ertiga is a petrol Maruti, so
 * that model was never this vehicle. Its permit_expiry was worse: 2027-12-30 is
 * the expiry on GJ18AX7329's permit, which was filed against this plate's slot.
 * A date belonging to another cab is not a weaker fact, it is a false one, and
 * a permit alert on it would be alerting about nothing.
 *
 * Guarded on the wrong value, so it corrects the import once and never argues
 * with what an operator types later.
 */
async function correctFromPapers() {
  const [res] = await sequelize.query(
    `UPDATE fleet_vehicles
        SET brand_model = 'BOLERO NEO N4 2022',
            fuel_type = COALESCE(fuel_type, 'DIESEL'),
            seats = COALESCE(seats, 7),
            permit_expiry = NULL,
            updated_at = NOW()
      WHERE ${NORM_SQL} = 'GJ18BT9767'
        AND brand_model = 'ERTIGA 2023'`
  );
  if (res?.affectedRows) {
    console.log("  ~ GJ18BT9767 described from its RC + policy: BOLERO NEO N4 2022, diesel, 7 seats");
    console.log("    · permit_expiry cleared: 2027-12-30 belongs to GJ18AX7329, not this cab");
  }
}

async function columnExistsIS(table, column) {
  const [[row]] = await sequelize.query(
    "SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?",
    { replacements: [table, column] }
  );
  return Number(row.n) > 0;
}

async function indexColumnsIS(table, name) {
  const [rows] = await sequelize.query(
    "SELECT column_name FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? ORDER BY seq_in_index",
    { replacements: [table, name] }
  );
  return rows.map((r) => r.column_name || r.COLUMN_NAME);
}

async function installGuard() {
  const dupes = await sequelize.query(
    `SELECT ${NORM_SQL} AS norm, COUNT(*) n FROM fleet_vehicles GROUP BY tenant_id, ${NORM_SQL} HAVING COUNT(*) > 1`
  ).then(([r]) => r);
  if (dupes.length) {
    console.log(`  ! unique index NOT installed. ${dupes.length} registration(s) still duplicated: ${dupes.map((d) => d.norm).join(", ")}`);
    console.log("    resolve these by hand, then re-run; the master stays unguarded until then");
    return false;
  }

  // The stored normalised registration the guard sits on. Added with raw DDL,
  // not Sequelize's addColumn: on a freshly synced table that path did not
  // reliably form the GENERATED clause, leaving the column missing while the
  // unique index was still created on tenant_id alone (one cab per tenant).
  if (!(await columnExistsIS("fleet_vehicles", "registration_norm"))) {
    await sequelize.query(
      `ALTER TABLE fleet_vehicles ADD COLUMN registration_norm VARCHAR(32) GENERATED ALWAYS AS (${NORM_SQL}) STORED`
    );
    console.log("  + fleet_vehicles.registration_norm");
  }
  if (!(await columnExistsIS("fleet_vehicles", "registration_norm"))) {
    throw new Error("registration_norm could not be created; refusing to install a partial guard");
  }

  // Heal a malformed guard from an older run: if the index exists but does not
  // cover registration_norm, drop it and rebuild it on (tenant_id, reg_norm).
  const cols = await indexColumnsIS("fleet_vehicles", "uq_fleet_vehicles_reg_norm");
  if (cols.length && !cols.includes("registration_norm")) {
    await sequelize.query("ALTER TABLE fleet_vehicles DROP INDEX uq_fleet_vehicles_reg_norm");
    console.log(`  ~ rebuilt malformed uq_fleet_vehicles_reg_norm (was on ${cols.join(", ")})`);
  }
  if (!(await hasIndex("fleet_vehicles", "uq_fleet_vehicles_reg_norm"))) {
    await sequelize.query("ALTER TABLE fleet_vehicles ADD UNIQUE KEY uq_fleet_vehicles_reg_norm (tenant_id, registration_norm)");
    console.log("  + unique (tenant_id, registration_norm): the same plate cannot be entered twice again");
  }
  return true;
}

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-vehicle-dedupe] starting");

  const { merged, skipped } = await mergeDuplicates();
  if (merged) console.log(`  ~ ${merged} duplicate vehicle row(s) merged`);
  for (const s of skipped) {
    console.log(`  ! ${s.norm} left alone: ids ${s.ids.join(", ")} span vendors ${s.vendors.join(", ")}`);
    console.log("    same plate under two vendors is a typo against a real cab, not a duplicate: needs a decision");
  }

  await correctFromPapers();
  await installGuard();

  console.log("[migrate-vehicle-dedupe] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-vehicle-dedupe] FAILED", err); process.exit(1); });
