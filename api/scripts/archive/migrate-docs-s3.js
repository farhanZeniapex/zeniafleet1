"use strict";
/**
 * Document store migration: NON-DESTRUCTIVE, safe to run more than once.
 *
 *   node src/migrate-docs-s3.js            # schema + tenant folders
 *   node src/migrate-docs-s3.js --move     # also copy on-disk files into S3
 *
 * What it does
 *   1. adds the new `documents` columns (storage, checksum, doc_no, issue/expiry,
 *      verification): every one nullable or defaulted, so existing rows stay valid
 *   2. lays down ZENIA_DOCS/<TENANT>/ for every tenant that exists
 *   3. with --move, uploads each local file to its tenant's prefix and repoints
 *      the row. The local copy is left in place; deleting it is a separate,
 *      deliberate act once the S3 copy has been eyeballed.
 *
 * Rows already stored in S3 are skipped, so an interrupted run resumes cleanly.
 */
require("./env");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { sequelize, models } = require("./db");
const store = require("./services/docstore");
const schema = require("./schema-sync");
const s3 = require("./services/s3");

const MOVE = process.argv.includes("--move");

/**
 * Add the `documents` columns this migration needs: COLUMNS ONLY.
 *
 * This used to be `sequelize.sync({ alter: true })`, over every model, on every
 * deploy. That call does add missing columns, but it also re-asserts indexes,
 * and on MySQL it re-creates each UNIQUE one under a fresh suffixed name every
 * single time: `tenants` ended up carrying slug, slug_10, slug_11 … 48 copies
 * of one constraint, `admin_users` the same with email. MySQL allows 64 keys
 * per table, and on 28 Jul 2026 a deploy finally hit that ceiling: the whole
 * migration chain died on "Validation error" before the API could restart.
 *
 * Columns are what a migration owes the schema. Indexes belong to the model
 * definitions and are laid down once, when a table is first created.
 */
async function syncDocumentColumns() {
  schema.report("documents", await schema.ensureSchema(sequelize, [models.documents]));
}

async function main() {
  await sequelize.authenticate();

  await syncDocumentColumns();

  // Existing rows predate the `storage` column. Its default is "local", which is
  // where those bytes genuinely are: but a DEFAULT only applies to new inserts,
  // so backfill explicitly rather than trusting rows to have picked it up.
  const [backfilled] = await sequelize.query(
    "UPDATE documents SET storage = 'local' WHERE storage IS NULL OR storage = ''"
  );
  console.log(`· storage backfilled on pre-existing rows (${backfilled?.affectedRows ?? 0} updated)`);

  const tenants = await models.tenants.findAll();
  console.log(`· ${tenants.length} tenant(s): ${tenants.map((t) => `${t.name} -> ${store.tenantFolder(t.slug)}`).join(", ")}`);

  if (store.MODE !== "s3") {
    console.log("\n  DOC_STORAGE is not 's3': schema is ready, but nothing was uploaded.");
    console.log("  Set DOC_STORAGE=s3 and DOC_S3_BUCKET=zenia-fleets, then re-run.\n");
    return;
  }

  await s3.selfTest();
  console.log(`· s3://${s3.cfg().bucket} reachable and writable`);

  // ---- tenant folders ----
  for (const t of tenants) {
    const r = await store.provisionTenant(t.slug);
    console.log(`· ${t.name}: ${r.prefix} (${r.created} new folder marker(s))`);
  }

  if (!MOVE) {
    const pending = await models.documents.count({ where: { storage: "local" } });
    console.log(`\n  ${pending} document(s) still on local disk. Re-run with --move to copy them into S3.\n`);
    return;
  }

  // ---- move local files into S3 ----
  const slugById = new Map(tenants.map((t) => [t.id, t.slug]));
  const rows = await models.documents.findAll({ where: { storage: "local" }, order: [["id", "ASC"]] });
  console.log(`\n· moving ${rows.length} document(s) into S3`);

  let moved = 0, missing = 0, failed = 0;
  for (const d of rows) {
    const abs = store.absPath(d.rel_path);
    if (!abs || !fs.existsSync(abs)) {
      // the row outlived its file: leave it alone and report it. Deleting rows
      // here would silently erase the audit trail of what was once uploaded.
      missing++;
      console.log(`  ! #${d.id} ${d.owner_type}/${d.owner_id} "${d.original_name}": file not on disk, row left as-is`);
      continue;
    }
    try {
      const buffer = fs.readFileSync(abs);
      const slug = slugById.get(d.tenant_id) || `tenant-${d.tenant_id}`;
      const ext = (d.ext || path.extname(d.original_name).replace(".", "") || "bin").toLowerCase();
      const { key, stored_name } = store.buildKey({
        tenantSlug: slug, ownerType: d.owner_type, ownerId: d.owner_id,
        originalName: d.original_name, ext,
      });
      await s3.putObject(key, buffer, {
        contentType: d.mime || "application/octet-stream",
        metadata: { original: d.original_name, tenant: store.tenantFolder(slug) },
      });
      await d.update({
        storage: "s3",
        rel_path: key,
        stored_name,
        checksum_sha256: crypto.createHash("sha256").update(buffer).digest("hex"),
      });
      moved++;
      console.log(`  → #${d.id} ${key}`);
    } catch (e) {
      failed++;
      console.log(`  ✗ #${d.id} "${d.original_name}": ${e.message}`);
    }
  }

  console.log(`\n· moved ${moved}, missing-on-disk ${missing}, failed ${failed}`);
  if (moved) {
    console.log("  Local copies were NOT deleted. Verify a few in the UI, then remove api/uploads/ by hand.");
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => { console.error("migration failed:", e.message); process.exit(1); });
