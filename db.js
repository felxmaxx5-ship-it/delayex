// Database: schema, defaults and seed data (SQLite via better-sqlite3).
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });

const db = new Database(path.join(DATA_DIR, 'nyxa.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  telegram TEXT DEFAULT '',
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','staff','admin')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  blurb TEXT DEFAULT '',
  logo TEXT DEFAULT '',
  sort INTEGER DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
-- section: own = your own API-powered services
--          authorized_sub = subscriptions you are authorized to resell
--          credits = credit packages you are authorized to sell
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  section TEXT NOT NULL CHECK (section IN ('own','authorized_sub','credits')),
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  duration TEXT DEFAULT '',
  credits TEXT DEFAULT '',
  access_type TEXT DEFAULT '',
  price_cents INTEGER,               -- NULL = contact for pricing
  warranty TEXT DEFAULT '',          -- free text; empty = not shown
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  featured INTEGER NOT NULL DEFAULT 0,
  popular INTEGER NOT NULL DEFAULT 0,
  offer_label TEXT DEFAULT '',       -- non-empty = shown in Special offers
  sort INTEGER DEFAULT 0,
  auth_program TEXT DEFAULT '',      -- e.g. official reseller / partner program name
  auth_reference TEXT DEFAULT '',    -- agreement or partner ID
  auth_notes TEXT DEFAULT '',
  auth_verified INTEGER NOT NULL DEFAULT 0,
  auth_verified_at TEXT,
  auth_verified_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  product_id INTEGER REFERENCES products(id),
  snapshot TEXT NOT NULL,            -- JSON copy of product details at purchase time
  amount_cents INTEGER,
  method TEXT NOT NULL CHECK (method IN ('wallet','telegram')),
  status TEXT NOT NULL CHECK (status IN ('pending_payment','paid','processing','delivered','cancelled','refunded')),
  delivery_note TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Wallet is a ledger: balance = SUM(amount_cents). Rows are never edited.
CREATE TABLE IF NOT EXISTS wallet_tx (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount_cents INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('deposit','purchase','refund','adjustment')),
  ref TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS deposits (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount_cents INTEGER NOT NULL,
  method TEXT NOT NULL,
  txid TEXT NOT NULL,
  note TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  admin_note TEXT DEFAULT '',
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS refunds (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  order_id INTEGER NOT NULL REFERENCES orders(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  credited_cents INTEGER DEFAULT 0,
  admin_note TEXT DEFAULT '',
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
  admin_reply TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  user_id INTEGER, action TEXT NOT NULL, detail TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_products_status ON products(status, section);
CREATE INDEX IF NOT EXISTS ix_wallet_user ON wallet_tx(user_id);
CREATE INDEX IF NOT EXISTS ix_orders_user ON orders(user_id);
`);

// ---------- Default settings (all editable in Admin > Settings) ----------
const DEFAULT_SETTINGS = {
  site_name: 'Nyxa',
  telegram: 'delayex',
  payment_instructions: '',
  payment_methods: 'Bank transfer, UPI, USDT (TRC20)',
  refund_policy:
`DRAFT — confirm this matches your real policy in Admin > Settings before going live.

How to request a refund
Open the Refund Center, choose the order and explain the reason. One request can be open per order.

How requests are reviewed
Every request is reviewed manually by our team. We may ask for details or screenshots on Telegram.

Outcome
If a request is approved, the amount is returned to your Nyxa wallet unless we agree another method with you in writing. If it is rejected, you will see the reason in your dashboard.

Submitting a request does not guarantee a refund. Product-specific warranty terms, where shown on a product, apply as written there.`,
  about:
`Nyxa is an independent AI marketplace. We sell our own API-powered AI services, and we list third-party subscriptions and credit packages only when we hold a verified authorization to resell them.

Nyxa is not affiliated with, endorsed by, or sponsored by any AI company unless a product page states a specific authorization.`,
  terms:
`DRAFT — have these reviewed before going live.

1. Nyxa is an independent platform. Brand names identify the products they belong to and do not imply affiliation.
2. Product details (duration, credits, access type, warranty) are shown on each product page and at checkout. Please read them before buying.
3. Wallet balance is added only after we manually verify a deposit. Balance can be used only on this site.
4. Orders paid through Telegram are confirmed when we verify payment in the chat.
5. Refunds follow the Refund Policy.
6. We may refuse or cancel orders that break these terms or a provider's terms.`,
  privacy:
`DRAFT — have this reviewed before going live.

What we store: your email, name, optional Telegram username, a hashed password, your orders, wallet transactions, deposit requests (including the transaction ID you submit), refund requests and support messages.

Why: to run your account, deliver orders, verify payments and answer support requests.

Cookies: one sign-in cookie. No advertising trackers.

Contact us on Telegram to ask for a copy of your data or to delete your account.`,
};
const insSetting = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, v);

// ---------- Seed categories and your own products (first run only) ----------
const CATEGORIES = [
  ['nyxa', 'Nyxa API Services', 'Our own AI services, powered by available AI APIs.'],
  ['grok', 'Grok AI', ''], ['chatgpt', 'ChatGPT', ''], ['kiro', 'Kiro AI', ''],
  ['perplexity', 'Perplexity AI', ''], ['runway', 'Runway ML', ''], ['kling', 'Kling AI', ''],
  ['cursor', 'Cursor AI', ''], ['higgsfield', 'Higgsfield AI', ''], ['claude', 'Claude AI', ''],
  ['gemini', 'Gemini AI', ''], ['lovable', 'Lovable AI', ''], ['veo', 'Veo 3', ''],
];
if (!db.prepare('SELECT 1 FROM categories LIMIT 1').get()) {
  const ins = db.prepare('INSERT INTO categories(slug,name,blurb,sort) VALUES (?,?,?,?)');
  CATEGORIES.forEach(([s, n, b], i) => ins.run(s, n, b, i));

  const cat = s => db.prepare('SELECT id FROM categories WHERE slug=?').get(s).id;
  const insP = db.prepare(`INSERT INTO products
    (category_id,section,name,description,duration,access_type,price_cents,status,featured,popular,sort)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const ACCESS = 'Access on the Nyxa platform, powered by AI APIs. Not an official provider subscription.';
  insP.run(cat('nyxa'), 'own', 'Basic AI Plan', 'Selected AI models on the Nyxa platform with a standard monthly usage allowance. Chat, writing and everyday coding help.', '1 month', ACCESS, 800, 'published', 1, 1, 1);
  insP.run(cat('nyxa'), 'own', 'Premium AI Plan', 'Everything in Basic, with a higher usage allowance, more advanced models and priority support.', '1 month', ACCESS, 3500, 'published', 1, 1, 2);
  insP.run(cat('nyxa'), 'own', 'Ultra AI Plan', 'Usage sized to your needs with the most capable models available on Nyxa. Priced on request.', 'Agreed on request', ACCESS, null, 'published', 1, 0, 3);
  insP.run(cat('chatgpt'), 'own', 'GPT AI Access', 'OpenAI GPT models through the API, delivered on the Nyxa platform. Usage agreed before you pay.', 'Agreed on request', ACCESS, null, 'published', 0, 0, 4);
}

module.exports = { db, DATA_DIR };
