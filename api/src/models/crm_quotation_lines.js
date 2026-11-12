"use strict";
// Quotation line: design seedQuotes() line: {state, service, vClass, master, amount, overridden, srcVer}
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("crm_quotation_lines", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    quotation_id: { type: DataTypes.INTEGER, allowNull: false },
    seq: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    state: { type: DataTypes.STRING(60), allowNull: true },
    service: { type: DataTypes.STRING(20), allowNull: true },
    vehicle_class: { type: DataTypes.STRING(40), allowNull: true },
    description: { type: DataTypes.STRING(200), allowNull: true }, // custom lines / label
    is_custom: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    master_amount: { type: DataTypes.FLOAT, allowNull: true }, // rate-master price at quote time
    amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // possibly overridden
    overridden: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    source_version_ref: { type: DataTypes.STRING(16), allowNull: true }, // GJ-v1
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.crm_quotations, { foreignKey: "quotation_id" });
  };
  return M;
};
