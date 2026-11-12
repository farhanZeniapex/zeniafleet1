#!/usr/bin/env node
"use strict";
/**
 * Create (or reset) a ZeniaFleets staff login for the Control Center.
 *
 *   sudo API_DIR=/opt/zenia-fleets/api node create-staff.js "Name" staff@zeniafleets.com
 *
 * The password is generated HERE, on the server, stored only as a bcrypt hash, and written
 * to /root/zenia-control-credentials.txt (mode 600). It is never printed, so it never ends
 * up in a terminal log or a chat. Read it with: sudo cat /root/zenia-control-credentials.txt
 * Staff should change it after the first sign-in.
 */
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const API_DIR = process.env.API_DIR || "/opt/zenia-fleets/api";
process.chdir(API_DIR);
require(path.join(API_DIR, "src/env"));
const bcrypt = require(path.join(API_DIR, "node_modules/bcryptjs"));
const { sequelize, models } = require(path.join(API_DIR, "src/db"));

const [name, emailRaw] = process.argv.slice(2);
const email = String(emailRaw || "").trim().toLowerCase();
if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('usage: create-staff.js "Full Name" email@domain');
  process.exit(1);
}

// 20 chars from an unambiguous alphabet, at least one of each class
function strongPassword() {
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "@#%+=?"];
  const all = sets.join("");
  const pick = (s) => s[crypto.randomInt(s.length)];
  const chars = sets.map(pick);
  while (chars.length < 20) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join("");
}

(async () => {
  await sequelize.authenticate();
  const password = strongPassword();
  const hash = bcrypt.hashSync(password, 10);
  let u = await models.admin_users.findOne({ where: { email } });
  if (u && u.role !== "platform_admin") {
    console.error(`${email} exists as a tenant user; refusing to turn it into a staff login.`);
    process.exit(1);
  }
  if (u) await u.update({ name, password_hash: hash, status: 1, updated_at: new Date() });
  else u = await models.admin_users.create({ tenant_id: null, name, email, password_hash: hash, role: "platform_admin", status: 1 });

  const file = "/root/zenia-control-credentials.txt";
  const line = `${new Date().toISOString()}  ${email}  ${password}  (Control Center: https://control.zeniafleets.com)\n`;
  fs.appendFileSync(file, line, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  console.log(`staff login ${u.id ? "ready" : "created"} for ${email}; password written to ${file} (not printed)`);
  await sequelize.close();
})().catch((e) => { console.error("failed:", e.message); process.exit(1); });
