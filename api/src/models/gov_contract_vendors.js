"use strict";
/**
 * A vendor's stint on a contract: "from this date to this date, he is with us".
 *
 * Contracts outlive any one vendor: a cab runs three or four months, then a
 * different vendor's cab takes over. gov_contracts.vendor_id can only name one,
 * so the succession lives here, one row per stint, declared by the operator.
 *
 * The stint's money is NEVER stored: the total paid to the vendor is computed
 * at read time from gov_payment_lines falling inside the stint's window, so the
 * figure always agrees with the ledger instead of drifting from it.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_contract_vendors", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    contract_id: { type: DataTypes.INTEGER, allowNull: false },
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },   // → vendors, when he's in the master
    name: { type: DataTypes.STRING(160), allowNull: false },   // as the operator knows him
    vehicle_no: { type: DataTypes.STRING(40), allowNull: true },
    from_date: { type: DataTypes.DATEONLY, allowNull: false },
    to_date: { type: DataTypes.DATEONLY, allowNull: true },    // null = still with us
    note: { type: DataTypes.STRING(200), allowNull: true },
    // The agreed monthly figure is a TERM OF THE SIGNED AGREEMENT, so it is
    // recorded once against the stint that agreement covers: and the document
    // itself is linked, so "why this amount?" opens the paper that says so.
    agreed_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    agreement_doc_id: { type: DataTypes.INTEGER, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "contract_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.gov_contracts, { foreignKey: "contract_id", constraints: false });
    M.belongsTo(models.vendors, { foreignKey: "vendor_id", constraints: false });
  };
  return M;
};
