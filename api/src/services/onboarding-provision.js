"use strict";
/**
 * Turn an APPROVED partner_onboarding application into real master records:
 * a vendor, its vehicles, and (for an owner-driver) a driver. Before this,
 * "Approve" only flipped a status and the ops team re-keyed every field by
 * hand, which was the single biggest gap in the new onboarding flow.
 *
 * Idempotent on purpose: a vendor is matched by phone, a vehicle by its
 * normalised registration (the same rule the fleet master's unique guard
 * uses), and a driver by phone, so re-approving never creates a second copy.
 */
const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const last10 = (s) => String(s || "").replace(/\D+/g, "").slice(-10);

async function resolveVehicleType(models, cls) {
  if (cls) {
    const exact = await models.vehicle_types.findOne({ where: { name: String(cls).trim() } });
    if (exact) return exact.id;
  }
  const map = { Hatchback: "Hatch Back", HATCHBACK: "Hatch Back", Innova: "SUV", MUV: "SUV", Bolero: "SUV", "P.SEDAN": "Sedan" };
  const t = await models.vehicle_types.findOne({ where: { name: map[cls] || "Sedan" } });
  return t ? t.id : 1;
}

async function findOrCreateVendor(models, tenantId, row) {
  const phone = last10(row.mobile_number);
  let vendor = phone ? await models.vendors.findOne({ where: { tenant_id: tenantId, phone } }) : null;
  if (vendor) return { vendor, created: false };
  const count = await models.vendors.count({ where: { tenant_id: tenantId } });
  const bank = row.bank || {};
  const isIndividual = row.business_type === "individual";
  vendor = await models.vendors.create({
    tenant_id: tenantId,
    vendor_code: `VND-${String(count + 1).padStart(3, "0")}`,
    name: row.legal_name || row.contact_name || "Partner",
    phone,
    email: row.email || null,
    city: row.city || null,
    state: row.state || null,
    address: row.address_line || null,
    vendor_type: isIndividual ? "individual" : (row.business_type || "fleet"),
    gstin: row.gstin || null,
    pan: row.pan || null,
    bank_name: bank.bankName || bank.bank_name || null,
    bank_account: bank.accountNumber || bank.account_number || null,
    bank_ifsc: bank.ifsc || null,
    is_driver: isIndividual ? 1 : 0,
    vendor_status: "active",
    status: 1,
  });
  return { vendor, created: true };
}

async function vehicleExists(models, tenantId, reg) {
  // Match on the normalised registration, the same identity the fleet master's
  // unique guard uses, so "GJ18 BT 9767" and "GJ18BT9767" are one cab.
  const S = models.fleet_vehicles.sequelize;
  return models.fleet_vehicles.findOne({
    where: S.literal(
      `tenant_id = ${Number(tenantId)} AND UPPER(REGEXP_REPLACE(registration_number, '[^A-Za-z0-9]', '')) = ${S.escape(norm(reg))}`
    ),
  });
}

/**
 * @returns a summary of what approval created, for the admin to see.
 */
async function provisionFromOnboarding(row, { models, tenantId }) {
  const result = { vendor_id: null, vendor_created: false, vehicles_created: 0, vehicles_skipped: 0, driver_id: null, driver_created: false };

  const { vendor, created } = await findOrCreateVendor(models, tenantId, row);
  result.vendor_id = vendor.id;
  result.vendor_created = created;

  const vehicles = Array.isArray(row.vehicles) ? row.vehicles : [];
  for (const v of vehicles) {
    const reg = v.rcNumber || v.registration_number || "";
    if (!norm(reg)) { result.vehicles_skipped++; continue; }
    if (await vehicleExists(models, tenantId, reg)) { result.vehicles_skipped++; continue; }
    const vehicle_type_id = await resolveVehicleType(models, v.cabType || v.vehicle_class);
    await models.fleet_vehicles.create({
      tenant_id: tenantId,
      registration_number: reg,
      vehicle_class: v.cabType || null,
      brand_model: v.makeModel || null,
      ownership: "vendor",
      vendor_id: vendor.id,
      fuel_type: v.fuel_type || v.fuelType || null,
      veh_status: "active",
      availability: "available",
      status: 1,
      vehicle_type_id,
    });
    result.vehicles_created++;
  }

  // An individual applicant is an owner-driver: give them a driver record too,
  // so they can be allotted trips and sign in to the driver app by their phone.
  if (row.business_type === "individual") {
    const phone = last10(row.mobile_number);
    let driver = phone ? await models.drivers.findOne({ where: { tenant_id: tenantId, phone_number: phone } }) : null;
    if (!driver) {
      const dCount = await models.drivers.count({ where: { tenant_id: tenantId } });
      driver = await models.drivers.create({
        tenant_id: tenantId,
        driver_code: `DRV-${String(dCount + 1).padStart(3, "0")}`,
        name: row.contact_name || row.legal_name || "Owner driver",
        phone_number: phone,
        vendor: vendor.name,
        vendor_id: vendor.id,
        home_city: row.city || null,
        home_state: row.state || null,
        driver_status: "active",
        availability: "available",
        status: 1,
      });
      result.driver_created = true;
    }
    result.driver_id = driver.id;
    if (vendor.is_driver && !vendor.driver_id) await vendor.update({ driver_id: driver.id });
  }

  return result;
}

module.exports = { provisionFromOnboarding };
