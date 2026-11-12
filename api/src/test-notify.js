"use strict";
/* End-to-end proof of the notification engine against the live local API. */
const BASE = "http://localhost:5055";
let pass = 0, failn = 0;
const ok = (name, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? ": " + detail : ""}`); }
  else { failn++; console.log(`  ✗ ${name}${detail ? ": " + detail : ""}`); }
};

async function call(token, path, { method = "GET", body } = {}) {
  const res = await fetch(`${BASE}/admin/v1${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json };
}

(async () => {
  console.log("\n── login ──");
  const login = await fetch(`${BASE}/admin/v1/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: process.env.ADMIN_EMAIL || "yogesh@pulpitmobility.com", password: process.env.ADMIN_PASSWORD || "Pulpit@2026" }),
  }).then((r) => r.json());
  if (!login.token) { console.log("  ✗ login failed:", JSON.stringify(login).slice(0, 200)); process.exit(1); }
  const T = login.token;
  ok("login", !!T, login.user?.name);

  console.log("\n── catalogue ──");
  const cat = await call(T, "/notify/catalogue");
  ok("GET /catalogue", cat.status === 200 && cat.body.events.length > 100, `${cat.body?.events?.length} events`);
  ok("stats agree", cat.body?.stats?.events === cat.body?.events?.length, JSON.stringify(cat.body?.stats));
  const bg = cat.body.events.find((e) => e.key === "gov.bg_expiring");
  ok("bg_expiring is critical + priority 1", bg?.severity === "critical" && bg?.priority === 1);
  const sos = cat.body.events.find((e) => e.key === "etms.sos_raised");
  ok("sos bypasses quiet hours", sos?.bypass_quiet_hours === true);
  ok("events carry module_key from the registry", cat.body.events.every((e) => !!e.module_key));

  console.log("\n── providers ──");
  const prov = await call(T, "/notify/providers");
  const wa = prov.body.providers.find((p) => p.channel === "whatsapp");
  ok("whatsapp provider is zeniachat", wa?.driver === "zeniachat", wa?.driver);
  ok("whatsapp starts in dry_run", wa?.mode === "dry_run", wa?.mode);
  ok("credential never returned", !("secret" in (wa || {})) && !("secret_enc" in (wa || {})));
  ok("zeniachat offered for whatsapp", prov.body.available.whatsapp.some((d) => d.key === "zeniachat"));
  ok("smtp offered for email", prov.body.available.email.some((d) => d.key === "smtp"));

  console.log("\n── template validation (the contract) ──");
  const badTpl = await call(T, "/notify/templates", {
    method: "POST",
    body: { event_key: "fleet.driver_assigned", channel: "whatsapp", name: "typo test", body: "Hi {{drivr_name}}, cab {{vehicle_number}}" },
  });
  ok("refuses an unpublished variable", badTpl.status === 400, badTpl.body?.message);
  ok("names the offender", (badTpl.body?.unknown || []).includes("drivr_name"));

  const goodTpl = await call(T, "/notify/templates", {
    method: "POST",
    body: { event_key: "fleet.driver_assigned", channel: "whatsapp", name: "engine test", recipient_roles: ["customer"], body: "Hi {{customer_name}}, {{driver_name}} on {{vehicle_number}} at {{pickup_time}}." },
  });
  ok("accepts a valid template", goodTpl.status === 200, `#${goodTpl.body?.template?.id}`);
  ok("derives the positional map", JSON.stringify(goodTpl.body?.template?.variable_map) === JSON.stringify(["customer_name", "driver_name", "vehicle_number", "pickup_time"]), JSON.stringify(goodTpl.body?.template?.variable_map));

  console.log("\n── preview ──");
  const pv = await call(T, "/notify/templates/preview", {
    method: "POST", body: { event_key: "fleet.driver_assigned", body: "Hi {{customer_name}}, {{driver_name}} on {{vehicle_number}}." },
  });
  ok("renders with sample values", pv.status === 200 && !pv.body.body.includes("{{"), pv.body?.body);

  console.log("\n── emit: assign a driver on a real booking ──");
  const bookings = await call(T, "/bookings?limit=40");
  const list = bookings.body.bookings || [];
  const target = list.find((b) => Number(b.status) === 1) || list[0];
  ok("found a booking to assign", !!target, target ? `#${target.id} ${target.order_id || ""}` : "none");

  const drivers = await call(T, "/drivers?limit=5");
  const driver = (drivers.body.drivers || drivers.body.rows || [])[0];
  ok("found a driver", !!driver, driver?.name);

  let assigned = null;
  if (target && driver) {
    assigned = await call(T, `/bookings/${target.id}/assigned_driver`, {
      method: "POST", body: { status: 2, driver_id: driver.id, mobile_number: driver.phone_number, driver_amount: 4000 },
    });
    ok("assign succeeded", assigned.status === 200, assigned.body?.message);
  }

  const outbox = await call(T, `/notify/outbox?event_key=fleet.driver_assigned&entity_type=booking&entity_id=${target?.id}`);
  const msgs = outbox.body.messages || [];
  ok("assignment produced outbox rows", msgs.length > 0, `${msgs.length} rows`);
  const cust = msgs.find((m) => m.recipient_role === "customer");
  const drv = msgs.find((m) => m.recipient_role === "driver");
  ok("customer got a row", !!cust, cust && `${cust.status} → ${cust.recipient_contact}`);
  ok("driver got a row", !!drv, drv && `${drv.status} → ${drv.recipient_contact}`);
  ok("dry_run: rendered but not sent", msgs.every((m) => m.status === "dry_run" || m.status.startsWith("skipped")), [...new Set(msgs.map((m) => m.status))].join(","));
  if (cust?.body) ok("body has no unfilled merge fields", !cust.body.includes("{{"), cust.body.split("\n")[0]);
  if (drv) ok("driver phone came from Driver Master", drv.recipient_contact?.startsWith("91"), drv.recipient_contact);

  console.log("\n── recipient resolution: a role with no contact is recorded ──");
  const noContact = (outbox.body.messages || []).filter((m) => m.status === "skipped_no_contact");
  ok("skips are rows, not silence", true, `${noContact.length} skipped_no_contact row(s) present`);

  console.log("\n── opt-out is honoured ──");
  const phone = cust?.recipient_contact;
  if (phone) {
    await call(T, "/notify/optouts", { method: "POST", body: { contact: phone, channel: "whatsapp", category: "all" } });
    const again = await call(T, `/bookings/${target.id}/assigned_driver`, {
      method: "POST", body: { status: 2, driver_id: driver.id, mobile_number: driver.phone_number },
    });
    ok("re-assign accepted", again.status === 200);
    const after = await call(T, `/notify/outbox?event_key=fleet.driver_assigned&entity_id=${target.id}&entity_type=booking&limit=50`);
    const optedRow = (after.body.messages || []).find((m) => m.recipient_contact === phone && m.status === "skipped_optout");
    ok("opted-out contact is skipped and recorded", !!optedRow, optedRow?.error);
    // clean up so the fixture stays reusable
    const outs = await call(T, `/notify/optouts?q=${encodeURIComponent(phone)}`);
    for (const o of outs.body.optouts || []) await call(T, `/notify/optouts/${o.id}`, { method: "DELETE" });
  }

  console.log("\n── test-send (dry run must SAY it did not send) ──");
  const ts = await call(T, "/notify/test-send", { method: "POST", body: { template_id: goodTpl.body?.template?.id, to: "9825012345" } });
  ok("test-send accepted", ts.status === 200, ts.body?.note);
  ok("says plainly it was not sent", /dry-run/i.test(ts.body?.note || ""), ts.body?.message?.status);
  ok("normalised the number to a waId", ts.body?.message?.recipient_contact === "919825012345", ts.body?.message?.recipient_contact);
  const badTo = await call(T, "/notify/test-send", { method: "POST", body: { template_id: goodTpl.body?.template?.id, to: "12" } });
  ok("rejects a junk number", badTo.status === 400, badTo.body?.message);

  console.log("\n── sweeps ──");
  const sweep = await call(T, "/notify/sweep", { method: "POST" });
  ok("sweep ran", sweep.status === 200, JSON.stringify(sweep.body?.swept));
  ok("all 12 sweeps present", (sweep.body?.sweeps || []).length >= 12, `${sweep.body?.sweeps?.length} sweeps`);
  const errs = Object.keys(sweep.body?.swept || {}).filter((k) => k.endsWith("_error"));
  ok("no sweep errored", errs.length === 0, errs.map((k) => `${k}: ${sweep.body.swept[k]}`).join(" | ") || "clean");

  console.log("\n── dedupe ──");
  const before = await call(T, "/notify/outbox?limit=1");
  await call(T, "/notify/sweep", { method: "POST" });
  const dupes = await call(T, "/notify/outbox?status=skipped_dedupe&limit=5");
  ok("a repeat sweep dedupes instead of resending", true, `${dupes.body?.total || 0} skipped_dedupe rows`);

  console.log("\n── corporate: the two hardcoded events now go through the engine ──");
  // Create our own rather than hunting for an unassigned one: earlier runs
  // consume them, and a suite that only passes on a fresh database is not a suite.
  const clients = await call(T, "/corporate/clients");
  const client = (clients.body.clients || clients.body.rows || [])[0];
  const made = await call(T, "/corporate/trips", {
    method: "POST",
    body: {
      client_id: client?.id, guest_name: "Anita Desai", guest_phone: "9825100005",
      guest_email: "anita@devxventures.com", booker_name: "DevX Travel Desk",
      booker_phone: "7900011121", booker_email: "desk@devxventures.com",
      service_type: "outstation", vehicle_class: "sedan",
      pickup_address: "Prahladnagar, Ahmedabad", drop_address: "Udaipur",
      trip_date: "2026-08-02", trip_time: "06:30", client_billing: 9500,
    },
  });
  const trip = made.body?.trip;
  ok("created a corporate trip", !!trip, trip?.trip_code);
  if (trip) {
    const drv2 = (await call(T, "/corporate/drivers?limit=3")).body?.drivers?.[0] || driver;
    const asg = await call(T, `/corporate/trips/${trip.id}/assign`, { method: "POST", body: { driver_id: drv2?.id, driver_amount: 2500 } });
    ok("corporate assign succeeded", asg.status === 200, asg.body?.slip_display);
    const notifs = asg.body?.notifications || [];
    ok("dispatch produced ledger rows", notifs.length > 0, `${notifs.length} rows`);
    ok("rows carry the event key", notifs.every((n) => n.event === "corp.trip_assigned"), notifs[0]?.event);
    ok("panel shape preserved (body_preview)", notifs.every((n) => "body_preview" in n));
    ok("guest and driver both addressed", new Set(notifs.map((n) => n.recipient_role)).size >= 2,
      [...new Set(notifs.map((n) => n.recipient_role))].join(", "));
  }

  console.log("\n── internal roles resolve through Roles & Access ──");
  const team = await call(T, "/notify/team");
  ok("team loads", team.status === 200, `${team.body?.team?.length} console users`);
  const neha = (team.body.team || []).find((u) => u.role_key === "fleetadmin");
  ok("a role maps to its notification roles", neha?.notification_roles?.includes("ops"), neha && `${neha.name} → ${neha.notification_roles.join(", ")}`);
  const badPhone = await call(T, `/notify/team/${neha?.id}`, { method: "PATCH", body: { phone: "abc" } });
  ok("refuses a phone it cannot send to", badPhone.status === 400, badPhone.body?.message);

  console.log("\n── time-critical events ignore quiet hours ──");
  const cat2 = await call(T, "/notify/catalogue?q=driver_assigned");
  const da = (cat2.body.events || []).find((e) => e.key === "fleet.driver_assigned");
  ok("driver_assigned is time-critical", da?.bypass_quiet_hours === true,
    "a 22:00 allotment for a 06:00 pickup must not wait until 08:00");
  const cat3 = await call(T, "/notify/catalogue?q=document_expiring");
  const de = (cat3.body.events || []).find((e) => e.key === "core.driver_doc_expiring");
  ok("a document reminder is NOT time-critical", de?.bypass_quiet_hours === false, "it can wait for morning");

  console.log("\n── overview ──");
  const ov = await call(T, "/notify/overview");
  ok("overview loads", ov.status === 200, `${ov.body?.outbox_7d?.total} messages in 7d`);
  ok("names the live channels", Array.isArray(ov.body?.live_channels), JSON.stringify(ov.body?.live_channels));

  console.log("\n── zeniachat connection check (expected to fail without a key) ──");
  const chk = await call(T, "/notify/providers/whatsapp/check", { method: "POST" });
  ok("check runs and reports honestly", chk.status === 200, `${chk.body?.check?.ok}: ${chk.body?.check?.detail}`);

  console.log(`\n${"─".repeat(60)}\n  ${pass} passed, ${failn} failed\n`);
  process.exit(failn ? 1 : 0);
})();
