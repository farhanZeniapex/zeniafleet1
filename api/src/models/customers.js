"use strict";
/**
 * CUSTOMER MASTER (Layer 1): one row per real-world account per tenant.
 *
 * Holds corporate clients, government departments and retail riders in ONE table,
 * separated by `segment`. Was `corporate_clients`; renamed in Phase A because a
 * government department stored in a table of that name is a lie.
 *
 * Layer test: "would this still be true if the contract ended tomorrow?"
 *   name / gstin / pan / segment / address   → yes → here (master)
 *   rate cards, invoices, trips, contracts   → no  → workspace tables, by FK
 *
 * Contact people (travel desk, GeM officer) live in `customer_contacts`, not here.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("customers", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(160), allowNull: false },
    gstin: { type: DataTypes.STRING(20), allowNull: true },
    pan: { type: DataTypes.STRING(12), allowNull: true },
    address: { type: DataTypes.STRING(255), allowNull: true },
    service_types: { type: DataTypes.JSON, allowNull: true }, // ["Airport","Rental","Outstation"]
    billing_cycle: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "monthly" },
    credit_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 30 },
    dispute_window_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 7 },
    travel_desk_name: { type: DataTypes.STRING(120), allowNull: true },  // legacy: mirrored into customer_contacts
    travel_desk_phone: { type: DataTypes.STRING(20), allowNull: true },  // legacy: mirrored into customer_contacts
    has_rate_card: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    // ---- contract / registry (design "Clients & Contracts") ----
    entity_type: { type: DataTypes.STRING(30), allowNull: true },   // Public Ltd | Pvt Ltd | LLP | Government
    home_state: { type: DataTypes.STRING(60), allowNull: true },     // GST home state
    // Reverse charge (Notif. 13/2017: cab hire to a body corporate), 1 means OUR
    // invoices to this client carry NO tax and say so; the client pays the GST.
    // Decided per client by the master admin, stamped onto each document at issue.
    rcm: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    work_order_no: { type: DataTypes.STRING(60), allowNull: true },  // PIL/HO/PULPIT/WO/1028/2026
    contract_start: { type: DataTypes.DATEONLY, allowNull: true },
    contract_end: { type: DataTypes.DATEONLY, allowNull: true },
    // pending = live client, contract not ingested (bills manually) | live = work order + rate card attached
    contract_status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "pending" },
    rate_card_states: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    rate_card_effective: { type: DataTypes.DATEONLY, allowNull: true },
    travel_desk_role: { type: DataTypes.STRING(60), allowNull: true }, // "Travel Desk"
    docs: { type: DataTypes.JSON, allowNull: true }, // [{kind,name}] legacy doc meta: real files live in `documents`
    // ---- master fields ----
    account_code: { type: DataTypes.STRING(24), allowNull: true }, // pil, devx, rites…
    // corporate | government | retail
    segment: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "corporate" },
    cost_centres: { type: DataTypes.JSON, allowNull: true }, // ["ENG","SAL","FIN"]
    contract_ref: { type: DataTypes.STRING(40), allowNull: true }, // CORP-2026-014 / GEMC-2026-3391
    // ---- shared identity (retail riders + government departments need these) ----
    phone: { type: DataTypes.STRING(20), allowNull: true },   // primary phone: the retail rider's identity
    email: { type: DataTypes.STRING(120), allowNull: true },
    city: { type: DataTypes.STRING(80), allowNull: true },
    // government only: the wing/division under the parent department (was gov_departments.sub_dept)
    sub_dept: { type: DataTypes.STRING(120), allowNull: true },
    // relative path under uploads/ of the client's portal logo (see services/branding)
    portal_logo: { type: DataTypes.STRING(255), allowNull: true },
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "segment"] }, { fields: ["tenant_id", "phone"] }],
  });
  M.associate = (models) => {
    M.hasMany(models.corporate_guests, { foreignKey: "client_id" });
    M.hasMany(models.corporate_trips, { foreignKey: "client_id" });
    M.hasMany(models.corporate_invoices, { foreignKey: "client_id" });
    M.hasMany(models.customer_contacts, { foreignKey: "customer_id" });
  };
  return M;
};
