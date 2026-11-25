const { call, rec, results } = require("./h.js");
const { execSync } = require("child_process");
const q = (sql) => execSync(`"${__dirname}/q.sh" "${sql.replace(/"/g, '\\"')}"`).toString();
(async () => {
  const D = process.env.QA_DATE || "2026-12-15";
  // setup: site + night shift + 3 employees (first/last female) on customer 1
  let r = await call("POST", "etms/sites", { customer_id: 1, name: "QA-TEST Site FX " + D, code: "QAT-FX" + D, lat: 23.03, lng: 72.58 });
  const site = r.j.site.id;
  r = await call("POST", "etms/shifts", { customer_id: 1, site_id: site, code: "QAT-N" + Date.now() % 100000, name: "QA-TEST Night", login_time: "22:00", logout_time: "06:00", is_night: 1 });
  const shift = r.j.shift.id; console.log("shift crosses_midnight", r.j.crosses_midnight);
  const emp = [];
  for (const [i, g] of [[1, "F"], [2, "M"], [3, "F"]]) {
    r = await call("POST", "etms/employees", { customer_id: 1, site_id: site, emp_code: `QAT-FX-${D}-${i}`, name: `QA-TEST Emp ${i}`, phone: `90000${String(Date.now()).slice(-4)}${i}`, gender: g, pickup_lat: 23.03, pickup_lng: 72.58 });
    if (r.s !== 200) console.log("emp", r.s, r.j); emp.push(r.j.employee.id);
  }
  // E02 / E08 cross-tenant customer
  r = await call("POST", "etms/sites", { customer_id: 999924, name: "QA-TEST X site" }); rec("E02", "4xx", r, r.s === 404);
  r = await call("POST", "etms/employees", { customer_id: 999924, emp_code: "QAT-X1", name: "QA-TEST X" }); rec("E08", "4xx", r, r.s === 404);
  // E03 NaN ids
  r = await call("PATCH", "etms/sites/abc", { name: "x" }); rec("E03", "400", r, r.s === 400);
  r = await call("GET", "etms/trips/abc"); rec("E03b trips/abc", "400", r, r.s === 400);
  r = await call("GET", "rental/bookings/abc"); rec("R35 bookings/abc", "400", r, r.s === 400);
  // E06 invalid time
  r = await call("POST", "etms/shifts", { customer_id: 1, site_id: site, code: "QAT-BAD", login_time: "25:99:00" }); rec("E06", "400", r, r.s === 400);
  // E09 import
  r = await call("POST", "etms/employees/import", { customer_id: 1, site_id: site, rows: [
    { emp_code: `QAT-IMP-${D}-1`, name: "QA-TEST Imp 1", phone: "9000011101" },
    { emp_code: `QAT-IMP-${D}-1`, name: "QA-TEST Imp 1 dup", phone: "9000011102" },
    { emp_code: `QAT-IMP-${D}-2`, name: "QA-TEST Imp 2", phone: "abc" },
    { emp_code: `QAT-IMP-${D}-3`, name: "QA-TEST Imp 3" },
    { name: "no code" }, { emp_code: "x" } ] });
  rec("E09", "1 created, 5 errors (dup, bad phone, no phone, no code, no name)", r, r.s === 200 && r.j.created + r.j.updated === 1 && r.j.errors.length === 5, JSON.stringify(r.j.errors.map((e) => e.row + ":" + e.error)).slice(0, 200));
  // E10 leave
  r = await call("POST", "etms/leaves", { customer_id: 1, employee_id: emp[0], from_date: "2026-11-25", to_date: "2026-11-20" }); rec("E10a reversed dates", "400", r, r.s === 400);
  r = await call("POST", "etms/leaves", { customer_id: 1, employee_id: 99999999, from_date: "2026-11-20", to_date: "2026-11-25" }); rec("E10b unknown employee", "404", r, r.s === 404);
  // E11 double roster
  const shift2 = (await call("POST", "etms/shifts", { customer_id: 1, site_id: site, code: "QAT-D" + Date.now() % 100000, login_time: "09:00", logout_time: "18:00" })).j.shift.id;
  r = await call("POST", "etms/roster", { customer_id: 1, site_id: site, employee_id: emp[1], shift_id: shift, ride_date: D, direction: "login" });
  const ros1 = r.j.roster_line.id;
  r = await call("POST", "etms/roster", { customer_id: 1, site_id: site, employee_id: emp[1], shift_id: shift2, ride_date: D, direction: "login" }); rec("E11", "409", r, r.s === 409);
  // E05 cross-midnight logout leg date
  r = await call("POST", "etms/roster", { customer_id: 1, site_id: site, employee_id: emp[1], shift_id: shift, ride_date: D, direction: "logout" });
  rec("E05 logout leg date", "ride_date = D+1", r, r.s === 200 && String(r.j.roster_line.ride_date).slice(0, 10) !== D, "ride_date " + (r.j.roster_line && r.j.roster_line.ride_date));
  // E13 roster status
  r = await call("PATCH", `etms/roster/${ros1}`, { status: "bogus_value" }); rec("E13", "400", r, r.s === 400);
  // E14 vendor trip stores vendor_id
  r = await call("POST", "etms/trips", { customer_id: 1, site_id: site, shift_id: shift2, ride_date: D, direction: "logout", cab_source: "vendor", vendor_id: 558, employee_ids: [emp[1]] });
  const vtrip = r.j.trip && r.j.trip.id;
  rec("E14", "vendor_id stored", r, r.s === 200 && r.j.trip.vendor_id === 558);
  // night trip with female first/last
  r = await call("POST", "etms/trips", { customer_id: 1, site_id: site, shift_id: shift, ride_date: D, direction: "login", employee_ids: [emp[0], emp[1], emp[2]] });
  const trip = r.j.trip.id; const stops = r.j.trip.etms_trip_stops.map((x) => x.id);
  // E15 employee on two trips same date/direction
  r = await call("POST", "etms/trips", { customer_id: 1, site_id: site, shift_id: shift, ride_date: D, direction: "login", employee_ids: [emp[1]] }); rec("E15", "409", r, r.s === 409);
  // E19 start without driver/dispatch
  r = await call("POST", `etms/trips/${trip}/start`, {}); rec("E19a start planned no driver", "422/409", r, r.s === 422 || r.s === 409);
  // E22 board before dispatch with "null"
  r = await call("POST", `etms/stops/${stops[0]}/board`, { otp: "null" }); rec("E22", "409/422", r, r.s === 409 || r.s === 422);
  // assign driver without escort -> 422, with escort -> 200
  r = await call("PATCH", `etms/trips/${trip}/assign`, { driver_id: 141, vehicle_id: 216 }); rec("E18 escort gate", "422", r, r.s === 422);
  r = await call("PATCH", `etms/trips/${trip}/assign`, { driver_id: 141, vehicle_id: 216, escort_id: 16 });
  // E19b: start allocated (not dispatched)
  r = await call("POST", `etms/trips/${trip}/start`, {}); rec("E19b start allocated", "409", r, r.s === 409);
  r = await call("POST", `etms/trips/${trip}/dispatch`, {}); console.log("dispatch", r.s, r.j);
  // E21 OTP hidden
  r = await call("GET", `etms/trips/${trip}`);
  const anyOtp = (r.j.trip.etms_trip_stops || []).some((x) => "otp_code" in x);
  rec("E21", "otp_code hidden, otp_issued flag", r, r.s === 200 && !anyOtp && r.j.trip.etms_trip_stops.every((x) => x.otp_issued === true));
  // escort removed after dispatch -> start refused (re-run escort check)
  await q(`update etms_trips set escort_id=NULL where id=${trip}`);
  r = await call("POST", `etms/trips/${trip}/start`, {}); rec("E19c start re-checks escort", "422", r, r.s === 422 && r.j.code === "ESCORT_REQUIRED");
  await q(`update etms_trips set escort_id=16 where id=${trip}`);
  r = await call("POST", `etms/trips/${trip}/start`, {}); rec("start dispatched", "200", r, r.s === 200);
  const slip = r.j.trip && r.j.trip.slip_code; rec("slip code length", "ETRP- + 12", r, /^ETRP-[A-Z0-9]{12}$/.test(slip || ""), slip);
  // boarding with real OTP
  const otps = q(`select id, otp_code from etms_trip_stops where trip_id=${trip} order by seq`).trim().split("\n").slice(1).map((l) => l.split("\t"));
  r = await call("POST", `etms/stops/${otps[0][0]}/board`, { otp: "null" }); rec("E22b 'null' on dispatched", "422", r, r.s === 422);
  r = await call("POST", `etms/stops/${otps[0][0]}/board`, { otp: otps[0][1] }); rec("board correct otp", "200", r, r.s === 200);
  r = await call("POST", `etms/stops/${otps[0][0]}/board`, { otp: otps[0][1] }); rec("re-board", "409", r, r.s === 409);
  r = await call("POST", `etms/stops/${otps[0][0]}/drop`, {}); rec("drop boarded", "200", r, r.s === 200);
  r = await call("POST", `etms/stops/${otps[0][0]}/board`, { otp: otps[0][1] }); rec("E27 re-board after drop", "409", r, r.s === 409);
  r = await call("POST", `etms/stops/${otps[1][0]}/board`, { otp: otps[1][1] });
  // E25 no-show on stop 3 (start wait)
  r = await call("POST", `etms/stops/${otps[2][0]}/no-show`, {}); rec("E25 no-show wait", "200 waiting", r, r.s === 200 && r.j.waiting);
  // E31: start again while on_trip
  r = await call("POST", `etms/trips/${trip}/start`, {}); rec("E31a start on_trip", "409", r, r.s === 409);
  // QA-2026-11c: since the ETMS suite a trip cannot close with a passenger still pending
  r = await call("POST", `etms/trips/${trip}/end`, { distance_km: 12.5 }); rec("end refused with pending passenger", "400 UNRESOLVED_PENDING_STOPS", r, r.s === 400 && r.j.code === "UNRESOLVED_PENDING_STOPS");
  r = await call("POST", `etms/trips/${trip}/end`, { distance_km: 12.5, pending_action: "mark_noshow", reason: "QA-TEST" }); rec("end", "200", r, r.s === 200 && r.j.trip.status === "completed");
  r = await call("POST", `etms/trips/${trip}/end`, { distance_km: 99 }); rec("E31b end completed", "409", r, r.s === 409);
  r = await call("POST", `etms/trips/${trip}/start`, {}); rec("E31c start completed", "409", r, r.s === 409);
  // E26 no-show on completed trip
  r = await call("POST", `etms/stops/${otps[2][0]}/no-show`, {}); rec("E26", "409", r, r.s === 409);
  // vendor trip: run it to completed
  await call("PATCH", `etms/trips/${vtrip}/assign`, { driver_id: 142, vehicle_id: 217, cab_source: "vendor", vendor_id: 558 });
  await call("POST", `etms/trips/${vtrip}/dispatch`, {});
  await call("POST", `etms/trips/${vtrip}/start`, {});
  r = await call("POST", `etms/trips/${vtrip}/end`, { distance_km: 10, pending_action: "mark_noshow", reason: "QA-TEST" }); console.log("vtrip end", r.s);
  const period = D.slice(0, 7);
  // E36 bad period
  r = await call("POST", "etms/billing/run", { customer_id: 1, period: "2026-13" }); rec("E36", "400", r, r.s === 400);
  // E39 foreign customer
  r = await call("POST", "etms/billing/run", { customer_id: 999924, period }); rec("E39", "404", r, r.s === 404);
  // E35 preview, no invoice -> trips stay completed
  r = await call("POST", "etms/billing/run", { customer_id: 1, period, rate: { per_trip: 100, per_km: 10, gst_pct: 5 }, vendor_rate: { per_trip: 50, per_km: 5 } });
  const st1 = q(`select status from etms_trips where id in (${trip},${vtrip})`);
  rec("E35 preview", "preview true, trips not billed", r, r.s === 200 && r.j.preview === true && !/billed/.test(st1), st1.replace(/\n/g, " "));
  // E32 rounding on a 225 subtotal: isolate by computing what trip alone gives
  // full run with invoice
  r = await call("POST", "etms/billing/run", { customer_id: 1, period, create_invoice: true, rate: { per_trip: 100, per_km: 10, gst_pct: 5 }, vendor_rate: { per_trip: 50, per_km: 5 } });
  const inv = r.j.invoice; const st2 = q(`select status from etms_trips where id in (${trip},${vtrip})`);
  rec("E35/E34 commit", "invoice + trips billed", r, r.s === 200 && inv && inv.invoice_no && !/completed/.test(st2), `trip_count ${r.j.trip_count} sub ${r.j.client && r.j.client.subtotal} gst ${r.j.client && r.j.client.gst} inv ${inv && inv.invoice_no}`);
  const ourSub = 100 + 125 ; // trip 12.5km
  rec("E38 vendor bill persisted", "corporate_vendor_bills row", r, (r.j.vendor_payouts || []).some((v) => v.vendor_id === 558 && v.vendor_bill_id), JSON.stringify(r.j.vendor_payouts));
  // E34 restart billed trip and re-bill
  r = await call("POST", `etms/trips/${trip}/start`, {}); rec("E34a start billed", "409", r, r.s === 409);
  r = await call("POST", `etms/trips/${trip}/end`, { distance_km: 12.5 }); rec("E34b end billed", "409", r, r.s === 409);
  r = await call("POST", "etms/billing/run", { customer_id: 1, period, create_invoice: true, rate: { per_trip: 100, per_km: 10 } }); rec("E33/E34c re-run", "0 trips", r, r.s === 200 && r.j.trip_count === 0);
  // E40 assign billed
  r = await call("PATCH", `etms/trips/${trip}/assign`, { seats_total: 4 }); rec("E40 assign billed", "409", r, r.s === 409);
  // E41 site with active trips
  const t3 = (await call("POST", "etms/trips", { customer_id: 1, site_id: site, shift_id: shift2, ride_date: D.slice(0, 8) + "28", direction: "login", employee_ids: [emp[2]] }));
  if (t3.s !== 200) console.log("t3", t3.s, t3.j);
  r = await call("PATCH", `etms/sites/${site}`, { status: 0 }); rec("E41 deactivate site w/ open trip", "409", r, r.s === 409);
  console.log(JSON.stringify({ site, shift, shift2, emp, trip, vtrip, t3: t3.j.trip && t3.j.trip.id, invoice: inv }));
  require("fs").writeFileSync(require("os").tmpdir() + "/zf-etms-results.json", JSON.stringify(results, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });