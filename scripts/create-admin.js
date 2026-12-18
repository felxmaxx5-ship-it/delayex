// Usage: npm run create-admin -- you@example.com "a-strong-password" "Your Name"
// Creates an admin account, or promotes an existing account to admin and resets its password.
const { db } = require('../db');
const { hashPw } = require('../server');

const [email, password, name = 'Admin'] = process.argv.slice(2);
if (!email || !password || password.length < 10) {
  console.error('Usage: npm run create-admin -- <email> <password (10+ chars)> [name]');
  process.exit(1);
}
const e = email.toLowerCase();
const ex = db.prepare('SELECT id FROM users WHERE email=?').get(e);
if (ex) {
  db.prepare(`UPDATE users SET role='admin', pass_hash=? WHERE id=?`).run(hashPw(password), ex.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(ex.id);
  console.log(`Promoted ${e} to admin and reset the password.`);
} else {
  db.prepare(`INSERT INTO users(email,name,pass_hash,role) VALUES (?,?,?,'admin')`).run(e, name, hashPw(password));
  console.log(`Created admin ${e}.`);
}
process.exit(0);
