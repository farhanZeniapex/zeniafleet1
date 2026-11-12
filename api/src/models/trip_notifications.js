"use strict";
// Outbound-message log for the dispatch / trip-closed automation (design's
// "Auto-sent via official WhatsApp API" + "Also emailed" panels). Each row is one
// message queued to a recipient. Sending is stubbed locally (status flips to
// sent/delivered): in production this row is what the Zenia WhatsApp + SMTP
// providers consume. Recipient contact is pulled from real trip/client/guest data.
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("trip_notifications", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    trip_id: { type: DataTypes.INTEGER, allowNull: false },
    event: { type: DataTypes.STRING(24), allowNull: false },      // dispatch | trip_closed | otp
    channel: { type: DataTypes.STRING(12), allowNull: false },    // whatsapp | email | sms
    recipient_role: { type: DataTypes.STRING(16), allowNull: false }, // driver | guest | travel_desk
    recipient_name: { type: DataTypes.STRING(120), allowNull: true },
    recipient_contact: { type: DataTypes.STRING(160), allowNull: true }, // phone or email
    subject: { type: DataTypes.STRING(160), allowNull: true },
    body_preview: { type: DataTypes.STRING(255), allowNull: true },
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "queued" }, // queued|sent|delivered|failed
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
  M.associate = (models) => {
    M.belongsTo(models.corporate_trips, { foreignKey: "trip_id" });
  };
  return M;
};
