# Nyxa AI Marketplace — Cloudflare Workers + D1

A full-stack AI marketplace that runs on Cloudflare's **free** Workers plan:

- **Hosting**: a Worker serves the API, and Workers Static Assets serve the frontend.
- **Database**: Cloudflare D1 (SQLite) holds accounts, wallets, orders, deposits, refunds, tickets, settings and logos.
- **Address**: `https://nyxa-marketplace.<your-subdomain>.workers.dev`

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/felxmaxx5-ship-it/delayex)

## Deploy (free)

1. Click **Deploy to Cloudflare** above. Sign in to Cloudflare or create a free account; no card is needed. Then connect GitHub when asked.
2. Keep the project name `nyxa-marketplace`. Cloudflare creates the **D1 database** for you.
3. If it asks for secrets, enter:
   - `ADMIN_EMAIL`: your admin login email
   - `ADMIN_PASSWORD`: 10+ characters

   If it doesn't ask, open the Worker → **Settings → Variables and Secrets** after the first deploy and add both as **Secret**.
4. Click **Deploy**. When the build finishes, Cloudflare shows your `*.workers.dev` link.
5. Open the link and sign in with your admin email and password. The tables and starter products are created automatically on the first visit.

Each push to the GitHub repo redeploys automatically.

## Before you go live

- **Admin → Settings**: add your payment instructions and payment methods. Rewrite the **Refund Policy, Terms and Privacy Policy**, which are marked DRAFT.
- **Admin → Products**: check the Nyxa plan details.
- **Logos**: upload a brand's logo only if your agreement with that brand allows it.
- **Third-party products**: save as Draft, record the authorization (program and agreement ID), verify it, then publish. The server refuses to publish an unverified one.

## Free-plan limits

| Limit | Free plan | What it means here |
|---|---|---|
| Worker requests | 100,000 / day | Counts API calls only. Page loads, CSS and JS are static assets: free and unlimited. |
| CPU per request | 10 ms | Passwords use PBKDF2 at 30,000 iterations to fit. On Workers Paid, raise this with the `PW_ITERATIONS` variable (old passwords still work). |
| D1 rows read | 5 million / day | |
| D1 rows written | 100,000 / day | Every sign-in, order, deposit or ticket writes a few rows. |
| D1 storage | 500 MB per database | Logos are stored in D1 (max 512 KB each), so keep them small. |
| Point-in-time recovery | 7 days | |

When a daily limit is reached, the API stops working until 00:00 UTC. Data is not lost. The site does not switch to a paid plan by itself.

Data persists permanently in D1. Back it up now and then with `npx wrangler d1 export nyxa-db --remote --output backup.sql`.

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars   # set an admin email/password
npm run dev                      # http://localhost:8787 (uses a local D1 copy)
```

## Security

- Passwords use PBKDF2-SHA256 with a per-user salt.
- Session tokens are stored hashed. The session cookie is HttpOnly, Secure and SameSite=Lax.
- Every write request must be JSON with an `X-Nyxa: 1` header, which blocks cross-site form posts.
- Sign-in, sign-up, deposits, refunds, orders and tickets are rate-limited, with the counters kept in D1.
- Roles:
  - `admin`: everything.
  - `staff`: orders and tickets, and can view deposits and refunds.
  - `customer`: their own data only.
- Money moves only through `wallet_tx` ledger rows, inside atomic D1 batches. A unique index makes it impossible to credit the same deposit or refund twice.
- Logos must be PNG, JPEG or WebP, and the file signature is checked. SVG is refused.
- A strict CSP is set in `public/_headers`.

## Not included yet

- Email (verification, password reset, receipts).
- Automatic payment checks; all payments are verified by hand.
- Two-factor sign-in for admins.

## Layout

```
src/worker.js      API, auth, permissions, database setup
src/schema.js      tables, default settings, starter products
public/            frontend (index.html, app.js, styles.css, _headers)
wrangler.jsonc     Cloudflare config (assets + D1 binding)
```
