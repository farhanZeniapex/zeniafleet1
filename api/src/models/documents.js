"use strict";
// A real uploaded file. One row per stored document; only metadata is in MySQL.
//
// The bytes live wherever `storage` says: "s3" (production: the zenia-fleets
// bucket, under ZENIA_DOCS/<TENANT>/…) or "local" (a developer's disk). Rows
// written before the S3 switch keep storage="local" and stay readable, so the
// migration needs no data move to be safe.
//
// `owner_type` + `owner_id` point at whatever the doc belongs to (a GeM contract,
// a driver, a bill, a corporate client, a master vehicle…), and `slot` names the
// requirement it satisfies when the owner has a fixed checklist ("BG / FDR copy").
// slot = null means a free-form attachment.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("documents", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    owner_type: { type: DataTypes.STRING(40), allowNull: false },
    owner_id: { type: DataTypes.INTEGER, allowNull: false },
    slot: { type: DataTypes.STRING(120), allowNull: true },
    original_name: { type: DataTypes.STRING(255), allowNull: false },
    stored_name: { type: DataTypes.STRING(255), allowNull: false },
    // local: path under the uploads root. s3: the full object key.
    rel_path: { type: DataTypes.STRING(400), allowNull: false },
    storage: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "local" },
    ext: { type: DataTypes.STRING(12), allowNull: true },
    mime: { type: DataTypes.STRING(120), allowNull: true },
    size_bytes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // sha256 of the bytes as received: lets a later integrity check prove the
    // file an officer approved is the file still stored
    checksum_sha256: { type: DataTypes.STRING(64), allowNull: true },
    version: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "v1.0" },

    // ---- compliance metadata (typed in by the uploader; nothing is inferred) ----
    doc_no: { type: DataTypes.STRING(80), allowNull: true },      // RC / policy / permit number
    issued_on: { type: DataTypes.DATEONLY, allowNull: true },
    // required for slots whose spec says expiry:"required": an insurance copy
    // with no end date cannot answer "is this vehicle covered today?"
    expires_on: { type: DataTypes.DATEONLY, allowNull: true },

    // ---- verification (a human confirms the scan matches the claim) ----
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "pending" }, // pending | verified | rejected
    verified_by: { type: DataTypes.STRING(120), allowNull: true },
    verified_at: { type: DataTypes.DATE, allowNull: true },
    reject_reason: { type: DataTypes.STRING(255), allowNull: true },

    uploaded_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [
      { fields: ["tenant_id", "owner_type", "owner_id"] },
      // drives the expiry dashboard: "everything expiring in the next 30 days"
      { fields: ["tenant_id", "expires_on"] },
    ],
  });
  return M;
};
