"use strict";
/**
 * ETMS: the incident register. A structured record for anything that went
 * wrong on a trip (safety, behaviour, accident), with a corrective-action note
 * and closure, linkable to an SOS event and, where relevant, the POSH process.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_incidents", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: true },
    trip_id: { type: DataTypes.INTEGER, allowNull: true },
    sos_id: { type: DataTypes.INTEGER, allowNull: true },
    category: { type: DataTypes.STRING(48), allowNull: true },
    // low | med | high | critical
    severity: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "low" },
    summary: { type: DataTypes.STRING(400), allowNull: true },
    // open | investigating | capa | closed
    status: { type: DataTypes.STRING(14), allowNull: false, defaultValue: "open" },
    reported_by: { type: DataTypes.STRING(120), allowNull: true },
    capa: { type: DataTypes.STRING(600), allowNull: true },
    closed_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "status"] },
      { fields: ["tenant_id", "trip_id"] },
    ],
  });
  return M;
};
