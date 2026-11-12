"use strict";
// F4: the driver wallet, OUTSIDE the trip flow (trip earnings already accrue
// through the trip's own postings; recording them here too would double-count).
//
//   advance   we handed the driver money   → driver owes us   (Dr 1300 · Cr Bank)
//   penalty   we charged the driver        → driver owes more (Dr 1300 · Cr Other Income)
//   recover   the debt came back           → (Dr Bank · Cr 1300), or netted
//             against a payout ("against payout" mode → Dr 2100 · Cr 1300)
//
// A driver's wallet balance = advances + penalties − recoveries, which is
// exactly the 1300 ledger filtered to the driver dimension.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("driver_wallet_txns", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    driver_id: { type: DataTypes.INTEGER, allowNull: false },
    kind: { type: DataTypes.STRING(12), allowNull: false }, // advance | penalty | recover
    amount: { type: DataTypes.FLOAT, allowNull: false },
    mode: { type: DataTypes.STRING(24), allowNull: true },  // Cash / Bank / UPI / Against payout
    reference: { type: DataTypes.STRING(80), allowNull: true },
    note: { type: DataTypes.STRING(255), allowNull: true },
    at: { type: DataTypes.DATEONLY, allowNull: true },
    recorded_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, { indexes: [{ fields: ["tenant_id", "driver_id"] }] });
  M.associate = (models) => {
    M.belongsTo(models.drivers, { foreignKey: "driver_id" });
  };
  return M;
};
