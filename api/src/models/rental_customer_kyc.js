"use strict";
/**
 * Self-Drive Rental: the KYC profile for a retail customer. The customer
 * identity itself is a `rider_users` row (reused); this adds the self-drive
 * specifics: DOB, driving licence (number/class/expiry, verified vs Parivahan),
 * and the KYC + risk status that gate handover. Never store raw Aadhaar images.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_customer_kyc", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_ref: { type: DataTypes.INTEGER, allowNull: false }, // -> rider_users.id
    dob: { type: DataTypes.DATEONLY, allowNull: true },
    address: { type: DataTypes.STRING(400), allowNull: true },
    city: { type: DataTypes.STRING(80), allowNull: true },
    state: { type: DataTypes.STRING(60), allowNull: true },
    country: { type: DataTypes.STRING(60), allowNull: true, defaultValue: "India" },
    pan: { type: DataTypes.STRING(12), allowNull: true },
    dl_number: { type: DataTypes.STRING(32), allowNull: true },
    dl_class: { type: DataTypes.STRING(16), allowNull: true, defaultValue: "LMV" },
    dl_expiry: { type: DataTypes.DATEONLY, allowNull: true },
    dl_verified: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    // pending | submitted | review | verified | rejected | expired
    kyc_status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "pending" },
    // normal | watch | blocked
    risk_status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "normal" },
    verified_by: { type: DataTypes.STRING(120), allowNull: true },
    verified_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { unique: true, fields: ["tenant_id", "customer_ref"] },
      { fields: ["tenant_id", "kyc_status"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.rider_users, { foreignKey: "customer_ref", constraints: false });
  };
  return M;
};
