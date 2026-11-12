"use strict";
/**
 * Self-Drive Rental - 1:1 rental setup for a vehicle. Extends the shared
 * `fleet_vehicles` master without bloating it: rental policies, charges, and the
 * India self-drive compliance fields (registration category, plate, permit).
 * A vehicle is `listed` for self-drive only when it is in the self-drive
 * category with a valid permit + insurance (enforced by the availability gate).
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_vehicle_config", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    vehicle_id: { type: DataTypes.INTEGER, allowNull: false },
    branch_id: { type: DataTypes.INTEGER, allowNull: true },
    // private | commercial_taxi | self_drive_rental
    registration_type: { type: DataTypes.STRING(24), allowNull: true },
    plate_category: { type: DataTypes.STRING(24), allowNull: true }, // black_yellow (self-drive) etc.
    permit_number: { type: DataTypes.STRING(48), allowNull: true },
    permit_state: { type: DataTypes.STRING(60), allowNull: true },
    permit_expiry: { type: DataTypes.DATEONLY, allowNull: true },
    min_duration_hrs: { type: DataTypes.INTEGER, allowNull: true },
    max_duration_days: { type: DataTypes.INTEGER, allowNull: true },
    allowed_km_day: { type: DataTypes.INTEGER, allowNull: true },
    unlimited_km: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    deposit_default: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    // full_to_full | same_to_same | included | pay_diff
    fuel_policy: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "full_to_full" },
    geo_restriction: { type: DataTypes.STRING(160), allowNull: true },
    min_age: { type: DataTypes.INTEGER, allowNull: true },
    dl_class: { type: DataTypes.STRING(16), allowNull: true, defaultValue: "LMV" },
    delivery_charge: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    pickup_charge: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    cleaning_charge: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    late_fee_per_hr: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    damage_waiver_available: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    listed: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    transmission: { type: DataTypes.STRING(12), allowNull: true }, // manual | automatic (gearbox filter)
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "vehicle_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.fleet_vehicles, { foreignKey: "vehicle_id", constraints: false });
  };
  return M;
};
