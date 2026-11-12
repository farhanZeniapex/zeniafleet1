"use strict";
/**
 * The DEFAULT Sequelize connection, from the environment.
 *
 * Historically this was the one database the whole app used. Under the SaaS
 * model each tenant has its OWN database (services/tenancy), built from the
 * same model registry; this default connection is kept for the control-plane
 * tooling, the migrate chain and any code not yet routed per tenant.
 *
 * Table names/columns mirror the production schema so a production dump can be
 * imported without code changes.
 */
const { Sequelize, DataTypes } = require("sequelize");
const { buildModels } = require("./registry");

const sequelize = new Sequelize(
  process.env.DB_NAME || "pulpit_fleet_ops",
  process.env.DB_USER || "fleetops",
  process.env.DB_PASS || "fleetops_local",
  {
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3307),
    dialect: "mysql",
    logging: false,
    define: { freezeTableName: true, timestamps: false },
    // The library default is 5 connections: the sixth request at the same
    // moment waits in line. MySQL allows 151; DB_POOL_MAX tunes it per server.
    pool: { max: Number(process.env.DB_POOL_MAX || 20), min: 0, acquire: 30000, idle: 10000 },
  }
);

const models = buildModels(sequelize, DataTypes);

// --- per-request tenant routing --------------------------------------------
// Everything in the app reads the connection through this module. To route a
// request to its tenant's own database without editing the call sites, the
// exported `models` and `sequelize` are thin proxies that resolve to the
// current request's tenant (set by the tenant-context middleware) and fall
// back to this default connection whenever no tenant is in scope: jobs, the
// migrate chain, and every request on an unmapped host.
const { current } = require("./services/tenancy/context");

function liveModels() { const c = current(); return (c && c.models) || models; }
function liveSequelize() { const c = current(); return (c && c.sequelize) || sequelize; }

const modelsProxy = new Proxy(Object.create(null), {
  get(_t, prop) { return liveModels()[prop]; },
  has(_t, prop) { return prop in liveModels(); },
  ownKeys() { return Reflect.ownKeys(liveModels()); },
  getOwnPropertyDescriptor(_t, prop) {
    const m = liveModels();
    if (prop in m) return { configurable: true, enumerable: true, writable: true, value: m[prop] };
    return undefined;
  },
});

// Only the methods that operate a connection follow the tenant. The query
// builders (fn/col/literal/where/Op) and the Sequelize class are connection
// agnostic and come from the default instance unchanged, so a bound class is
// never handed back.
const CONN_BOUND = new Set(["query", "transaction", "getQueryInterface", "authenticate", "close"]);
const sequelizeProxy = new Proxy(sequelize, {
  get(target, prop, receiver) {
    if (CONN_BOUND.has(prop)) { const sq = liveSequelize(); return sq[prop].bind(sq); }
    return Reflect.get(target, prop, receiver);
  },
});

// `base` is the default connection itself, unproxied: the router hands it to a
// tenant whose database IS this one (Pulpit on fleet_ops), so that tenant
// shares this pool instead of opening a second one to the same database.
module.exports = { sequelize: sequelizeProxy, models: modelsProxy, base: { sequelize, models } };
