"use strict";
/**
 * Upload the indexed government documents to S3 and register them in the
 * document store: the step the import deliberately left undone.
 *
 * Source of truth is each contract's docs manifest (docs.items[]), written by
 * import-gov-real.js from what actually exists on Drive E. This script:
 *
 *   1. reads every manifest file from disk,
 *   2. validates it the same way an interactive upload would (magic bytes,
 *      10 MB limit): a batch import gets no laxer rules than an officer does,
 *   3. uploads via the shared docstore (S3 key layout, checksum, sniffed mime),
 *   4. creates the `documents` row on the owning contract,
 *   5. marks the manifest item uploaded with its document id.
 *
 * Slotting is conservative: the GeM contract PDF fills the real
 * "Work order (GeM)" slot WITH its expiry (the contract end date came from the
 * same PDF); every other kind becomes a labelled free-form attachment. No slot
 * flag is ticked by guesswork.
 *
 * Idempotent: a file whose sha256 already exists on the same owner is skipped.
 *
 * Run:  node src/upload-gov-docs.js            (dry run: DRY=1)
 */
require("./env");
const fs = require("fs");
const crypto = require("crypto");
const { sequelize, models } = require("./db");
const store = require("./services/docstore");

const TENANT = 1;
const DRY = process.env.DRY === "1";

const LABELS = {
  gem_contract: "Work order (GeM)", // the real checklist slot
  driving_licence: "Driving licence",
  rc: "RC book",
  rc_book: "RC book",
  insurance: "Insurance policy",
  police_verification: "Police verification",
  aadhaar: "Aadhaar",
  pan: "PAN card",
  bank: "Bank details / cancelled cheque",
  cheque: "Bank details / cancelled cheque",
  agreement: "Vendor agreement",
  affidavit: "Affidavit",
  other: "Document",
};
const labelFor = (kind) =>
  LABELS[kind] || String(kind || "Document").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

async function main() {
  await sequelize.authenticate();
  if (store.MODE !== "s3") {
    console.error(`DOC_STORAGE is "${store.MODE}": refusing to run a batch upload that would land on local disk by surprise.`);
    process.exit(2);
  }
  const tenant = await models.tenants.findByPk(TENANT);
  const contracts = await models.gov_contracts.findAll({ where: { tenant_id: TENANT } });

  const out = { uploaded: 0, skipped_existing: 0, missing: [], rejected: [], failed: [] };
  for (const c of contracts) {
    const manifest = c.docs && Array.isArray(c.docs.items) ? c.docs.items : [];
    if (!manifest.length) continue;
    let changed = false;

    for (const item of manifest) {
      if (item.document_id) { out.skipped_existing++; continue; }
      if (!item.path || !fs.existsSync(item.path)) {
        out.missing.push({ gemc: c.gemc_no, file: item.file, path: item.path });
        continue;
      }
      let buffer;
      try { buffer = fs.readFileSync(item.path); }
      catch (e) { out.failed.push({ gemc: c.gemc_no, file: item.file, error: e.message }); continue; }

      const file = { buffer, size: buffer.length, originalname: item.file, mimetype: "" };
      const invalid = store.validate(file);
      if (invalid) { out.rejected.push({ gemc: c.gemc_no, file: item.file, reason: invalid }); continue; }

      const checksum = crypto.createHash("sha256").update(buffer).digest("hex");
      const dupe = await models.documents.findOne({
        where: { tenant_id: TENANT, owner_type: "gov_contract", owner_id: c.id, checksum_sha256: checksum },
      });
      if (dupe) {
        item.document_id = dupe.id; item.uploaded = true; changed = true;
        out.skipped_existing++;
        continue;
      }

      const isGemContract = item.kind === "gem_contract";
      const slot = isGemContract
        ? "Work order (GeM)"
        : `${labelFor(item.kind)}${item.for ? ` · ${item.for}` : ""}`.slice(0, 120);

      if (DRY) { out.uploaded++; continue; }
      try {
        const written = await store.write({
          tenantSlug: tenant.slug, ownerType: "gov_contract", ownerId: c.id, file,
        });
        const row = await models.documents.create({
          tenant_id: TENANT,
          owner_type: "gov_contract",
          owner_id: c.id,
          slot,
          original_name: item.file,
          ...written,
          // the GeM work order's validity end is the contract end: same PDF
          expires_on: isGemContract ? c.end_date : null,
          uploaded_by: "drive-import (Tender-Vender)",
          status: "pending",
        });
        item.document_id = row.id; item.uploaded = true; changed = true;
        out.uploaded++;
        if (out.uploaded % 50 === 0) console.log(`  …${out.uploaded} uploaded`);
      } catch (e) {
        out.failed.push({ gemc: c.gemc_no, file: item.file, error: e.message.slice(0, 120) });
      }
    }

    if (changed && !DRY) {
      await c.update({ docs: { ...c.docs, items: manifest, uploaded: manifest.every((i) => i.uploaded || false) } });
    }
  }

  console.log(`\nGov document upload: ${DRY ? "DRY RUN" : "S3"} (${store.ROOT_PREFIX}/${store.tenantFolder(tenant.slug)}/gov_contract/…)`);
  console.log("=".repeat(64));
  console.log(`uploaded            ${out.uploaded}`);
  console.log(`already there       ${out.skipped_existing}`);
  console.log(`source file missing ${out.missing.length}`);
  out.missing.slice(0, 8).forEach((m) => console.log(`   - ${m.gemc}: ${m.file}`));
  console.log(`rejected (type/size) ${out.rejected.length}`);
  out.rejected.forEach((r) => console.log(`   - ${r.gemc}: ${r.file}: ${r.reason}`));
  console.log(`failed              ${out.failed.length}`);
  out.failed.forEach((f) => console.log(`   - ${f.gemc}: ${f.file}: ${f.error}`));
  await sequelize.close();
}

main().catch((e) => { console.error("upload-gov-docs failed:", e); process.exit(1); });
