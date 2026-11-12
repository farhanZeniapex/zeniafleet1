"use strict";
/**
 * One thread per client company between their portal users and the Pulpit ops
 * desk. A message is chat, a billing dispute, or a support query: the kind
 * only changes the badge, the thread is the same so nothing gets lost in a
 * second inbox. direction says who wrote it; there is no client→client mail.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("client_messages", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    trip_id: { type: DataTypes.INTEGER, allowNull: true },      // dispute/query anchored to a trip
    kind: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "chat" }, // chat | dispute | support
    direction: { type: DataTypes.STRING(8), allowNull: false }, // client | ops
    sender: { type: DataTypes.STRING(160), allowNull: false },  // "Rakesh Shah (desk@patelinfra…)" / ops email
    body: { type: DataTypes.TEXT, allowNull: false },
    read_by_ops: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    read_by_client: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, { timestamps: false });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "customer_id" });
    M.belongsTo(models.corporate_trips, { foreignKey: "trip_id" });
  };
  return M;
};
