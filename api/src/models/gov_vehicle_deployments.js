"use strict";
/**
 * LAYER 2: a master vehicle deployed on one government contract.
 *
 * Replaces `gov_vehicles`, which carried its own copy of registration_number,
 * brand_model, vehicle_class, ownership AND all four statutory expiry dates.
 * That duplication meant one physical car could show two different insurance
 * expiries: Compliance read `fleet_vehicles`, the Government screen read
 * `gov_vehicles`.
 *
 * Layer test: "would this still be true if the contract ended tomorrow?"
 *   registration, class, ownership, insurance/permit/fitness/PUC expiry → NO LONGER HERE (master)
 *   km_limit, contract, deployment window                               → yes, they belong here
 *
 * `trips_count` is gone: it is COUNT(gov_logbook_entries) at read time.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_vehicle_deployments", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: false },  // → fleet_vehicles.id (Vehicle Master)
    contract_id: { type: DataTypes.INTEGER, allowNull: true },  // → gov_contracts.id
    km_limit: { type: DataTypes.INTEGER, allowNull: true },     // KM included per cycle under THIS contract
    seats_override: { type: DataTypes.INTEGER, allowNull: true }, // only when the tender demands a different config
    // The driver's own logbook link: one URL per deployed cab, so the man
    // driving it enters his KM daily instead of the office transcribing a
    // paper sheet at month end.
    log_token: { type: DataTypes.STRING(40), allowNull: true },
    driver_id: { type: DataTypes.INTEGER, allowNull: true },
    deployed_from: { type: DataTypes.DATEONLY, allowNull: true },
    deployed_to: { type: DataTypes.DATEONLY, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "contract_id"] }, { fields: ["tenant_id", "vehicle_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.fleet_vehicles, { foreignKey: "vehicle_id", constraints: false });
    M.belongsTo(models.gov_contracts, { foreignKey: "contract_id", constraints: false });
  };
  return M;
};
