"use strict";
// Per-client CONTRACTED rate card cell (design: "Rate Cards" page + Onboard modal).
// One row per (client × state × service × vehicle_class). This is what the CLIENT
// pays under their signed contract: distinct from crm_state_rates (Pulpit's own
// list/sell rates that feed quotations). Rates are NEVER copied across clients
// implicitly; the "copy card" flow clones rows explicitly.
//
// Shared numeric slots map per service (design tables):
//   airport     : slab1=≤15km flat, slab2=15-25km flat, slab3=25-50km flat, extra_km=₹/km beyond 50
//   rental      : slab1=8h/80km pkg, slab2=12h/120km pkg, extra_km=₹/km, extra_hr=₹/hr beyond package
//   outstation  : extra_km=₹/km, min_km_day, driver_allow, night_charge
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("corporate_rate_cards", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    client_id: { type: DataTypes.INTEGER, allowNull: false },
    state: { type: DataTypes.STRING(60), allowNull: false },       // Gujarat, Maharashtra…
    state_code: { type: DataTypes.STRING(6), allowNull: true },    // GJ, MH…
    region_label: { type: DataTypes.STRING(80), allowNull: true }, // "Mumbai · Pune · Nagpur"
    is_home_state: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    border_levy: { type: DataTypes.STRING(60), allowNull: true },  // "No border levy" | "Inter-state levy at actuals"
    // airport | rental | outstation
    service: { type: DataTypes.STRING(20), allowNull: false },
    vehicle_class: { type: DataTypes.STRING(40), allowNull: false }, // Sedan | SUV | Innova Crysta
    vehicle_examples: { type: DataTypes.STRING(80), allowNull: true }, // "Dzire · Etios"
    slab1: { type: DataTypes.FLOAT, allowNull: true },
    slab2: { type: DataTypes.FLOAT, allowNull: true },
    slab3: { type: DataTypes.FLOAT, allowNull: true },
    extra_km: { type: DataTypes.FLOAT, allowNull: true },
    extra_hr: { type: DataTypes.FLOAT, allowNull: true },
    min_km_day: { type: DataTypes.INTEGER, allowNull: true },
    driver_allow: { type: DataTypes.FLOAT, allowNull: true },
    night_charge: { type: DataTypes.FLOAT, allowNull: true },
    effective_from: { type: DataTypes.DATEONLY, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.customers, { foreignKey: "client_id" });
  };
  return M;
};
