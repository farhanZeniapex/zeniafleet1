"use strict";
// Phase 2 of vendor onboarding: the full application a partner submits after
// the Phase 1 lead (partner_leads). One row per applicant, addressed by a
// stable partner_ref and resumable via resume_token. Structured columns for
// the fields we query/verify on; JSON columns for the repeating detail
// (fleet, rate card, documents, bank) so the shape can evolve without a
// migration. On approval the ops team maps this into vendors / fleets.
module.exports = (sequelize, DataTypes) =>
  sequelize.define("partner_onboarding", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    // Which operator the application was made to. The public partner form is the
    // website tenant's (pulpitcabs.com), so new and existing rows default to it.
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: Number(process.env.WEBSITE_TENANT_ID || 1) },
    partner_ref: { type: DataTypes.STRING(24), allowNull: false, unique: true }, // public id (nanoid)
    partner_lead_id: { type: DataTypes.INTEGER, allowNull: true },               // -> partner_leads.id
    resume_token: { type: DataTypes.STRING(40), allowNull: true },

    mobile_number: { type: DataTypes.STRING(20), allowNull: false },
    mobile_verified: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },

    business_type: { type: DataTypes.STRING(20), allowNull: true }, // individual | proprietor | company
    legal_name: { type: DataTypes.STRING(191), allowNull: true },
    contact_name: { type: DataTypes.STRING(120), allowNull: true },
    email: { type: DataTypes.STRING(191), allowNull: true },
    pan: { type: DataTypes.STRING(10), allowNull: true },
    gstin: { type: DataTypes.STRING(15), allowNull: true },
    cin: { type: DataTypes.STRING(30), allowNull: true },
    incorporation_date: { type: DataTypes.DATEONLY, allowNull: true },

    address_line: { type: DataTypes.STRING(255), allowNull: true },
    city: { type: DataTypes.STRING(120), allowNull: true },
    state: { type: DataTypes.STRING(120), allowNull: true },
    pincode: { type: DataTypes.STRING(6), allowNull: true },

    cab_types: { type: DataTypes.JSON, allowNull: true },   // ["sedan","suv"]
    number_of_cabs: { type: DataTypes.INTEGER, allowNull: true },
    vehicles: { type: DataTypes.JSON, allowNull: true },    // [{cabType,makeModel,rcNumber,year,ac}]
    rates: { type: DataTypes.JSON, allowNull: true },       // { sedan: {perKmOneWay,...}, ... }
    top_routes: { type: DataTypes.JSON, allowNull: true },  // [{fromCity,toCity,cabType,oneWayFare}]
    documents: { type: DataTypes.JSON, allowNull: true },   // { dl: {file_key,filename}, ... }
    bank: { type: DataTypes.JSON, allowNull: true },        // { accountName, accountNumber, ifsc, ... }
    payload_json: { type: DataTypes.JSON, allowNull: true },// full raw submission, belt and braces

    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "draft" }, // draft|submitted|under_review|approved|rejected
    submitted_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["mobile_number"] }, { fields: ["resume_token"] }, { fields: ["status"] }],
  });
