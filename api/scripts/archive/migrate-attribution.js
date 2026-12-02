"use strict";
/**
 * Enquiry attribution migration: NON-DESTRUCTIVE.
 *
 * Adds source / reengaged_via / source_campaign to the enquiry table so the
 * console can tell a WhatsApp-driven enquiry from a plain website search.
 * Every column is nullable and every existing row is back-filled to "web",
 * which is what those rows actually were. Safe to run more than once.
 *
 *   node src/migrate-attribution.js
 */
require("./env");
const { sequelize } = require("./db");

const TABLE = "trip_bookings_offline_visitor";
const COLUMNS = [
  ["source", "VARCHAR(16) NULL"],
  ["reengaged_via", "VARCHAR(16) NULL"],
  ["source_campaign", "VARCHAR(40) NULL"],
  // the quote as the website rendered it: every class, not just the picked one
  ["quoted_fares", "TEXT NULL"],
  ["quote_source", "VARCHAR(20) NULL"],
  ["quoted_at", "DATETIME NULL"],
  // ad-click attribution: the join key back to Google Ads
  ["click_id", "VARCHAR(128) NULL"],
  ["click_id_type", "VARCHAR(12) NULL"],
  ["utm_source", "VARCHAR(60) NULL"],
  ["utm_medium", "VARCHAR(60) NULL"],
  ["utm_campaign", "VARCHAR(80) NULL"],
  ["utm_term", "VARCHAR(80) NULL"],
  ["utm_content", "VARCHAR(80) NULL"],
  ["ga_client_id", "VARCHAR(40) NULL"],
  ["landing_page", "VARCHAR(255) NULL"],
  ["referrer", "VARCHAR(255) NULL"],
];
const INDEXES = [
  ["idx_click_id", "click_id"],           // conversion upload looks enquiries up by click
  ["idx_utm_campaign", "utm_campaign"],   // campaign reporting in the console
];

async function main() {
  await sequelize.authenticate();
  const existing = await sequelize.getQueryInterface().describeTable(TABLE);

  for (const [name, ddl] of COLUMNS) {
    if (existing[name]) {
      console.log(`· ${name}: already present, untouched`);
      continue;
    }
    await sequelize.query(`ALTER TABLE \`${TABLE}\` ADD COLUMN \`${name}\` ${ddl}`);
    console.log(`· ${name}: added`);
  }

  // Indexes, added only once the columns exist. Without the click_id index the
  // conversion upload would table-scan the whole enquiry history per click.
  const [idx] = await sequelize.query(`SHOW INDEX FROM \`${TABLE}\``);
  const have = new Set(idx.map((r) => r.Key_name));
  for (const [name, col] of INDEXES) {
    if (have.has(name)) { console.log(`· ${name}: already present, untouched`); continue; }
    await sequelize.query(`CREATE INDEX \`${name}\` ON \`${TABLE}\` (\`${col}\`)`);
    console.log(`· ${name}: created on ${col}`);
  }

  // Rows that predate attribution were all website searches: saying so is
  // more honest than leaving a null that the UI would have to guess at.
  const [, meta] = await sequelize.query(
    `UPDATE \`${TABLE}\` SET source = 'web' WHERE source IS NULL`
  );
  console.log(`· ${meta.affectedRows ?? 0} existing enquiries back-filled as source='web'`);

  console.log("Attribution migration complete.");
  await sequelize.close();
}

main().catch((e) => { console.error("migration failed:", e.message); process.exit(1); });
