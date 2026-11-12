"use strict";
/**
 * One demo-data run for one tenant. `rows` records the id of EVERY row the run
 * created, per model ({ fleet_vehicles: [1,2], drivers: [..] }), so removing
 * the demo deletes exactly those rows and nothing a customer typed in.
 */
module.exports = (sequelize, DataTypes) =>
  sequelize.define("demo_batches", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    workspaces: { type: DataTypes.JSON, allowNull: true },
    rows: { type: DataTypes.JSON, allowNull: true },
    counts: { type: DataTypes.JSON, allowNull: true },
    created_by: { type: DataTypes.STRING(160), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id"] }],
  });
