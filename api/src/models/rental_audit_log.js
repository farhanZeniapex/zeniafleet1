"use strict";
/**
 * Self-Drive Rental: the immutable audit trail. Every rate/booking/agreement/
 * refund/settlement/rate change writes one append-only row for dispute and
 * audit. Insert-only, never updated.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rental_audit_log", {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    // booking | vehicle | rate_plan | agreement | payment | deposit | settlement | owner | challan
    entity: { type: DataTypes.STRING(24), allowNull: false },
    entity_id: { type: DataTypes.INTEGER, allowNull: true },
    action: { type: DataTypes.STRING(48), allowNull: false },
    actor_kind: { type: DataTypes.STRING(12), allowNull: true }, // admin | system | customer | owner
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
