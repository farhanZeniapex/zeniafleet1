"use strict";
/**
 * The ZeniaFleets public price book: ONE row holding the whole document
 * (workspaces, slabs, bundles, terms). Quotes are computed from it by
 * services/pricebook.js. It does not bill anyone: existing tenants keep billing
 * from plans + tenant_subscriptions exactly as before.
 */
module.exports = (sequelize, DataTypes) =>
  sequelize.define("platform_price_book", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    book: { type: DataTypes.JSON, allowNull: false },
    updated_by: { type: DataTypes.STRING(160), allowNull: true },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
