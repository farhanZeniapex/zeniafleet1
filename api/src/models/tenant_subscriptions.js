"use strict";
/**
 * ONE ROW PER TENANT = its live subscription.
 *
 * The plan key is also mirrored onto `tenants.plan` so the existing entitlement
 * path keeps working unchanged: same trick the HRMS build used to avoid two
 * competing sources of truth during a migration.
 *
 * Every price column is NULLABLE and means "override the plan". Null is not
 * zero: null means *inherit*, so raising a plan's price raises it for everyone
 * who never negotiated, and leaves negotiated tenants alone. Storing the
 * inherited value instead would silently freeze every tenant at signup pricing.
 */
module.exports = (sequelize, DataTypes) =>
  sequelize.define("tenant_subscriptions", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
    plan_key: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "starter" },
    billing_cycle: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "monthly" }, // monthly | yearly
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "active" }, // active | trial | suspended | cancelled
    payment_status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "pending" }, // paid | pending | overdue

    // ── per-tenant overrides (null → inherit from the plan) ───────────────────
    base_price: { type: DataTypes.INTEGER, allowNull: true },
    price_per_cab: { type: DataTypes.INTEGER, allowNull: true },
    included_cabs: { type: DataTypes.INTEGER, allowNull: true },
    price_per_trip_pack: { type: DataTypes.INTEGER, allowNull: true },
    included_trips: { type: DataTypes.INTEGER, allowNull: true },
    discount_percent: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },

    // Custom-plan allow-lists (null → inherit). Present so a bespoke enterprise
    // deal never needs a bespoke plan row that nobody else will ever use.
    custom_workspaces: { type: DataTypes.JSON, allowNull: true },
    custom_modules: { type: DataTypes.JSON, allowNull: true },
    custom_limits: { type: DataTypes.JSON, allowNull: true },

    trial_ends_at: { type: DataTypes.DATE, allowNull: true },
    renewal_date: { type: DataTypes.DATE, allowNull: true },
    started_at: { type: DataTypes.DATE, allowNull: true },

    // Billing identity: snapshotted onto each invoice so a later edit never
    // rewrites history on an already-issued document.
    gstin: { type: DataTypes.STRING(20), allowNull: true },
    billing_name: { type: DataTypes.STRING(160), allowNull: true },
    billing_address: { type: DataTypes.STRING(255), allowNull: true },
    billing_email: { type: DataTypes.STRING(160), allowNull: true },

    // ── Control Center (additive) ─────────────────────────────────────────────
    // What kind of account this is commercially. Default "paying" so every
    // tenant that existed before the Control Center reads exactly as before.
    // paying | trial | demo | internal
    account_type: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "paying" },
    lead_id: { type: DataTypes.INTEGER, allowNull: true },          // → platform_leads.id
    onboarding: { type: DataTypes.JSON, allowNull: true },          // {owner, go_live_target, notes, live, live_at, started_at}

    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
