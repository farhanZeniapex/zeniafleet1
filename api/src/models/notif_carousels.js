"use strict";
/**
 * notif_carousels: admin-managed WhatsApp carousels (tenant × ckey).
 *
 * A carousel is not an ordinary template: ZeniaChat's plain /messages refuses
 * CAROUSEL, so it has its own endpoint and shape. This row holds the parts an
 * operator should be able to change without a code deploy: which approved Meta
 * template to send, the language, the sender number, and per-card image + label
 * + which priced vehicle each card maps to. The runtime body params (name,
 * pickup, fare, …) are supplied per send by the flow that fires it.
 *
 * There is a built-in default in services/notify/carousel.js, so the site keeps
 * sending the cab carousel even before a row exists; the row wins once saved.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("notif_carousels", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    ckey: { type: DataTypes.STRING(40), allowNull: false },        // cab_search | …
    name: { type: DataTypes.STRING(120), allowNull: false },
    template_name: { type: DataTypes.STRING(120), allowNull: false }, // the APPROVED Meta CAROUSEL template
    language: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "en" },
    phone_number_id: { type: DataTypes.STRING(40), allowNull: true }, // pin a WABA number, else the provider default
    // Ordered card specs: [{ key, label, vehicle_id, keyword, image_link, caption }].
    // `caption` is the static card body used when the carousel fires on an event
    // (no priced search); the search flow overrides it with the live fare.
    cards: { type: DataTypes.TEXT, allowNull: true },
    // Catalogue event keys that also fire this carousel: ["fleet.enquiry_created", …].
    trigger_events: { type: DataTypes.TEXT, allowNull: true },
    // Labels documenting the runtime body-param order, for the editor only.
    body_labels: { type: DataTypes.TEXT, allowNull: true },
    // Whether the search flow fires it (belt to the provider's own live/dry-run).
    fire_on_search: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    status: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 }, // 1 on, 0 off
    updated_by: { type: DataTypes.STRING(120), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ fields: ["tenant_id", "ckey"], unique: true }],
  });
  return M;
};
