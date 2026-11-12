"use strict";
// State Rate Master cell (Mod 11, main-18): Pulpit's own list rates per
// state × service × vehicle class. Flattened from the design's
// StateRateMaster→Version→Cell (one active version per state for this slice).
// Fields mirror SalesEngine.blankCell(): base, inclKm, inclHr, exKm, exHr,
// night, driver, minKm, toll, gst. Rupees (design uses plain rupee numbers).
module.exports = (sequelize, DataTypes) =>
  sequelize.define("crm_state_rates", {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: { type: DataTypes.INTEGER, allowNull: false },
    state: { type: DataTypes.STRING(60), allowNull: false },
    state_code: { type: DataTypes.STRING(4), allowNull: false },
    version_label: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "v1" }, // GJ-v1
    // airport | rental_4_40 | rental_8_80 | outstation
    service: { type: DataTypes.STRING(20), allowNull: false },
    vehicle_class: { type: DataTypes.STRING(40), allowNull: false }, // Sedan | SUV | Innova Crysta
    base: { type: DataTypes.FLOAT, allowNull: true },        // package price, or per-km for outstation
    incl_km: { type: DataTypes.INTEGER, allowNull: true },
    incl_hr: { type: DataTypes.INTEGER, allowNull: true },
    extra_km: { type: DataTypes.FLOAT, allowNull: true },
    extra_hr: { type: DataTypes.FLOAT, allowNull: true },
    night: { type: DataTypes.FLOAT, allowNull: true },
    driver: { type: DataTypes.FLOAT, allowNull: true },
    min_km_per_day: { type: DataTypes.INTEGER, allowNull: true }, // outstation 250
    toll_policy: { type: DataTypes.STRING(60), allowNull: true, defaultValue: "Extra at actuals" },
    gst_note: { type: DataTypes.STRING(60), allowNull: true, defaultValue: "GST 5% extra as applicable" },
    is_sample: { type: DataTypes.TINYINT, allowNull: false, defaultValue: 1 }, // sampleCells → review
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "active" }, // draft|scheduled|active|archived
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });
