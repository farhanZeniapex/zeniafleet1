"use strict";
// One duty day in a vehicle's digital logbook. Start/end KM + photo flags +
// the department officer's signature: this is the evidence pack a GeM bill
// cannot be submitted without.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_logbook_entries", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    deployment_id: { type: DataTypes.INTEGER, allowNull: false }, // → gov_vehicle_deployments.id
    contract_id: { type: DataTypes.INTEGER, allowNull: true },
    log_date: { type: DataTypes.DATEONLY, allowNull: false },
    start_time: { type: DataTypes.STRING(12), allowNull: true },
    end_time: { type: DataTypes.STRING(12), allowNull: true },
    start_km: { type: DataTypes.INTEGER, allowNull: true },
    end_km: { type: DataTypes.INTEGER, allowNull: true },
    total_km: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    hours: { type: DataTypes.STRING(16), allowNull: true },
    // the columns the printed sheet has: where it went, why, and who signed
    from_place: { type: DataTypes.STRING(120), allowNull: true },
    to_place: { type: DataTypes.STRING(120), allowNull: true },
    purpose: { type: DataTypes.STRING(200), allowNull: true },
    // Duty | On Leave | Rest | Vehicle at HQ | No use | … (gov_day_options)
    day_status: { type: DataTypes.STRING(40), allowNull: true },
    used_by: { type: DataTypes.STRING(120), allowNull: true },
    user_signed: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    driver_signed: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    remarks: { type: DataTypes.STRING(255), allowNull: true },
    // office | driver: a day typed up at month end and a day logged from the
    // cab are different levels of evidence and shouldn't look the same
    entered_by: { type: DataTypes.STRING(16), allowNull: true },
    entered_at: { type: DataTypes.DATE, allowNull: true },

    photo_start: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    photo_end: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    officer_signed: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.gov_vehicle_deployments, { foreignKey: "deployment_id", constraints: false });
    M.hasMany(models.gov_logbook_media, { foreignKey: "entry_id", constraints: false });
  };
  return M;
};
