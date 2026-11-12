"use strict";
/**
 * A MIRROR of Zoho Books invoices: never a second source of truth.
 *
 * Zoho is where Pulpit actually raises and collects invoices; ₹4.99 Cr of them.
 * Zenia's job is to SHOW them next to the contract, vehicle and logbook they
 * belong to, not to re-derive them. So nothing here is ever computed: every
 * amount is copied from Zoho, and `raw` keeps the whole payload so a rendered
 * invoice can be rebuilt exactly as Zoho's own PDF has it, including fields
 * this table has no column for.
 *
 * Why not fold these into `corporate_invoices` / `gov_bills`: those are Zenia's
 * own billing runs, computed from trips and duty slips, with their own lifecycle.
 * Mixing an authoritative external record into them would make it impossible to
 * tell which numbers Zenia produced and which came from the accountant.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("zoho_invoices", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    zoho_org_id: { type: DataTypes.STRING(24), allowNull: false },
    zoho_invoice_id: { type: DataTypes.STRING(32), allowNull: false, unique: true },
    zoho_customer_id: { type: DataTypes.STRING(32), allowNull: true },
    // resolved link into the customer master; null until the contact is imported
    customer_id: { type: DataTypes.INTEGER, allowNull: true },

    invoice_number: { type: DataTypes.STRING(40), allowNull: false },
    reference_number: { type: DataTypes.STRING(60), allowNull: true },
    customer_name: { type: DataTypes.STRING(200), allowNull: true },
    segment: { type: DataTypes.STRING(16), allowNull: true }, // government | corporate | retail

    date: { type: DataTypes.DATEONLY, allowNull: true },
    due_date: { type: DataTypes.DATEONLY, allowNull: true },
    status: { type: DataTypes.STRING(24), allowNull: true }, // draft | sent | overdue | paid | void
    // DECIMAL, not FLOAT. Summing 815 FLOAT rows drifted the mirror ₹0.03 away
    // from Zoho's own total: invisible per row and fatal to the one claim this
    // table has to make, which is that it ties out to the accountant's book to
    // the paisa. Sequelize hands DECIMAL back as a string; the API casts once,
    // at the edge, rather than letting binary floats near the money again.
    sub_total: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    tax_total: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    adjustment: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    total: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    balance: { type: DataTypes.DECIMAL(14, 2), allowNull: true },

    gst_no: { type: DataTypes.STRING(20), allowNull: true },
    place_of_supply: { type: DataTypes.STRING(8), allowNull: true },
    // intra = CGST+SGST, inter = IGST. Decides which tax rows the PDF shows.
    tax_specification: { type: DataTypes.STRING(12), allowNull: true },

    // ---- the fleet facts Zoho already carries on every hire invoice ----
    vehicle_no: { type: DataTypes.STRING(120), allowNull: true },
    vehicle_type: { type: DataTypes.STRING(60), allowNull: true },
    period_start: { type: DataTypes.DATEONLY, allowNull: true },
    period_end: { type: DataTypes.DATEONLY, allowNull: true },
    total_days: { type: DataTypes.INTEGER, allowNull: true },
    contract_no: { type: DataTypes.STRING(80), allowNull: true }, // GEMC-511687745128192
    rcm: { type: DataTypes.STRING(8), allowNull: true },
    salesperson: { type: DataTypes.STRING(120), allowNull: true },

    // The complete Zoho payload. LONGTEXT because a multi-line invoice with all
    // its tax rows runs past MySQL's 64 KB TEXT ceiling, and a silently
    // truncated payload would render a wrong invoice rather than fail loudly.
    raw: { type: DataTypes.TEXT("long"), allowNull: true },

    synced_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "segment"] },
      { fields: ["tenant_id", "customer_id"] },
      { fields: ["tenant_id", "date"] },
      { fields: ["status"] },
    ],
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "customer_id", constraints: false });
  };
  return M;
};
