// usage: node issue.js role phone tenantId [identityId]  -> prints a fresh app OTP (local test helper, no SMS)
const path = require("path");
const API = path.resolve(__dirname, "../../..");
process.chdir(API);
require(path.join(API, "src/env"));
const ops = require(path.join(API, "src/services/etms-ops"));
const { sequelize } = require(path.join(API, "src/db"));
(async () => {
  const [role, phone, tid, ident] = process.argv.slice(2);
  const code = await ops.issueAppOtp({ tenantId: Number(tid), role, phone, identityId: ident ? Number(ident) : null });
  console.log(code); await sequelize.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
