// D1 schema and first-run data. Applied automatically by the Worker (idempotent).
export const SCHEMA_VERSION = 4;

// Changes to existing databases, by version. Each statement runs once; "duplicate column" errors are ignored.
export const MIGRATIONS = {
  2: ["ALTER TABLE products ADD COLUMN plan TEXT DEFAULT ''"],
  // AI Subscriptions category with four gift-link drafts. Unpublished, no selling price:
  // they need a verified resale authorization in Admin before they can be published.
  3: [
    `INSERT INTO categories(slug,name,blurb,sort) SELECT 'ai-subscriptions','AI Subscriptions','Gift subscriptions redeemed on the buyer''s own account. Independent seller, not affiliated with the providers.',1
       WHERE NOT EXISTS (SELECT 1 FROM categories WHERE slug='ai-subscriptions')`,
    ...[
      ['Claude Pro Gift Link', 'Pro', 'Official reference price: $20/month (Anthropic, US web price, checked 18 Dec 2026). This is not the delayex selling price.', 'Claude gift link, redeemed by the buyer on their own Claude account at claude.ai/gift/redeem. Gifts expire 365 days after purchase.', 1],
      ['Claude Max Gift Link', 'Max', 'Official reference price: from $100/month (Anthropic, US web price, checked 18 Dec 2026). This is not the delayex selling price.', 'Claude gift link, redeemed by the buyer on their own Claude account at claude.ai/gift/redeem. Gifts expire 365 days after purchase.', 2],
      ['Claude Ultra Gift Link', 'Ultra', 'Official reference price: $200/month (Anthropic, US web price, checked 18 Dec 2026). This is not the delayex selling price.', 'Claude gift link, redeemed by the buyer on their own Claude account at claude.ai/gift/redeem. Gifts expire 365 days after purchase.', 3],
      ['ChatGPT Plus Gift', 'Plus', 'Official reference price: $20/month (OpenAI, billed monthly, checked 18 Dec 2026). This is not the delayex selling price.', 'ChatGPT gift, redeemed by the buyer on their own ChatGPT account. Availability depends on OpenAI\'s gift rules for the buyer\'s country.', 4],
    ].map(([name, plan, desc, access, sort]) =>
      `INSERT INTO products(category_id,section,name,plan,description,duration,access_type,price_cents,status,sort)
       SELECT c.id,'authorized_sub','${name}','${plan}','${desc.replace(/'/g, "''")}','1 Month','${access.replace(/'/g, "''")}',NULL,'draft',${sort}
       FROM categories c WHERE c.slug='ai-subscriptions'
       AND NOT EXISTS (SELECT 1 FROM products WHERE name='${name}')`),
  ],
  // Rebrand to delayex, add the Binance ID, and switch the default payment methods.
  4: [
    `UPDATE settings SET value='delayex' WHERE key='site_name' AND value='Nyxa'`,
    `UPDATE settings SET value=REPLACE(value,'Nyxa','delayex') WHERE key IN ('about','terms','privacy','refund_policy','payment_instructions')`,
    `INSERT OR IGNORE INTO settings(key,value) VALUES ('binance_id','1255665092')`,
    `UPDATE settings SET value='Binance Pay, Other' WHERE key='payment_methods' AND value='Bank transfer, UPI, USDT (TRC20)'`,
    `UPDATE categories SET name=REPLACE(name,'Nyxa','delayex'), blurb=REPLACE(blurb,'Nyxa','delayex')`,
    `UPDATE products SET name=REPLACE(name,'Nyxa','delayex'), description=REPLACE(description,'Nyxa','delayex'), access_type=REPLACE(access_type,'Nyxa','delayex')`,
  ],
};

export const SCHEMA = [
 "CREATE TABLE IF NOT EXISTS users ( id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, telegram TEXT DEFAULT '', pass_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','staff','admin')), created_at TEXT NOT NULL DEFAULT (datetime('now')) )",
 "CREATE TABLE IF NOT EXISTS sessions ( token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL )",
 "CREATE TABLE IF NOT EXISTS categories ( id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, blurb TEXT DEFAULT '', logo TEXT DEFAULT '', sort INTEGER DEFAULT 0, active INTEGER NOT NULL DEFAULT 1 )",
 "CREATE TABLE IF NOT EXISTS products ( id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id), section TEXT NOT NULL CHECK (section IN ('own','authorized_sub','credits')), name TEXT NOT NULL, description TEXT DEFAULT '', duration TEXT DEFAULT '', credits TEXT DEFAULT '', access_type TEXT DEFAULT '', price_cents INTEGER, warranty TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')), featured INTEGER NOT NULL DEFAULT 0, popular INTEGER NOT NULL DEFAULT 0, offer_label TEXT DEFAULT '', sort INTEGER DEFAULT 0, auth_program TEXT DEFAULT '', auth_reference TEXT DEFAULT '', auth_notes TEXT DEFAULT '', auth_verified INTEGER NOT NULL DEFAULT 0, auth_verified_at TEXT, auth_verified_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')) )",
 "CREATE TABLE IF NOT EXISTS orders ( id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id), product_id INTEGER REFERENCES products(id), snapshot TEXT NOT NULL, amount_cents INTEGER, method TEXT NOT NULL CHECK (method IN ('wallet','telegram')), status TEXT NOT NULL CHECK (status IN ('pending_payment','paid','processing','delivered','cancelled','refunded')), delivery_note TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')) )",
 "CREATE TABLE IF NOT EXISTS wallet_tx ( id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), amount_cents INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('deposit','purchase','refund','adjustment')), ref TEXT DEFAULT '', created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')) )",
 "CREATE TABLE IF NOT EXISTS deposits ( id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), amount_cents INTEGER NOT NULL, method TEXT NOT NULL, txid TEXT NOT NULL, note TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')), admin_note TEXT DEFAULT '', reviewed_by INTEGER REFERENCES users(id), reviewed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')) )",
 "CREATE TABLE IF NOT EXISTS refunds ( id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), order_id INTEGER NOT NULL REFERENCES orders(id), reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')), credited_cents INTEGER DEFAULT 0, admin_note TEXT DEFAULT '', reviewed_by INTEGER REFERENCES users(id), reviewed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')) )",
 "CREATE TABLE IF NOT EXISTS tickets ( id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), subject TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')), admin_reply TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')) )",
 "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
 "CREATE TABLE IF NOT EXISTS audit ( id INTEGER PRIMARY KEY, user_id INTEGER, action TEXT NOT NULL, detail TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')) )",
 "CREATE INDEX IF NOT EXISTS ix_products_status ON products(status, section)",
 "CREATE INDEX IF NOT EXISTS ix_wallet_user ON wallet_tx(user_id)",
 "CREATE INDEX IF NOT EXISTS ix_orders_user ON orders(user_id)",
 "CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))",
 "CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, t INTEGER NOT NULL)",
 "CREATE UNIQUE INDEX IF NOT EXISTS ux_wallet_ref ON wallet_tx(kind, ref)",
 "CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id)"
];

export const DEFAULT_SETTINGS = {
  site_name: 'delayex',
  telegram: 'delayex',
  payment_instructions: '',
  binance_id: '1255665092',
  payment_methods: 'Binance Pay, Other',
  refund_policy:
`DRAFT — confirm this matches your real policy in Admin > Settings before going live.

How to request a refund
Open the Refund Center, choose the order and explain the reason. One request can be open per order.

How requests are reviewed
Every request is reviewed manually by our team. We may ask for details or screenshots on Telegram.

Outcome
If a request is approved, the amount is returned to your delayex wallet unless we agree another method with you in writing. If it is rejected, you will see the reason in your dashboard.

Submitting a request does not guarantee a refund. Product-specific warranty terms, where shown on a product, apply as written there.`,
  about:
`delayex is an independent AI marketplace. We sell our own API-powered AI services, and we list third-party subscriptions and credit packages only when we hold a verified authorization to resell them.

delayex is not affiliated with, endorsed by, or sponsored by any AI company unless a product page states a specific authorization.`,
  terms:
`DRAFT — have these reviewed before going live.

1. delayex is an independent platform. Brand names identify the products they belong to and do not imply affiliation.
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

export const CATEGORIES = [
  ['nyxa', 'delayex API Services', 'Our own AI services, powered by available AI APIs.'],
  ['grok', 'Grok AI', ''], ['chatgpt', 'ChatGPT', ''], ['kiro', 'Kiro AI', ''],
  ['perplexity', 'Perplexity AI', ''], ['runway', 'Runway ML', ''], ['kling', 'Kling AI', ''],
  ['cursor', 'Cursor AI', ''], ['higgsfield', 'Higgsfield AI', ''], ['claude', 'Claude AI', ''],
  ['gemini', 'Gemini AI', ''], ['lovable', 'Lovable AI', ''], ['veo', 'Veo 3', ''],
];

const ACCESS = 'Access on the delayex platform, powered by AI APIs. Not an official provider subscription.';
// [category slug, section, name, description, duration, access_type, price_cents, featured, popular, sort]
export const SEED_PRODUCTS = [
  ['nyxa', 'own', 'Basic AI Plan', 'Selected AI models on the delayex platform with a standard monthly usage allowance. Chat, writing and everyday coding help.', '1 month', ACCESS, 800, 1, 1, 1],
  ['nyxa', 'own', 'Premium AI Plan', 'Everything in Basic, with a higher usage allowance, more advanced models and priority support.', '1 month', ACCESS, 3500, 1, 1, 2],
  ['nyxa', 'own', 'Ultra AI Plan', 'Usage sized to your needs with the most capable models available on delayex. Priced on request.', 'Agreed on request', ACCESS, null, 1, 0, 3],
  ['chatgpt', 'own', 'GPT AI Access', 'OpenAI GPT models through the API, delivered on the delayex platform. Usage agreed before you pay.', 'Agreed on request', ACCESS, null, 0, 0, 4],
];
