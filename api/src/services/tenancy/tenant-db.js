"use strict";
/**
 * Build a Sequelize connection + the FULL model registry for one tenant's own
 * database. Same models as the default connection (one registry, no drift), a
 * separate connection pool per tenant. The router caches these so a tenant's
 * pool is built once and reused.
 */
const { Sequelize, DataTypes } = require("sequelize");
const { buildModels } = require("../../registry");
const { dbCreds } = require("./admin");

function makeTenantDb({ dbName, host, port, poolMax } = {}) {
  const c = dbCreds();
  const sequelize = new Sequelize(dbName, c.user, c.pass, {
    host: host || c.host,
    port: Number(port || c.port),
    dialect: "mysql",
    logging: false,
    define: { freezeTableName: true, timestamps: false },
    pool: { max: Number(poolMax || process.env.TENANT_POOL_MAX || 10), min: 0, acquire: 30000, idle: 10000 },
  });
  const models = buildModels(sequelize, DataTypes);
  return { sequelize, models };
}

module.exports = { makeTenantDb };
