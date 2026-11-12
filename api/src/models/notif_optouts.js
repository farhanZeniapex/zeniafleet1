"use strict";
/**
 * notif_optouts: tenant × contact × channel × category. Checked before EVERY send.
 *
 * Opt-out is not a preference, it is a legal obligation, so it is stored against
 * the raw contact string (the phone or email that was actually messaged) rather
 * than against a customer row. A person who says STOP has opted that NUMBER out,
 * whether or not we can tie it back to a master record.
 *
 * Category matters: utility messages (your driver has arrived) survive a
 * marketing opt-out. Category "all" is the blanket refusal.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("notif_optouts", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    channel: { type: DataTypes.STRING(12), allowNull: false },
    contact: { type: DataTypes.STRING(200), allowNull: false },  // normalised phone / lowercased email
    category: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "marketing" }, // marketing|utility|all
    source: { type: DataTypes.STRING(32), allowNull: true },      // inbound_stop | manual | provider
    note: { type: DataTypes.STRING(255), allowNull: true },
    opted_out_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    opted_in_at: { type: DataTypes.DATE, allowNull: true },       // set on re-consent; row is kept as history
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "contact", "channel"] }],
  });
  return M;
};
