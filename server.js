// Nyxa marketplace server: Express JSON API + static frontend.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const { db, DATA_DIR } = require('./db');

const PORT = process.env.PORT || 3000;
const PROD = process.env.NODE_ENV === 'production';
const SESSION_DAYS = 14;

const app = express();
app.disable('x-powered-by');
if (PROD) app.set('trust proxy', 1);

// ---------- Security headers ----------
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  if (PROD) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

app.use(express.json({ limit: '1mb' }));

// ---------- Helpers ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = msg => new HttpError(400, msg);
const wrap = fn => (req, res, next) => { try { const r = fn(req, res, next); if (r && r.catch) r.catch(next); } catch (e) { next(e); } };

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
const audit = (uid, action, detail = '') => db.prepare('INSERT INTO audit(user_id,action,detail) VALUES (?,?,?)').run(uid, action, String(detail).slice(0, 500));
const balanceOf = uid => db.prepare('SELECT COALESCE(SUM(amount_cents),0) b FROM wallet_tx WHERE user_id=?').get(uid).b;
const settingsAll = () => Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(r => [r.key, r.value]));
const orderCode = () => 'NX-' + crypto.randomBytes(5).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, '7').slice(0, 8);

// Password hashing with scrypt (built into Node)
const hashPw = pw => { const salt = crypto.randomBytes(16); const h = crypto.scryptSync(pw, salt, 64); return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`; };
const checkPw = (pw, stored) => {
  const [, saltHex, hHex] = String(stored).split('$');
  if (!saltHex || !hHex) return false;
  const h = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(h, Buffer.from(hHex, 'hex'));
};

// Simple in-memory rate limiter
const hits = new Map();
const limit = (key, max, windowMs) => {
  const now = Date.now(); const e = hits.get(key) || { n: 0, t: now };
  if (now - e.t > windowMs) { e.n = 0; e.t = now; }
  e.n++; hits.set(key, e);
  if (e.n > max) throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
};

// ---------- Sessions ----------
const COOKIE = 'nyxa_sid';
const parseCookies = h => Object.fromEntries((h || '').split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const setSession = (res, uid) => {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = Date.now() + SESSION_DAYS * 864e5;
  db.prepare('INSERT INTO sessions(token,user_id,expires_at) VALUES (?,?,?)').run(crypto.createHash('sha256').update(token).digest('hex'), uid, exp);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: PROD, maxAge: SESSION_DAYS * 864e5, path: '/' });
};
app.use((req, res, next) => {
  const t = parseCookies(req.headers.cookie)[COOKIE];
  if (t) {
    const hashed = crypto.createHash('sha256').update(t).digest('hex');
    const row = db.prepare(`SELECT u.id,u.email,u.name,u.telegram,u.role,u.created_at,s.expires_at,s.token FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`).get(hashed);
    if (row && row.expires_at > Date.now()) { req.user = row; req.sessionHash = hashed; }
    else if (row) db.prepare('DELETE FROM sessions WHERE token=?').run(hashed);
  }
  next();
});

// CSRF protection: every state-changing API call must be JSON and carry our custom header.
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-nyxa') !== '1' || !req.is('application/json')) return next(new HttpError(403, 'Request blocked'));
  next();
});

const needUser = (req, res, next) => req.user ? next() : next(new HttpError(401, 'Please sign in'));
// Role-based permissions
const PERMS = {
  admin: ['*'],
  staff: ['orders', 'tickets', 'view'],
  customer: [],
};
const can = (user, perm) => !!user && (PERMS[user.role] || []).some(p => p === '*' || p === perm);
const needPerm = perm => (req, res, next) => !req.user ? next(new HttpError(401, 'Please sign in')) : can(req.user, perm) ? next() : next(new HttpError(403, 'Not allowed'));

// ---------- Product helpers ----------
const PUBLIC_PRODUCT = `SELECT p.id,p.section,p.name,p.description,p.duration,p.credits,p.access_type,p.price_cents,p.warranty,
  p.featured,p.popular,p.offer_label,p.auth_program,c.slug category,c.name category_name,c.logo
  FROM products p JOIN categories c ON c.id=p.category_id
  WHERE p.status='published' AND c.active=1 AND (p.section='own' OR p.auth_verified=1)`;
const productSnapshot = p => JSON.stringify({ name: p.name, category: p.category_name, section: p.section, duration: p.duration, credits: p.credits, access_type: p.access_type, warranty: p.warranty, price_cents: p.price_cents, logo: p.logo });

// =====================================================================
// PUBLIC
// =====================================================================
app.get('/api/site', wrap((req, res) => {
  const s = settingsAll();
  const cats = db.prepare(`SELECT c.slug,c.name,c.blurb,c.logo,
     (SELECT COUNT(*) FROM products p WHERE p.category_id=c.id AND p.status='published' AND (p.section='own' OR p.auth_verified=1)) n
     FROM categories c WHERE c.active=1 ORDER BY c.sort,c.name`).all();
  res.json({ settings: { site_name: s.site_name, telegram: s.telegram, payment_instructions: s.payment_instructions, payment_methods: s.payment_methods, refund_policy: s.refund_policy, about: s.about, terms: s.terms, privacy: s.privacy }, categories: cats });
}));

app.get('/api/products', wrap((req, res) => {
  res.json(db.prepare(PUBLIC_PRODUCT + ' ORDER BY c.sort, p.sort, p.id').all());
}));

app.get('/api/products/:id', wrap((req, res) => {
  const p = db.prepare(PUBLIC_PRODUCT + ' AND p.id=?').get(Number(req.params.id));
  if (!p) throw new HttpError(404, 'Product not found');
  res.json(p);
}));

// =====================================================================
// AUTH
// =====================================================================
app.post('/api/auth/register', wrap((req, res) => {
  limit('reg:' + req.ip, 10, 36e5);
  const email = str(req.body.email, 160, { required: true, label: 'Email' }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Enter a valid email');
  const name = str(req.body.name, 80, { required: true, label: 'Name' });
  const pw = String(req.body.password || '');
  if (pw.length < 8 || pw.length > 200) throw bad('Password must be at least 8 characters');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw bad('An account with this email already exists');
  const id = db.prepare('INSERT INTO users(email,name,pass_hash) VALUES (?,?,?)').run(email, name, hashPw(pw)).lastInsertRowid;
  setSession(res, id);
  res.json({ ok: true });
}));

app.post('/api/auth/login', wrap((req, res) => {
  const email = str(req.body.email, 160).toLowerCase();
  limit('login:' + req.ip, 20, 9e5); limit('login:' + email, 8, 9e5);
  const u = db.prepare('SELECT id,pass_hash FROM users WHERE email=?').get(email);
  if (!u || !checkPw(String(req.body.password || ''), u.pass_hash)) throw new HttpError(401, 'Wrong email or password');
  setSession(res, u.id);
  res.json({ ok: true });
}));

app.post('/api/auth/logout', wrap((req, res) => {
  if (req.sessionHash) db.prepare('DELETE FROM sessions WHERE token=?').run(req.sessionHash);
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
}));

// =====================================================================
// CUSTOMER
// =====================================================================
app.get('/api/me', wrap((req, res) => {
  if (!req.user) return res.json({ user: null });
  const { id, email, name, telegram, role, created_at } = req.user;
  res.json({ user: { id, email, name, telegram, role, created_at, balance_cents: balanceOf(id), perms: PERMS[role] } });
}));

app.patch('/api/me', needUser, wrap((req, res) => {
  const name = str(req.body.name, 80, { required: true, label: 'Name' });
  const telegram = str(req.body.telegram, 40).replace(/^@/, '');
  if (telegram && !/^[A-Za-z0-9_]{4,32}$/.test(telegram)) throw bad('Telegram username looks wrong');
  db.prepare('UPDATE users SET name=?,telegram=? WHERE id=?').run(name, telegram, req.user.id);
  res.json({ ok: true });
}));

app.post('/api/me/password', needUser, wrap((req, res) => {
  const u = db.prepare('SELECT pass_hash FROM users WHERE id=?').get(req.user.id);
  if (!checkPw(String(req.body.current || ''), u.pass_hash)) throw bad('Current password is wrong');
  const pw = String(req.body.next || '');
  if (pw.length < 8 || pw.length > 200) throw bad('New password must be at least 8 characters');
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hashPw(pw), req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(req.user.id, req.sessionHash);
  res.json({ ok: true });
}));

app.get('/api/me/summary', needUser, wrap((req, res) => {
  const uid = req.user.id;
  res.json({
    balance_cents: balanceOf(uid),
    orders: db.prepare('SELECT id,code,snapshot,amount_cents,method,status,delivery_note,created_at,updated_at FROM orders WHERE user_id=? ORDER BY id DESC').all(uid).map(o => ({ ...o, snapshot: JSON.parse(o.snapshot) })),
    wallet: db.prepare('SELECT amount_cents,kind,ref,created_at FROM wallet_tx WHERE user_id=? ORDER BY id DESC LIMIT 200').all(uid),
    deposits: db.prepare('SELECT id,amount_cents,method,txid,note,status,admin_note,created_at,reviewed_at FROM deposits WHERE user_id=? ORDER BY id DESC').all(uid),
    refunds: db.prepare('SELECT r.id,r.reason,r.status,r.admin_note,r.credited_cents,r.created_at,r.reviewed_at,o.code order_code,o.snapshot FROM refunds r JOIN orders o ON o.id=r.order_id WHERE r.user_id=? ORDER BY r.id DESC').all(uid).map(r => ({ ...r, product: JSON.parse(r.snapshot).name, snapshot: undefined })),
    tickets: db.prepare('SELECT id,subject,message,status,admin_reply,created_at,updated_at FROM tickets WHERE user_id=? ORDER BY id DESC').all(uid),
  });
}));

// Checkout
app.post('/api/orders', needUser, wrap((req, res) => {
  limit('order:' + req.user.id, 30, 36e5);
  const p = db.prepare(PUBLIC_PRODUCT + ' AND p.id=?').get(Number(req.body.product_id));
  if (!p) throw new HttpError(404, 'This product is not available');
  const method = req.body.method === 'wallet' ? 'wallet' : 'telegram';
  const code = orderCode();
  const create = db.transaction(() => {
    if (method === 'wallet') {
      if (p.price_cents == null) throw bad('This product is priced on request. Please use Telegram.');
      const bal = balanceOf(req.user.id);
      if (bal < p.price_cents) throw new HttpError(402, 'Insufficient wallet balance');
      const oid = db.prepare(`INSERT INTO orders(code,user_id,product_id,snapshot,amount_cents,method,status) VALUES (?,?,?,?,?,?,'paid')`)
        .run(code, req.user.id, p.id, productSnapshot(p), p.price_cents, 'wallet').lastInsertRowid;
      db.prepare(`INSERT INTO wallet_tx(user_id,amount_cents,kind,ref) VALUES (?,?,'purchase',?)`).run(req.user.id, -p.price_cents, code);
      return oid;
    }
    return db.prepare(`INSERT INTO orders(code,user_id,product_id,snapshot,amount_cents,method,status) VALUES (?,?,?,?,?,?,'pending_payment')`)
      .run(code, req.user.id, p.id, productSnapshot(p), p.price_cents, 'telegram').lastInsertRowid;
  });
  create();
  audit(req.user.id, 'order.create', `${code} ${p.name} via ${method}`);
  res.json({ ok: true, code, status: method === 'wallet' ? 'paid' : 'pending_payment', balance_cents: balanceOf(req.user.id) });
}));

// Deposits (manual verification)
app.post('/api/deposits', needUser, wrap((req, res) => {
  limit('dep:' + req.user.id, 10, 36e5);
  const amount = money(req.body.amount, { min: 1, max: 10000 });
  const method = str(req.body.method, 60, { required: true, label: 'Payment method' });
  const txid = str(req.body.txid, 120, { required: true, label: 'Transaction ID' });
  const note = str(req.body.note, 500);
  if (db.prepare(`SELECT 1 FROM deposits WHERE txid=? AND status<>'rejected'`).get(txid)) throw bad('This transaction ID has already been submitted');
  if (db.prepare(`SELECT COUNT(*) n FROM deposits WHERE user_id=? AND status='pending'`).get(req.user.id).n >= 5) throw bad('You already have 5 pending deposits. Please wait for them to be reviewed.');
  db.prepare('INSERT INTO deposits(user_id,amount_cents,method,txid,note) VALUES (?,?,?,?,?)').run(req.user.id, amount, method, txid, note);
  audit(req.user.id, 'deposit.request', `${amount} ${txid}`);
  res.json({ ok: true });
}));

// Refunds
app.post('/api/refunds', needUser, wrap((req, res) => {
  limit('ref:' + req.user.id, 10, 36e5);
  const code = str(req.body.order_code, 20, { required: true, label: 'Order ID' }).toUpperCase();
  const reason = str(req.body.reason, 1000, { required: true, label: 'Reason' });
  if (reason.length < 10) throw bad('Please describe the reason in a little more detail');
  const o = db.prepare('SELECT id,status FROM orders WHERE code=? AND user_id=?').get(code, req.user.id);
  if (!o) throw bad('No order with this ID on your account');
  if (!['paid', 'processing', 'delivered'].includes(o.status)) throw bad('Refunds can be requested only for paid orders');
  if (db.prepare(`SELECT 1 FROM refunds WHERE order_id=? AND status='pending'`).get(o.id)) throw bad('There is already an open refund request for this order');
  db.prepare('INSERT INTO refunds(user_id,order_id,reason) VALUES (?,?,?)').run(req.user.id, o.id, reason);
  audit(req.user.id, 'refund.request', code);
  res.json({ ok: true });
}));

// Support tickets
app.post('/api/tickets', needUser, wrap((req, res) => {
  limit('tix:' + req.user.id, 15, 36e5);
  const subject = str(req.body.subject, 120, { required: true, label: 'Subject' });
  const message = str(req.body.message, 3000, { required: true, label: 'Message' });
  db.prepare('INSERT INTO tickets(user_id,subject,message) VALUES (?,?,?)').run(req.user.id, subject, message);
  res.json({ ok: true });
}));

// =====================================================================
// ADMIN
// =====================================================================
const A = express.Router();
A.use(needPerm('view'));

A.get('/stats', wrap((req, res) => {
  const one = q => db.prepare(q).get();
  res.json({
    pending_deposits: one(`SELECT COUNT(*) n FROM deposits WHERE status='pending'`).n,
    pending_refunds: one(`SELECT COUNT(*) n FROM refunds WHERE status='pending'`).n,
    open_orders: one(`SELECT COUNT(*) n FROM orders WHERE status IN ('pending_payment','paid','processing')`).n,
    open_tickets: one(`SELECT COUNT(*) n FROM tickets WHERE status='open'`).n,
    customers: one(`SELECT COUNT(*) n FROM users WHERE role='customer'`).n,
    published: one(`SELECT COUNT(*) n FROM products WHERE status='published' AND (section='own' OR auth_verified=1)`).n,
    awaiting_auth: one(`SELECT COUNT(*) n FROM products WHERE section<>'own' AND auth_verified=0 AND status<>'archived'`).n,
    revenue_cents: one(`SELECT COALESCE(SUM(amount_cents),0) n FROM orders WHERE status IN ('paid','processing','delivered')`).n,
    can: PERMS[req.user.role],
  });
}));

// ---- Products ----
A.get('/products', wrap((req, res) => {
  res.json(db.prepare(`SELECT p.*,c.name category_name,c.slug category FROM products p JOIN categories c ON c.id=p.category_id ORDER BY c.sort,p.sort,p.id`).all());
}));
const readProduct = (b, existing = {}) => {
  if (!['own', 'authorized_sub', 'credits'].includes(b.section)) throw bad('Choose a section');
  const section = b.section;
  const cat = db.prepare('SELECT id FROM categories WHERE id=?').get(Number(b.category_id));
  if (!cat) throw bad('Choose a category');
  const status = ['draft', 'published', 'archived'].includes(b.status) ? b.status : 'draft';
  const p = {
    category_id: cat.id, section, status,
    name: str(b.name, 120, { required: true, label: 'Name' }),
    description: str(b.description, 1500),
    duration: str(b.duration, 60),
    credits: str(b.credits, 60),
    access_type: str(b.access_type, 300),
    price_cents: money(b.price, { min: 0, max: 100000, label: 'Price', nullable: true }),
    warranty: str(b.warranty, 300),
    featured: bool(b.featured), popular: bool(b.popular),
    offer_label: str(b.offer_label, 60),
    sort: Number.isFinite(Number(b.sort)) ? Number(b.sort) : 0,
  };
  if (status === 'published') {
    if (!p.access_type) throw bad('Add an access type (what exactly the buyer receives) before publishing');
    if (section !== 'own' && !existing.auth_verified) throw bad('This product needs a verified resale authorization before it can be published. Save it as a draft, then verify the authorization.');
  }
  return p;
};
A.post('/products', needPerm('*'), wrap((req, res) => {
  const p = readProduct(req.body);
  const cols = Object.keys(p);
  const id = db.prepare(`INSERT INTO products(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(k => p[k])).lastInsertRowid;
  audit(req.user.id, 'product.create', `${id} ${p.name}`);
  res.json({ ok: true, id });
}));
A.put('/products/:id', needPerm('*'), wrap((req, res) => {
  const ex = db.prepare('SELECT * FROM products WHERE id=?').get(Number(req.params.id));
  if (!ex) throw new HttpError(404, 'Not found');
  // Changing the section or category of a third-party product clears its verification
  let verified = ex.auth_verified;
  if (ex.section !== req.body.section || ex.category_id !== Number(req.body.category_id)) verified = req.body.section === 'own' ? ex.auth_verified : 0;
  const p = readProduct(req.body, { auth_verified: verified });
  const cols = Object.keys(p);
  db.prepare(`UPDATE products SET ${cols.map(c => c + '=?').join(',')},auth_verified=?,updated_at=datetime('now') WHERE id=?`).run(...cols.map(k => p[k]), verified, ex.id);
  audit(req.user.id, 'product.update', `${ex.id} ${p.name} ${p.status} price=${p.price_cents}`);
  res.json({ ok: true });
}));
A.post('/products/:id/authorization', needPerm('*'), wrap((req, res) => {
  const ex = db.prepare('SELECT * FROM products WHERE id=?').get(Number(req.params.id));
  if (!ex) throw new HttpError(404, 'Not found');
  const program = str(req.body.program, 160, { label: 'Program' });
  const reference = str(req.body.reference, 160, { label: 'Reference' });
  const notes = str(req.body.notes, 1000);
  const verified = bool(req.body.verified);
  if (verified && (!program || !reference)) throw bad('Enter the authorization program and a reference (agreement or partner ID) before marking it verified');
  db.prepare(`UPDATE products SET auth_program=?,auth_reference=?,auth_notes=?,auth_verified=?,auth_verified_at=CASE WHEN ? THEN datetime('now') ELSE NULL END,auth_verified_by=CASE WHEN ? THEN ? ELSE NULL END,
    status=CASE WHEN ?=0 AND section<>'own' AND status='published' THEN 'draft' ELSE status END, updated_at=datetime('now') WHERE id=?`)
    .run(program, reference, notes, verified, verified, verified, req.user.id, verified, ex.id);
  audit(req.user.id, verified ? 'auth.verify' : 'auth.unverify', `${ex.id} ${program} ${reference}`);
  res.json({ ok: true });
}));

// ---- Categories ----
A.get('/categories', wrap((req, res) => res.json(db.prepare('SELECT * FROM categories ORDER BY sort,name').all())));
A.post('/categories', needPerm('*'), wrap((req, res) => {
  const name = str(req.body.name, 60, { required: true, label: 'Name' });
  const slug = str(req.body.slug || name, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug) throw bad('Slug is required');
  if (db.prepare('SELECT 1 FROM categories WHERE slug=?').get(slug)) throw bad('A category with this slug exists');
  db.prepare('INSERT INTO categories(slug,name,blurb,sort) VALUES (?,?,?,?)').run(slug, name, str(req.body.blurb, 300), Number(req.body.sort) || 0);
  res.json({ ok: true });
}));
A.put('/categories/:id', needPerm('*'), wrap((req, res) => {
  db.prepare('UPDATE categories SET name=?,blurb=?,sort=?,active=? WHERE id=?')
    .run(str(req.body.name, 60, { required: true, label: 'Name' }), str(req.body.blurb, 300), Number(req.body.sort) || 0, bool(req.body.active), Number(req.params.id));
  res.json({ ok: true });
}));
// Logo upload: data URL of PNG/JPEG/WebP, max 512 KB. SVG is refused (it can carry scripts).
A.post('/categories/:id/logo', needPerm('*'), wrap((req, res) => {
  const c = db.prepare('SELECT * FROM categories WHERE id=?').get(Number(req.params.id));
  if (!c) throw new HttpError(404, 'Not found');
  if (req.body.remove) { db.prepare(`UPDATE categories SET logo='' WHERE id=?`).run(c.id); return res.json({ ok: true }); }
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.dataUrl || ''));
  if (!m) throw bad('Upload a PNG, JPEG or WebP image');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 512 * 1024) throw bad('Logo must be 512 KB or smaller');
  const sig = { png: '89504e47', jpeg: 'ffd8ff', webp: '52494646' }[m[1]];
  if (!buf.toString('hex', 0, 4).startsWith(sig)) throw bad('That file is not a valid image');
  const file = `${c.slug}-${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
  fs.writeFileSync(path.join(DATA_DIR, 'uploads', file), buf);
  db.prepare('UPDATE categories SET logo=? WHERE id=?').run('/uploads/' + file, c.id);
  audit(req.user.id, 'category.logo', c.slug);
  res.json({ ok: true });
}));

// ---- Orders ----
A.get('/orders', wrap((req, res) => {
  res.json(db.prepare(`SELECT o.*,u.email,u.name customer,u.telegram FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC LIMIT 500`).all().map(o => ({ ...o, snapshot: JSON.parse(o.snapshot) })));
}));
const ORDER_FLOW = ['pending_payment', 'paid', 'processing', 'delivered', 'cancelled'];
A.patch('/orders/:id', needPerm('orders'), wrap((req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(Number(req.params.id));
  if (!o) throw new HttpError(404, 'Not found');
  const status = req.body.status;
  if (!ORDER_FLOW.includes(status)) throw bad('Unknown status (refunds are handled in Refunds)');
  if (o.status === 'refunded') throw bad('This order was refunded and is closed');
  if (status === 'cancelled' && o.method === 'wallet' && o.status !== 'cancelled') throw bad('Wallet orders cannot be cancelled here. Approve a refund instead so the balance is returned.');
  db.prepare(`UPDATE orders SET status=?,delivery_note=?,updated_at=datetime('now') WHERE id=?`).run(status, str(req.body.delivery_note, 2000), o.id);
  audit(req.user.id, 'order.status', `${o.code} ${o.status}->${status}`);
  res.json({ ok: true });
}));

// ---- Deposits ----
A.get('/deposits', wrap((req, res) => {
  res.json(db.prepare(`SELECT d.*,u.email,u.name customer FROM deposits d JOIN users u ON u.id=d.user_id ORDER BY d.status='pending' DESC, d.id DESC LIMIT 500`).all());
}));
A.post('/deposits/:id/:action(approve|reject)', needPerm('*'), wrap((req, res) => {
  const note = str(req.body.admin_note, 500);
  const run = db.transaction(() => {
    const d = db.prepare('SELECT * FROM deposits WHERE id=?').get(Number(req.params.id));
    if (!d) throw new HttpError(404, 'Not found');
    if (d.status !== 'pending') throw bad('This deposit was already reviewed');
    if (req.params.action === 'reject' && !note) throw bad('Add a reason so the customer knows why it was rejected');
    const status = req.params.action === 'approve' ? 'approved' : 'rejected';
    db.prepare(`UPDATE deposits SET status=?,admin_note=?,reviewed_by=?,reviewed_at=datetime('now') WHERE id=?`).run(status, note, req.user.id, d.id);
    if (status === 'approved') db.prepare(`INSERT INTO wallet_tx(user_id,amount_cents,kind,ref,created_by) VALUES (?,?,'deposit',?,?)`).run(d.user_id, d.amount_cents, 'DEP-' + d.id, req.user.id);
    audit(req.user.id, 'deposit.' + status, `${d.id} ${d.amount_cents} ${d.txid}`);
  });
  run();
  res.json({ ok: true });
}));

// ---- Refunds ----
A.get('/refunds', wrap((req, res) => {
  res.json(db.prepare(`SELECT r.*,o.code order_code,o.amount_cents,o.method,o.status order_status,o.snapshot,u.email,u.name customer FROM refunds r JOIN orders o ON o.id=r.order_id JOIN users u ON u.id=r.user_id ORDER BY r.status='pending' DESC, r.id DESC LIMIT 500`).all().map(r => ({ ...r, product: JSON.parse(r.snapshot).name, snapshot: undefined })));
}));
A.post('/refunds/:id/:action(approve|reject)', needPerm('*'), wrap((req, res) => {
  const note = str(req.body.admin_note, 500);
  const run = db.transaction(() => {
    const r = db.prepare('SELECT r.*,o.amount_cents,o.code,o.status ostatus FROM refunds r JOIN orders o ON o.id=r.order_id WHERE r.id=?').get(Number(req.params.id));
    if (!r) throw new HttpError(404, 'Not found');
    if (r.status !== 'pending') throw bad('This request was already reviewed');
    if (req.params.action === 'reject') {
      if (!note) throw bad('Add a reason so the customer knows why it was rejected');
      db.prepare(`UPDATE refunds SET status='rejected',admin_note=?,reviewed_by=?,reviewed_at=datetime('now') WHERE id=?`).run(note, req.user.id, r.id);
      audit(req.user.id, 'refund.rejected', r.code); return;
    }
    // Approve: optionally credit the wallet (default full order amount)
    let credit = 0;
    if (bool(req.body.credit_wallet)) {
      credit = money(req.body.amount ?? (r.amount_cents || 0) / 100, { min: 0, max: (r.amount_cents || 0) / 100, label: 'Refund amount' });
      if (credit > 0) db.prepare(`INSERT INTO wallet_tx(user_id,amount_cents,kind,ref,created_by) VALUES (?,?,'refund',?,?)`).run(r.user_id, credit, r.code, req.user.id);
    }
    db.prepare(`UPDATE refunds SET status='approved',credited_cents=?,admin_note=?,reviewed_by=?,reviewed_at=datetime('now') WHERE id=?`).run(credit, note, req.user.id, r.id);
    db.prepare(`UPDATE orders SET status='refunded',updated_at=datetime('now') WHERE id=?`).run(r.order_id);
    audit(req.user.id, 'refund.approved', `${r.code} credit=${credit}`);
  });
  run();
  res.json({ ok: true });
}));

// ---- Support tickets ----
A.get('/tickets', wrap((req, res) => {
  res.json(db.prepare(`SELECT t.*,u.email,u.name customer,u.telegram FROM tickets t JOIN users u ON u.id=t.user_id ORDER BY t.status='open' DESC, t.id DESC LIMIT 500`).all());
}));
A.patch('/tickets/:id', needPerm('tickets'), wrap((req, res) => {
  const status = ['open', 'answered', 'closed'].includes(req.body.status) ? req.body.status : 'answered';
  db.prepare(`UPDATE tickets SET status=?,admin_reply=?,updated_at=datetime('now') WHERE id=?`).run(status, str(req.body.admin_reply, 3000), Number(req.params.id));
  res.json({ ok: true });
}));

// ---- Users & roles ----
A.get('/users', needPerm('*'), wrap((req, res) => {
  res.json(db.prepare(`SELECT u.id,u.email,u.name,u.telegram,u.role,u.created_at,COALESCE((SELECT SUM(amount_cents) FROM wallet_tx w WHERE w.user_id=u.id),0) balance_cents FROM users u ORDER BY u.id DESC LIMIT 1000`).all());
}));
A.patch('/users/:id/role', needPerm('*'), wrap((req, res) => {
  const role = req.body.role;
  if (!['customer', 'staff', 'admin'].includes(role)) throw bad('Unknown role');
  if (Number(req.params.id) === req.user.id) throw bad('You cannot change your own role');
  db.prepare('UPDATE users SET role=? WHERE id=?').run(role, Number(req.params.id));
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(Number(req.params.id));
  audit(req.user.id, 'user.role', `${req.params.id} ${role}`);
  res.json({ ok: true });
}));

// ---- Settings ----
const SETTING_KEYS = { site_name: 60, telegram: 40, payment_methods: 300, payment_instructions: 3000, refund_policy: 6000, about: 4000, terms: 10000, privacy: 10000 };
A.get('/settings', needPerm('*'), wrap((req, res) => res.json(settingsAll())));
A.put('/settings', needPerm('*'), wrap((req, res) => {
  const up = db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  for (const [k, max] of Object.entries(SETTING_KEYS)) if (k in req.body) {
    let v = str(req.body[k], max, { label: k });
    if (k === 'telegram') { v = v.replace(/^@/, ''); if (!/^[A-Za-z0-9_]{4,32}$/.test(v)) throw bad('Telegram username looks wrong'); }
    up.run(k, v);
  }
  audit(req.user.id, 'settings.update', Object.keys(req.body).join(','));
  res.json({ ok: true });
}));

A.get('/audit', needPerm('*'), wrap((req, res) => res.json(db.prepare('SELECT a.*,u.email FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 300').all())));

app.use('/api/admin', A);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// ---------- Static files ----------
app.use('/uploads', express.static(path.join(DATA_DIR, 'uploads'), { maxAge: '30d', setHeaders: r => r.set('Content-Security-Policy', "default-src 'none'; sandbox") }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: PROD ? '1h' : 0, index: 'index.html' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ---------- Errors ----------
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Upload is too large' });
  if (err instanceof SyntaxError) return res.status(400).json({ error: 'Invalid request' });
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong. Please try again.' : err.message });
});

// Clean expired sessions hourly
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now()), 36e5).unref();

// First-run admin from environment variables (used by hosted deploys without shell access).
// Only acts when no admin exists yet, so changing the variables later does nothing.
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD && !db.prepare(`SELECT 1 FROM users WHERE role='admin'`).get()) {
  if (process.env.ADMIN_PASSWORD.length < 10) console.error('ADMIN_PASSWORD must be at least 10 characters; no admin created.');
  else {
    const email = process.env.ADMIN_EMAIL.toLowerCase().trim();
    const ex = db.prepare('SELECT id FROM users WHERE email=?').get(email);
    if (ex) db.prepare(`UPDATE users SET role='admin' WHERE id=?`).run(ex.id);
    else db.prepare(`INSERT INTO users(email,name,pass_hash,role) VALUES (?,?,?,'admin')`).run(email, 'Admin', hashPw(process.env.ADMIN_PASSWORD));
    console.log('Admin account ready for ' + email);
  }
}

if (require.main === module) app.listen(PORT, () => console.log(`Nyxa running on http://localhost:${PORT}`));
module.exports = { app, hashPw };
