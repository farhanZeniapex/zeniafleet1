"use strict";
/**
 * The scheduler: every event whose trigger is a DATE rather than a click.
 *
 * Two loops with very different tempos, because they answer different questions:
 *
 *   drain (60s)    "is anything queued, delayed or retrying due right now?"
 *   sweep (6h)     "has anything crossed a threshold since I last looked?"
 *
 * A sweep re-emits the same event every time it runs, which is exactly why the
 * seeded rules give sweep events a 20-hour dedupe window. The sweep is allowed
 * to be dumb and repetitive; the dedupe key is what makes that safe. Building
 * "have I already told them?" into thirteen separate queries instead would put
 * the same bug in thirteen places.
 *
 * Thresholds are DAY buckets (T-30/15/7/1), not "less than 30 days", so a
 * document expiring in 29 days does not generate a message every single day for
 * a month. Someone who ignores the 30-day warning gets the 15-day one, not 15
 * more copies of the same sentence.
 */
const { Op } = require("sequelize");
const { models } = require("../../db");
const notify = require("./index");
const { consoleUrl, websiteUrl } = require("../tenant-links");

const DAY = 86_400_000;
const DRAIN_MS = 60_000;
const SWEEP_MS = 6 * 3600_000;
// The abandoned-quote drip promises "~30 minutes", which a 6-hour sweep cannot
// honour: so that one sweep also runs on its own faster clock. The per-step
// outbox check makes the double cadence harmless.
const DRIP_MS = 10 * 60_000;

/** Whole days from today (IST) to a date. Negative = already past. */
function daysUntil(date) {
  if (!date) return null;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const istToday = new Date(Date.now() + 330 * 60_000);
  const a = Date.UTC(istToday.getUTCFullYear(), istToday.getUTCMonth(), istToday.getUTCDate());
  const b = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.round((b - a) / DAY);
}
const at = (days, thresholds) => days != null && thresholds.includes(days);
const fmtDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "");
const money = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });

const DOC_THRESHOLDS = [30, 15, 7, 1];

// QA-2026-11: EXPIRED documents. Day 0 (it lapses today) and then once a week
// while it stays expired, for up to EXPIRED_MAX_WEEKS weeks; after that the
// record is stale and compliance_breach / the assignment block carry it.
const EXPIRED_MAX_WEEKS = 26;
/** The expired bucket for a day count, or null. 0 -> "d0", -7 -> "w1", -14 -> "w2". */
function expiredBucket(days) {
  if (days == null || days > 0) return null;
  if (days === 0) return "d0";
  const ago = -days;
  if (ago % 7 !== 0) return null;
  const week = ago / 7;
  return week <= EXPIRED_MAX_WEEKS ? `w${week}` : null;
}

/**
 * Has this document already been announced in this bucket? Checked in the
 * outbox (not just the rule's dedupe window) because the 6-hour sweep runs four
 * times a day and two documents of one vehicle share the same entity.
 */
async function alreadyAnnounced(t, eventKey, entity, ref) {
  const n = await models.notif_outbox.count({
    where: {
      tenant_id: t, event_key: eventKey, entity_type: entity.type, entity_id: entity.id,
      variables: { [Op.like]: `%"dedupe_ref":"${ref}"%` },
    },
  });
  return n > 0;
}

/**
 * Which enquiry rows the abandoned-quote drip may consider: the last three
 * days, live, priced, and not a website-widget enquiry.
 *
 * "Priced" is any fare the row stores: estimate_fare or grand_total above
 * zero (set when a cab is picked), or the quoted_fares snapshot the website
 * search writes when it shows prices. A Pulpit search that showed fares is a
 * real quote and keeps its drip exactly as before; a row with no price at
 * all (a keyed widget enquiry, a call-back request) is not a quote.
 * NULL source is a real website quote from before `source` existed, so it
 * stays in.
 */
function abandonedQuoteWhere(t, now = Date.now()) {
  return {
    tenant_id: t, status: 1, is_deleted: { [Op.ne]: 1 },
    created_at: { [Op.gte]: new Date(now - 3 * DAY) },
    [Op.and]: [
      { [Op.or]: [
        { estimate_fare: { [Op.gt]: 0 } },
        { grand_total: { [Op.gt]: 0 } },
        { quoted_fares: { [Op.and]: [{ [Op.ne]: null }, { [Op.notIn]: ["", "[]", "{}"] }] } },
      ] },
      { [Op.or]: [{ source: null }, { source: { [Op.ne]: "widget" } }] },
    ],
  };
}

/* ------------------------------------------------------------------ sweeps */
/** Every sweep takes a tenant and returns how many events it emitted. */
const SWEEPS = {
  /** Driver Master: licence and PSV badge. One expiry date, every workspace. */
  async driver_documents(t) {
    const rows = await models.drivers.findAll({ where: { tenant_id: t, status: 1 } });
    let n = 0;
    for (const d of rows) {
      for (const [field, label] of [["dl_expiry", "Driving licence"], ["psv_expiry", "PSV badge"]]) {
        const days = daysUntil(d[field]);
        const number = field === "dl_expiry" ? d.licence_number : d.psv_badge;
        const entity = { type: "driver", id: d.id };
        if (at(days, DOC_THRESHOLDS)) {
          await notify.emit(t, "core.driver_doc_expiring", {
            entity,
            hints: { driver_id: d.id },
            direct: { compliance: undefined },
            // QA-2026-11: per-document dedupe, so a licence and a badge expiring
            // the same week are two messages, not one plus a "duplicate"
            dedupe_ref: `${field}:${days}`,
            vars: {
              driver_name: d.name, driver_phone: d.phone_number,
              document_type: label, document_number: number,
              expires_on: fmtDate(d[field]), days_left: days,
            },
          });
          n++;
          continue;
        }
        const bucket = expiredBucket(days);
        if (!bucket) continue;
        const ref = `${field}:${bucket}`;
        if (await alreadyAnnounced(t, "core.driver_doc_expired", entity, ref)) continue;
        await notify.emit(t, "core.driver_doc_expired", {
          entity, hints: { driver_id: d.id }, dedupe_ref: ref,
          vars: {
            driver_name: d.name, driver_phone: d.phone_number,
            document_type: label, document_number: number,
            expired_on: fmtDate(d[field]), days_expired: -days, dedupe_ref: ref,
          },
        });
        n++;
      }
    }
    return n;
  },

  /** Vehicle Master: the five documents that stop a cab from being legal. */
  async vehicle_documents(t) {
    const rows = await models.fleet_vehicles.findAll({ where: { tenant_id: t, status: 1 } });
    let n = 0;
    for (const v of rows) {
      for (const [field, label] of [
        ["insurance_expiry", "Insurance"], ["puc_expiry", "PUC"],
        ["fitness_expiry", "Fitness certificate"], ["permit_expiry", "Permit"], ["rc_expiry", "RC"],
      ]) {
        const days = daysUntil(v[field]);
        const entity = { type: "vehicle", id: v.id };
        const owner = v.ownership === "owned" ? "Own fleet" : (v.vendor || "");
        if (at(days, DOC_THRESHOLDS)) {
          await notify.emit(t, "core.vehicle_doc_expiring", {
            entity,
            hints: { vendor_id: v.vendor_id },
            dedupe_ref: `${field}:${days}`,     // QA-2026-11: per document
            vars: {
              vehicle_number: v.registration_number, document_type: label, document_number: v.registration_number,
              expires_on: fmtDate(v[field]), days_left: days,
              owner_name: owner, vendor_name: v.vendor || "",
            },
          });
          n++;
          continue;
        }
        const bucket = expiredBucket(days);
        if (!bucket) continue;
        const ref = `${field}:${bucket}`;
        if (await alreadyAnnounced(t, "core.vehicle_doc_expired", entity, ref)) continue;
        await notify.emit(t, "core.vehicle_doc_expired", {
          entity, hints: { vendor_id: v.vendor_id }, dedupe_ref: ref,
          vars: {
            vehicle_number: v.registration_number, document_type: label, document_number: v.registration_number,
            expired_on: fmtDate(v[field]), days_expired: -days,
            owner_name: owner, vendor_name: v.vendor || "", dedupe_ref: ref,
          },
        });
        n++;
      }
    }
    return n;
  },

  /** T-2h pickup reminder for assigned bookings. */
  async pickup_reminders(t) {
    const now = new Date();
    const rows = await models.trip_bookings_offline.findAll({
      where: {
        tenant_id: t, status: 2,                              // assigned, not yet running
        booked_date: { [Op.gte]: fmtDate(now), [Op.lte]: fmtDate(new Date(Date.now() + DAY)) },
      },
      limit: 500,
    });
    let n = 0;
    for (const b of rows) {
      const pickup = new Date(`${fmtDate(b.booked_date)}T${(b.booked_time || "00:00").slice(0, 5)}:00+05:30`);
      const hours = (pickup.getTime() - now.getTime()) / 3600_000;
      if (hours <= 0 || hours > 2.5) continue;                // the T-2h window, once
      const driver = b.assign_driver_id ? await models.drivers.findByPk(b.assign_driver_id) : null;
      await notify.emit(t, "fleet.pickup_reminder", {
        entity: { type: "booking", id: b.id },
        hints: { driver_id: b.assign_driver_id },
        direct: {
          customer: { name: `${b.first_name || ""} ${b.last_name || ""}`.trim(), phone: b.phone_number, email: b.email },
        },
        vars: {
          customer_name: `${b.first_name || ""} ${b.last_name || ""}`.trim(),
          booking_id: b.order_id || `#${b.id}`,
          driver_name: driver?.name || "", driver_phone: driver?.phone_number || b.assigned_mobile_number || "",
          vehicle_number: "", pickup_time: (b.booked_time || "").slice(0, 5),
          pickup_address: b.pickup_address, hours_to_pickup: Math.max(1, Math.round(hours)),
        },
      });
      n++;
    }
    return n;
  },

  /**
   * Abandoned-quote drip (RP3): a priced quote that never became a booking gets
   * a nudge at ~30 minutes and one more at ~24 hours: then silence.
   *
   * Only PRICED quotes: a fare stored on the row (estimate_fare, grand_total,
   * or the quoted_fares snapshot the website search writes). Website-widget
   * enquiries (source "widget") are never quotes and are never chased: they
   * belong to the tenant's own team.
   *
   * The email links back to the company's OWN website (websiteUrl: the website
   * tenant's is https://www.pulpitcabs.com, unchanged). A company with no
   * website has nowhere to resume a quote, so the sweep skips it entirely.
   *
   * Emails go to the enquiry's own email when it has one, otherwise to a rider
   * account matched by phone. Each step is sent AT MOST ONCE per enquiry: the
   * outbox is checked for the step's event before emitting, which also makes
   * this sweep safe to run on the fast drip loop and the 6-hour sweep alike.
   */
  async abandoned_quotes(t) {
    const site = await websiteUrl(t);
    if (!site) return 0;
    const riderModel = models.rider_users;
    const now = Date.now();
    const rows = await models.trip_bookings_offline_visitor.findAll({
      where: abandonedQuoteWhere(t, now),
      order: [["id", "DESC"]], limit: 400,
    });
    const LABEL = { 1: "Local", 2: "Rental", 3: "Outstation" };
    let n = 0;
    for (const v of rows) {
      const ageMin = (now - new Date(v.created_at).getTime()) / 60_000;
      const step = ageMin >= 24 * 60 ? "rider.abandoned_quote_24h" : ageMin >= 30 ? "rider.abandoned_quote" : null;
      if (!step) continue;
      // converted enquiries are off-limits: chasing someone who already paid
      // is how a drip gets labelled spam
      const booked = await models.trip_bookings_offline.count({ where: { tenant_id: t, visitor_id: v.id } });
      if (booked) continue;

      // who to write to: the enquiry's own email, else a rider account on the phone
      let name = `${v.first_name || ""} ${v.last_name || ""}`.trim();
      let email = String(v.email || "").trim().toLowerCase();
      const phone = String(v.phone_number || "").replace(/\D/g, "").slice(-10);
      if (!email && phone.length === 10) {
        const rider = await riderModel.findOne({ where: { tenant_id: t, phone, status: 1 } });
        if (rider) { email = rider.email; name = name || rider.name; }
      }
      if (!email) continue;

      const already = await models.notif_outbox.count({
        where: { tenant_id: t, event_key: step, entity_type: "visitor", entity_id: v.id },
      });
      if (already) continue;

      const link = v.estimate_fare_link || (v.web_trip_unique_id ? `cab/${v.web_trip_unique_id}` : "");
      await notify.emit(t, step, {
        entity: { type: "visitor", id: v.id },
        direct: { customer: { name: name || "there", email, phone: v.phone_number } },
        vars: {
          rider_name: name || "there",
          from_city: v.pickup_city || v.pickup_address || "your pickup",
          to_city: v.drop_city || v.drop_address || "your destination",
          trip_type: `${LABEL[Number(v.trip_type)] || "Trip"}${Number(v.is_round_trip) ? " Round Trip" : ""}`,
          travel_date: fmtDate(v.booked_date) || "your travel date",
          quoted_fare: money(v.estimate_fare || v.grand_total),
          resume_link: link ? `${site}/${link}` : site,
        },
      });
      n++;
    }
    return n;
  },

  /** An enquiry nobody has called back. */
  async enquiry_followups(t) {
    const cutoff = new Date(Date.now() - 30 * 60_000);
    const rows = await models.trip_bookings_offline_visitor.findAll({
      where: {
        tenant_id: t, status: 1, is_deleted: { [Op.ne]: 1 },
        created_at: { [Op.lte]: cutoff, [Op.gte]: new Date(Date.now() - 2 * DAY) },
      },
      limit: 200,
    });
    let n = 0;
    for (const v of rows) {
      // Skip anyone who went on to book: chasing a customer who already paid is
      // the fastest way to get a notification system switched off.
      const booked = await models.trip_bookings_offline.count({ where: { tenant_id: t, visitor_id: v.id } });
      if (booked) continue;
      await notify.emit(t, "fleet.enquiry_followup_due", {
        entity: { type: "visitor", id: v.id },
        vars: {
          customer_name: `${v.first_name || ""} ${v.last_name || ""}`.trim() || "Website visitor",
          customer_phone: v.phone_number, from_city: v.pickup_city, to_city: v.drop_city,
          quoted_fare: money(v.estimate_fare || v.grand_total), enquiry_id: `#${v.id}`,
          minutes_waiting: Math.round((Date.now() - new Date(v.created_at).getTime()) / 60_000),
        },
      });
      n++;
    }
    return n;
  },

  /** Corporate invoice ageing: the worked cascade from the spec. */
  async corporate_invoices(t) {
    const rows = await models.corporate_invoices.findAll({
      // F2: proformas and credit/debit notes are never "overdue": only real
      // invoices with money outstanding get the cascade
      where: {
        tenant_id: t, status: { [Op.notIn]: ["paid", "cancelled", "proforma", "draft"] },
        doc_type: { [Op.notIn]: ["proforma", "credit_note", "debit_note"] },
      }, limit: 500,
    });
    let n = 0;
    for (const inv of rows) {
      const client = await models.customers.findByPk(inv.client_id);
      const credit = client?.credit_days ?? 30;
      // the document's own due date wins; issued_at + credit days is the fallback
      const due = inv.due_date ? new Date(inv.due_date)
        : new Date(new Date(inv.issued_at || inv.created_at).getTime() + credit * DAY);
      const overdue = -daysUntil(due);
      if (!at(overdue, [7, 15, 30, 45, 60])) continue;
      await notify.emit(t, "corp.invoice_overdue", {
        entity: { type: "corporate_invoice", id: inv.id },
        hints: { customer_id: inv.client_id },
        vars: {
          client_name: client?.name || "", invoice_number: inv.invoice_no,
          invoice_total: money(inv.total), balance_due: money((inv.total || 0) - (inv.amount_paid || 0)),
          due_date: fmtDate(due), days_overdue: overdue,
        },
      });
      n++;
    }
    return n;
  },

  /** Government bills: 30-day terms, not commercial ones. */
  async government_invoices(t) {
    const rows = await models.gov_bills.findAll({
      where: { tenant_id: t, status: { [Op.notIn]: ["paid", "cancelled"] } }, limit: 500,
    });
    let n = 0;
    for (const bill of rows) {
      const due = new Date(new Date(bill.period_to || bill.created_at).getTime() + 30 * DAY);
      const overdue = -daysUntil(due);
      if (!at(overdue, [30, 45, 60, 90])) continue;
      const contract = bill.contract_id ? await models.gov_contracts.findByPk(bill.contract_id) : null;
      const dept = contract?.customer_id ? await models.customers.findByPk(contract.customer_id) : null;
      await notify.emit(t, "gov.invoice_overdue", {
        entity: { type: "gov_bill", id: bill.id },
        hints: { customer_id: contract?.customer_id },
        vars: {
          contract_no: contract?.gemc_no || "", department: dept?.name || "",
          invoice_number: bill.bill_no, invoice_total: money(bill.amount),
          balance_due: money(bill.amount), days_overdue: overdue,
        },
      });
      n++;
    }
    return n;
  },

  /**
   * Bank guarantees. The highest-consequence sweep on the platform: a lapsed BG
   * can forfeit the contract, and bank renewal takes about two weeks: which is
   * why the first warning is 45 days out, not 30.
   */
  async bank_guarantees(t) {
    const rows = await models.gov_bank_guarantees.findAll({ where: { tenant_id: t, released_on: null } });
    let n = 0;
    for (const bg of rows) {
      const days = daysUntil(bg.expiry_date);
      if (!at(days, [45, 30, 15, 7, 1])) continue;
      const contract = bg.contract_id ? await models.gov_contracts.findByPk(bg.contract_id) : null;
      const dept = contract?.customer_id ? await models.customers.findByPk(contract.customer_id) : null;
      await notify.emit(t, "gov.bg_expiring", {
        entity: { type: "gov_bank_guarantee", id: bg.id },
        vars: {
          bg_number: bg.bg_no, bank_name: bg.bank, bg_amount: money(bg.amount),
          contract_no: contract?.gemc_no || "", department: dept?.name || "",
          expires_on: fmtDate(bg.expiry_date), days_left: days,
        },
      });
      n++;
    }
    return n;
  },

  async government_contracts(t) {
    const rows = await models.gov_contracts.findAll({ where: { tenant_id: t, status: { [Op.ne]: "closed" } } });
    let n = 0;
    for (const c of rows) {
      const days = daysUntil(c.end_date);
      if (!at(days, [60, 30, 15])) continue;
      const dept = c.customer_id ? await models.customers.findByPk(c.customer_id) : null;
      await notify.emit(t, "gov.contract_expiring", {
        entity: { type: "gov_contract", id: c.id },
        hints: { customer_id: c.customer_id },
        vars: {
          contract_no: c.gemc_no, department: dept?.name || "", end_date: fmtDate(c.end_date),
          days_left: days, contract_value: money((c.monthly_rate || 0) * 12),
        },
      });
      n++;
    }
    return n;
  },

  async tender_deadlines(t) {
    const rows = await models.gov_tenders.findAll({
      where: { tenant_id: t, stage: { [Op.notIn]: ["submitted", "won", "lost", "dropped"] } },
    });
    let n = 0;
    for (const td of rows) {
      const days = daysUntil(td.due_date);
      if (!at(days, [3, 1])) continue;
      await notify.emit(t, "gov.tender_deadline_near", {
        entity: { type: "gov_tender", id: td.id },
        vars: {
          tender_no: td.bid_id, department: td.department_name, title: td.requirement,
          closes_at: fmtDate(td.due_date), days_left: days,
          emd_amount: money(td.emd_amount), owner_name: "",
        },
      });
      n++;
    }
    return n;
  },

  /** Corporate contracts live on the customer record (Phase B collapsed them). */
  async corporate_contracts(t) {
    const rows = await models.customers.findAll({
      where: { tenant_id: t, status: 1, contract_end: { [Op.ne]: null } },
    });
    let n = 0;
    for (const c of rows) {
      const days = daysUntil(c.contract_end);
      if (!at(days, [30, 15, 7])) continue;
      await notify.emit(t, "corp.contract_expiring", {
        entity: { type: "customer", id: c.id },
        hints: { customer_id: c.id },
        vars: {
          client_name: c.name, contract_ref: c.work_order_no || c.contract_ref || "",
          contract_end: fmtDate(c.contract_end), days_left: days, account_manager: "",
        },
      });
      n++;
    }
    return n;
  },

  /** A corporate trip close to reporting time with nobody driving it. */
  async trips_awaiting_driver(t) {
    const rows = await models.corporate_trips.findAll({
      where: { tenant_id: t, status: "assign_pending", trip_date: { [Op.gte]: fmtDate(new Date()) } },
      limit: 200,
    });
    let n = 0;
    for (const trip of rows) {
      const when = new Date(`${fmtDate(trip.trip_date)}T${(trip.trip_time || "00:00").slice(0, 5)}:00+05:30`);
      const hours = (when.getTime() - Date.now()) / 3600_000;
      if (hours <= 0 || hours > 6) continue;
      const client = trip.client_id ? await models.customers.findByPk(trip.client_id) : null;
      await notify.emit(t, "corp.trip_awaiting_driver", {
        entity: { type: "corporate_trip", id: trip.id },
        vars: {
          client_name: client?.name || "", trip_code: trip.trip_code, guest_name: trip.guest_name,
          trip_date: fmtDate(trip.trip_date), trip_time: (trip.trip_time || "").slice(0, 5),
          hours_to_pickup: Math.max(1, Math.round(hours)),
        },
      });
      n++;
    }
    return n;
  },

  /** Subscription renewal: Zenia telling the tenant, not the tenant's customer. */
  async subscriptions(t) {
    const sub = await models.tenant_subscriptions.findOne({ where: { tenant_id: t } });
    if (!sub || !sub.renewal_date) return 0;
    const days = daysUntil(sub.renewal_date);
    if (!at(days, [30, 15, 7, 1])) return 0;
    await notify.emit(t, "core.plan_expiring", {
      entity: { type: "subscription", id: sub.id },
      vars: {
        plan_name: sub.plan_key, expires_on: fmtDate(sub.renewal_date),
        days_left: days, renew_link: `${await consoleUrl(t)}/core/subscription`,
      },
    });
    return 1;
  },
};

/**
 * NOTIFY_SWEEPS: the sweeps this server runs, as a comma list of SWEEPS names.
 * Unset or empty = all of them. A server that holds only part of the data (the
 * old fleets server while the rider portal still lives there) runs only the
 * sweeps over its own part, so the platform server is the one sender for the
 * rest and nobody gets the same reminder from two servers. The queue drain is
 * not affected: messages a click creates still go out from either server.
 */
function allowedSweeps() {
  const raw = String(process.env.NOTIFY_SWEEPS || "").replace(/["'\s]/g, "");
  if (!raw) return null;
  return new Set(raw.split(",").filter((x) => Object.prototype.hasOwnProperty.call(SWEEPS, x)));
}

/** One full pass over every tenant. Returns a per-sweep tally. */
async function sweepAll({ tenantId = null, only = null } = {}) {
  const tenants = tenantId
    ? [await models.tenants.findByPk(tenantId)].filter(Boolean)
    : await models.tenants.findAll({ where: { status: 1 } });

  const allow = allowedSweeps();
  const totals = {};
  for (const tenant of tenants) {
    for (const [name, fn] of Object.entries(SWEEPS)) {
      if (only && !only.includes(name)) continue;
      if (allow && !allow.has(name)) continue;
      try {
        totals[name] = (totals[name] || 0) + (await fn(tenant.id));
      } catch (err) {
        // One broken sweep must not stop the other twelve: a missing column in
        // Vehicle Master should not silence the bank-guarantee warning.
        console.error(`[notify/sweep] ${name} failed for tenant ${tenant.id}:`, err.message);
        totals[`${name}_error`] = err.message;
      }
    }
  }
  return totals;
}

/* ------------------------------------------------------------------ loops */
let drainTimer = null, sweepTimer = null, dripTimer = null, running = false;

/**
 * QA-2026-11: boot checks that run once per API process, scheduler on or off:
 *   - warn loudly when NOTIFY_SECRET_KEY is unset (sealed provider keys are
 *     then derived from JWT_SECRET, so rotating JWT_SECRET makes every stored
 *     provider key unreadable). The derivation itself is unchanged, so keys
 *     sealed today keep opening.
 *   - create the notif_settings table / notif_rules.fallback_channel column;
 *   - refresh the notif_events table from catalogue.js and seed any missing
 *     default templates and rules for every tenant (idempotent: only missing
 *     rows are created; an edited row is never touched), so new events and
 *     templates reach existing tenants without waiting for migrate-notify.
 *     NOTIFY_BOOT_SEED=off skips the seeding.
 */
let booted = false;
async function bootChecks() {
  if (booted) return;
  booted = true;
  if (!process.env.NOTIFY_SECRET_KEY) {
    console.warn("[notify] WARNING: NOTIFY_SECRET_KEY is not set. Stored provider keys are sealed with a key derived from JWT_SECRET: rotating JWT_SECRET will make every saved WhatsApp/SMS/email key unreadable. Set NOTIFY_SECRET_KEY to the current JWT_SECRET value once, then rotate JWT_SECRET freely (see api/src/services/notify/secretbox.js).");
  }
  try { await require("./settings").ensureSchema(); } catch (e) { console.error("[notify] settings schema:", e.message); }
  if (process.env.NOTIFY_BOOT_SEED === "off") return;
  try {
    const r = await syncCatalogueAndDefaults();
    if (r.events_added || r.templates || r.rules) {
      console.log(`[notify] boot seed: +${r.events_added} events, ${r.events_updated} refreshed, +${r.templates} templates, +${r.rules} rules across ${r.tenants} tenant(s)`);
    }
  } catch (e) { console.error("[notify] boot seed failed:", e.message); }
}

/** notif_events from the catalogue + missing per-tenant defaults. Idempotent. */
async function syncCatalogueAndDefaults() {
  const catalogue = require("./catalogue");
  const { seedNotifyDefaults } = require("../tenant-onboard");
  let events_added = 0, events_updated = 0;
  const have = new Map((await models.notif_events.findAll()).map((r) => [r.key, r]));
  for (const e of catalogue.EVENTS) {
    const payload = {
      key: e.key, module_key: e.module_key, workspace: e.workspace, label: e.label,
      description: e.description, trigger_kind: e.trigger_kind,
      recipient_roles: JSON.stringify(e.recipient_roles),
      default_channels: JSON.stringify(e.default_channels),
      variables: JSON.stringify(e.variables),
      category: e.category, priority: e.priority, severity: e.severity,
      bypass_quiet_hours: e.bypass_quiet_hours, producer_live: e.producer_live,
    };
    const row = have.get(e.key);
    if (!row) {
      await models.notif_events.create({ ...payload, created_at: new Date(), updated_at: new Date() });
      events_added++;
      continue;
    }
    const changed = Object.keys(payload).some((k) => String(row[k] ?? "") !== String(payload[k] ?? "")
      && !(typeof payload[k] === "boolean" && !!row[k] === payload[k]));
    if (changed) { await row.update({ ...payload, updated_at: new Date() }); events_updated++; }
  }
  const tenants = await models.tenants.findAll({ attributes: ["id"] });
  let templates = 0, rules = 0;
  for (const t of tenants) {
    try {
      const r = await seedNotifyDefaults(t.id, { providers: false });
      templates += r.templates; rules += r.rules;
    } catch (e) { console.error(`[notify] seed tenant ${t.id}:`, e.message); }
  }
  return { events_added, events_updated, templates, rules, tenants: tenants.length };
}

function start() {
  bootChecks().catch(() => undefined);
  if (drainTimer) return;
  if (process.env.NOTIFY_SCHEDULER === "off") {
    console.log("[notify] scheduler disabled (NOTIFY_SCHEDULER=off)");
    return;
  }

  const drain = async () => {
    if (running) return;                       // never overlap two drains
    running = true;
    try {
      const q = await notify.runQueue({ limit: 200 });
      if (q.considered) console.log(`[notify] queue: ${q.sent} sent, ${q.failed} failed of ${q.considered}`);
      const r = await notify.pollReceipts({ limit: 50 });
      if (r.updated) console.log(`[notify] receipts: ${r.updated} updated`);
    } catch (err) {
      console.error("[notify] drain failed:", err.message);
    } finally {
      running = false;
    }
  };

  const sweep = async () => {
    try {
      const totals = await sweepAll();
      const emitted = Object.entries(totals).filter(([, v]) => typeof v === "number" && v > 0);
      if (emitted.length) console.log(`[notify] sweep: ${emitted.map(([k, v]) => `${k}=${v}`).join(" ")}`);
    } catch (err) {
      console.error("[notify] sweep failed:", err.message);
    }
  };

  const drip = async () => {
    try {
      const totals = await sweepAll({ only: ["abandoned_quotes"] });
      if (totals.abandoned_quotes) console.log(`[notify] drip: ${totals.abandoned_quotes} abandoned-quote nudge(s)`);
    } catch (err) {
      console.error("[notify] drip failed:", err.message);
    }
  };

  drainTimer = setInterval(drain, DRAIN_MS);
  sweepTimer = setInterval(sweep, SWEEP_MS);
  dripTimer = setInterval(drip, DRIP_MS);
  drainTimer.unref?.(); sweepTimer.unref?.(); dripTimer.unref?.();

  // Not at t=0: let the API finish booting and start serving before the first
  // sweep walks every driver, vehicle, invoice and contract in the database.
  setTimeout(drain, 10_000).unref?.();
  setTimeout(sweep, 45_000).unref?.();
  setTimeout(drip, 90_000).unref?.();
  console.log(`[notify] scheduler on: queue every ${DRAIN_MS / 1000}s, sweeps every ${SWEEP_MS / 3600000}h, drip every ${DRIP_MS / 60000}m`);
  const allow = allowedSweeps();
  if (allow) console.log(`[notify] NOTIFY_SWEEPS: only ${[...allow].join(", ") || "none"} on this server`);
}

function stop() {
  if (drainTimer) clearInterval(drainTimer);
  if (sweepTimer) clearInterval(sweepTimer);
  if (dripTimer) clearInterval(dripTimer);
  drainTimer = sweepTimer = dripTimer = null;
}

module.exports = { start, stop, sweepAll, SWEEPS, daysUntil, abandonedQuoteWhere, allowedSweeps, expiredBucket, bootChecks, syncCatalogueAndDefaults, EXPIRED_MAX_WEEKS };
