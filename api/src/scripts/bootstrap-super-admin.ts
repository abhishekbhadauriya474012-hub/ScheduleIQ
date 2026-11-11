// Secure bootstrap for the initial Platform Super Admin (Phase 6).
//
// There is NO public endpoint that grants platform roles. This script runs on
// the server (direct DB access required — the same trust level as the
// migration itself), which is the documented bootstrap path:
//
//   npm run bootstrap:super-admin -- admin@example.com
//
// It only promotes an EXISTING registered user; it never creates accounts or
// touches passwords. Re-running on an already-promoted user is a no-op.
import "dotenv/config";
import { pool } from "../db/pool";

const email = (process.argv[2] ?? process.env.PLATFORM_SUPER_ADMIN_EMAIL ?? "").trim().toLowerCase();
if (!email) {
  process.stderr.write("usage: npm run bootstrap:super-admin -- <email>\n");
  process.exit(1);
}

const { rows } = await pool.query(`SELECT id, email, role FROM users WHERE email=$1`, [email]);
const user = rows[0];
if (!user) {
  process.stderr.write(`no registered user with email ${email} — the user must register through the app first\n`);
  process.exit(1);
}
if (user.role === "platform_super_admin") {
  process.stdout.write(`${email} is already a platform super admin\n`);
} else {
  await pool.query(`UPDATE users SET role='platform_super_admin' WHERE id=$1`, [user.id]);
  process.stdout.write(`promoted ${email} to platform_super_admin\n`);
}
await pool.end();
