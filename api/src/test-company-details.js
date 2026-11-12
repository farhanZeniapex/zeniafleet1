"use strict";
/**
 * Company details (GET/PATCH /admin/v1/settings/company) test. Real DB, the
 * real admin router (sign-in, permission guard, routes), no server process.
 *
 *   1. Tenant 1 (Pulpit), READ ONLY: GET answers for an admin (can_edit) and,
 *      when one exists, a non-admin (read-only); the row is byte-for-byte the
 *      same afterwards.
 *   2. A throwaway tenant (id 999972, inside the 999972 to 999979 range this
 *      file owns): GET for admin and non-admin, PATCH refused for a non-admin,
 *      validation errors (bad GSTIN, PAN that does not match the GSTIN, bad
 *      IFSC, bad pincode, bad phone, bad email, bad account number), a good
 *      PATCH that saves, uppercases, derives the GST state code and audits
 *      every changed field with the account number masked, an unchanged PATCH
 *      that audits nothing, unknown fields ignored, clearing a field, and a
 *      platform-staff read with tenant_id. Everything it creates is removed
 *      in finally.
 *
 *   node src/test-company-details.js
 */
process.env.DOC_STORAGE = "local";
require("./env");
const express = require("express");
const jwt = require("jsonwebtoken");
const { sequelize, models } = require("./db");

const SECRET = process.env.JWT_SECRET || "change-me-local-only";
const TID = 999972;
const RUN = Date.now().toString(36);
const ADMIN_EMAIL = `cd.admin.${RUN}@test.local`;
const STAFF_EMAIL = `cd.staff.${RUN}@test.local`;
const IDENTITY = ["name", "slug", "legal_name", "address_line1", "address_line2", "city", "state", "state_code", "pincode", "country",
  "gstin", "pan", "billing_phone", "billing_email", "bank_name", "bank_account_name", "bank_account_no", "bank_branch", "bank_ifsc",
  "support_email", "support_phone", "updated_at"];

let passed = 0;
const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); passed++; };
const sign = (u) => jwt.sign(u, SECRET, { expiresIn: "10m" });
const snapshot = async (id) => JSON.stringify((await models.tenants.findByPk(id, { attributes: IDENTITY })).toJSON());

async function cleanup() {
  await models.billing_audit.destroy({ where: { tenant_id: TID } });
  await models.admin_users.destroy({ where: { tenant_id: TID } });
  await models.roles.destroy({ where: { tenant_id: TID } });
  await models.tenants.destroy({ where: { id: TID } });
}

(async () => {
  const app = express();
  app.use(express.json());
  app.use("/admin/v1", require("./routes/admin"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/admin/v1`;
  const call = async (method, path, token, body) => {
    const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  try {
    // ---- 1. tenant 1, read only ------------------------------------------
    const t1Admin = await models.admin_users.findOne({ where: { tenant_id: 1, status: 1, role_key: "super" } });
    assert(t1Admin, "tenant 1 has an active super admin");
    const adminKeys = new Set((await models.roles.findAll({ where: { tenant_id: 1, is_admin: 1 } })).map((x) => x.key));
    const t1Staff = (await models.admin_users.findAll({ where: { tenant_id: 1, status: 1 }, order: [["id", "ASC"]] }))
      .find((u) => u.role_key && !adminKeys.has(u.role_key)) || null;
    const t1Before = await snapshot(1);
    const t1AuditBefore = await models.billing_audit.count({ where: { tenant_id: 1 } });

    const A1 = sign({ id: t1Admin.id, email: t1Admin.email, role: t1Admin.role, name: t1Admin.name, tid: 1 });
    let r = await call("GET", "/settings/company", A1);
    assert(r.status === 200 && r.body.ok, "tenant 1 company answers");
    assert(r.body.can_edit === true, "tenant 1 super admin can edit");
    const row1 = await models.tenants.findByPk(1);
    assert(r.body.company.legal_name === (row1.legal_name || "") && r.body.company.gstin === (row1.gstin || ""), "tenant 1 values come from the tenants row");
    assert(r.body.company.name === row1.name && r.body.company.slug === row1.slug, "account name and slug shown");
    assert(Array.isArray(r.body.prints_on) && r.body.prints_on.includes("invoices"), "GET says where the details print");
    const mask = (v) => (v ? `****${String(v).slice(-4)}` : "(empty)");
    console.log(`  tenant 1: legal_name="${r.body.company.legal_name}" gstin=${r.body.company.gstin || "(empty)"} pan=${r.body.company.pan || "(empty)"} state_code=${r.body.company.state_code || "(empty)"} bank=${mask(r.body.company.bank_account_no)} ifsc=${r.body.company.bank_ifsc || "(empty)"}`);

    assert(r.body.company.bank_account_no === (row1.bank_account_no || "") && r.body.company.pan === (row1.pan || "") && JSON.stringify(r.body.masked) === "[]", "tenant 1 admin reads the full account number and PAN, nothing masked");

    if (t1Staff) {
      const S1 = sign({ id: t1Staff.id, email: t1Staff.email, role: t1Staff.role, name: t1Staff.name, tid: 1 });
      r = await call("GET", "/settings/company", S1);
      assert(r.status === 200 && r.body.can_edit === false, "tenant 1 non-admin reads the values read-only");
      assert(r.body.company.legal_name === (row1.legal_name || ""), "non-admin sees the same values");
      assert(JSON.stringify(r.body.masked) === JSON.stringify(["bank_account_no", "pan"]), "non-admin is told which fields are masked");
      if (row1.bank_account_no) assert(/^\*{4,}\d{4}$/.test(r.body.company.bank_account_no) && r.body.company.bank_account_no.endsWith(String(row1.bank_account_no).slice(-4)) && !r.body.company.bank_account_no.includes(String(row1.bank_account_no)), "tenant 1 non-admin sees the account number masked to its last 4 digits");
      if (row1.pan) assert(r.body.company.pan === "*".repeat(Math.max(4, row1.pan.length - 4)) + row1.pan.slice(-4), "tenant 1 non-admin sees the PAN masked to its last 4 characters");
      r = await call("PATCH", "/settings/company", S1, { legal_name: "Should Not Save" });
      assert(r.status === 403 && /admin/i.test(r.body.message || ""), `tenant 1 non-admin PATCH refused with plain words (${r.status} ${r.body.message})`);
    } else {
      console.log("  tenant 1: no active non-admin user to test the read-only view with");
    }
    assert((await snapshot(1)) === t1Before, "tenant 1 row untouched");
    assert((await models.billing_audit.count({ where: { tenant_id: 1 } })) === t1AuditBefore, "tenant 1 audit untouched");

    // ---- 2. throwaway tenant --------------------------------------------------
    await cleanup();
    await models.tenants.create({ id: TID, name: "Company Details Test Travels", slug: `cd-test-${RUN}`, plan: "growth", workspaces: ["fleet_ops", "enterprise_core"], status: 1 });
    await models.roles.create({ tenant_id: TID, key: "super", label: "Super Admin", is_admin: 1, status: 1 });
    await models.roles.create({ tenant_id: TID, key: "desk", label: "Desk", is_admin: 0, status: 1 });
    const admin = await models.admin_users.create({ tenant_id: TID, name: "CD Admin", email: ADMIN_EMAIL, password_hash: "x", role: "admin", role_key: "super", status: 1 });
    const staff = await models.admin_users.create({ tenant_id: TID, name: "CD Desk", email: STAFF_EMAIL, password_hash: "x", role: "ops_manager", role_key: "desk", status: 1 });
    const A = sign({ id: admin.id, email: admin.email, role: admin.role, name: admin.name, tid: TID });
    const S = sign({ id: staff.id, email: staff.email, role: staff.role, name: staff.name, tid: TID });
    const P = sign({ id: t1Admin.id, email: "platform@test.local", role: "platform_admin", name: "Platform", tid: null });

    // reads
    r = await call("GET", "/settings/company", A);
    assert(r.status === 200 && r.body.can_edit === true && r.body.company.legal_name === "" && r.body.company.gstin === "", "new company: admin reads empty fields, can edit");
    r = await call("GET", "/settings/company", S);
    assert(r.status === 200 && r.body.can_edit === false, "new company: non-admin reads, cannot edit");
    r = await call("GET", `/settings/company?tenant_id=${TID}`, P);
    assert(r.status === 200 && r.body.company.slug === `cd-test-${RUN}` && r.body.can_edit === true, "platform staff read the chosen company");
    r = await call("GET", "/settings/company", P);
    assert(r.status === 400 && r.body.code === "TENANT_REQUIRED", "platform staff without tenant_id are refused, nothing guessed");

    // non-admin write
    r = await call("PATCH", "/settings/company", S, { legal_name: "Desk Tried" });
    assert(r.status === 403 && /admin/i.test(r.body.message || ""), `non-admin PATCH refused (${r.status} ${r.body.message})`);
    assert((await models.tenants.findByPk(TID)).legal_name == null, "refused write saved nothing");

    // validation
    const bad = async (body, field, re, label) => {
      const x = await call("PATCH", "/settings/company", A, body);
      assert(x.status === 400 && x.body.field === field && re.test(x.body.message || ""), `${label}: 400 on ${field} with a plain message (${x.status} ${x.body.field} ${x.body.message})`);
    };
    await bad({ gstin: "24AAAAA0000A1Z" }, "gstin", /GSTIN must be 15 characters/, "short GSTIN");
    await bad({ gstin: "24AAAAA0000A1X5" }, "gstin", /GSTIN must be 15 characters/, "GSTIN without Z");
    await bad({ gstin: "24AAAAA0000A1Z5", pan: "BBBBB1111B" }, "pan", /do not match/, "PAN that does not match the GSTIN");
    await bad({ pan: "AAAAA000A" }, "pan", /PAN must be 10 characters/, "short PAN");
    await bad({ bank_ifsc: "ICIC1000165" }, "bank_ifsc", /IFSC must be 11 characters/, "IFSC without the 0");
    await bad({ bank_ifsc: "ICIC00001" }, "bank_ifsc", /IFSC/, "short IFSC");
    await bad({ pincode: "38242" }, "pincode", /Pincode must be 6 digits/, "short pincode");
    await bad({ bank_account_no: "12345678" }, "bank_account_no", /9 to 18 digits/, "short account number");
    await bad({ bank_account_no: "12345678A9" }, "bank_account_no", /9 to 18 digits/, "account number with a letter");
    await bad({ billing_phone: "5123456789" }, "billing_phone", /Billing phone must be 10 digits, starting 6 to 9/, "phone starting 5");
    await bad({ support_phone: "98765" }, "support_phone", /Support phone must be 10 digits/, "short phone");
    await bad({ billing_email: "accounts@" }, "billing_email", /Billing email must look like/, "bad email");
    await bad({ legal_name: "x".repeat(161) }, "legal_name", /too long/, "legal name over 160");
    r = await call("PATCH", "/settings/company", A, { nothing: 1 });
    assert(r.status === 400 && /Nothing to change/.test(r.body.message), "a body with no allowed field is refused");
    // only text is accepted: an object or array would print as "[object Object]" or "a,b"
    await bad({ legal_name: { a: 1 } }, "legal_name", /Legal name must be text/, "object as legal name");
    await bad({ bank_name: ["State", "Bank"] }, "bank_name", /Bank name must be text/, "array as bank name");
    await bad({ address_line1: true }, "address_line1", /must be text/, "boolean as address");
    await bad({ bank_account_no: 123456789012 }, "bank_account_no", /must be text/, "number as account number (leading zeros would be lost)");
    await bad({ gstin: 24 }, "gstin", /must be text/, "number as GSTIN");
    assert((await models.tenants.findByPk(TID)).gstin == null && (await models.tenants.findByPk(TID)).legal_name == null, "no refused value was saved");

    // a good save: trimmed, uppercased, state code derived, every change audited
    const auditBefore = await models.billing_audit.count({ where: { tenant_id: TID } });
    r = await call("PATCH", "/settings/company", A, {
      legal_name: "  CD Test Travels Private Limited ", address_line1: "1 Test Road", address_line2: "Near the depot", city: "Gandhinagar", state: "Gujarat", pincode: "382421",
      gstin: " 24aaaaa0000a1z5 ", pan: "aaaaa0000a",
      bank_name: "ICICI Bank", bank_branch: "Gandhinagar", bank_account_name: "CD Test Travels Private Limited", bank_account_no: "0001 2345 6789", bank_ifsc: "icic0000165",
      billing_phone: "+91 98765 43210", billing_email: "Accounts@CDTest.in", support_phone: "09876543211", support_email: "help@cdtest.in",
      slug: "hacked", name: "Hacked", plan: "enterprise", cabs_limit: 9999, // not allowed: ignored
    });
    assert(r.status === 200 && r.body.ok, `good PATCH saves (${r.status} ${r.body.message || ""})`);
    const row = await models.tenants.findByPk(TID);
    assert(row.legal_name === "CD Test Travels Private Limited", "legal name trimmed");
    assert(row.gstin === "24AAAAA0000A1Z5" && row.pan === "AAAAA0000A" && row.bank_ifsc === "ICIC0000165", "GSTIN, PAN and IFSC trimmed and uppercased");
    assert(row.state_code === "24", "GST state code derived from the GSTIN");
    assert(row.bank_account_no === "000123456789", "account number saved without spaces");
    assert(row.billing_phone === "9876543210" && row.support_phone === "9876543211", "phones normalised to 10 digits");
    assert(row.billing_email === "accounts@cdtest.in", "email lowercased");
    assert(row.slug === `cd-test-${RUN}` && row.name === "Company Details Test Travels" && row.plan === "growth" && row.cabs_limit === 50, "fields outside the allow-list were ignored");
    assert(r.body.company.gstin === "24AAAAA0000A1Z5" && r.body.changed.includes("gstin") && r.body.changed.includes("state_code"), "answer carries the saved values and the changed fields");

    const audits = await models.billing_audit.findAll({ where: { tenant_id: TID }, order: [["id", "ASC"]] });
    assert(audits.length - auditBefore === r.body.changed.length && audits.length === 18, `one audit row per changed field (${audits.length})`);
    assert(audits.every((a) => a.scope === "account" && a.entity === `cd-test-${RUN}` && a.changed_by === ADMIN_EMAIL), "audit rows: scope account, entity the slug, changed_by the admin");
    const acct = audits.find((a) => a.field === "bank_account_no");
    assert(acct && acct.old_value === "" && acct.new_value === "****6789", `account number masked in the audit (${acct?.old_value} -> ${acct?.new_value})`);
    assert(!JSON.stringify(audits).includes("000123456789"), "the full account number appears nowhere in the audit");
    const g = audits.find((a) => a.field === "gstin");
    assert(g && g.old_value === "" && g.new_value === "24AAAAA0000A1Z5", "GSTIN audited old -> new");

    // the same values again: nothing changes, nothing is audited
    r = await call("PATCH", "/settings/company", A, { legal_name: "CD Test Travels Private Limited", gstin: "24AAAAA0000A1Z5" });
    assert(r.status === 200 && r.body.changed.length === 0, "unchanged PATCH answers with no changes");
    assert((await models.billing_audit.count({ where: { tenant_id: TID } })) === 18, "unchanged PATCH audits nothing");
    // a JSON number is fine for a digits-only field like the pincode (same value here, so nothing changes)
    r = await call("PATCH", "/settings/company", A, { pincode: 382421 });
    assert(r.status === 200 && r.body.changed.length === 0 && (await models.tenants.findByPk(TID)).pincode === "382421", "a number is accepted for the pincode");

    // PAN alone must still match the GSTIN already on the row
    await bad({ pan: "ZZZZZ9999Z" }, "pan", /do not match/, "new PAN against the saved GSTIN");
    // a new GSTIN must match the PAN already on the row
    await bad({ gstin: "27BBBBB1111B1Z5" }, "gstin", /do not match/, "new GSTIN against the saved PAN");

    // changing the account number masks both sides; clearing a field is allowed
    r = await call("PATCH", "/settings/company", A, { bank_account_no: "987654321012", address_line2: "" });
    assert(r.status === 200 && r.body.changed.join(",") === "address_line2,bank_account_no", "account number changed and address line 2 cleared");
    const row2 = await models.tenants.findByPk(TID);
    assert(row2.address_line2 == null && row2.bank_account_no === "987654321012", "cleared field is null, new account number saved");
    const acct2 = (await models.billing_audit.findAll({ where: { tenant_id: TID, field: "bank_account_no" }, order: [["id", "DESC"]] }))[0];
    assert(acct2.old_value === "****6789" && acct2.new_value === "****1012", `both sides masked (${acct2.old_value} -> ${acct2.new_value})`);

    // non-admin still reads the saved values, with the account number and PAN masked to their last 4
    r = await call("GET", "/settings/company", S);
    assert(r.status === 200 && r.body.company.legal_name === "CD Test Travels Private Limited" && r.body.can_edit === false, "non-admin reads the saved values read-only");
    assert(r.body.company.bank_account_no === "********1012" && r.body.company.pan === "******000A", `non-admin sees the account number and PAN masked (${r.body.company.bank_account_no}, ${r.body.company.pan})`);
    // (the GSTIN carries the PAN as its characters 3 to 12 by definition, so only the pan field itself is checked)
    assert(!JSON.stringify(r.body).includes("987654321012") && r.body.company.pan !== "AAAAA0000A", "the full account number appears nowhere in the non-admin answer and the PAN field is masked");
    assert(r.body.company.gstin === "24AAAAA0000A1Z5" && r.body.company.bank_ifsc === "ICIC0000165", "non-admin still sees the GSTIN and IFSC in full");
    assert(JSON.stringify(r.body.masked) === JSON.stringify(["bank_account_no", "pan"]), "non-admin is told which fields are masked");
    r = await call("GET", "/settings/company", A);
    assert(r.body.company.bank_account_no === "987654321012" && r.body.company.pan === "AAAAA0000A" && r.body.masked.length === 0, "admin reads both in full");

    // Getting started now points both company steps at the editor
    r = await call("GET", "/settings/onboarding", A);
    const companyGroup = (r.body.groups || []).find((x) => x.key === "company");
    assert(companyGroup && companyGroup.steps.find((x) => x.key === "company")?.link === "/core/company", "Getting started: Company details step opens /core/company");
    assert(companyGroup.steps.find((x) => x.key === "gstin")?.link === "/core/company", "Getting started: GSTIN step opens /core/company");
    assert(r.body.links.company === "/core/company", "welcome tour link to company details");
    assert(companyGroup.steps.find((x) => x.key === "company")?.done === true && companyGroup.steps.find((x) => x.key === "gstin")?.done === true, "both company steps read done after the save");

    assert((await snapshot(1)) === t1Before, "tenant 1 row still untouched at the end");
    console.log(`[test-company-details] ok: ${passed} checks passed`);
  } finally {
    await cleanup().catch((e) => console.error("cleanup failed:", e.message));
    const left = await models.tenants.count({ where: { id: TID } });
    const auditLeft = await models.billing_audit.count({ where: { tenant_id: TID } });
    console.log(`  cleanup: tenant ${TID} rows left = ${left}, audit rows left = ${auditLeft}`);
    server.close();
    await sequelize.close();
  }
})().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
