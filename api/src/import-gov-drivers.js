"use strict";
/**
 * IMPORT: master driver records from the gov tender sheet
 * -------------------------------------------------------
 * 1,395 gov payout lines carry a driver_name but no driver_id, and those names
 * are NOT in the drivers master (they are a different, messier population:
 * "MINHAZ 46500", "YOGENDRA PATEL-49000/- MONTH", "ajaykumar ... -GYRPD5658C").
 *
 * This cleans each name CONSERVATIVELY (strips salary figures, PAN, parenthetical
 * alt-names, "/-", "MONTH"), groups raw variants under one canonical, creates a
 * driver master row per canonical, and wires driver_id back onto the lines.
 *
 * It does NOT aggressively merge lookalikes: near-duplicates (same first word,
 * e.g. "DALA BHAI" vs "DALABHAI") are LEFT separate and written to a review CSV
 * so Yogesh can approve merges before this ever runs on live.
 *
 * Reversible: created rows carry driver_code 'GIMP-<n>' + notes 'gov-sheet import'.
 *   Reverse = UPDATE gov_payment_lines SET driver_id=NULL WHERE driver_id IN (those);
 *             DELETE FROM drivers WHERE driver_code LIKE 'GIMP-%'.
 * Idempotent: findOrCreate by canonical name; only fills lines whose driver_id IS NULL.
 *
 *   node src/import-gov-drivers.js          # dry run + write review CSV
 *   node src/import-gov-drivers.js --apply  # create masters + wire driver_id
 */
require("./env");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { sequelize, models } = require("./db");
const { Op } = require("sequelize");

// vehicle classes + role words that tag a name but are not part of it
const VEH = /\b(SEDAN|ERTIGA|SUV|XYLO|INNOVA|CRYSTA|DZIRE|DESIRE|SWIFT|MUV|TEMPO|BUS|CAR|FUEL|DRIVER)\b/g;

const clean = (raw) => {
  let s = String(raw || "").toUpperCase();
  s = s.replace(/\([^)]*\)/g, " ");                 // (Jayanthi)
  s = s.replace(/[A-Z]{5}[0-9]{4}[A-Z]/g, " ");     // PAN
  s = s.replace(/\bRS\.?\b/g, " ").replace(/PER\s+MONTH|MONTH/g, " ");
  s = s.replace(/\d+/g, " ");                       // salary figures + stray digits
  s = s.replace(VEH, " ");                          // SEDAN / ERTIGA / FUEL / DRIVER tags
  s = s.replace(/[\/\-]+/g, " ");                   // /-, hyphens
  s = s.replace(/\s+/g, " ").trim();
  return s;                                          // may be "" -> caller treats as non-driver
};

(async () => {
  const apply = process.argv.includes("--apply");
  try {
    await sequelize.authenticate();
    const [names] = await sequelize.query(`
      SELECT driver_name, COUNT(*) n, ROUND(SUM(driver_payment)) paid
      FROM gov_payment_lines
      WHERE tenant_id=1 AND driver_payment>0 AND driver_name IS NOT NULL AND driver_name<>'' AND driver_id IS NULL
      GROUP BY driver_name`);

    // group raw -> canonical; empty canonical = not a person (vehicle/expense label)
    const groups = new Map(); // canonical -> {variants:Set, n, paid}
    const nonDriver = [];     // raw rows whose name is only a vehicle/expense tag
    for (const r of names) {
      const c = clean(r.driver_name);
      if (!c) { nonDriver.push(r); continue; }
      const g = groups.get(c) || { canonical: c, variants: new Set(), n: 0, paid: 0 };
      g.variants.add(r.driver_name); g.n += Number(r.n); g.paid += Number(r.paid);
      groups.set(c, g);
    }
    const list = [...groups.values()].sort((a, b) => b.paid - a.paid);
    if (nonDriver.length) {
      console.log(`\nEXCLUDED ${nonDriver.length} non-driver rows (vehicle/expense labels), NOT made into drivers:`);
      for (const r of nonDriver) console.log("  ", `"${r.driver_name}"`, "·", r.n, "rows · Rs", r.paid);
    }

    // flag likely duplicates: canonicals sharing their first word
    const byFirst = new Map();
    for (const g of list) {
      const fw = g.canonical.split(" ")[0];
      (byFirst.get(fw) || byFirst.set(fw, []).get(fw)).push(g.canonical);
    }
    const dupWords = [...byFirst.entries()].filter(([, cs]) => cs.length > 1);

    console.log(`gov payout names: ${names.length} raw → ${list.length} canonical drivers`);
    console.log(`possible-duplicate groups (same first word): ${dupWords.length}`);

    // write review CSV
    const csv = ["canonical,raw_variants,rows,paid,possible_dup_first_word"];
    for (const g of list) {
      const fw = g.canonical.split(" ")[0];
      const dup = (byFirst.get(fw) || []).length > 1 ? "YES" : "";
      csv.push([`"${g.canonical}"`, `"${[...g.variants].join(" | ")}"`, g.n, g.paid, dup].join(","));
    }
    // REVIEW_OUT overrides; else Desktop if it exists (dev Mac), else tmp (server).
    let out = process.env.REVIEW_OUT;
    if (!out) {
      const desk = path.join(os.homedir(), "Desktop");
      out = path.join(fs.existsSync(desk) ? desk : os.tmpdir(), "gov-driver-import-review.csv");
    }
    fs.writeFileSync(out, csv.join("\n"));
    console.log("review sheet:", out);
    if (dupWords.length) {
      console.log("\nlikely same-person groups to review:");
      for (const [fw, cs] of dupWords.slice(0, 15)) console.log("  ", fw, "→", cs.join("  |  "));
    }

    if (!apply) { console.log("\n(dry run: pass --apply to create masters + wire driver_id)"); await sequelize.close(); return; }

    let created = 0, wired = 0, seq = 1;
    for (const g of list) {
      let d = await models.drivers.findOne({ where: { tenant_id: 1, name: g.canonical } });
      if (!d) {
        d = await models.drivers.create({
          tenant_id: 1, name: g.canonical, phone_number: "",
          driver_code: "GIMP-" + String(seq).padStart(3, "0"),
          driver_status: "active", availability: "available", status: 1, doc_pan: 0,
          notes: "gov-sheet import; raw: " + [...g.variants].join(" | "),
        });
        created++; seq++;
      }
      for (const raw of g.variants) {
        const [res] = await sequelize.query(
          `UPDATE gov_payment_lines SET driver_id=:id WHERE tenant_id=1 AND driver_name=:raw AND driver_id IS NULL AND driver_payment>0`,
          { replacements: { id: d.id, raw } });
        wired += res.affectedRows || 0;
      }
    }
    console.log(`\ncreated ${created} driver masters · wired ${wired} payout lines`);
    const [[chk]] = await sequelize.query(
      `SELECT SUM(driver_id IS NULL) still_null, SUM(driver_id IS NOT NULL) linked
       FROM gov_payment_lines WHERE tenant_id=1 AND driver_payment>0`);
    console.log("payout lines: linked", chk.linked, "· still null", chk.still_null);
  } catch (e) { console.error("ERR", e.message, e.stack); process.exitCode = 1; }
  finally { await sequelize.close(); }
})();
