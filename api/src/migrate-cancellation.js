"use strict";
/**
 * Cancellation, refunds and driver-payment terms: NON-DESTRUCTIVE, re-runnable.
 *
 *   node src/migrate-cancellation.js
 *
 * Adds:
 *   · trip_bookings_offline.driver_advance / driver_terms / driver_notes
 *     / assigned_at / assigned_by
 *   · tables cancellation_policies and booking_refunds
 *   · the default cancellation slabs, once per tenant
 *
 * MUST run before the API restarts: an API that boots first would define its
 * models against a schema missing these columns. That ordering is why deploy.sh
 * runs every migration ahead of systemctl restart.
 *
 * Columns only: see schema-sync.js for why this no longer alter-syncs every
 * model on the connection.
 */
require("./env");
const { sequelize, models } = require("./db");
const cancellation = require("./services/cancellation");
const schema = require("./schema-sync");

async function main() {
  await sequelize.authenticate();

  schema.report("cancellation & refunds", await schema.ensureSchema(sequelize, [
    models.trip_bookings_offline, models.cancellation_policies, models.booking_refunds,
  ]));

  const tenants = await models.tenants.findAll();
  for (const t of tenants) {
    const before = await models.cancellation_policies.count({ where: { tenant_id: t.id } });
    await cancellation.ensureSlabs(t.id);
    const after = await models.cancellation_policies.count({ where: { tenant_id: t.id } });
    console.log(
      after > before
        ? `· ${t.name}: seeded ${after - before} default cancellation slab(s)`
        : `· ${t.name}: ${after} slab(s) already configured: left alone`
    );
  }

  // Loud, because these are defaults nobody at the business has agreed to yet.
  console.log(
    "\n  The seeded slabs are ordinary industry defaults (100% ≥48h, 50% 24-48h, 0% under 24h)." +
    "\n  Review them under the tenant's cancellation policy before the first real refund.\n"
  );
}

main()
  .then(() => sequelize.close())
  .catch((err) => {
    console.error("[migrate-cancellation] failed:", err.message);
    process.exit(1);
  });
