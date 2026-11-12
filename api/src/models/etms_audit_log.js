"use strict";
/**
 * ETMS: the immutable audit trail. Every safety-relevant change (route, driver,
 * shift, escort, SOS) writes one append-only row here. The India night-transport
 * norms require route/driver/shift changes to be made only with supervisor
 * knowledge and to be logged; this is that log. Insert-only, never updated.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("etms_audit_log", {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    // roster | trip | shift | driver | escort | sos | employee | ...
    entity: { type: DataTypes.STRING(24), allowNull: false },
    entity_id: { type: DataTypes.INTEGER, allowNull: true },
    action: { type: DataTypes.STRING(48), allowNull: false },
    // admin | system | driver | employee
    actor_kind: { type: DataTypes.STRING(12), allowNull: true },
    actor_id: { type: DataTypes.STRING(120), allowNull: true },
    before_json: { type: DataTypes.JSON, allowNull: true },
    after_json: { type: DataTypes.JSON, allowNull: true },
    at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "entity", "entity_id"] },
      { fields: ["tenant_id", "at"] },
    ],
  });
  return M;
};
