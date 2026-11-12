"use strict";
/**
 * Low-level database administration for the SaaS control plane: open an admin
 * connection (bound to no database) and create or drop a database. Used only by
 * provisioning and by the control-schema bootstrap, never on a request path.
 *
 * Credentials come from the environment, the same server the app already uses.
 * A tenant can later live on another MySQL server by storing its own host in
 * the registry; until then every tenant database sits on this server.
 */
const mysql = require("mysql2/promise");

function dbCreds() {
  return {
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3307),
    user: process.env.DB_USER || "fleetops",
    pass: process.env.DB_PASS || "fleetops_local",
  };
}

// A database name this platform owns: the control database, or a tenant
// database (always prefixed zt_). The drop guard refuses anything else, so a
// bug can never drop fleet_ops, mysql or a tenant's data by accident.
const CONTROL_DB = () => process.env.CONTROL_DB_NAME || "zenia_control";
function isPlatformDb(name) {
  return name === CONTROL_DB() || /^zt_[a-z0-9_]+$/.test(String(name || ""));
}

async function adminConn() {
  const c = dbCreds();
  return mysql.createConnection({ host: c.host, port: c.port, user: c.user, password: c.pass, multipleStatements: false });
}

async function createDatabase(name) {
  if (!isPlatformDb(name)) throw new Error(`refusing to create a database named ${name}`);
  const conn = await adminConn();
  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } finally { await conn.end(); }
}

async function dropDatabase(name) {
  if (!isPlatformDb(name)) throw new Error(`refusing to drop a database named ${name}`);
  if (name === CONTROL_DB()) throw new Error("refusing to drop the control database");
  const conn = await adminConn();
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${name}\``);
  } finally { await conn.end(); }
}

async function databaseExists(name) {
  const conn = await adminConn();
  try {
    const [r] = await conn.query("SELECT COUNT(*) AS n FROM information_schema.schemata WHERE schema_name = ?", [name]);
    return Number(r[0].n) > 0;
  } finally { await conn.end(); }
}

module.exports = { dbCreds, CONTROL_DB, isPlatformDb, adminConn, createDatabase, dropDatabase, databaseExists };
