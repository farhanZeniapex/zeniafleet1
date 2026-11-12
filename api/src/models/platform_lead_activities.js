"use strict";
/**
 * Timeline of one ZeniaFleets sales lead: calls, WhatsApps, demos, notes, and
 * every stage move (kind "stage", written by the API, never by hand).
 * Append-only: a correction is a new row.
 */
module.exports = (sequelize, DataTypes) =>
  sequelize.define("platform_lead_activities", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    lead_id: { type: DataTypes.INTEGER, allowNull: false },
    // call | whatsapp | email | meeting | demo | note | stage
    kind: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "note" },
    summary: { type: DataTypes.TEXT, allowNull: true },
    outcome: { type: DataTypes.STRING(160), allowNull: true },
    meta: { type: DataTypes.JSON, allowNull: true }, // {from, to} for stage moves
    by: { type: DataTypes.STRING(160), allowNull: true },
    at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["lead_id"] }],
  });
