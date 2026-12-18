# Nyxa AI Marketplace

A full-stack marketplace: Node.js + Express API, SQLite database, and a no-build frontend in a black and electric-blue theme.

## What's included

- **Storefront**: home page, product catalog with search, brand categories (13), and three product types: Nyxa API services, Authorized subscriptions and Authorized credit packages.
- **Checkout**: shows the product's logo, name, duration, credits, access type, warranty, price and total. You can pay in two ways:
  - **Wallet**: the balance is checked on the server, the purchase is recorded in the ledger, and an order ID is issued straight away.
  - **Telegram**: an order is created and Telegram opens with the product, price and order ID typed into the message. Guests can also buy on Telegram without an order record.
- **Wallet and deposits**: customers submit the amount, payment method and transaction ID. The balance changes only when an admin approves the deposit. Duplicate transaction IDs are refused, and a rejected deposit needs a reason.
- **Refund Center**: shows your policy (editable), a request form for paid orders, and status tracking. When an admin approves a refund, they can credit the wallet in full or in part.
- **Customer dashboard**: My Profile, My Orders, My Wallet, Deposit History, Purchase History, Refund Requests and Customer Support (tickets plus Telegram).
- **Admin panel**: overview, products, categories (with logo upload), orders, deposits, refunds, customer requests, customers and roles, settings, and an activity log.
- **Resale authorization gate**: a product in *Authorized subscriptions* or *Credit packages* can't be published until you record the program and reference and tick it as verified. Un-verifying a product takes it offline. The server enforces this rule, not just the UI.

## Run it

Requires Node.js 18 or newer.

```bash
npm install
npm run create-admin -- you@yourdomain.com "a-long-strong-password" "Your Name"
npm run dev            # http://localhost:3000
```

For production use `npm start`. It sets `NODE_ENV=production`, which enables secure cookies and HSTS. On Windows, set the variable yourself instead.

Environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DATA_DIR` | `./data` | Holds the SQLite database (`nyxa.db`) and uploaded logos |
| `NODE_ENV` | — | Set to `production` behind HTTPS |

## Deploy

- **VPS** (Hetzner, DigitalOcean, Lightsail, etc.): run it with `pm2` or systemd behind Nginx or Caddy with HTTPS.
- **Render or Railway**: attach a **persistent disk** and point `DATA_DIR` at it. Without one, the database is wiped on each deploy.
- **Back up `DATA_DIR`** regularly. It holds every order, deposit and balance.
- Run it over HTTPS only. In production the sign-in cookie is set to `Secure`.

## Before you go live

1. Go to **Admin > Settings**:
   - Add your **payment instructions** (until you do, the deposit page tells customers to ask on Telegram).
   - Set your payment methods.
   - Rewrite the **Refund Policy, Terms and Privacy Policy**. They are marked DRAFT and must match how you actually operate.
2. Go to **Admin > Products** and check the Nyxa plan descriptions, durations and access types. They were written as starting points.
3. Logos: upload a brand's logo (**Admin > Categories**) only if you have that brand's permission, for example under a reseller or partner agreement. Otherwise categories show initials.
4. Third-party products: add them as **Draft**, then record the authorization (program name and agreement or partner ID), verify it, and publish.

## Security notes

- Passwords are hashed with scrypt. Sessions use random tokens that are stored hashed, in an httpOnly, SameSite=Lax cookie.
- Every write request must be JSON with an `X-Nyxa: 1` header, which blocks cross-site form posts.
- Sign-in, sign-up, deposits, refunds and tickets are rate-limited.
- Roles:
  - `admin`: everything.
  - `staff`: orders and customer requests, and can view deposits and refunds.
  - `customer`: their own account only.
- Wallet money moves only through ledger rows (`wallet_tx`). Deposit approval and wallet purchase each run in a single database transaction.
- Logo uploads accept only PNG, JPEG or WebP up to 512 KB, with the file signature checked. SVG is refused. Uploads are served with a sandbox CSP.
- A strict Content-Security-Policy is applied: no inline scripts or styles.

## Not included yet

- Email (verification, password reset, receipts). A customer who forgets their password has to contact you. For admins, rerun `create-admin` to reset.
- Automatic payment checks. Every deposit and Telegram payment is verified by hand.
- Two-factor sign-in for admins.

## Project layout

```
server.js            API, auth, permissions, static hosting
db.js                schema, default settings, seed data
scripts/create-admin.js
public/index.html    page shell
public/app.js        frontend (router, views, admin)
public/styles.css    theme
data/                database and uploads (created at runtime; back this up)
```
