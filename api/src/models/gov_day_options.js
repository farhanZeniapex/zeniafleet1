"use strict";
/**
 * The day-status and purpose lists the logbook offers, per tenant.
 *
 * A hardcoded array would have been shorter, but the doc is explicit: "person
 * can Add new option too From Custom". Depots differ: one calls it "Vehicle
 * at HQ", another "Standby": and an operator who cannot add their own word
 * types it into the remarks column where nothing can group it.
 *
 * `counts_as_duty` is what makes the list more than labels: a Rest day with
 * zero KM is a COMPLETE entry, and the billing summary should stop counting it
 * as a missing day.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_day_options", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    kind: { type: DataTypes.STRING(12), allowNull: false },      // status | purpose
    label: { type: DataTypes.STRING(80), allowNull: false },
    counts_as_duty: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 100 },
    is_seed: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "kind"] }],
  });
  return M;
};
