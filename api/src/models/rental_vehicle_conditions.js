"use strict";
/**
 * Self-Drive Rental: a single damage/condition point captured on the digital
 * car diagram during an inspection: which part, type, severity, an estimated
 * cost, whether it is existing or new, and a photo (documents row). Existing
 * damage from the handover is copied so the return can diff against it.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_vehicle_conditions", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    inspection_id: { type: DataTypes.INTEGER, allowNull: false },
    booking_id: { type: DataTypes.INTEGER, allowNull: true },
    part: { type: DataTypes.STRING(40), allowNull: false }, // front_bumper, left_door, windshield...
    damage_type: { type: DataTypes.STRING(24), allowNull: true }, // scratch, dent, broken, glass...
    severity: { type: DataTypes.STRING(12), allowNull: true }, // minor | moderate | major
    description: { type: DataTypes.STRING(240), allowNull: true },
    est_cost: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    is_existing: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    is_new: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    photo_doc_id: { type: DataTypes.INTEGER, allowNull: true }, // -> documents.id
    // normalized 0..1 position on the car body diagram, for the visual damage map
    pos_x: { type: DataTypes.DECIMAL(6, 4), allowNull: true },
    pos_y: { type: DataTypes.DECIMAL(6, 4), allowNull: true },

    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "inspection_id"] },
      { fields: ["tenant_id", "booking_id"] },
    ],
  });
  return M;
};
