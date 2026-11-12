"use strict";
/**
 * RIDER PORTAL (RP1): identity tables + the booking link column.
 *
 * MUST RUN FIRST in the migrate chain: it adds trip_bookings_offline.rider_user_id,
 * and any later migration that reads bookings through the model would otherwise
 * SELECT a column that does not exist yet (the F2 lesson, learned the hard way).
 * New tables (rider_users / rider_otps / rider_addresses / rider_logins) come
 * from sync. Idempotent.
 */
require("./env");
const { sequelize } = require("./db");

(async () => {
  console.log("[migrate-rider]");
  await sequelize.sync();
  const [rows] = await sequelize.query(
    `SELECT COUNT(*) AS n FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'trip_bookings_offline' AND column_name = 'rider_user_id'`);
  if (rows[0].n === 0) {
    await sequelize.query(`ALTER TABLE trip_bookings_offline ADD COLUMN rider_user_id INT NULL`);
    console.log("  + trip_bookings_offline.rider_user_id");
  }
  console.log("[migrate-rider] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-rider] failed:", e.message); process.exit(1); });
