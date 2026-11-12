"use strict";
/**
 * ETMS: a woman employee's recorded consent to night-shift work, required by
 * the OSHWC Code and state rules. Kept as an auditable record with a validity
 * window so the compliance pack can prove it at any date.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_consents", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    employee_id: { type: DataTypes.INTEGER, allowNull: false },
    consent_date: { type: DataTypes.DATEONLY, allowNull: false },
    // digital | paper
    method: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "digital" },
    doc_ref: { type: DataTypes.STRING(240), allowNull: true },
    valid_until: { type: DataTypes.DATEONLY, allowNull: true },
    captured_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "employee_id"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.etms_employees, { foreignKey: "employee_id", constraints: false });
  };
  return M;
};
