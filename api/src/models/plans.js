"use strict";
/**
 * THE PLAN CATALOG: editable data, not code.
 *
 * The lesson taken from the HRMS build: when plan tiers are hardcoded, giving
 * one customer an extra module means a deploy. Here a plan is a row, so Zenia
 * sales can open a workspace on the Starter tier and every Starter tenant has
 * it on their next request: no restart, no release.
 *
 * BILLING MODES, because a cab business does not meter like a payroll business:
 *
 *   flat           ₹X / month, whatever the size. Simple, predictable.
 *   per_cab        ₹X / cab / month beyond `included_cabs`. The seat model:
 *                  a 40-cab operator pays twice a 20-cab operator.
 *   per_trip_pack  ₹X per pack of N completed trips beyond `included_trips`.
 *                  Suits seasonal operators whose fleet idles half the year.
 *   hybrid         base + cabs + trips. What most real contracts end up being.
 *
 * Money is stored in whole rupees (INTEGER). Fractional rupees on a subscription
 * line are a rounding-drift bug waiting to happen, and GST is computed on the
 * summed total rather than per line for the same reason.
 */
module.exports = (sequelize, DataTypes) =>
  sequelize.define("plans", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    plan_key: { type: DataTypes.STRING(40), allowNull: false, unique: true },
    name: { type: DataTypes.STRING(80), allowNull: false },
    description: { type: DataTypes.STRING(255), allowNull: true },
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "active" }, // active | archived
    is_system: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 }, // system plans cannot be deleted
    is_custom: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 }, // priced per tenant
    color: { type: DataTypes.STRING(16), allowNull: true },
    display_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 100 },

    // ── metering ──────────────────────────────────────────────────────────────
    billing_mode: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "per_cab" },
    base_price: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // ₹/month floor
    price_per_cab: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // ₹/cab/month
    included_cabs: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    trip_pack_size: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 10 }, // trips per pack
    price_per_trip_pack: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    included_trips: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // Yearly is billed as 12 months less this discount: one number, so a
    // "yearly price" can never silently disagree with the monthly one.
    yearly_discount_pct: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 20 },

    // ── entitlements ──────────────────────────────────────────────────────────
    // JSON arrays of workspace keys / module keys from modules.js. A workspace
    // being enabled implies its modules unless enabled_modules narrows it.
    enabled_workspaces: { type: DataTypes.JSON, allowNull: false },
    enabled_modules: { type: DataTypes.JSON, allowNull: true }, // null → all modules of the enabled workspaces
    // { cabs, drivers, users, cities, trips_month, whatsapp, storage_mb }: -1 = unlimited
    limits: { type: DataTypes.JSON, allowNull: false },
    // forward-looking flags surfaced on the plan card
    features: { type: DataTypes.JSON, allowNull: false },

    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
