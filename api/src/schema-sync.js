"use strict";
/**
 * ADD THE COLUMNS. LEAVE THE INDEXES ALONE.
 *
 * Three migrations used to open with `sequelize.sync({ alter: true })`: over
 * every model, on every deploy. It does add missing columns, which is why it
 * was there. What it also does on MySQL is re-assert every declared index, and
 * for a UNIQUE one it cannot see as "already present" it creates another under
 * a suffixed name. Deploy after deploy:
 *
 *     tenants      slug, slug_10, slug_11, … 48 copies of one constraint
 *     admin_users  email, email_2, email_3, …
 *
 * MySQL permits 64 keys per table. On 28 Jul 2026 a deploy hit the ceiling and
 * the entire migration chain died on "Validation error": a message that names
 * neither the table nor the cause: before the API could be restarted.
 *
 * So: a migration's job is columns. A table that does not exist yet is created
 * from its model, indexes and all, exactly once. A table that already exists
 * gets new columns added and nothing else touched.
 *
 * Type changes are deliberately NOT handled. Widening a column under live rows
 * is a decision, not a side effect of a deploy, and it belongs in a migration
 * that says so by name.
 */

/**
 * @param sequelize the connection
 * @param list      models to check, in dependency order
 * @returns {Promise<{created: string[], columns: string[]}>}
 */
async function ensureSchema(sequelize, list) {
  const qi = sequelize.getQueryInterface();
  const created = [], columns = [];

  for (const model of list) {
    if (!model) continue;
    const table = model.getTableName();
    const desc = await qi.describeTable(table).catch(() => null);

    if (!desc) {
      await model.sync();               // first sight of this table: indexes included
      created.push(table);
      continue;
    }

    for (const [name, attr] of Object.entries(model.rawAttributes)) {
      const col = attr.field || name;
      if (desc[col]) continue;
      await qi.addColumn(table, col, {
        type: attr.type,
        allowNull: attr.allowNull !== false,
        defaultValue: attr.defaultValue,
      });
      columns.push(`${table}.${col}`);
    }
  }
  return { created, columns };
}

/** Same, for every registered model. */
async function ensureAll(sequelize, models) {
  return ensureSchema(sequelize, Object.values(models));
}

/** One line an operator can read in a deploy log. */
function report(label, { created, columns }) {
  const bits = [];
  if (created.length) bits.push(`${created.length} table(s) created: ${created.join(", ")}`);
  if (columns.length) bits.push(`${columns.length} column(s) added: ${columns.join(", ")}`);
  console.log(`· ${label}: ${bits.length ? bits.join(" · ") : "already up to date"}`);
}

module.exports = { ensureSchema, ensureAll, report };
