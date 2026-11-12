"use strict";
/**
 * A READ-ONLY LINK to one vendor's payment statement on one government contract.
 *
 * The office creates it from the contract's Reports section and sends it to the
 * vendor (usually on WhatsApp). The link carries only a random token; the
 * statement itself is computed live from the money spine every time it is
 * opened, scoped to this row's tenant, contract, vendor and period, so it can
 * never show another vendor's rows or the operator's margins.
 *
 * A link stops working when it expires or when the office revokes it.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_report_shares", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    contract_id: { type: DataTypes.INTEGER, allowNull: false },
    kind: { type: DataTypes.STRING(24), allowNull: false, defaultValue: "vendor-statement" },
    vendor_name: { type: DataTypes.STRING(160), allowNull: false },   // the payout party name, as the statement filters on it
    from_date: { type: DataTypes.DATEONLY, allowNull: true },         // null = from the start of the contract
    to_date: { type: DataTypes.DATEONLY, allowNull: true },           // null = up to today
    token: { type: DataTypes.STRING(32), allowNull: false },          // 32 hex chars from crypto.randomBytes(16)
    expires_at: { type: DataTypes.DATE, allowNull: false },
    created_by: { type: DataTypes.STRING(160), allowNull: true },     // who in the office made the link
    revoked_at: { type: DataTypes.DATE, allowNull: true },
    view_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    last_viewed_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    tableName: "gov_report_shares",
    indexes: [
      { name: "gov_report_shares_token_uq", unique: true, fields: ["token"] },
      { name: "gov_report_shares_contract_ix", fields: ["tenant_id", "contract_id"] },
    ],
  });
  return M;
};
