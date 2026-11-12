"use strict";
// One line of a consolidated invoice: normally one TRIP, occasionally a manual
// line (a credit-note narration, an adjustment). The line keeps the trip's own
// dimensions so the revenue it posts stays queryable by state/service/driver.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("corporate_invoice_lines", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    invoice_id: { type: DataTypes.INTEGER, allowNull: false },
    trip_id: { type: DataTypes.INTEGER, allowNull: true },
    description: { type: DataTypes.STRING(500), allowNull: false },
    sac: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "9964" },
    qty: { type: DataTypes.FLOAT, allowNull: true },        // km / days / units
    unit: { type: DataTypes.STRING(24), allowNull: true },  // "km" | "days" | ""
    rate: { type: DataTypes.FLOAT, allowNull: true },
    amount: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 }, // taxable value
    gst_pct: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    tax: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },    // this line's share
    // dimensions carried through to the journal
    state: { type: DataTypes.STRING(60), allowNull: true },
    service_type: { type: DataTypes.STRING(30), allowNull: true },
    driver_id: { type: DataTypes.INTEGER, allowNull: true },
    vehicle_label: { type: DataTypes.STRING(120), allowNull: true },
    trip_date: { type: DataTypes.DATEONLY, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "invoice_id"] }, { fields: ["trip_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.corporate_invoices, { foreignKey: "invoice_id" });
    M.belongsTo(models.corporate_trips, { foreignKey: "trip_id" });
  };
  return M;
};
