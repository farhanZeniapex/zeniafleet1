"use strict";
/**
 * Self-Drive Rental (R3) - an incident during (or tied to) a rental: accident,
 * theft, breakdown, traffic fine, customer complaint, fire or other. Distinct
 * from a return-inspection damage (rental_damages): an incident is an EVENT in
 * the world, logged when it happens, worked to resolution, and it may cost
 * money. Photos and reports attach as `documents` rows (owner_type
 * rental_incident).
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_incidents", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: true },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: true },
    customer_ref: { type: DataTypes.INTEGER, allowNull: true },
    // accident | theft | breakdown | fine | complaint | fire | other
    type: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "other" },
    severity: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "moderate" }, // minor | moderate | major | critical
    title: { type: DataTypes.STRING(160), allowNull: false },
    description: { type: DataTypes.STRING(1000), allowNull: true },
    location: { type: DataTypes.STRING(200), allowNull: true },
    lat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    lng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    occurred_at: { type: DataTypes.DATE, allowNull: true },
    reported_by: { type: DataTypes.STRING(120), allowNull: true },
    // open | investigating | resolved | closed
    status: { type: DataTypes.STRING(14), allowNull: false, defaultValue: "open" },
    resolution: { type: DataTypes.STRING(600), allowNull: true },
    cost: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "status"] },
      { fields: ["tenant_id", "vehicle_id"] },
      { fields: ["tenant_id", "booking_id"] },
    ],
  });
  return M;
};
