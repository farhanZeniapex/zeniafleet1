"use strict";
// Every successful rider sign-in, for the admin's "login history" view and for
// spotting an account being used from somewhere it shouldn't be.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("rider_logins", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    rider_id: { type: DataTypes.INTEGER, allowNull: false },
    method: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "password" }, // password | reset | otp
    ip: { type: DataTypes.STRING(64), allowNull: true },
    agent: { type: DataTypes.STRING(255), allowNull: true },
    at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, { indexes: [{ fields: ["tenant_id", "rider_id"] }] });
  return M;
};
