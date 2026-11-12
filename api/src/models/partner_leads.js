"use strict";
// add_partner submissions (driver / fleet-owner leads from the website)
module.exports = (sequelize, DataTypes) =>
  sequelize.define("partner_leads", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING(120), allowNull: true },
    phone_number: { type: DataTypes.STRING(20), allowNull: true },
    email: { type: DataTypes.STRING(191), allowNull: true },
    city: { type: DataTypes.STRING(120), allowNull: true },
    state: { type: DataTypes.STRING(120), allowNull: true },
    partner_type: { type: DataTypes.STRING(45), allowNull: true }, // individual | fleet
    payload_json: { type: DataTypes.JSON, allowNull: true }, // full original submission
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
