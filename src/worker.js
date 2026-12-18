// delayex marketplace — Cloudflare Worker (API) + D1 (database). Static files in /public are served by Workers Assets.
import { SCHEMA, SCHEMA_VERSION, MIGRATIONS, DEFAULT_SETTINGS, CATEGORIES, SEED_PRODUCTS } from './schema.js';

const SESSION_DAYS = 14;
// PBKDF2 iterations. Kept moderate so a login fits the free plan's 10 ms CPU limit.
// On Workers Paid you can raise this with the PW_ITERATIONS variable; old hashes keep working.
const DEFAULT_ITERATIONS = 30000;

// ---------- Responses ----------
const SEC = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
};
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC, ...headers },
});
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = msg => new HttpError(400, msg);

// ---------- Validation ----------
const str = (v, max = 200, { required = false, label = 'Field' } = {}) => {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
  if (required && !s) throw bad(`${label} is required`);
  if (s.length > max) throw bad(`${label} is too long (max ${max} characters)`);
  return s;
};
const money = (v, { min = 0, max = 1000000, label = 'Amount', nullable = false } = {}) => {
  if (nullable && (v === null || v === '' || v === undefined)) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw bad(`${label} must be a number`);
  const cents = Math.round(n * 100);
  if (cents < min * 100 || cents > max * 100) throw bad(`${label} must be between $${min} and $${max}`);
  return cents;
};
const bool = v => (v === true || v === 1 || v === '1' || v === 'true') ? 1 : 0;
const int = v => { const n = Number(v); return Number.isInteger(n) ? n : 0; };

// ---------- Crypto ----------
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const unhex = h => new Uint8Array((h.match(/../g) || []).map(x => parseInt(x, 16)));
const randHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const pbkdf2 = async (pw, salt, iterations) => {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
};
const hashPw = async (pw, env) => {
  const it = Math.min(100000, Math.max(10000, int(env.PW_ITERATIONS) || DEFAULT_ITERATIONS));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${it}$${hex(salt)}$${hex(await pbkdf2(pw, salt, it))}`;
};
const checkPw = async (pw, stored) => {
  const [kind, it, saltHex, hHex] = String(stored).split('$');
  if (kind !== 'pbkdf2' || !hHex) return false;
  const h = await pbkdf2(pw, unhex(saltHex), Number(it));
  const want = unhex(hHex);
  if (h.length !== want.length) return false;
  let diff = 0; for (let i = 0; i < h.length; i++) diff |= h[i] ^ want[i];
  return diff === 0;
};
const orderCode = () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = crypto.getRandomValues(new Uint8Array(8));
  return 'NX-' + [...b].map(x => A[x % A.length]).join('');
};

// ---------- Schema setup (runs once per Worker instance, idempotent) ----------
let ready = null;
async function setup(env) {
  const db = env.DB;
  let version = 0;
  try { version = Number((await db.prepare(`SELECT value FROM settings WHERE key='schema_version'`).first())?.value || 0); } catch { }
  if (version < SCHEMA_VERSION) {
    await db.batch(SCHEMA.map(s => db.prepare(s)));
    const st = Object.entries(DEFAULT_SETTINGS).map(([k, v]) => db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)').bind(k, v));
    const hasCats = await db.prepare('SELECT 1 FROM categories LIMIT 1').first();
    if (!hasCats) {
      CATEGORIES.forEach(([s, n, b], i) => st.push(db.prepare('INSERT INTO categories(slug,name,blurb,sort) VALUES (?,?,?,?)').bind(s, n, b, i)));
      SEED_PRODUCTS.forEach(([slug, sec, name, desc, dur, acc, price, feat, pop, sort]) => st.push(db.prepare(
        `INSERT INTO products(category_id,section,name,description,duration,access_type,price_cents,status,featured,popular,sort)
         SELECT id,?,?,?,?,?,?,'published',?,?,? FROM categories WHERE slug=?`).bind(sec, name, desc, dur, acc, price, feat, pop, sort, slug)));
    }
    await db.batch(st);
    for (let v = Math.max(2, version + 1); v <= SCHEMA_VERSION; v++) for (const sql of MIGRATIONS[v] || []) {
      try { await db.prepare(sql).run(); } catch (e) { if (!/duplicate column/i.test(String(e.message))) throw e; }
    }
    await db.prepare(`INSERT INTO settings(key,value) VALUES ('schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).bind(String(SCHEMA_VERSION)).run();
  }
  // Admin from secrets: the account whose email matches ADMIN_EMAIL is always made admin.
  // If no account has that email yet, one is created with ADMIN_PASSWORD (10+ characters).
  if (env.ADMIN_EMAIL) {
    const email = String(env.ADMIN_EMAIL).toLowerCase().trim();
    const ex = await db.prepare('SELECT id,role FROM users WHERE email=?').bind(email).first();
    if (ex && ex.role !== 'admin') await db.prepare(`UPDATE users SET role='admin' WHERE id=?`).bind(ex.id).run();
    else if (!ex && env.ADMIN_PASSWORD && String(env.ADMIN_PASSWORD).length >= 10)
      await db.prepare(`INSERT INTO users(email,name,pass_hash,role) VALUES (?,?,?,'admin')`).bind(email, 'Admin', await hashPw(env.ADMIN_PASSWORD, env)).run();
  }
}

// ---------- DB helpers ----------
const one = (db, sql, ...a) => db.prepare(sql).bind(...a).first();
const all = async (db, sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
const run = (db, sql, ...a) => db.prepare(sql).bind(...a).run();
const balanceOf = async (db, uid) => (await one(db, 'SELECT COALESCE(SUM(amount_cents),0) b FROM wallet_tx WHERE user_id=?', uid)).b;
const settingsAll = async db => Object.fromEntries((await all(db, 'SELECT key,value FROM settings')).map(r => [r.key, r.value]));
const audit = (db, uid, action, detail = '') => db.prepare('INSERT INTO audit(user_id,action,detail) VALUES (?,?,?)').bind(uid ?? null, action, String(detail).slice(0, 500));

// Rate limit stored in D1 so it works across Worker instances
async function limit(db, key, max, windowMs) {
  const now = Date.now();
  const r = await one(db, `INSERT INTO limits(key,n,t) VALUES (?,1,?)
    ON CONFLICT(key) DO UPDATE SET n=CASE WHEN ?-t>? THEN 1 ELSE n+1 END, t=CASE WHEN ?-t>? THEN ? ELSE t END RETURNING n`,
    key, now, now, windowMs, now, windowMs, now);
  if (r.n > max) throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
}

// ---------- Sessions ----------
const COOKIE = 'nyxa_sid';
const getCookie = (req, name) => (req.headers.get('Cookie') || '').split(';').map(c => c.trim().split('=')).find(([k]) => k === name)?.slice(1).join('=');
const cookie = (val, maxAge) => `${COOKIE}=${val}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
async function newSession(db, uid) {
  const token = randHex(32);
  await run(db, 'INSERT INTO sessions(token,user_id,expires_at) VALUES (?,?,?)', await sha256(token), uid, Date.now() + SESSION_DAYS * 864e5);
  return cookie(token, SESSION_DAYS * 86400);
}

// ---------- Permissions ----------
const PERMS = { admin: ['*'], staff: ['orders', 'tickets', 'view'], customer: [] };
const can = (user, perm) => !!user && (PERMS[user.role] || []).some(p => p === '*' || p === perm);

// ---------- Products ----------
const PUBLIC_PRODUCT = `SELECT p.id,p.section,p.name,p.plan,p.description,p.duration,p.credits,p.access_type,p.price_cents,p.warranty,
  p.featured,p.popular,p.offer_label,p.auth_program,c.slug category,c.name category_name,c.logo
  FROM products p JOIN categories c ON c.id=p.category_id
  WHERE p.status='published' AND c.active=1 AND (p.section='own' OR p.auth_verified=1)`;
const snapshot = p => JSON.stringify({ name: p.name, plan: p.plan, category: p.category_name, section: p.section, duration: p.duration, credits: p.credits, access_type: p.access_type, warranty: p.warranty, price_cents: p.price_cents, logo: p.logo });
const parseSnap = o => ({ ...o, snapshot: JSON.parse(o.snapshot) });

// =====================================================================
// ROUTES  [method, path regex, permission or null/'user', handler]
// =====================================================================
const R = [];
const route = (m, re, perm, fn) => R.push([m, re, perm, fn]);

// ---------- Public ----------
route('GET', /^\/api\/site$/, null, async ({ db }) => {
  const s = await settingsAll(db);
  const categories = await all(db, `SELECT c.slug,c.name,c.blurb,c.logo,
    (SELECT COUNT(*) FROM products p WHERE p.category_id=c.id AND p.status='published' AND (p.section='own' OR p.auth_verified=1)) n
    FROM categories c WHERE c.active=1 ORDER BY c.sort,c.name`);
  const pick = ['site_name', 'telegram', 'binance_id', 'payment_instructions', 'payment_methods', 'refund_policy', 'about', 'terms', 'privacy'];
  return json({ settings: Object.fromEntries(pick.map(k => [k, s[k] ?? ''])), categories });
});
// Setup check: says only whether the admin secret is present and whether any admin exists. No emails or details.
route('GET', /^\/api\/setup-status$/, null, async ({ db, env }) => json({
  admin_email_secret_set: !!(env.ADMIN_EMAIL && String(env.ADMIN_EMAIL).includes('@')),
  admin_password_secret_set: !!env.ADMIN_PASSWORD,
  admin_account_exists: !!(await one(db, `SELECT 1 FROM users WHERE role='admin'`)),
}));
route('GET', /^\/api\/products$/, null, async ({ db }) => json(await all(db, PUBLIC_PRODUCT + ' ORDER BY c.sort, p.sort, p.id')));
route('GET', /^\/api\/products\/(\d+)$/, null, async ({ db, p }) => {
  const r = await one(db, PUBLIC_PRODUCT + ' AND p.id=?', Number(p[1]));
  if (!r) throw new HttpError(404, 'Product not found');
  return json(r);
});

// ---------- Auth ----------
route('POST', /^\/api\/auth\/register$/, null, async ({ db, body, ip, env }) => {
  await limit(db, 'reg:' + ip, 10, 36e5);
  const email = str(body.email, 160, { required: true, label: 'Email' }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Enter a valid email');
  const name = str(body.name, 80, { required: true, label: 'Name' });
  const pw = String(body.password || '');
  if (pw.length < 8 || pw.length > 200) throw bad('Password must be at least 8 characters');
  if (await one(db, 'SELECT 1 FROM users WHERE email=?', email)) throw bad('An account with this email already exists');
  const r = await one(db, 'INSERT INTO users(email,name,pass_hash) VALUES (?,?,?) RETURNING id', email, name, await hashPw(pw, env));
  return json({ ok: true }, 200, { 'Set-Cookie': await newSession(db, r.id) });
});
route('POST', /^\/api\/auth\/login$/, null, async ({ db, body, ip }) => {
  const email = str(body.email, 160).toLowerCase();
  await limit(db, 'login:' + ip, 20, 9e5); await limit(db, 'login:' + email, 8, 9e5);
  const u = await one(db, 'SELECT id,pass_hash FROM users WHERE email=?', email);
  if (!u || !(await checkPw(String(body.password || ''), u.pass_hash))) throw new HttpError(401, 'Wrong email or password');
  return json({ ok: true }, 200, { 'Set-Cookie': await newSession(db, u.id) });
});
route('POST', /^\/api\/auth\/logout$/, null, async ({ db, sessionHash }) => {
  if (sessionHash) await run(db, 'DELETE FROM sessions WHERE token=?', sessionHash);
  return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });
});

// One-time admin claim: a signed-in user with the private claim code becomes admin, only while no admin exists.
route('POST', /^\/api\/admin-claim$/, 'user', async ({ db, body, user, env, ip }) => {
  await limit(db, 'claim:' + ip, 10, 36e5);
  if (!env.ADMIN_CLAIM_HASH) throw new HttpError(404, 'Not available');
  if (await one(db, `SELECT 1 FROM users WHERE role='admin'`)) throw bad('This site already has an admin. The claim link no longer works.');
  const code = str(body.code, 100);
  if (!code || (await sha256(code)) !== env.ADMIN_CLAIM_HASH) throw new HttpError(403, 'This claim code is not valid');
  await db.batch([db.prepare(`UPDATE users SET role='admin' WHERE id=?`).bind(user.id), audit(db, user.id, 'admin.claim', user.email)]);
  return json({ ok: true });
});

// ---------- Customer ----------
route('GET', /^\/api\/me$/, null, async ({ db, user }) => {
  if (!user) return json({ user: null });
  const { id, email, name, telegram, role, created_at } = user;
  return json({ user: { id, email, name, telegram, role, created_at, balance_cents: await balanceOf(db, id), perms: PERMS[role] } });
});
route('PATCH', /^\/api\/me$/, 'user', async ({ db, body, user }) => {
  const name = str(body.name, 80, { required: true, label: 'Name' });
  const telegram = str(body.telegram, 40).replace(/^@/, '');
  if (telegram && !/^[A-Za-z0-9_]{4,32}$/.test(telegram)) throw bad('Telegram username looks wrong');
  await run(db, 'UPDATE users SET name=?,telegram=? WHERE id=?', name, telegram, user.id);
  return json({ ok: true });
});
route('POST', /^\/api\/me\/password$/, 'user', async ({ db, body, user, sessionHash, env }) => {
  const u = await one(db, 'SELECT pass_hash FROM users WHERE id=?', user.id);
  if (!(await checkPw(String(body.current || ''), u.pass_hash))) throw bad('Current password is wrong');
  const pw = String(body.next || '');
  if (pw.length < 8 || pw.length > 200) throw bad('New password must be at least 8 characters');
  await db.batch([
    db.prepare('UPDATE users SET pass_hash=? WHERE id=?').bind(await hashPw(pw, env), user.id),
    db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').bind(user.id, sessionHash),
  ]);
  return json({ ok: true });
});
route('GET', /^\/api\/me\/summary$/, 'user', async ({ db, user }) => {
  const uid = user.id;
  const [bal, orders, wallet, deposits, refunds, tickets] = await db.batch([
    db.prepare('SELECT COALESCE(SUM(amount_cents),0) b FROM wallet_tx WHERE user_id=?').bind(uid),
    db.prepare('SELECT id,code,snapshot,amount_cents,method,status,delivery_note,created_at,updated_at FROM orders WHERE user_id=? ORDER BY id DESC').bind(uid),
    db.prepare('SELECT amount_cents,kind,ref,created_at FROM wallet_tx WHERE user_id=? ORDER BY id DESC LIMIT 200').bind(uid),
    db.prepare('SELECT id,amount_cents,method,txid,note,status,admin_note,created_at,reviewed_at FROM deposits WHERE user_id=? ORDER BY id DESC').bind(uid),
    db.prepare('SELECT r.id,r.reason,r.status,r.admin_note,r.credited_cents,r.created_at,r.reviewed_at,o.code order_code,o.snapshot FROM refunds r JOIN orders o ON o.id=r.order_id WHERE r.user_id=? ORDER BY r.id DESC').bind(uid),
    db.prepare('SELECT id,subject,message,status,admin_reply,created_at,updated_at FROM tickets WHERE user_id=? ORDER BY id DESC').bind(uid),
  ]);
  return json({
    balance_cents: bal.results[0].b,
    orders: orders.results.map(parseSnap),
    wallet: wallet.results, deposits: deposits.results,
    refunds: refunds.results.map(r => ({ ...r, product: JSON.parse(r.snapshot).name, snapshot: undefined })),
    tickets: tickets.results,
  });
});

// Checkout
route('POST', /^\/api\/orders$/, 'user', async ({ db, body, user }) => {
  await limit(db, 'order:' + user.id, 30, 36e5);
  const p = await one(db, PUBLIC_PRODUCT + ' AND p.id=?', Number(body.product_id));
  if (!p) throw new HttpError(404, 'This product is not available');
  const method = body.method === 'wallet' ? 'wallet' : 'telegram';
  const code = orderCode();
  if (method === 'wallet') {
    if (p.price_cents == null) throw bad('This product is priced on request. Please use Telegram.');
    // Atomic: the order is created only if the balance covers it, and the debit only if the order exists.
    await db.batch([
      db.prepare(`INSERT INTO orders(code,user_id,product_id,snapshot,amount_cents,method,status)
        SELECT ?,?,?,?,?,'wallet','paid' WHERE (SELECT COALESCE(SUM(amount_cents),0) FROM wallet_tx WHERE user_id=?) >= ?`)
        .bind(code, user.id, p.id, snapshot(p), p.price_cents, user.id, p.price_cents),
      db.prepare(`INSERT INTO wallet_tx(user_id,amount_cents,kind,ref) SELECT ?,?,'purchase',? WHERE EXISTS (SELECT 1 FROM orders WHERE code=?)`)
        .bind(user.id, -p.price_cents, code, code),
      audit(db, user.id, 'order.create', `${code} ${p.name} via wallet`),
    ]);
    if (!(await one(db, 'SELECT 1 FROM orders WHERE code=?', code))) throw new HttpError(402, 'Insufficient wallet balance');
  } else {
    await db.batch([
      db.prepare(`INSERT INTO orders(code,user_id,product_id,snapshot,amount_cents,method,status) VALUES (?,?,?,?,?,'telegram','pending_payment')`)
        .bind(code, user.id, p.id, snapshot(p), p.price_cents),
      audit(db, user.id, 'order.create', `${code} ${p.name} via telegram`),
    ]);
  }
  return json({ ok: true, code, status: method === 'wallet' ? 'paid' : 'pending_payment', balance_cents: await balanceOf(db, user.id) });
});

// Deposits — balance changes only when an admin approves
route('POST', /^\/api\/deposits$/, 'user', async ({ db, body, user }) => {
  await limit(db, 'dep:' + user.id, 10, 36e5);
  const amount = money(body.amount, { min: 1, max: 10000 });
  const method = str(body.method, 60, { required: true, label: 'Payment method' });
  const txid = str(body.txid, 120, { required: true, label: 'Transaction ID' });
  const note = str(body.note, 500);
  if (await one(db, `SELECT 1 FROM deposits WHERE txid=? AND status<>'rejected'`, txid)) throw bad('This transaction ID has already been submitted');
  if ((await one(db, `SELECT COUNT(*) n FROM deposits WHERE user_id=? AND status='pending'`, user.id)).n >= 5) throw bad('You already have 5 pending deposits. Please wait for them to be reviewed.');
  await db.batch([
    db.prepare('INSERT INTO deposits(user_id,amount_cents,method,txid,note) VALUES (?,?,?,?,?)').bind(user.id, amount, method, txid, note),
    audit(db, user.id, 'deposit.request', `${amount} ${txid}`),
  ]);
  return json({ ok: true });
});

// Refunds
route('POST', /^\/api\/refunds$/, 'user', async ({ db, body, user }) => {
  await limit(db, 'ref:' + user.id, 10, 36e5);
  const code = str(body.order_code, 20, { required: true, label: 'Order ID' }).toUpperCase();
  const reason = str(body.reason, 1000, { required: true, label: 'Reason' });
  if (reason.length < 10) throw bad('Please describe the reason in a little more detail');
  const o = await one(db, 'SELECT id,status FROM orders WHERE code=? AND user_id=?', code, user.id);
  if (!o) throw bad('No order with this ID on your account');
  if (!['paid', 'processing', 'delivered'].includes(o.status)) throw bad('Refunds can be requested only for paid orders');
  if (await one(db, `SELECT 1 FROM refunds WHERE order_id=? AND status='pending'`, o.id)) throw bad('There is already an open refund request for this order');
  await db.batch([db.prepare('INSERT INTO refunds(user_id,order_id,reason) VALUES (?,?,?)').bind(user.id, o.id, reason), audit(db, user.id, 'refund.request', code)]);
  return json({ ok: true });
});

// Support tickets
route('POST', /^\/api\/tickets$/, 'user', async ({ db, body, user }) => {
  await limit(db, 'tix:' + user.id, 15, 36e5);
  await run(db, 'INSERT INTO tickets(user_id,subject,message) VALUES (?,?,?)', user.id,
    str(body.subject, 120, { required: true, label: 'Subject' }), str(body.message, 3000, { required: true, label: 'Message' }));
  return json({ ok: true });
});

// ---------- Logo files ----------
route('GET', /^\/uploads\/(\d+)(?:\.\w+)?$/, null, async ({ db, p }) => {
  const f = await one(db, 'SELECT mime,data FROM files WHERE id=?', Number(p[1]));
  if (!f) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(f.data), { headers: { 'Content-Type': f.mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Security-Policy': "default-src 'none'; sandbox", ...SEC } });
});

// =====================================================================
// ADMIN
// =====================================================================
route('GET', /^\/api\/admin\/stats$/, 'view', async ({ db, user }) => {
  const r = await one(db, `SELECT
    (SELECT COUNT(*) FROM deposits WHERE status='pending') pending_deposits,
    (SELECT COUNT(*) FROM refunds WHERE status='pending') pending_refunds,
    (SELECT COUNT(*) FROM orders WHERE status IN ('pending_payment','paid','processing')) open_orders,
    (SELECT COUNT(*) FROM tickets WHERE status='open') open_tickets,
    (SELECT COUNT(*) FROM users WHERE role='customer') customers,
    (SELECT COUNT(*) FROM products WHERE status='published' AND (section='own' OR auth_verified=1)) published,
    (SELECT COUNT(*) FROM products WHERE section<>'own' AND auth_verified=0 AND status<>'archived') awaiting_auth,
    (SELECT COALESCE(SUM(amount_cents),0) FROM orders WHERE status IN ('paid','processing','delivered')) revenue_cents`);
  return json({ ...r, can: PERMS[user.role] });
});

// ---- Products ----
route('GET', /^\/api\/admin\/products$/, 'view', async ({ db }) => json(await all(db, `SELECT p.*,c.name category_name,c.slug category FROM products p JOIN categories c ON c.id=p.category_id ORDER BY c.sort,p.sort,p.id`)));
async function readProduct(db, b, verified = 0) {
  if (!['own', 'authorized_sub', 'credits'].includes(b.section)) throw bad('Choose a section');
  const cat = await one(db, 'SELECT id FROM categories WHERE id=?', Number(b.category_id));
  if (!cat) throw bad('Choose a category');
  const status = ['draft', 'published', 'archived'].includes(b.status) ? b.status : 'draft';
  const p = {
    category_id: cat.id, section: b.section, status,
    name: str(b.name, 120, { required: true, label: 'Name' }),
    plan: str(b.plan, 80),
    description: str(b.description, 1500), duration: str(b.duration, 60), credits: str(b.credits, 60),
    access_type: str(b.access_type, 300),
    price_cents: money(b.price, { min: 0, max: 100000, label: 'Price', nullable: true }),
    warranty: str(b.warranty, 300), featured: bool(b.featured), popular: bool(b.popular),
    offer_label: str(b.offer_label, 60), sort: int(b.sort),
  };
  if (status === 'published') {
    if (!p.access_type) throw bad('Add an access type (what exactly the buyer receives) before publishing');
    if (p.section !== 'own' && !verified) throw bad('This product needs a verified resale authorization before it can be published. Save it as a draft, then verify the authorization.');
  }
  return p;
}
route('POST', /^\/api\/admin\/products$/, '*', async ({ db, body, user }) => {
  const p = await readProduct(db, body);
  const cols = Object.keys(p);
  const r = await one(db, `INSERT INTO products(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) RETURNING id`, ...cols.map(k => p[k]));
  await audit(db, user.id, 'product.create', `${r.id} ${p.name}`).run();
  return json({ ok: true, id: r.id });
});
route('PUT', /^\/api\/admin\/products\/(\d+)$/, '*', async ({ db, body, user, p: m }) => {
  const ex = await one(db, 'SELECT * FROM products WHERE id=?', Number(m[1]));
  if (!ex) throw new HttpError(404, 'Not found');
  // Moving a third-party product to another section or category clears its verification
  let verified = ex.auth_verified;
  if (ex.section !== body.section || ex.category_id !== Number(body.category_id)) verified = body.section === 'own' ? ex.auth_verified : 0;
  const p = await readProduct(db, body, verified);
  const cols = Object.keys(p);
  await db.batch([
    db.prepare(`UPDATE products SET ${cols.map(c => c + '=?').join(',')},auth_verified=?,updated_at=datetime('now') WHERE id=?`).bind(...cols.map(k => p[k]), verified, ex.id),
    audit(db, user.id, 'product.update', `${ex.id} ${p.name} ${p.status} price=${p.price_cents}`),
  ]);
  return json({ ok: true });
});
route('POST', /^\/api\/admin\/products\/(\d+)\/authorization$/, '*', async ({ db, body, user, p: m }) => {
  const ex = await one(db, 'SELECT id FROM products WHERE id=?', Number(m[1]));
  if (!ex) throw new HttpError(404, 'Not found');
  const program = str(body.program, 160), reference = str(body.reference, 160), notes = str(body.notes, 1000);
  const v = bool(body.verified);
  if (v && (!program || !reference)) throw bad('Enter the authorization program and a reference (agreement or partner ID) before marking it verified');
  await db.batch([
    db.prepare(`UPDATE products SET auth_program=?,auth_reference=?,auth_notes=?,auth_verified=?,
      auth_verified_at=CASE WHEN ?1 THEN datetime('now') ELSE NULL END, auth_verified_by=CASE WHEN ?1 THEN ? ELSE NULL END,
      status=CASE WHEN ?=0 AND section<>'own' AND status='published' THEN 'draft' ELSE status END, updated_at=datetime('now') WHERE id=?`
      .replace(/\?1/g, String(v))).bind(program, reference, notes, v, user.id, v, ex.id),
    audit(db, user.id, v ? 'auth.verify' : 'auth.unverify', `${ex.id} ${program} ${reference}`),
  ]);
  return json({ ok: true });
});

// ---- Categories ----
route('GET', /^\/api\/admin\/categories$/, 'view', async ({ db }) => json(await all(db, 'SELECT * FROM categories ORDER BY sort,name')));
route('POST', /^\/api\/admin\/categories$/, '*', async ({ db, body }) => {
  const name = str(body.name, 60, { required: true, label: 'Name' });
  const slug = str(body.slug || name, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug) throw bad('Slug is required');
  if (await one(db, 'SELECT 1 FROM categories WHERE slug=?', slug)) throw bad('A category with this slug exists');
  await run(db, 'INSERT INTO categories(slug,name,blurb,sort) VALUES (?,?,?,?)', slug, name, str(body.blurb, 300), int(body.sort));
  return json({ ok: true });
});
route('PUT', /^\/api\/admin\/categories\/(\d+)$/, '*', async ({ db, body, p }) => {
  await run(db, 'UPDATE categories SET name=?,blurb=?,sort=?,active=? WHERE id=?',
    str(body.name, 60, { required: true, label: 'Name' }), str(body.blurb, 300), int(body.sort), bool(body.active), Number(p[1]));
  return json({ ok: true });
});
// Logo: PNG/JPEG/WebP/SVG up to 512 KB, stored in D1.
// SVG is checked for scripts, event handlers and external references, and every upload is served
// with a sandbox CSP, so an SVG can't run code even if it is opened directly.
const SVG_BLOCK = /<script|<foreignObject|<iframe|<embed|<object|\bon[a-z]+\s*=|javascript:|data:text\/html|<!ENTITY|xlink:href\s*=\s*["'](?!#)|\bhref\s*=\s*["'](?!#)/i;
route('POST', /^\/api\/admin\/categories\/(\d+)\/logo$/, '*', async ({ db, body, user, p }) => {
  const c = await one(db, 'SELECT id,slug FROM categories WHERE id=?', Number(p[1]));
  if (!c) throw new HttpError(404, 'Not found');
  if (body.remove) { await run(db, `UPDATE categories SET logo='' WHERE id=?`, c.id); return json({ ok: true }); }
  const m = /^data:image\/(png|jpeg|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/.exec(String(body.dataUrl || ''));
  if (!m) throw bad('Upload an SVG, PNG, JPEG or WebP image');
  const bin = atob(m[2]); const buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  if (buf.length > 512 * 1024) throw bad('Logo must be 512 KB or smaller');
  if (m[1] === 'svg+xml') {
    const text = new TextDecoder().decode(buf);
    if (!/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(text)) throw bad('That file is not a valid SVG');
    if (SVG_BLOCK.test(text)) throw bad('This SVG contains scripts, links or embedded content. Export a plain SVG and try again.');
  } else {
    const sig = { png: '89504e47', jpeg: 'ffd8ff', webp: '52494646' }[m[1]];
    if (!hex(buf.slice(0, 4)).startsWith(sig)) throw bad('That file is not a valid image');
  }
  const f = await one(db, 'INSERT INTO files(mime,data) VALUES (?,?) RETURNING id', 'image/' + m[1], buf);
  await db.batch([db.prepare('UPDATE categories SET logo=? WHERE id=?').bind(`/uploads/${f.id}`, c.id), audit(db, user.id, 'category.logo', c.slug)]);
  return json({ ok: true });
});

// ---- Orders ----
route('GET', /^\/api\/admin\/orders$/, 'view', async ({ db }) => json((await all(db, `SELECT o.*,u.email,u.name customer,u.telegram FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC LIMIT 500`)).map(parseSnap)));
route('PATCH', /^\/api\/admin\/orders\/(\d+)$/, 'orders', async ({ db, body, user, p }) => {
  const o = await one(db, 'SELECT * FROM orders WHERE id=?', Number(p[1]));
  if (!o) throw new HttpError(404, 'Not found');
  const status = body.status;
  if (!['pending_payment', 'paid', 'processing', 'delivered', 'cancelled'].includes(status)) throw bad('Unknown status (refunds are handled in Refunds)');
  if (o.status === 'refunded') throw bad('This order was refunded and is closed');
  if (status === 'cancelled' && o.method === 'wallet' && o.status !== 'cancelled') throw bad('Wallet orders cannot be cancelled here. Approve a refund instead so the balance is returned.');
  await db.batch([
    db.prepare(`UPDATE orders SET status=?,delivery_note=?,updated_at=datetime('now') WHERE id=?`).bind(status, str(body.delivery_note, 2000), o.id),
    audit(db, user.id, 'order.status', `${o.code} ${o.status}->${status}`),
  ]);
  return json({ ok: true });
});

// ---- Deposits ----
route('GET', /^\/api\/admin\/deposits$/, 'view', async ({ db }) => json(await all(db, `SELECT d.*,u.email,u.name customer FROM deposits d JOIN users u ON u.id=d.user_id ORDER BY d.status='pending' DESC, d.id DESC LIMIT 500`)));
route('POST', /^\/api\/admin\/deposits\/(\d+)\/(approve|reject)$/, '*', async ({ db, body, user, p }) => {
  const note = str(body.admin_note, 500);
  const d = await one(db, 'SELECT * FROM deposits WHERE id=?', Number(p[1]));
  if (!d) throw new HttpError(404, 'Not found');
  if (d.status !== 'pending') throw bad('This deposit was already reviewed');
  if (p[2] === 'reject') {
    if (!note) throw bad('Add a reason so the customer knows why it was rejected');
    await db.batch([
      db.prepare(`UPDATE deposits SET status='rejected',admin_note=?,reviewed_by=?,reviewed_at=datetime('now') WHERE id=? AND status='pending'`).bind(note, user.id, d.id),
      audit(db, user.id, 'deposit.rejected', `${d.id} ${d.txid}`),
    ]);
  } else {
    // Atomic; the unique (kind, ref) index makes a double credit impossible.
    await db.batch([
      db.prepare(`UPDATE deposits SET status='approved',admin_note=?,reviewed_by=?,reviewed_at=datetime('now') WHERE id=? AND status='pending'`).bind(note, user.id, d.id),
      db.prepare(`INSERT INTO wallet_tx(user_id,amount_cents,kind,ref,created_by) SELECT user_id,amount_cents,'deposit','DEP-'||id,? FROM deposits WHERE id=? AND status='approved'`).bind(user.id, d.id),
      audit(db, user.id, 'deposit.approved', `${d.id} ${d.amount_cents} ${d.txid}`),
    ]);
  }
  return json({ ok: true });
});

// ---- Refunds ----
route('GET', /^\/api\/admin\/refunds$/, 'view', async ({ db }) => json((await all(db, `SELECT r.*,o.code order_code,o.amount_cents,o.method,o.status order_status,o.snapshot,u.email,u.name customer FROM refunds r JOIN orders o ON o.id=r.order_id JOIN users u ON u.id=r.user_id ORDER BY r.status='pending' DESC, r.id DESC LIMIT 500`)).map(r => ({ ...r, product: JSON.parse(r.snapshot).name, snapshot: undefined }))));
route('POST', /^\/api\/admin\/refunds\/(\d+)\/(approve|reject)$/, '*', async ({ db, body, user, p }) => {
  const note = str(body.admin_note, 500);
  const r = await one(db, 'SELECT r.*,o.amount_cents,o.code FROM refunds r JOIN orders o ON o.id=r.order_id WHERE r.id=?', Number(p[1]));
  if (!r) throw new HttpError(404, 'Not found');
  if (r.status !== 'pending') throw bad('This request was already reviewed');
  if (p[2] === 'reject') {
    if (!note) throw bad('Add a reason so the customer knows why it was rejected');
    await db.batch([
      db.prepare(`UPDATE refunds SET status='rejected',admin_note=?,reviewed_by=?,reviewed_at=datetime('now') WHERE id=? AND status='pending'`).bind(note, user.id, r.id),
      audit(db, user.id, 'refund.rejected', r.code),
    ]);
    return json({ ok: true });
  }
  let credit = 0;
  if (bool(body.credit_wallet)) credit = money(body.amount ?? (r.amount_cents || 0) / 100, { min: 0, max: (r.amount_cents || 0) / 100, label: 'Refund amount' });
  const st = [
    db.prepare(`UPDATE refunds SET status='approved',credited_cents=?,admin_note=?,reviewed_by=?,reviewed_at=datetime('now') WHERE id=? AND status='pending'`).bind(credit, note, user.id, r.id),
    db.prepare(`UPDATE orders SET status='refunded',updated_at=datetime('now') WHERE id=?`).bind(r.order_id),
    audit(db, user.id, 'refund.approved', `${r.code} credit=${credit}`),
  ];
  if (credit > 0) st.splice(1, 0, db.prepare(`INSERT INTO wallet_tx(user_id,amount_cents,kind,ref,created_by) SELECT ?,?,'refund','RF-'||?,? WHERE EXISTS (SELECT 1 FROM refunds WHERE id=? AND status='approved')`).bind(r.user_id, credit, r.id, user.id, r.id));
  await db.batch(st);
  return json({ ok: true });
});

// ---- Tickets ----
route('GET', /^\/api\/admin\/tickets$/, 'view', async ({ db }) => json(await all(db, `SELECT t.*,u.email,u.name customer,u.telegram FROM tickets t JOIN users u ON u.id=t.user_id ORDER BY t.status='open' DESC, t.id DESC LIMIT 500`)));
route('PATCH', /^\/api\/admin\/tickets\/(\d+)$/, 'tickets', async ({ db, body, p }) => {
  const status = ['open', 'answered', 'closed'].includes(body.status) ? body.status : 'answered';
  await run(db, `UPDATE tickets SET status=?,admin_reply=?,updated_at=datetime('now') WHERE id=?`, status, str(body.admin_reply, 3000), Number(p[1]));
  return json({ ok: true });
});

// ---- Users & roles ----
route('GET', /^\/api\/admin\/users$/, '*', async ({ db }) => json(await all(db, `SELECT u.id,u.email,u.name,u.telegram,u.role,u.created_at,COALESCE((SELECT SUM(amount_cents) FROM wallet_tx w WHERE w.user_id=u.id),0) balance_cents FROM users u ORDER BY u.id DESC LIMIT 1000`)));
route('PATCH', /^\/api\/admin\/users\/(\d+)\/role$/, '*', async ({ db, body, user, p }) => {
  const role = body.role, id = Number(p[1]);
  if (!['customer', 'staff', 'admin'].includes(role)) throw bad('Unknown role');
  if (id === user.id) throw bad('You cannot change your own role');
  await db.batch([
    db.prepare('UPDATE users SET role=? WHERE id=?').bind(role, id),
    db.prepare('DELETE FROM sessions WHERE user_id=?').bind(id),
    audit(db, user.id, 'user.role', `${id} ${role}`),
  ]);
  return json({ ok: true });
});

// ---- Settings & audit ----
const SETTING_KEYS = { site_name: 60, telegram: 40, binance_id: 60, payment_methods: 300, payment_instructions: 3000, refund_policy: 6000, about: 4000, terms: 10000, privacy: 10000 };
route('GET', /^\/api\/admin\/settings$/, '*', async ({ db }) => json(await settingsAll(db)));
route('PUT', /^\/api\/admin\/settings$/, '*', async ({ db, body, user }) => {
  const st = [];
  for (const [k, max] of Object.entries(SETTING_KEYS)) if (k in body) {
    let v = str(body[k], max, { label: k });
    if (k === 'telegram') { v = v.replace(/^@/, ''); if (!/^[A-Za-z0-9_]{4,32}$/.test(v)) throw bad('Telegram username looks wrong'); }
    if (k === 'binance_id' && v && !/^[A-Za-z0-9_.@-]{3,60}$/.test(v)) throw bad('Binance ID looks wrong');
    st.push(db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k, v));
  }
  st.push(audit(db, user.id, 'settings.update', Object.keys(body).join(',')));
  await db.batch(st);
  return json({ ok: true });
});
route('GET', /^\/api\/admin\/audit$/, '*', async ({ db }) => json(await all(db, 'SELECT a.*,u.email FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 300')));

// =====================================================================
// FETCH HANDLER
// =====================================================================
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (!path.startsWith('/api/') && !path.startsWith('/uploads/')) return env.ASSETS.fetch(req);
    try {
      if (!env.DB) throw new Error('D1 binding "DB" is missing');
      if (!ready) ready = setup(env).catch(e => { ready = null; throw e; });
      await ready;
      const db = env.DB;
      const method = req.method;

      // CSRF: every state-changing API call must be JSON and carry our custom header
      if (!['GET', 'HEAD'].includes(method) && (req.headers.get('X-Nyxa') !== '1' || !(req.headers.get('Content-Type') || '').includes('application/json')))
        throw new HttpError(403, 'Request blocked');

      // Session
      let user = null, sessionHash = null;
      const t = getCookie(req, COOKIE);
      if (t && /^[0-9a-f]{64}$/.test(t)) {
        const h = await sha256(t);
        const row = await one(db, `SELECT u.id,u.email,u.name,u.telegram,u.role,u.created_at,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`, h);
        if (row && row.expires_at > Date.now()) { user = row; sessionHash = h; }
        else if (row) ctx.waitUntil(run(db, 'DELETE FROM sessions WHERE token=?', h));
      }

      for (const [m, re, perm, fn] of R) {
        if (m !== method) continue;
        const p = re.exec(path); if (!p) continue;
        if (perm === 'user' && !user) throw new HttpError(401, 'Please sign in');
        if (perm && perm !== 'user') {
          if (!user) throw new HttpError(401, 'Please sign in');
          if (!can(user, perm)) throw new HttpError(403, 'Not allowed');
        }
        let body = {};
        if (!['GET', 'HEAD'].includes(method)) {
          const text = await req.text();
          if (text.length > 1_000_000) throw new HttpError(413, 'Upload is too large');
          try { body = text ? JSON.parse(text) : {}; } catch { throw bad('Invalid request'); }
          if (!body || typeof body !== 'object') body = {};
        }
        const ip = req.headers.get('CF-Connecting-IP') || 'local';
        const res = await fn({ req, env, db, p, body, user, sessionHash, ip, ctx });
        // Occasional cleanup of expired sessions and old rate-limit rows
        if (Math.random() < 0.01) ctx.waitUntil(db.batch([
          db.prepare('DELETE FROM sessions WHERE expires_at<?').bind(Date.now()),
          db.prepare('DELETE FROM limits WHERE t<?').bind(Date.now() - 864e5),
        ]));
        return res;
      }
      return json({ error: 'Not found' }, 404);
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error(err.stack || err);
      return json({ error: status >= 500 ? 'Something went wrong. Please try again.' : err.message }, status);
    }
  },
};
