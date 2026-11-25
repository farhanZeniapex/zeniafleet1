const { call, rec, results } = require("./h.js");
const { execSync } = require("child_process");
const q = (sql) => execSync(`"${__dirname}/q.sh" "${sql.replace(/"/g, '\\"')}"`).toString();
const issue = (role, phone, tid, ident) => execSync(`node "${__dirname}/issue.js" ${role} ${phone} ${tid} ${ident || ""}`).toString().trim();
const pub = (path, body, ip) => call("POST", path, body, { auth: false, headers: { "X-Real-IP": ip || "10.5.0.1" } });
(async () => {
  let r;
  // emp + driver login (6-digit codes)
  r = await pub("/emp/v1/auth/request-otp", { phone: "9000001882" }); rec("emp request", "200 otp_length 6", r, r.s === 200 && r.j.otp_length === 6);
  let code = issue("emp", "9000001882", 1);
  r = await pub("/emp/v1/auth/verify-otp", { phone: "9000001882", otp: code }); rec("emp verify", "200 token", r, r.s === 200 && !!r.j.token);
  const empTok = r.j.token;
  code = issue("drv", "9742395522", 1);
  r = await pub("/drv/v1/auth/verify-otp", { phone: "9742395522", otp: code }); rec("drv verify", "200 token", r, r.s === 200 && !!r.j.token);
  const drvTok = r.j.token;
  code = issue("drv", "9000000014", 1);
  r = await pub("/drv/v1/auth/verify-otp", { phone: "9000000014", otp: code }, "10.5.0.2"); rec("A6-12 drv duplicate phone", "409 DUPLICATE_PHONE", r, r.s === 409 && r.j.code === "DUPLICATE_PHONE");
  // E42: emp 105 trip on a fresh date, driver 224
  const D = process.env.QA_DATE || new Date(Date.now() + (400 + Math.floor(Math.random() * 3000)) * 86400000).toISOString().slice(0, 10);
  const site = 39, shift2 = 39;
  r = await call("POST", "etms/trips", { customer_id: 1, site_id: site, shift_id: shift2, ride_date: D, direction: "logout", employee_ids: [105] });
  if (r.s !== 200) { console.log("trip", r.s, r.j); }
  const trip = r.j.trip.id, stop = r.j.trip.etms_trip_stops[0].id;
  await call("PATCH", `etms/trips/${trip}/assign`, { driver_id: 224 });
  await call("POST", `etms/trips/${trip}/dispatch`, {});
  r = await call("GET", `/drv/v1/trips/${trip}/manifest`, null, { token: drvTok });
  rec("drv manifest hides OTP", "no otp_code, otp_issued true", r, r.s === 200 && r.j.stops.every((x) => !("otp_code" in x) && x.otp_issued === true));
  r = await call("GET", `/emp/v1/trips/${trip}/otp`, null, { token: empTok }); rec("emp sees own OTP", "200", r, r.s === 200 && /^\d{4}$/.test(r.j.otp));
  const otp = r.j.otp;
  r = await call("POST", `/drv/v1/trips/${trip}/start`, {}, { token: drvTok }); rec("drv start dispatched", "200", r, r.s === 200);
  r = await call("POST", `/drv/v1/stops/${stop}/board`, { otp }, { token: drvTok }); rec("drv board", "200", r, r.s === 200);
  r = await call("POST", `/emp/v1/trips/${trip}/not-coming`, { stop_id: stop }, { token: empTok }); rec("E42 not-coming after boarding", "409", r, r.s === 409);
  r = await call("GET", `/drv/v1/trips/abc/manifest`, null, { token: drvTok }); rec("drv NaN id", "400", r, r.s === 400);
  r = await call("POST", `/drv/v1/trips/${trip}/end`, { distance_km: 8 }, { token: drvTok }); rec("drv end", "200", r, r.s === 200);
  r = await call("POST", `/drv/v1/trips/${trip}/end`, { distance_km: 99 }, { token: drvTok }); rec("drv end again", "409", r, r.s === 409);
  // cust (rental marketplace) OTP 6-digit + dev echo
  r = await pub("/cust/v1/auth/request-otp", { phone: "9000077002", tenant_id: 1 }, "10.5.0.9"); rec("cust request", "200 6-digit", r, r.s === 200 && (!r.j.dev_otp || /^\d{6}$/.test(r.j.dev_otp)), r.j.dev_otp ? "dev_otp len " + r.j.dev_otp.length : "");
  if (r.j.dev_otp) { const v = await pub("/cust/v1/auth/verify-otp", { phone: "9000077002", tenant_id: 1, otp: r.j.dev_otp }, "10.5.0.9"); rec("cust verify", "200", v, v.s === 200 && !!v.j.token); }
  const plain = q("select count(*) from etms_app_otps where code<>'#' and used=0 and expires_at>now()").trim().split("\n")[1];
  rec("no live plaintext OTP rows", "0", { s: 200, j: {} }, plain === "0", "live plaintext rows " + plain);
  require("fs").writeFileSync(require("os").tmpdir() + "/zf-apps-results.json", JSON.stringify(results, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });