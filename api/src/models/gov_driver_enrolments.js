"use strict";
/**
 * LAYER 2: a master driver enrolled on one government contract.
 *
 * Replaces `gov_drivers`, which carried its own name, phone and licence_expiry.
 * Those now live once, in the Driver Master.
 *
 * The document split follows the §2 layer test:
 *   doc_pan          → MASTER (`drivers.doc_pan`): a PAN is a PAN under every contract
 *   doc_agreement    → here: the vendor agreement is per engagement
 *   doc_police_verification → here: each department accepts its own verification
 *   doc_affidavit    → here: sworn for this specific contract
 *
 * Active/Blocked is still DERIVED, but now from BOTH levels: master PAN plus the
 * three enrolment documents.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("gov_driver_enrolments", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    driver_id: { type: DataTypes.INTEGER, allowNull: false },   // → drivers.id (Driver Master)
    contract_id: { type: DataTypes.INTEGER, allowNull: true },  // → gov_contracts.id
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },    // → vendors.id (who supplied them for THIS contract)
    deployment_id: { type: DataTypes.INTEGER, allowNull: true },// → gov_vehicle_deployments.id
    // contract-specific documents (master-level docs live on the driver)
    doc_agreement: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    doc_police_verification: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    doc_affidavit: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },
    enrolled_on: { type: DataTypes.DATEONLY, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "contract_id"] }, { fields: ["tenant_id", "driver_id"] }],
  });
  M.associate = (models) => {
    M.belongsTo(models.drivers, { foreignKey: "driver_id", constraints: false });
    M.belongsTo(models.gov_contracts, { foreignKey: "contract_id", constraints: false });
  };
  return M;
};
