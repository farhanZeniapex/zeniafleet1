"use strict";
/**
 * ETL: import the old Pulpit (pulpit_mobility, the Laravel/PHP system) into the
 * new ZeniaFleets tenant. Insert-only, idempotent, people matched by phone and
 * vehicles by normalised registration, with a legacy_id_map crosswalk so a
 * migrated trip still points at the migrated rider / driver / vehicle.
 *
 *   OLD_DB_NAME=pulpit_mobility_src OLD_DB_USER=root OLD_DB_PASS=... \
 *   DB_NAME=zt_migtest MIGRATE_TENANT_ID=1 node src/migrate-import-legacy.js
 *
 * Re-runnable: a second run inserts nothing new (matches by the crosswalk and
 * the natural keys), so it also serves as the switch-night delta top-up.
 * Document blobs are NOT copied here (most old URLs are dead); that is a
 * separate, flagged step.
 *
 * LEGACY_FOLLOW=1 (the daily sync) also carries the old admin's LATER decisions
 * onto rows the importer created: a driver it approves/blocks, a pending
 * document it verifies/rejects. A row someone has edited in this console is
 * never overwritten (see section 8).
 */
require("./env");
const mysql = require("mysql2/promise");
const { Op } = require("sequelize");
const { models, sequelize } = require("./db");

const TENANT = Number(process.env.MIGRATE_TENANT_ID || 1);
const DRY = process.env.DRY_RUN === "1";
const FOLLOW = process.env.LEGACY_FOLLOW === "1";
const CHUNK = 500;

const phone10 = (s) => { const d = String(s == null ? "" : s).replace(/\D+/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };
const normReg = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const str = (s) => (s == null ? null : String(s).trim() || null);
const toDate = (s) => { if (!s) return null; const d = new Date(s); return isNaN(d) ? null : d.toISOString().slice(0, 10); };
const chunk = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const cap = (s, n) => (s == null ? null : String(s).slice(0, n));

async function oldConn() {
  return mysql.createConnection({
    host: process.env.OLD_DB_HOST || process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.OLD_DB_PORT || process.env.DB_PORT || 3307),
    user: process.env.OLD_DB_USER || "root",
    password: process.env.OLD_DB_PASS || "",
    database: process.env.OLD_DB_NAME || "pulpit_mobility_src",
  });
}

async function ensureLegacyMap() {
  await sequelize.query(`CREATE TABLE IF NOT EXISTS legacy_id_map (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    entity VARCHAR(24) NOT NULL,
    old_id BIGINT NOT NULL,
    new_id BIGINT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_legacy (entity, old_id)
  ) ENGINE=InnoDB`);
  // origin: "import" = the importer created the new row, "match" = a platform
  // row matched by phone (NULL counts as "match": never followed). synced_at:
  // the row's updated_at as the importer/follow pass last left it, so an edit
  // made in this console (which stamps updated_at) is told apart exactly.
  const cols = new Set((await sequelize.query("SHOW COLUMNS FROM legacy_id_map", { type: sequelize.QueryTypes.SELECT })).map((c) => c.Field));
  if (!cols.has("origin")) await sequelize.query("ALTER TABLE legacy_id_map ADD COLUMN origin VARCHAR(8) NULL");
  if (!cols.has("synced_at")) await sequelize.query("ALTER TABLE legacy_id_map ADD COLUMN synced_at DATETIME NULL");
}

const summary = {};
const note = (k, v) => { summary[k] = (summary[k] || 0) + v; };

async function run() {
  await sequelize.authenticate();
  const OLD = await oldConn();
  console.log(`[import-legacy] OLD=${process.env.OLD_DB_NAME || "pulpit_mobility_src"} -> NEW=${process.env.DB_NAME} tenant=${TENANT}${DRY ? "  (DRY RUN)" : ""}`);
  await ensureLegacyMap();

  const q = async (sql) => (await OLD.query(sql))[0];
  // ---- lookups from OLD ----
  const mapOf = (rows, k, v) => Object.fromEntries(rows.map((r) => [String(r[k]), r[v]]));
  const cityMap = mapOf(await q("SELECT id,name FROM city"), "id", "name");
  const fuelMap = mapOf(await q("SELECT id,name FROM vehicle_fuel_type"), "id", "name");
  const brandMap = mapOf(await q("SELECT id,name FROM vehicle_brands"), "id", "name");
  const modelMap = mapOf(await q("SELECT id,name FROM vehicle_brand_models"), "id", "name");
  const oldType = mapOf(await q("SELECT id,name FROM vehicle_types"), "id", "name");
  const newTypes = await models.vehicle_types.findAll({ attributes: ["id", "name"] });
  const newTypeByName = Object.fromEntries(newTypes.map((t) => [String(t.name).toLowerCase(), t.id]));
  const TYPE_ALIAS = { hatchback: "hatch back", "hatch back": "hatch back", sedan: "sedan", suv: "suv", innova: "suv", muv: "suv", bolero: "suv" };
  const newType = (oldId) => {
    const nm = String(oldType[String(oldId)] || "").trim().toLowerCase();
    return newTypeByName[nm] || newTypeByName[TYPE_ALIAS[nm] || ""] || newTypeByName["sedan"] || newTypes[0]?.id || 1;
  };

  // ---- legacy crosswalk (in-memory) ----
  const lm = { vendor: new Map(), driver: new Map(), vehicle: new Map(), customer: new Map(), drv_veh_link: new Map() };
  const drvImport = new Set(); // new driver ids the importer created (the only ones followed)
  for (const r of await sequelize.query("SELECT entity, old_id, new_id, origin FROM legacy_id_map", { type: sequelize.QueryTypes.SELECT })) {
    if (lm[r.entity]) lm[r.entity].set(Number(r.old_id), Number(r.new_id));
    if (r.entity === "driver" && r.origin === "import") drvImport.add(Number(r.new_id));
  }
  // pairs are [old_id, new_id] or [old_id, new_id, origin]
  const addMap = async (entity, pairs) => {
    for (const [oldId, newId] of pairs) lm[entity].set(Number(oldId), Number(newId));
    if (DRY || !pairs.length) return;
    for (const part of chunk(pairs, CHUNK)) {
      await sequelize.query(
        `INSERT IGNORE INTO legacy_id_map (entity, old_id, new_id, origin) VALUES ${part.map(() => "(?,?,?,?)").join(",")}`,
        { replacements: part.flatMap(([o, n, origin]) => [entity, o, n, origin || null]) }
      );
    }
  };

  // ---- existing natural keys in target (match, do not duplicate) ----
  const byPhone = async (model, col) => {
    const rows = await model.findAll({ where: { tenant_id: TENANT }, attributes: ["id", col] });
    const m = new Map(); for (const r of rows) { const p = phone10(r[col]); if (p && !m.has(p)) m.set(p, r.id); } return m;
  };
  const vendPhone = await byPhone(models.vendors, "phone");
  const drvPhone = await byPhone(models.drivers, "phone_number");
  const ridPhone = await byPhone(models.rider_users, "phone");
  const vehReg = new Map();
  for (const v of await models.fleet_vehicles.findAll({ where: { tenant_id: TENANT }, attributes: ["id", "registration_number"] })) {
    const r = normReg(v.registration_number); if (r && !vehReg.has(r)) vehReg.set(r, v.id);
  }
  const nextCode = async (model, col, prefix) => (await model.count({ where: { tenant_id: TENANT } })) + 1;

  const bulk = async (model, rows) => {
    if (DRY || !rows.length) return [];
    const made = [];
    for (const part of chunk(rows, CHUNK)) made.push(...await model.bulkCreate(part, { validate: false }));
    return made;
  };

  // ============ 1. VENDORS (agent_users + bank_meta) ============
  const agents = await q("SELECT * FROM agent_users WHERE (is_deleted IS NULL OR is_deleted=0)");
  const banksByUser = {}; for (const b of await q("SELECT * FROM bank_meta")) banksByUser[String(b.user_id)] = b;
  const usersById = {}; for (const u of await q("SELECT id, mobile_number, emailId, state FROM users")) usersById[String(u.id)] = u;
  const userToVendor = new Map(); // old users.id -> new vendor id (the vehicle-owner link)
  let vCode = await nextCode(models.vendors);
  const vNew = [], vPairs = [], vDefer = []; const qVendPhone = new Set();
  for (const a of agents) {
    const bank = banksByUser[String(a.user_id)] || {};
    const u = usersById[String(a.user_id)] || {};
    const phone = phone10(a.office_no) || phone10(u.mobile_number) || phone10(bank.phone);
    // Decision 1: a vendor is identified + signs in by phone, so skip agent rows
    // with no usable phone (empty, or junk like 9999999999) and no name.
    const junkPhone = !phone || /^(\d)\1{9}$/.test(phone);
    const realName = (str(a.travel_name) || str(a.owner_name) || "").length > 2;
    if (junkPhone || !realName) { note("vendor_junk_skipped", 1); continue; }
    // an agent already carried over keeps its vendor, so a re-run changes nothing
    if (lm.vendor.has(Number(a.id))) { if (a.user_id) userToVendor.set(Number(a.user_id), lm.vendor.get(Number(a.id))); note("vendor_skipped", 1); continue; }
    if (phone && vendPhone.has(phone)) { const nid = vendPhone.get(phone); vPairs.push([a.id, nid]); if (a.user_id) userToVendor.set(Number(a.user_id), nid); note("vendor_matched", 1); continue; }
    // the old app let one person sign up as an agent more than once: same phone = same vendor
    if (qVendPhone.has(phone)) { vDefer.push([a.id, a.user_id, phone]); note("vendor_dup_in_batch", 1); continue; }
    qVendPhone.add(phone);
    vNew.push({ __old: a.id, __user: a.user_id, tenant_id: TENANT, vendor_code: `VND-${String(vCode++).padStart(3, "0")}`,
      name: cap(str(a.travel_name) || str(a.owner_name) || `Partner ${a.id}`, 160), phone: phone || null,
      email: cap(str(bank.email) || str(u.emailId), 160), city: cap(str(cityMap[String(a.city_id)]), 120),
      address: cap(str(bank.address), 255), vendor_type: "cab_supplier", pan: cap(str(a.pan_card), 10),
      bank_name: cap(str(bank.bank_name), 120), bank_account: cap(str(bank.account_number), 34), bank_ifsc: cap(str(bank.ifsc_code), 15),
      notes: a.total_business_year ? `legacy agent; business years ${a.total_business_year}` : null,
      is_driver: 0, vendor_status: a.is_deleted ? "on_hold" : "active", status: a.is_deleted ? 0 : 1,
      created_at: a.created_at || new Date(), updated_at: a.updated_at || new Date() });
  }
  const vMade = await bulk(models.vendors, vNew.map(({ __old, __user, ...r }) => r));
  vNew.forEach((r, i) => { if (vMade[i]) { vPairs.push([r.__old, vMade[i].id]); if (r.phone) vendPhone.set(r.phone, vMade[i].id); if (r.__user) userToVendor.set(Number(r.__user), vMade[i].id); } });
  for (const [oldId, userId, ph] of vDefer) { const nid = vendPhone.get(ph); if (!nid) continue; vPairs.push([oldId, nid]); if (userId) userToVendor.set(Number(userId), nid); }
  await addMap("vendor", vPairs);
  note("vendor_inserted", vNew.length);

  // ============ 2. DRIVERS (drivers + users) ============
  const drivers = await q("SELECT * FROM drivers");
  let dCode = await nextCode(models.drivers);
  const dNew = [], dPairs = [], dDefer = []; const qDrvPhone = new Set();
  const drvStatus = (d) => {
    if (d.is_deleted) return "blocked";
    const a = d.authorised_driver == null ? null : Number(d.authorised_driver);
    if (a === 1 || (a == null && Number(d.all_document_verify) === 1)) return "active";
    return "pending";
  };
  for (const d of drivers) {
    const phone = phone10(d.mobile_numebr);
    if (!phone) { note("driver_no_phone_skipped", 1); continue; } // phone is the identity + NOT NULL
    if (drvPhone.has(phone)) { const nid = drvPhone.get(phone); dPairs.push([d.id, nid, drvImport.has(nid) ? "import" : "match"]); note("driver_matched", 1); continue; }
    if (qDrvPhone.has(phone)) { dDefer.push([d.id, phone]); note("driver_dup_in_batch", 1); continue; }
    if (lm.driver.has(Number(d.id))) { note("driver_skipped", 1); continue; }
    qDrvPhone.add(phone);
    const u = usersById[String(d.user_id)] || {};
    const vendorNew = d.agent_id ? lm.vendor.get(Number(d.agent_id)) : null;
    dNew.push({ __old: d.id, __phone: phone, tenant_id: TENANT, driver_code: `DRV-${String(dCode++).padStart(3, "0")}`,
      name: cap([str(d.first_name), str(d.last_name)].filter(Boolean).join(" ") || `Driver ${d.id}`, 120),
      phone_number: phone, licence_number: cap(str(d.driving_licence_no), 40),
      dl_expiry: toDate(d.driving_licence_expiry_date), doc_pan: d.d_pan_card_url_status === 1 ? 1 : 0,
      home_city: cap(str(d.city), 120), home_state: cap(str(d.state) || str(u.state), 120),
      vendor_id: vendorNew || null, vendor: vendorNew ? null : "In-house",
      rating: Number(d.rating) || 0,
      // the old admin approved a driver via authorised_driver; rows from before
      // that flag existed (NULL) count as approved only when every document was
      // verified. Anyone else waits in "pending" and is not dispatchable.
      driver_status: drvStatus(d), availability: drvStatus(d) === "active" ? "available" : "inactive",
      status: d.is_deleted ? 0 : 1, created_at: d.created_at || new Date(), updated_at: d.updated_at || new Date() });
  }
  const dMade = await bulk(models.drivers, dNew.map(({ __old, __phone, ...r }) => r));
  dNew.forEach((r, i) => { if (dMade[i]) { dPairs.push([r.__old, dMade[i].id, "import"]); drvPhone.set(r.__phone, dMade[i].id); drvImport.add(dMade[i].id); } });
  for (const [oldId, ph] of dDefer) { const nid = drvPhone.get(ph); if (nid) dPairs.push([oldId, nid, drvImport.has(nid) ? "import" : "match"]); }
  await addMap("driver", dPairs);
  // the follow baseline for the rows just created: their updated_at as written
  const madeIds = dMade.map((m) => m.id).filter(Boolean);
  for (const part of chunk(madeIds, CHUNK)) {
    await sequelize.query(
      `UPDATE legacy_id_map m JOIN drivers d ON d.id = m.new_id SET m.synced_at = d.updated_at
        WHERE m.entity = 'driver' AND m.new_id IN (${part.map(() => "?").join(",")})`, { replacements: part });
  }
  note("driver_inserted", dNew.length);

  // ============ 3. VEHICLES ============
  const vehicles = await q("SELECT * FROM vehicles");
  const vNew2 = [], vehPairs = [], vehDefer = []; const qReg = new Set();
  for (const v of vehicles) {
    const rn = normReg(v.vehicle_number);
    if (!rn) { note("vehicle_no_reg_skipped", 1); continue; }
    if (vehReg.has(rn)) { vehPairs.push([v.id, vehReg.get(rn)]); note("vehicle_matched", 1); continue; }
    if (qReg.has(rn)) { vehDefer.push([v.id, rn]); note("vehicle_dup_in_batch", 1); continue; }
    if (lm.vehicle.has(Number(v.id))) { note("vehicle_skipped", 1); continue; }
    qReg.add(rn);
    const brand = [brandMap[String(v.brand_id)], modelMap[String(v.model_id)]].filter(Boolean).join(" ");
    const vvid = userToVendor.get(Number(v.user_id)) || null; // vehicle owner is an agent -> that vendor
    vNew2.push({ __old: v.id, __rn: rn, tenant_id: TENANT, registration_number: cap(str(v.vehicle_number), 20),
      vehicle_type_id: newType(v.vehicle_type_id), brand_model: cap(brand, 120), fuel_type: cap(str(fuelMap[String(v.fuel_type_id)]), 30),
      home_city: cap(str(v.city), 120), ownership: vvid ? "vendor" : "owned", vendor_id: vvid,
      insurance_expiry: toDate(v.insurance_exp_date), permit_expiry: toDate(v.permit_exp_date),
      fitness_expiry: toDate(v.fitness_exp_date), puc_expiry: toDate(v.puc_exp_date),
      veh_status: v.status == 0 ? "retired" : "active", availability: "available", status: v.status == 0 ? 0 : 1,
      created_at: v.created_at || new Date(), updated_at: v.updated_at || new Date() });
  }
  const vMade2 = await bulk(models.fleet_vehicles, vNew2.map(({ __old, __rn, ...r }) => r));
  vNew2.forEach((r, i) => { if (vMade2[i]) { vehPairs.push([r.__old, vMade2[i].id]); vehReg.set(r.__rn, vMade2[i].id); } });
  for (const [oldId, rn] of vehDefer) { const nid = vehReg.get(rn); if (nid) vehPairs.push([oldId, nid]); }
  await addMap("vehicle", vehPairs);
  note("vehicle_inserted", vNew2.length);

  // ============ 4. DRIVER <-> VEHICLE links ============
  // Each old mapping row is applied once (recorded in the crosswalk) and only
  // into an empty slot, so a re-run never undoes an assignment made in this
  // console. The newest old mapping per driver / vehicle wins.
  if (!DRY) {
    const maps = await q("SELECT id, vehicle_id, driver_id FROM vehicle_driving_mapping ORDER BY id DESC");
    const seenDrv = new Set(), seenVeh = new Set(), done = [];
    for (const m of maps) {
      if (lm.drv_veh_link.has(Number(m.id))) continue;
      const nd = lm.driver.get(Number(m.driver_id)), nv = lm.vehicle.get(Number(m.vehicle_id));
      if (!nd || !nv) continue; // not carried over (yet): retried on a later run
      done.push([m.id, nd]);
      if (!seenDrv.has(nd)) {
        seenDrv.add(nd);
        const [n] = await models.drivers.update({ assigned_vehicle_id: nv }, { where: { id: nd, assigned_vehicle_id: null } });
        if (n) note("driver_vehicle_linked", 1);
      }
      if (!seenVeh.has(nv)) {
        seenVeh.add(nv);
        const drv = await models.drivers.findByPk(nd, { attributes: ["vendor_id"] });
        const patch = { assigned_driver_id: nd };
        if (drv && drv.vendor_id) { patch.vendor_id = drv.vendor_id; patch.ownership = "vendor"; }
        await models.fleet_vehicles.update(patch, { where: { id: nv, assigned_driver_id: null } });
      }
    }
    await addMap("drv_veh_link", done);
  }

  // ============ 5. RIDERS (customers) ============
  const customers = await q("SELECT * FROM customers WHERE (is_deleted IS NULL OR is_deleted=0)");
  const rNew = [], rPairs = [], rDefer = []; const qRidPhone = new Set();
  // rider email is unique per tenant: a second account on the same email keeps its phone, not the email
  const usedEmail = new Set((await models.rider_users.findAll({ where: { tenant_id: TENANT }, attributes: ["email"], raw: true }))
    .map((r) => String(r.email || "").trim().toLowerCase()).filter(Boolean));
  const placeholderPw = "$2a$10$migratedPlaceholderNoLoginUntilClaimed000000000000000000";
  for (const c of customers) {
    const phone = phone10(c.mobile_number);
    if (!phone) { note("rider_no_phone_skipped", 1); continue; }
    if (ridPhone.has(phone)) { rPairs.push([c.id, ridPhone.get(phone)]); note("rider_matched", 1); continue; }
    if (qRidPhone.has(phone)) { rDefer.push([c.id, phone]); note("rider_dup_in_batch", 1); continue; }
    if (lm.customer.has(Number(c.id))) { note("rider_skipped", 1); continue; }
    qRidPhone.add(phone);
    let email = cap(str(c.email), 120);
    if (email && usedEmail.has(email.toLowerCase())) { email = null; note("rider_email_taken_dropped", 1); }
    if (email) usedEmail.add(email.toLowerCase());
    rNew.push({ __old: c.id, __phone: phone, tenant_id: TENANT,
      name: cap([str(c.first_name), str(c.last_name)].filter(Boolean).join(" ") || `Rider ${c.id}`, 120),
      email, phone, password_hash: placeholderPw,
      email_verified: 0, phone_verified: 1, status: c.is_deleted ? 0 : 1,
      notif_prefs: c.reference_code ? { legacy_reference_code: String(c.reference_code) } : null,
      created_at: c.created_at || new Date(), updated_at: c.updated_at || new Date() });
  }
  const rMade = await bulk(models.rider_users, rNew.map(({ __old, __phone, ...r }) => r));
  rNew.forEach((r, i) => { if (rMade[i]) { rPairs.push([r.__old, rMade[i].id]); ridPhone.set(r.__phone, rMade[i].id); } });
  for (const [oldId, ph] of rDefer) { const nid = ridPhone.get(ph); if (nid) rPairs.push([oldId, nid]); }
  await addMap("customer", rPairs);
  note("rider_inserted", rNew.length);

  // ============ 6. PAST TRIPS (completed/cancelled) ============
  const lives = {}; for (const l of await q("SELECT * FROM trip_post_live")) lives[String(l.trip_post_master_id)] = l;
  const tpms = await q("SELECT * FROM trip_post_master WHERE status IN (5,6)");
  // existing migrated order_ids (idempotency)
  const existingOrders = new Set();
  for (const r of await models.trip_bookings_offline.findAll({ where: { tenant_id: TENANT }, attributes: ["order_id"] })) if (r.order_id) existingOrders.add(r.order_id);
  const tNew = [];
  for (const t of tpms) {
    const order_id = `LGCY-TPM-${t.id}`;
    if (existingOrders.has(order_id)) { note("trip_skipped", 1); continue; }
    const live = lives[String(t.id)] || {};
    const riderNew = live.customer_id ? lm.customer.get(Number(live.customer_id)) : (t.customer_id ? lm.customer.get(Number(t.customer_id)) : null);
    const driverNew = live.driver_id ? lm.driver.get(Number(live.driver_id)) : null;
    const total = Number(live.final_amount) || Number(live.total_amount) || Number(t.fare) || 0;
    tNew.push({ order_id, tenant_id: TENANT, trip_type: cap(str(t.trip_type) || "Local", 24),
      first_name: cap(str(t.trip_owner_name), 100), phone_number: phone10(t.trip_owner_mobile_no) || null,
      booked_date: toDate(t.pickup_date), booked_time: t.pickup_time || null,
      pickup_address: str(t.pickup_location) || null, drop_address: str(live.drop_location) || null,
      pickup_latitude: Number(t.pickup_loc_lat) || null, pickup_longitude: Number(t.pickup_loc_lng) || null,
      drop_latitude: Number(live.drop_loc_lat) || null, drop_longitude: Number(live.drop_loc_lng) || null,
      KM: Number(live.google_distance) || null, vehicle_id: newType(t.vehicle_type_id),
      grand_total: total, GST: Number(live.gst_amount) || null, coupon_discount: Number(live.discounted_amount) || null,
      payment_amount: t.payment_status == 1 ? total : 0, payment_status: t.payment_status == 1 ? "PAID" : (t.payment_status == 2 ? "FAILED" : "PENDING"),
      rider_user_id: riderNew || null, assign_driver_id: driverNew || null,
      reason: t.status == 6 ? (str(live.cancel_reason) || "cancelled (legacy)") : null,
      assigned_at: live.driver_accept_time || null,
      source: "Migrated", status: t.status == 5 ? 3 : 4,
      created_at: t.created_at || new Date(), updated_at: t.updated_at || new Date() });
  }
  const tMade = await bulk(models.trip_bookings_offline, tNew);
  note("trip_inserted", tNew.length);
  // settlement rows for paid migrated trips
  if (!DRY) {
    const settle = [];
    tNew.forEach((t, i) => { if (tMade[i] && t.payment_status === "PAID" && t.grand_total > 0) settle.push({ tenant_id: TENANT, trip_bookings_offline_id: tMade[i].id, payment_mode: "Online", amount: t.grand_total, status: 1, created_at: t.created_at }); });
    await bulk(models.trip_bookings_offline_payment_settlement, settle);
    note("settlement_inserted", settle.length);
  }

  // ============ 7. DOCUMENTS (driver / vehicle / vendor doc URLs + statuses) ============
  // The files live in the old S3; we connect each as an EXTERNAL reference with
  // its verify status, so the doc pack + per-document verified/rejected/pending
  // state carries over. (Dead old URLs still show as a reference to re-upload.)
  const docName = (u) => { const b = String(u || "").split("?")[0].split("/").pop() || "doc"; return b.slice(0, 255) || "doc"; };
  const docExt = (u) => { const m = String(u || "").split("?")[0].match(/\.([a-z0-9]{1,5})$/i); return m ? m[1].toLowerCase() : null; };
  // old codes: 1 = approved; 2 = the upload default AND the old admin's Reject,
  // so it reads "needs review"; NULL = never set (Number(null) is 0, so test it first)
  const stMap = (x) => (x == null ? "pending" : Number(x) === 1 ? "verified" : Number(x) === 0 ? "rejected" : "pending");
  const existingDocs = new Set();
  const docWant = new Map(); // owner:id:url -> the old admin's current verify status
  for (const r of await models.documents.findAll({ where: { tenant_id: TENANT }, attributes: ["owner_type", "owner_id", "rel_path"] })) existingDocs.add(`${r.owner_type}:${r.owner_id}:${r.rel_path}`);
  const docRows = [];
  const pushDoc = (owner_type, owner_id, slot, url, status, extra = {}) => {
    if (!owner_id || !url || !String(url).trim()) return;
    const rel = String(url).slice(0, 400);
    const key = `${owner_type}:${owner_id}:${rel}`;
    if (!docWant.has(key)) docWant.set(key, status); // same file twice: the first wins, as the insert did
    if (existingDocs.has(key)) return; existingDocs.add(key);
    const nm = docName(url);
    docRows.push({ tenant_id: TENANT, owner_type, owner_id, slot, original_name: nm, stored_name: nm,
      rel_path: rel, storage: "external", ext: docExt(url), size_bytes: 0, version: "v1.0",
      status, verified_at: status === "verified" ? new Date() : null, uploaded_by: "legacy import",
      doc_no: extra.doc_no ? String(extra.doc_no).slice(0, 80) : null, expires_on: extra.expires || null,
      created_at: new Date(), updated_at: new Date() });
  };
  for (const d of await q("SELECT * FROM drivers")) {
    const nid = lm.driver.get(Number(d.id)); if (!nid) continue;
    pushDoc("core_driver", nid, "Driving licence", d.dl_front_url, stMap(d.dl_front_url_status), { doc_no: d.driving_licence_no, expires: toDate(d.driving_licence_expiry_date) });
    pushDoc("core_driver", nid, "Driving licence (back)", d.dl_back_url, stMap(d.dl_back_url_status));
    pushDoc("core_driver", nid, "PAN card", d.pan_card_url, stMap(d.d_pan_card_url_status), { doc_no: d.pan_card_number });
    pushDoc("core_driver", nid, "Aadhaar", d.adhar_card_url, stMap(d.d_adhar_card_url_status), { doc_no: d.adhar_card_no });
    pushDoc("core_driver", nid, "Aadhaar (back)", d.adhar_card_back_url, stMap(d.d_adhar_card_back_url_status));
    pushDoc("core_driver", nid, "Police verification", d.police_verification_url, stMap(d.police_verification_url_status));
  }
  for (const v of await q("SELECT * FROM vehicles")) {
    const nid = lm.vehicle.get(Number(v.id)); if (!nid) continue;
    pushDoc("core_vehicle", nid, "Registration Certificate (RC)", v.rc_front_url, stMap(v.rc_front_url_status));
    pushDoc("core_vehicle", nid, "RC (back)", v.rc_back_url, stMap(v.rc_back_url_status));
    pushDoc("core_vehicle", nid, "Insurance policy", v.insurance_doc_url, stMap(v.insurance_doc_url_status), { doc_no: v.insurance_policy_no, expires: toDate(v.insurance_exp_date) });
    pushDoc("core_vehicle", nid, "Permit", v.permit_doc_url, stMap(v.permit_doc_url_status), { doc_no: v.permit_no, expires: toDate(v.permit_exp_date) });
    pushDoc("core_vehicle", nid, "Fitness certificate", v.fitness_doc_url, stMap(v.fitness_doc_url_status), { expires: toDate(v.fitness_exp_date) });
    pushDoc("core_vehicle", nid, "PUC certificate", v.puc_doc_url, stMap(v.puc_doc_url_status), { doc_no: v.puc_number, expires: toDate(v.puc_exp_date) });
    pushDoc("core_vehicle", nid, "Vehicle agreement", v.agreement_doc_url, stMap(v.agreement_doc_url_status));
  }
  for (const a of await q("SELECT * FROM agent_users")) {
    const nid = lm.vendor.get(Number(a.id)); if (!nid) continue;
    pushDoc("core_vendor", nid, "Vendor agreement", a.registration_document_url, stMap(a.registration_document_url_status));
    pushDoc("core_vendor", nid, "PAN card", a.pan_card_url, stMap(a.pan_card_url_status), { doc_no: a.pan_card });
    pushDoc("core_vendor", nid, "Aadhaar", a.adhar_card_url, stMap(a.adhar_card_url_status));
    pushDoc("core_vendor", nid, "Aadhaar (back)", a.adhar_card_back_url, stMap(a.adhar_card_back_url_status));
  }
  for (const p of await q("SELECT vehicle_id, image_url, image_url_status FROM vehicle_photo_mapping")) {
    const nid = lm.vehicle.get(Number(p.vehicle_id)); pushDoc("core_vehicle", nid, "Vehicle photo", p.image_url, stMap(p.image_url_status));
  }
  await bulk(models.documents, docRows);
  note("documents_inserted", docRows.length);

  // ============ 8. FOLLOW the old admin's later decisions (LEGACY_FOLLOW=1) ============
  // While the old apps still sign drivers up and the old admin still approves
  // them, the platform copy follows: an imported driver moves to active /
  // pending / blocked as the old admin moves them, and a legacy document takes
  // the old admin's current verdict. Skipped: a driver someone edited in this
  // console (updated_at no longer what the sync last left), a document someone
  // reviewed here (verified_by names them), a platform driver that was only
  // matched by phone, and a driver on a trip. With DRY_RUN=1 it only counts
  // what it would change.
  if (FOLLOW) {
    const RANK = { active: 3, pending: 2, blocked: 1 }; // several old rows, one phone: the best standing wins
    const want = new Map();
    for (const d of drivers) {
      const nid = lm.driver.get(Number(d.id)); if (!nid || !drvImport.has(nid)) continue;
      const s = drvStatus(d); if (!want.has(nid) || RANK[s] > RANK[want.get(nid)]) want.set(nid, s);
    }
    const rows = await sequelize.query(
      `SELECT d.id, d.driver_status, d.availability, d.status,
              (MAX(m.synced_at) IS NOT NULL AND d.updated_at = MAX(m.synced_at)) AS untouched
         FROM drivers d JOIN legacy_id_map m ON m.entity = 'driver' AND m.new_id = d.id AND m.origin = 'import'
        WHERE d.tenant_id = ? GROUP BY d.id`, { replacements: [TENANT], type: sequelize.QueryTypes.SELECT });
    const stamp = new Date(Math.floor(Date.now() / 1000) * 1000); // DATETIME has whole seconds
    for (const r of rows) {
      const s = want.get(Number(r.id)); if (!s) continue;
      const patch = {};
      if (r.driver_status !== s) patch.driver_status = s;
      const av = r.availability === "on_trip" ? "on_trip" : s === "active" ? (r.availability === "inactive" ? "available" : r.availability) : "inactive";
      if (av !== r.availability) patch.availability = av;
      if (Number(r.status) !== (s === "blocked" ? 0 : 1)) patch.status = s === "blocked" ? 0 : 1;
      if (!Object.keys(patch).length) continue;
      if (!Number(r.untouched)) { note("follow_driver_kept_edited_here", 1); continue; }
      if (r.availability === "on_trip") { note("follow_driver_kept_on_trip", 1); continue; }
      note(`follow_driver_to_${s}`, 1);
      if (DRY) continue;
      await models.drivers.update({ ...patch, updated_at: stamp }, { where: { id: r.id } });
      // the new baseline is copied inside MySQL, so no client time zone can skew it
      await sequelize.query(
        `UPDATE legacy_id_map m JOIN drivers d ON d.id = m.new_id SET m.synced_at = d.updated_at
          WHERE m.entity = 'driver' AND m.new_id = ?`, { replacements: [r.id] });
    }
    const SYNC_BY = "old admin (sync)";
    const legacyDocs = await models.documents.findAll({
      where: { tenant_id: TENANT, uploaded_by: "legacy import", storage: "external", [Op.or]: [{ verified_by: null }, { verified_by: SYNC_BY }] },
      attributes: ["id", "owner_type", "owner_id", "rel_path", "status"], raw: true });
    const byStatus = { verified: [], rejected: [], pending: [] };
    for (const d of legacyDocs) {
      const s = docWant.get(`${d.owner_type}:${d.owner_id}:${d.rel_path}`);
      if (byStatus[s] && s !== d.status) byStatus[s].push(d.id);
    }
    for (const [s, ids] of Object.entries(byStatus)) {
      for (const part of DRY ? [] : chunk(ids, CHUNK)) {
        await models.documents.update({ status: s, verified_at: s === "verified" ? stamp : null, verified_by: SYNC_BY, updated_at: stamp }, { where: { id: part } });
      }
      note(`follow_doc_to_${s}`, ids.length);
    }
  }

  await OLD.end();
  await sequelize.close();
  console.log("[import-legacy] summary:");
  for (const k of Object.keys(summary).sort()) console.log(`  ${k.padEnd(28)} ${summary[k]}`);
  console.log(DRY ? "[import-legacy] DRY RUN complete (no writes)" : "[import-legacy] done");
}

run().catch((e) => { console.error("[import-legacy] FAILED", e); process.exit(1); });
