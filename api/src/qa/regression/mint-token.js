// usage: node mint-token.js <admin email>  -> prints a console token for that LOCAL user (test helper).
// Signs the same payload the login route signs; refuses to run with NODE_ENV=production.
const path = require("path");
const API = path.resolve(__dirname, "../../..");
process.chdir(API);
require(path.join(API, "src/env"));
if (process.env.NODE_ENV === "production") { console.error("refusing to mint tokens on production"); process.exit(1); }
const jwt = require("jsonwebtoken");
const { models, sequelize } = require(path.join(API, "src/db"));
(async () => {
  const u = await models.admin_users.findOne({ where: { email: process.argv[2] } });
  if (!u) throw new Error("no such user");
  console.log(jwt.sign({ id: u.id, email: u.email, name: u.name, role: u.role, tid: u.tenant_id }, process.env.JWT_SECRET, { expiresIn: "2h" }));
  await sequelize.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
