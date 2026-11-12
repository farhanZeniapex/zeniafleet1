"use strict";
/**
 * ZeniaFleets' OWN sales pipeline (Control Center > Sales).
 *
 * Not crm_leads: that table is a tenant's CRM (a transport company selling cabs
 * to its clients). This one is ZeniaFleets selling the software to transport
 * companies, so it has no tenant_id of its own. `tenant_id` here is the tenant
 * the lead BECAME once a trial was started, null until then.
 *
 * Money is whole rupees per month (value_monthly), the billing engine's rule.
 */
module.exports = (sequelize, DataTypes) =>
  sequelize.define("platform_leads", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    company: { type: DataTypes.STRING(160), allowNull: false },
    contact_name: { type: DataTypes.STRING(120), allowNull: true },
    phone: { type: DataTypes.STRING(24), allowNull: true },
    email: { type: DataTypes.STRING(160), allowNull: true },
    city: { type: DataTypes.STRING(80), allowNull: true },
    state: { type: DataTypes.STRING(60), allowNull: true },
    fleet_size: { type: DataTypes.INTEGER, allowNull: true },
    // taxi | travel_agency | rental | etms | gov | corporate | other
    segment: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "other" },
    workspaces: { type: DataTypes.JSON, allowNull: true },
    // website | referral | whatsapp | inbound_call | outbound | event | partner | other
    source: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "other" },
    // new | contacted | demo | trial | proposal | won | lost
    stage: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "new" },
    owner: { type: DataTypes.STRING(160), allowNull: true },
    value_monthly: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    quote: { type: DataTypes.JSON, allowNull: true },
    next_action_at: { type: DataTypes.DATE, allowNull: true },
    next_action: { type: DataTypes.STRING(255), allowNull: true },
    last_activity_at: { type: DataTypes.DATE, allowNull: true },
    lost_reason: { type: DataTypes.STRING(255), allowNull: true },
    stage_changed_at: { type: DataTypes.DATE, allowNull: true },
    won_at: { type: DataTypes.DATE, allowNull: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: true },
    notes: { type: DataTypes.TEXT, allowNull: true },
    created_by: { type: DataTypes.STRING(160), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["stage"] }, { fields: ["tenant_id"] }, { fields: ["owner"] }],
  });
