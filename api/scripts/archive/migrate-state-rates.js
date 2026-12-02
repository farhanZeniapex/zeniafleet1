"use strict";
/**
 * Per-state retail rate cards. Idempotent: safe on every deploy.
 *
 * Until now one rate card priced every quote, wherever the customer stood. That
 * card is Gujarat's: it was built from Gujarat operations and it is correct
 * there and nowhere else in particular. A Mumbai customer was being quoted
 * Ahmedabad's per-km rate and nobody could see that happening.
 *
 * This gives every state and union territory its own card, seeded FROM the
 * existing one. Two things follow from that, and both are deliberate:
 *
 *  1. Nothing changes price today. Every state starts with identical numbers,
 *     so the migration is a no-op for every quote until somebody edits a state.
 *  2. Every state except Gujarat is therefore carrying numbers nobody has
 *     agreed to. They are recorded as `cloned_from: 'GJ'` with `reviewed_at`
 *     NULL, and the API and the UI say so out loud until a human confirms them.
 *     An unreviewed placeholder that looks like a tariff is worse than no
 *     tariff, because it gets quoted.
 *
 * The original rows keep `state_code = NULL` and become the DEFAULT card: what
 * prices a pickup we cannot place in any state.
 */
require("./env");
const { sequelize, models } = require("./db");
const geo = require("./data/india-geo");
const S = sequelize.Sequelize;

const q = sequelize.getQueryInterface();
const BASE = "GJ"; // the state the existing card actually describes

async function addColumnIfMissing(table, column, spec) {
  const desc = await q.describeTable(table).catch(() => null);
  if (!desc || desc[column]) return false;
  await q.addColumn(table, column, spec);
  console.log(`  + ${table}.${column}`);
  return true;
}

const stateCol = { type: S.STRING(4), allowNull: true };

/** Copy a row's data fields, dropping the primary key and stamping the state. */
function cloneOf(row, state_code, drop = []) {
  const data = { ...row.get({ plain: true }) };
  delete data.id;
  for (const f of drop) delete data[f];
  data.state_code = state_code;
  data.created_at = new Date();
  data.updated_at = new Date();
  return data;
}

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-state-rates] starting");

  // ---- 1. the columns -----------------------------------------------------
  for (const t of [
    "website_outstation_trip_fare",
    "website_local_trip_fare",
    "website_rental_trip_fare",
    "website_outstation_trip_fare_cities",
    "website_outstation_trip_fare_fixed_cities",
  ]) {
    await addColumnIfMissing(t, "state_code", stateCol);
  }

  // ---- 2. the registry ----------------------------------------------------
  await models.fare_state_cards.sync();

  // ---- 3. clone the default card into every state -------------------------
  // Read the DEFAULT rows once (state_code IS NULL): they are the source of
  // truth for every clone, so a re-run cannot cascade a state's own edits.
  const srcOutstation = await models.website_outstation_trip_fare.findAll({ where: { state_code: null } });
  const srcLocal = await models.website_local_trip_fare.findAll({
    where: { state_code: null },
    include: [{ model: models.website_local_trip_fare_ranges }],
  });
  const srcRental = await models.website_rental_trip_fare.findAll({
    where: { state_code: null },
    include: [{ model: models.website_rental_trip_fare_ranges }],
  });

  if (!srcOutstation.length && !srcLocal.length && !srcRental.length) {
    console.log("  ! no default rate card found: nothing to clone. Seed the rates first.");
    await sequelize.close();
    return;
  }
  console.log(`  source card: ${srcOutstation.length} outstation, ${srcLocal.length} local, ${srcRental.length} rental rows`);

  let made = 0, skipped = 0;
  for (const st of geo.STATES) {
    const code = st.code;

    const existing = await models.fare_state_cards.findOne({ where: { tenant_id: 1, state_code: code } });
    if (existing) { skipped++; continue; }

    // Outstation: one row per vehicle class.
    for (const r of srcOutstation) {
      await models.website_outstation_trip_fare.create(cloneOf(r, code));
    }

    // Local: the row plus its km bands, which have to be re-pointed at the
    // new parent or every state would share Gujarat's bands.
    for (const r of srcLocal) {
      const parent = await models.website_local_trip_fare.create(
        cloneOf(r, code, ["website_local_trip_fare_ranges", "vehicle_type"])
      );
      for (const band of r.website_local_trip_fare_ranges || []) {
        const b = cloneOf(band, undefined, ["website_local_trip_fare"]);
        delete b.state_code; // bands inherit the state through their parent
        b.website_local_trip_fare_id = parent.id;
        await models.website_local_trip_fare_ranges.create(b);
      }
    }

    // Rental: same shape: the row plus its hour slabs.
    for (const r of srcRental) {
      const parent = await models.website_rental_trip_fare.create(
        cloneOf(r, code, ["website_rental_trip_fare_ranges", "vehicle_type"])
      );
      for (const slab of r.website_rental_trip_fare_ranges || []) {
        const s = cloneOf(slab, undefined, ["website_rental_trip_fare"]);
        delete s.state_code;
        s.website_rental_trip_fare_id = parent.id;
        await models.website_rental_trip_fare_ranges.create(s);
      }
    }

    await models.fare_state_cards.create({
      tenant_id: 1,
      state: st.state,
      state_code: code,
      is_ut: st.ut ? 1 : 0,
      // Gujarat is the one card these numbers were actually built for, so it
      // alone starts reviewed. Everything else is explicitly a copy.
      cloned_from: code === BASE ? null : BASE,
      reviewed_at: code === BASE ? new Date() : null,
      reviewed_by: code === BASE ? "migration (existing live rates)" : null,
      notes: code === BASE
        ? "The rate card the business was already running on."
        : `Seeded from ${BASE}. Provisional: confirm the per-km rate, driver allowance and minimum km for this state before quoting from it.`,
    });
    made++;
  }

  console.log(`[migrate-state-rates] ${made} state cards created, ${skipped} already present`);
  const unreviewed = await models.fare_state_cards.count({ where: { reviewed_at: null } });
  if (unreviewed) console.log(`  ${unreviewed} state cards are unreviewed clones: they price at Gujarat's rates until edited`);
  await sequelize.close();
}

run().catch((e) => { console.error("[migrate-state-rates] failed:", e.message); process.exit(1); });
