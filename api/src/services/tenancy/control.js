"use strict";
/**
 * The control-plane database: the one small database that knows WHICH tenants
 * exist, which database each one owns, and which domains map to which tenant.
 * Tenants' operational data never lives here; this is the registry the console
 * and the request router read.
 *
 *   tenants           one row per customer (Pulpit is one of them)
 *   tenant_domains    host -> tenant (console/api/rider/client/website), whitelisted
 *   platform_staff    the Control Center sign-in, which spans tenants
 *   provisioning_log  an audit trail of create/suspend/drop
 */
const { Sequelize, DataTypes } = require("sequelize");
const { dbCreds, CONTROL_DB, createDatabase } = require("./admin");

const creds = dbCreds();
const control = new Sequelize(CONTROL_DB(), creds.user, creds.pass, {
  host: creds.host, port: creds.port, dialect: "mysql", logging: false,
  define: { freezeTableName: true, timestamps: false },
  pool: { max: Number(process.env.CONTROL_POOL_MAX || 5), min: 0, acquire: 30000, idle: 10000 },
});

const Tenant = control.define("tenants", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  slug: { type: DataTypes.STRING(40), allowNull: false, unique: true },
  name: { type: DataTypes.STRING(160), allowNull: false },
  legal_name: { type: DataTypes.STRING(200), allowNull: true },
  db_name: { type: DataTypes.STRING(64), allowNull: false, unique: true },
  // Nullable: the tenant's database is on the platform server unless a host is
  // set, so a large tenant can be moved to its own MySQL server later.
  db_host: { type: DataTypes.STRING(120), allowNull: true },
  db_port: { type: DataTypes.INTEGER, allowNull: true },
  region: { type: DataTypes.STRING(24), allowNull: true, defaultValue: "ap-south-1" },
  plan: { type: DataTypes.STRING(40), allowNull: true },
  industry: { type: DataTypes.STRING(60), allowNull: true },
  status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "provisioning" }, // provisioning|active|suspended|cancelled
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ fields: ["status"] }] });

const TenantDomain = control.define("tenant_domains", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  tenant_id: { type: DataTypes.INTEGER, allowNull: false },
  host: { type: DataTypes.STRING(190), allowNull: false, unique: true }, // the whitelisted domain
  role: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "console" }, // console|api|rider|client|website|driver
  is_primary: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
  status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "active" }, // pending|active|disabled
  verify_token: { type: DataTypes.STRING(64), allowNull: true },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ fields: ["tenant_id"] }, { fields: ["status"] }] });

const PlatformStaff = control.define("platform_staff", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING(120), allowNull: false },
  email: { type: DataTypes.STRING(160), allowNull: false, unique: true },
  password_hash: { type: DataTypes.STRING(100), allowNull: false },
  role: { type: DataTypes.STRING(24), allowNull: false, defaultValue: "platform_admin" },
  status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
  last_login_at: { type: DataTypes.DATE, allowNull: true },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
});

const ProvisioningLog = control.define("provisioning_log", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  tenant_id: { type: DataTypes.INTEGER, allowNull: true },
  slug: { type: DataTypes.STRING(40), allowNull: true },
  action: { type: DataTypes.STRING(32), allowNull: false },
  detail: { type: DataTypes.TEXT, allowNull: true },
  ok: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { indexes: [{ fields: ["tenant_id"] }] });

async function ensureSchema() {
  await createDatabase(CONTROL_DB()); // the control DB itself, if this is a fresh server
  await control.authenticate();
  await control.sync();
}

async function log(entry) {
  try { await ProvisioningLog.create(entry); } catch { /* logging must never break provisioning */ }
}

module.exports = { control, Tenant, TenantDomain, PlatformStaff, ProvisioningLog, ensureSchema, log };
