"use strict";
/**
 * One row per state that has its own retail rate card.
 *
 * The rate rows themselves live where they always did: in the five
 * website_*_trip_fare tables, now carrying a `state_code`. This table is the
 * REGISTRY: which states have a card, where that card's numbers came from, and
 *, the part that matters, whether a human has ever actually agreed to them.
 *
 * That last field exists because every state except Gujarat is seeded with
 * Gujarat's numbers. Those are placeholders. A placeholder that looks exactly
 * like a real tariff is how a desk quotes ₹13/km in Kerala with total
 * confidence, so an unreviewed card is marked unreviewed everywhere it is
 * shown, and stays that way until somebody says otherwise.
 */
module.exports = (sequelize, DataTypes) => {
  const M = sequelize.define("fare_state_cards", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    state: { type: DataTypes.STRING(60), allowNull: false },
    state_code: { type: DataTypes.STRING(4), allowNull: false },
    is_ut: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 0 },

    // Where these numbers came from. NULL means they were authored for this
    // state rather than copied from another.
    cloned_from: { type: DataTypes.STRING(4), allowNull: true },
    // Set the moment a person confirms the card is right for this state. Until
    // then every screen and every quote says the rates are provisional.
    reviewed_at: { type: DataTypes.DATE, allowNull: true },
    reviewed_by: { type: DataTypes.STRING(120), allowNull: true },
    notes: { type: DataTypes.TEXT, allowNull: true },

    // 1 = quotable. A state switched off falls back to the default card rather
    // than refusing to quote: a customer must never hit a dead end because an
    // operator has not got to their state yet.
    status: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, {
    indexes: [{ unique: true, fields: ["tenant_id", "state_code"] }],
  });
  return M;
};
