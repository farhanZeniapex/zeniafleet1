"use strict";
/**
 * "This rider's bookings" by phone. Phones are stored as "+91 97129 92210",
 * "919712992210" or "9712992210", so the match is on the last 10 digits.
 *
 * Where the table has the indexed phone_last10 column (migrate-indexes.js) the
 * match is an index lookup. On a database the migration has not reached yet it
 * falls back to the old LIKE '%digits' scan, so no code path depends on the
 * migration having run. The column check runs once per table, in the
 * background, when this module loads (the API boots long before the first
 * request); `ready` resolves when both answers are in.
 */
const { Op } = require("sequelize");
const { sequelize } = require("../db");

const hasTail = new Map(); // table -> boolean, false until the check answers
const checks = [];

function watch(table) {
  if (hasTail.has(table)) return;
  hasTail.set(table, false);
  checks.push(sequelize.getQueryInterface().describeTable(table)
    .then((cols) => hasTail.set(table, Boolean(cols.phone_last10)))
    .catch(() => undefined));
}
watch("trip_bookings_offline");
watch("trip_bookings_offline_visitor");
const ready = Promise.all(checks);

const digits = (phone) => String(phone || "").replace(/\D/g, "");
const last10 = (phone) => digits(phone).slice(-10);

/** A where-fragment for one phone, for use inside an Op.or list. */
function phoneTail(table, phone) {
  watch(table);
  const d = digits(phone);
  // Too short to identify anyone: match nothing rather than everyone.
  if (d.length < 6) return { id: { [Op.is]: null } };
  if (d.length >= 10 && hasTail.get(table)) return sequelize.where(sequelize.col("phone_last10"), d.slice(-10));
  return { phone_number: { [Op.like]: `%${d.length >= 10 ? d.slice(-10) : d}` } };
}

/** A where-fragment for many phones at once (lists and tallies). */
function phoneTailIn(table, phones) {
  watch(table);
  const tails = [...new Set(phones.map(last10).filter((t) => t.length === 10))];
  if (!tails.length) return { id: { [Op.is]: null } };
  if (hasTail.get(table)) return sequelize.where(sequelize.col("phone_last10"), { [Op.in]: tails });
  return { phone_number: { [Op.in]: phones.filter(Boolean) } };
}

module.exports = { phoneTail, phoneTailIn, last10, ready };
