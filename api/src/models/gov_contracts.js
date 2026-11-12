"use strict";
// A live GeM contract, keyed by GEMC number. The billing cycle here drives the
// billing engine; billed/received drive reconciliation.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_contracts", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    gemc_no: { type: DataTypes.STRING(60), allowNull: false }, // GEMC-511687793465627
    name: { type: DataTypes.STRING(160), allowNull: true }, // editable human name for the contract
    customer_id: { type: DataTypes.INTEGER, allowNull: true }, // → customers.id (segment=government)
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },
    city: { type: DataTypes.STRING(80), allowNull: true },
    vehicle_spec: { type: DataTypes.STRING(60), allowNull: true }, // "Sedan ×2"
    km_included: { type: DataTypes.INTEGER, allowNull: true },     // 2500
    monthly_rate: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    billing_cycle: { type: DataTypes.STRING(24), allowNull: true }, // "17th to 17th"
    cycle_day: { type: DataTypes.INTEGER, allowNull: true },        // 17: drives the billing run
    start_date: { type: DataTypes.DATEONLY, allowNull: true },
    end_date: { type: DataTypes.DATEONLY, allowNull: true },
    status: { type: DataTypes.STRING(24), allowNull: false, defaultValue: "Running" }, // Running | Pending Approval | Completed
    // tenure + earnest money deposit (contract file)
    term_years: { type: DataTypes.DECIMAL(4, 1), allowNull: true },       // e.g. 3 (a 3-year GeM contract)
    emd_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    emd_mode: { type: DataTypes.STRING(24), allowNull: true },            // DD | BG | online | FDR
    emd_paid_on: { type: DataTypes.DATEONLY, allowNull: true },
    emd_refunded_on: { type: DataTypes.DATEONLY, allowNull: true },
    emd_status: { type: DataTypes.STRING(16), allowNull: true },          // paid | refunded | forfeited
    billed_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    received_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    docs: { type: DataTypes.JSON, allowNull: true }, // contract document pack [{name,ext,size,ver,when,by}]
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "customer_id", constraints: false });
    M.belongsTo(models.vendors, { foreignKey: "vendor_id", constraints: false });
    M.hasMany(models.gov_bills, { foreignKey: "contract_id", constraints: false });
    M.hasMany(models.gov_vehicle_deployments, { foreignKey: "contract_id", constraints: false });
    M.hasMany(models.gov_bank_guarantees, { foreignKey: "contract_id", constraints: false });
  };
  return M;
};
