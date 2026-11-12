"use strict";
/**
 * The platform database as the API sees it, and a connection tester for
 * other databases. Read-only SQL only: VERSION(), SHOW STATUS, information
 * schema sizes and COUNT(*). testConnection() opens its own short-lived
 * connection and stores nothing.
 */
const mysql = require("mysql2/promise");

const COUNT_TABLES = ["tenants", "admin_users", "drivers", "fleet_vehicles", "trip_bookings_offline_visitor", "notif_outbox"];
const LOCAL = new Set(["127.0.0.1", "localhost", "::1", "0.0.0.0"]);

/** 127.0.0.1 stays; db.internal.example.com → *.example.com; 172.31.8.151 → *.*.8.151 */
function maskHost(h) {
  const s = String(h || "").trim();
  if (!s || LOCAL.has(s.toLowerCase())) return s || "127.0.0.1";
  const parts = s.split(".");
  if (parts.length <= 2) return s;
  const keep = parts.slice(-2).join(".");
  return /^\d+(\.\d+){3}$/.test(s) ? `*.*.${keep}` : `*.${keep}`;
}

const one = async (sequelize, sql, repl) => {
  const [rows] = await sequelize.query(sql, repl ? { replacements: repl } : undefined);
  return rows;
};
const statusVar = async (sequelize, name) => {
  try {
    const rows = await one(sequelize, `SHOW GLOBAL STATUS LIKE '${name}'`);
    const v = rows?.[0]?.Value ?? rows?.[0]?.value;
    return v == null ? null : Number(v);
  } catch { return null; }
};

/** → { host, port, database, version, size_mb, tables, connections, uptime_s, counts: {table: n|null}, error? } */
async function platformStatus(sequelize) {
  const cfg = sequelize?.config || {};
  const out = {
    host: maskHost(cfg.host || process.env.DB_HOST || "127.0.0.1"),
    host_is_local: LOCAL.has(String(cfg.host || process.env.DB_HOST || "127.0.0.1").toLowerCase()),
    port: Number(cfg.port || process.env.DB_PORT || 3306),
    database: cfg.database || process.env.DB_NAME || null,
    version: null, size_mb: null, tables: null, connections: null, max_connections: null, uptime_s: null, counts: {},
  };
  try {
    const started = Date.now();
    const v = await one(sequelize, "SELECT VERSION() AS v");
    out.version = v?.[0]?.v || null;
    out.latency_ms = Date.now() - started;
    const t = await one(sequelize, "SELECT COUNT(*) AS n, ROUND(COALESCE(SUM(data_length + index_length), 0) / 1048576, 1) AS mb FROM information_schema.tables WHERE table_schema = DATABASE()");
    out.tables = Number(t?.[0]?.n) || 0;
    out.size_mb = Number(t?.[0]?.mb) || 0;
    out.connections = await statusVar(sequelize, "Threads_connected");
    out.uptime_s = await statusVar(sequelize, "Uptime");
    try {
      const mc = await one(sequelize, "SHOW VARIABLES LIKE 'max_connections'");
      out.max_connections = mc?.[0]?.Value != null ? Number(mc[0].Value) : null;
    } catch { out.max_connections = null; }
    for (const table of COUNT_TABLES) {
      try {
        const r = await one(sequelize, `SELECT COUNT(*) AS n FROM \`${table}\``);
        out.counts[table] = Number(r?.[0]?.n) || 0;
      } catch { out.counts[table] = null; }
    }
  } catch (e) {
    out.error = plainDbError(e);
  }
  return out;
}

function plainDbError(e) {
  const code = e?.code || e?.original?.code || e?.parent?.code || "";
  const msg = String(e?.message || e?.original?.message || "");
  if (code === "ECONNREFUSED") return "Nothing is listening at that host and port";
  if (code === "ETIMEDOUT" || /timeout|timed out/i.test(msg) || code === "PROTOCOL_SEQUENCE_TIMEOUT") return "Timed out after 5 seconds. Check the host, the port and the firewall (security group) on the database server";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "The host name could not be found in DNS";
  if (code === "EHOSTUNREACH" || code === "ENETUNREACH") return "The database host cannot be reached from this server";
  if (code === "ER_ACCESS_DENIED_ERROR" || /Access denied/i.test(msg)) return "The username or password was refused by the database";
  if (code === "ER_BAD_DB_ERROR" || /Unknown database/i.test(msg)) return "That database does not exist on the server";
  if (code === "ER_HOST_NOT_PRIVILEGED" || /not allowed to connect/i.test(msg)) return "The database server does not allow connections from this API's address";
  if (code === "ECONNRESET") return "The connection was dropped by the database server";
  return (msg || "Could not connect").slice(0, 200);
}

/** The one sentence an unsaved (ad hoc) test gets for every failure, so open, closed and filtered ports read the same. */
const GENERIC_TEST_ERROR = "Could not connect with these details. Check the host, port, user, password and database.";
const CONNECT_TIMEOUT_MS = 5000;

/**
 * mysql2 options for one short-lived test connection. The LOCAL_FILES client
 * flag is removed so this process never advertises LOAD DATA LOCAL: a rogue
 * server could otherwise ask it for a file. No infileStreamFactory is set
 * either (mysql2 has no allowLoadLocalInfile switch; the flag is the switch).
 */
function connectionOptions({ host, port, user, password, database }, timeoutMs = CONNECT_TIMEOUT_MS) {
  return {
    host: String(host || "").trim(), port: Number(port) || 3306, user: String(user || ""), password: password == null ? "" : String(password),
    database: database ? String(database) : undefined, connectTimeout: timeoutMs, ssl: undefined,
    flags: ["-LOCAL_FILES"],
  };
}

/**
 * Open a connection, SELECT VERSION(), count the tables, close. Stores nothing.
 * → { ok, version, tables, latency_ms } or { ok: false, error, latency_ms }
 * With detailed:false (an unsaved test) `error` is GENERIC_TEST_ERROR and the
 * real reason is in `detail`, for the server log only, never for the client.
 */
async function testConnection({ host, port, user, password, database }, { timeoutMs = CONNECT_TIMEOUT_MS, detailed = true } = {}) {
  const started = Date.now();
  let conn;
  try {
    conn = await mysql.createConnection(connectionOptions({ host, port, user, password, database }, timeoutMs));
    const [v] = await conn.query({ sql: "SELECT VERSION() AS v", timeout: timeoutMs });
    const [t] = await conn.query({ sql: "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ?", timeout: timeoutMs }, [database || ""]);
    return { ok: true, version: v?.[0]?.v || null, tables: Number(t?.[0]?.n) || 0, latency_ms: Date.now() - started };
  } catch (e) {
    const reason = plainDbError(e);
    if (detailed) return { ok: false, error: reason, latency_ms: Date.now() - started };
    return { ok: false, error: GENERIC_TEST_ERROR, detail: reason, latency_ms: Date.now() - started };
  } finally {
    if (conn) { try { await conn.end(); } catch { try { conn.destroy(); } catch { /* gone */ } } }
  }
}

module.exports = { platformStatus, testConnection, connectionOptions, maskHost, plainDbError, COUNT_TABLES, GENERIC_TEST_ERROR, CONNECT_TIMEOUT_MS };
