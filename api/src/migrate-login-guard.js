"use strict";
/**
 * Creates admin_login_attempts (console sign-in log + lockout source, ported
 * from Yug P0). Idempotent: safe to run on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");
(async () => {
  await models.admin_login_attempts.sync();
  const [rows] = await sequelize.query("SHOW TABLES LIKE 'admin_login_attempts'");
  console.log(rows.length ? "admin_login_attempts ready" : "admin_login_attempts MISSING");
  await sequelize.close();
})().catch((e) => { console.error(e); process.exit(1); });
