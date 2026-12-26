# The Desk — TikTok Shop CRM · Handoff

_Last updated: 2026-12-12_

Internal CRM for a Discord-based TikTok Shop account sales operation. Tracks every
buyer from ticket-opened → order → delivered → warranty, plus revenue, affiliates,
tasks, customers, and issues. Money is reconciled against **live Stripe**.

- **Live:** https://sharjeelcrm.vercel.app (gated by a 5-digit PIN)
- **Repo:** `aatirs7/sharjeelcrm` (branch `main`)
- **PIN:** `11005`

---

## 1. Stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | **Next.js 16.2.10** (App Router, Turbopack) | Middleware is renamed **`proxy.ts`**. `params`/`searchParams` are Promises. Bundled docs in `node_modules/next/dist/docs/`. |
| UI | React 19.2.4, TypeScript, **Tailwind v4** | `@theme inline` in `globals.css`. |
| Components | shadcn/ui on **`@base-ui/react`** (NOT Radix) | Use `render={<Button/>}` not `asChild`; `Select.onValueChange` yields `string \| null`. |
| DB | **Neon Postgres** + **Drizzle ORM** | `drizzle-orm/neon-http`. Migrations `0000`–`0004` in `/drizzle`. |
| Auth | **Shared 5-digit PIN** (`proxy.ts`) | No Clerk. See §5. |
| Money truth | **Stripe REST API** (no SDK) | `lib/stripe.ts`, read-only. |
| Discord | REST API (no SDK) | Hourly Vercel Cron poll + serverless button interactions. |
| Hosting | **Vercel Pro** + Vercel Cron | Deploy: `npx vercel --prod --yes`. |
| Fonts / theme | Bricolage Grotesque / Instrument Sans / JetBrains Mono, next-themes (dark default) | |

---

## 2. What the site does (by page)

- **`/` Dashboard** — revenue/AOV/refunds/awaiting-delivery + admin split cards
  (55/10/35). Money comes from Stripe when connected. Week/month toggle. Task inbox.
- **`/tickets`** — every Discord ticket as a row (renamed from "leads"). Type tabs
  (purchase / support / question), status + rep + referral-code filters, created time,
  **Email** column, quick-add. Row → `/tickets/[id]` detail with status flow + convert-to-order.
- **`/orders`, `/orders/[id]`** — order table + financial card (admin only) showing the
  full split, payment fields, mark-delivered, warranty dates, linked issues.
- **`/revenue`** — the money page. All figures derive from Stripe: revenue, the
  55/10/35 split, affiliate commissions, payment-method breakdown, and a **live Stripe
  section** (withdrawn / available / incoming / 30d volume, recent charges matched to
  tickets by email, recent payouts).
- **`/customers`, `/issues`, `/affiliates`, `/tasks`** — rollups, warranty state,
  replacement tracking, commission-owed, task inbox.

---

## 3. Money logic — **single source of truth: `lib/money.ts`**

Revenue splits **three ways**, and the three always sum to the exact price:

```
supplierPayoutCents = round(price * 0.55)   // supplier
serviceFeeCents     = round(price * 0.10)   // service / infrastructure
profitCents         = price - supplier - service   // 0.35, taken as remainder (no drift)
commissionCents     = affiliate ? round(price * rate) : 0
netProfitCents      = profit - commission
```

- Percentages live **only** in `lib/money.ts` (`SUPPLIER_SHARE` / `SERVICE_SHARE` /
  `PROFIT_SHARE` and the `*_PCT` label constants). Change them there and every label +
  computation updates. `splitRevenue()` applies the same split to an aggregate (Stripe gross).
- Stored per-order in the `orders` table (incl. new `service_fee_cents`, migration `0004`).
- **⚠️ Open business question (`TODO(sharjeel)` in the file):** commission is currently
  taken **out of the 35% profit**, off the **gross** price. Confirm with Sharjeel whether
  commission should instead come off gross *before* the split. Also confirm the default
  affiliate `commissionRate` (currently `0.10`).

> History: the split was **85/15** (straight from the original spec) until 2026-08-12,
> when it was changed to **55/10/35** at the user's request.

---

## 4. Stripe (`lib/stripe.ts`) — money truth

- Needs a **secret** (`sk_…`) or **restricted read** (`rk_…`) key in `STRIPE_SECRET_KEY`
  (or `STRIPE_TOKEN`). A publishable `pk_…` key is ignored — it can't read account data.
- Paginates all charges + payouts (10 pages / 1000 max each). Everything is derived:
  gross, month, week, 30d volume, refunds, and payout metrics:
  - **Already withdrawn** = payouts with status `paid` (landed in bank)
  - **Available to withdraw** = `balance.available`
  - **Incoming** = `balance.pending`
  - in-transit payouts (`pending`/`in_transit`) shown as a subtitle
- Charges are matched to tickets by **billing email** (Stripe) ↔ `leads.email` (CRM).
  Buyers rarely paste their email in Discord, so most matches require a rep to fill the
  email on the ticket manually. Two known unlinked charges exist.

---

### 4b. Buyer payments from the Discord ticket

- After the buyer picks a product from the ticket menu, the bot asks **Card (Stripe)** or
  **Crypto** (`pay:card:<channel>` / `pay:crypto:<channel>` buttons in
  `app/api/discord/interactions/route.ts`). The choice is stored on the deal
  (`leads.payment_method`, migration `0016`) and flows through to the order.
- **Ticket channels are numbered**, `ticket-<dealNumber>` (e.g. `ticket-10042`), not named
  after the buyer. The bot reserves the number from `deal_number_seq` via `nextDealNumber()`
  (`lib/leads-ingest.ts`) before creating the channel, then inserts the lead under that same
  number, so the Discord channel and the CRM `DEAL-####` always match.
- **Card:** with a full `sk_` key, `createCheckoutSession()` (`lib/stripe.ts`) creates a hosted
  Stripe Checkout link for the product price and the bot posts it in the ticket. The webhook
  `app/api/stripe/webhook/route.ts` (`checkout.session.completed`, signed with
  `STRIPE_WEBHOOK_SECRET`) then moves the deal to `payment_received`, stores the payment
  intent id, tells the buyer, and notifies staff. Without an `sk_` key (or on a Stripe
  error) the buyer is told staff will send a link, and staff are pinged.
- **Crypto:** wallets saved under **Settings → Payments** (`settings.cryptoAddresses`) are
  posted in the ticket with "reply with your tx hash". With none saved the buyer is told to
  wait and staff are pinged to reply with an address. Staff confirm with **Mark Paid**.

## 5. Auth — shared PIN gate

- `proxy.ts` redirects everything except `/login` and `/api/*` to the PIN screen.
- `/api/*` is intentionally exempt — those routes authenticate themselves
  (`CRON_SECRET`, Discord Ed25519 signature, `DISCORD_WEBHOOK_SECRET`) and are called by
  machines that can't type a PIN.
- Cookie (`crm_session`, httpOnly, 30-day) stores an **HMAC of the PIN**, never the PIN.
- PIN = `APP_PIN` (default `11005`); `APP_PIN_SECRET` salts the HMAC — change it to force
  re-login. Files: `lib/pin.ts`, `lib/actions/auth.ts`, `components/pin-form.tsx`,
  `app/login/page.tsx`. Lock button (sign-out) is in the nav.
- **⚠️ Limitation:** 5 digits, **no rate-limiting**. Stops casual access; would not stop a
  determined brute-forcer. Since the app exposes live Stripe balances + customer PII,
  consider adding lockout-after-N-failures if this is more than an internal tool.

---

## 6. Discord integration

- **Hourly poll** — `app/api/discord/poll/route.ts` (Vercel Cron `0 * * * *`). Finds
  ticket channels newer than a watermark (max ingested channel id), identifies the buyer
  (the non–Ticket-Tool member overwrite), extracts first message → interest, referral
  code, email, and ticket type; upserts a ticket via `lib/leads-ingest.ts`; posts staff
  tag buttons.
- **Button interactions** — `app/api/discord/interactions/route.ts`. Ed25519-verifies the
  signature, then tags the ticket (purchase/support/question) via `lib/ticket-tag.ts`.
- Tag buttons post to the **staff channel** (`STAFF_CHANNEL_ID`), never inside customer
  ticket channels.
- Classification is keyword-based (`lib/discord.ts` `classifyTicket`) — all 371 existing
  tickets came from one generic Ticket Tool panel, so type can only come from buyer text.
- `discord-bot/` holds standalone scripts: `audit.mjs`, `backfill.mjs` (`--write`), and an
  unused always-on `bot.mjs`. The serverless poll replaced the need for a 24/7 bot.

---

## 7. Environment variables

| Var | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | Neon (pooled, `?sslmode=require`) | Postgres |
| `APP_PIN` | self | 5-digit gate PIN (default `11005`) |
| `APP_PIN_SECRET` | self (`openssl rand -hex 32`) | HMAC salt for the session cookie |
| `CRON_SECRET` | self | Bearer for Vercel Cron routes |
| `STRIPE_SECRET_KEY` | Stripe (`sk_`/`rk_`) | live money; `sk_` also creates Checkout links |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook endpoint → `/api/stripe/webhook` | auto-marks card payments received |
| `BOT_TOKEN` | Discord bot | REST calls (poll) |
| `GUILD_ID` | Discord | server id |
| `STAFF_CHANNEL_ID` | Discord | where tag buttons post |
| `DISCORD_PUBLIC_KEY` | Discord | verify interaction signatures (must be 64 chars — beware CRLF) |
| `BOT_APP_ID` | Discord | app id |
| `DISCORD_WEBHOOK_SECRET` | self | shared secret for lead/ticket-tag endpoints |
| `CRYPTO_WALLETS_MIRROR` | copy of Settings crypto wallets (JSON) | lets the crypto cron check the chains without waking Neon. Set in production 2026-12-11. Update and redeploy whenever wallets change in Settings |

Set locally in `.env.local` (gitignored). `.env.example` documents each. On Vercel they're
set for production/preview/development. **Secrets go in env files only — never in chat.**

---

## 8. Commands

```bash
npm run dev            # local dev
npm run build          # production build (run before deploy)
npm run db:generate    # create a migration from schema.ts
npm run db:migrate     # apply migrations to Neon
npm run db:seed        # seed demo data
npx vercel --prod --yes   # deploy
```

Gotchas: after deleting/renaming a route, `rm -rf .next` before rebuilding (stale route
types). Turbopack **dev** can mis-order CSS variants — verify responsive layout against a
**production** build.

---

## 9. Open items

1. **Confirm the money model with Sharjeel** — the 55/10/35 split and whether affiliate
   commission comes off profit (current) or gross; default commission rate `0.10`.
   (`TODO(sharjeel)` in `lib/money.ts`.)
2. **PIN hardening** — add failed-attempt lockout if this becomes more than internal use.
3. **Email matching** — reps must enter buyer emails on tickets for Stripe charges to link;
   two known charges (Aiden Rubalcava / Mark McCabe) are currently unlinked.
4. Real delivery-proof file upload (currently a URL field).
5. ~~ETH wallet scan broken since 2026-11-24~~: fixed 2026-12-12, see the session log.
6. Ops "customer waiting" alerts on a quiet ticket can now arrive up to an hour late (see the
   session log for 2026-12-11). `replyHours` lives in the DB, so the gate can't see that deadline.

---

## 10. Session log

### 2026-12-26: Lava card checkout, live but switched off
- `lib/lava.ts`, `lib/lava-payments.ts`, `/api/lava/return/[leadId]`, `/api/lava/ops` (Bearer SQUARE_OPS_SECRET, modes products, probe, sweep). A ticket gets its own Lava page. It is marked paid only when Lava reports that payment id COMPLETED in dollars at exactly our price. Paid at another amount: staff are told once, the ticket stays.
- Off until the `lava` setting is `{ on: true, promoCode, offers: [{ productId, offerId, title }] }`. Only map a Lava product whose own page names what the buyer gets. Never the consultation offer 830a98f1.
- Before switching on: products and probe on production must answer $599 without a code and $589 with AA10.
- Migration 0033_lava (`leads.lava_checkouts`). The branch prime/partner-links also has an 0033 and an idx 33: renumber it to 0034 and idx 34 when it goes out. Its `when` is later on purpose, so it still runs. No drizzle snapshot was written for 0033_lava.
- Webhook `/api/lava/webhook` (`lib/lava-webhook.ts`): payment.success checks the ticket at once, a full refund or a chargeback marks the order, a partial refund only alerts staff. Events for payments not stored on a ticket are ignored. When no order holds the payment, Lava is asked to resend until the fifth delivery, then staff get an alert. It answers 401 to everything until `LAVA_WEBHOOK_SECRET` (the whsec_ string, NOT SET yet) is on the project and redeployed. Shahmir creates the webhook in the Lava dashboard. Not yet seen: a real Lava delivery.

### 2026-12-12: ETH wallet scan working again

Since 2026-11-24 every ETH scan failed: Blockscout's address endpoints answer 500 for the
shop's EVM wallet (internal-transactions always, the others most of the time, and its v1
API too). `scanEthereum` (`lib/crypto/chains.ts`) now reads Routescan's free
Etherscan-compatible API (`ETH_EXPLORER_API` overrides it). The internal-transactions
list is optional: if it fails, plain ETH and USDT are still scanned and a warning is
logged. Routescan gives no log index, so USDT keys (`<tx>:<logIndex>`) come from the
transaction receipt over RPC, which is the same key format as before.

Before the change, I made a read-only list of everything paid into the wallet since the ETH
scan started (`since` 2026-11-23 08:27Z). There were no ETH, internal ETH or USDT-ERC20
transfers in that window, and `crypto_payments` has never held an `eth` row, so there was
nothing to mark as seen and nothing could be double-counted. **No database write was made.**
The wallet did receive **USDC** (ERC-20): 900 on 2026-12-01 and 800 on 2026-12-03 (plus
older USDC and a lookalike spoof token). The CRM does not support USDC, so these were
never scanned; staff should check that they were credited by hand. Verified: tsc, eslint,
build; the new scan run live (0 items since the scan start, older ETH and the 2026-11-17
contract-sent ETH found when widened, the failed 2026-11-18 transfer excluded, USDT key and
amount checked against on-chain logs).

### 2026-12-11: Blitz return page and webhook racing on the customer insert

At 21:40:32Z the webhook's sweep and the return page recorded the same Blitz payment at
once; the webhook's `insert into customers` hit `customers_discord_username_unique` and
was logged as an error (the sale itself was recorded once). `lib/deal.ts` now inserts the
customer with `onConflictDoNothing` on the username and reads the winner's row. New
`recordOrderForLead` returns `{ orderId, created }` (`createOrderForLead` wraps it), and
`recordForLead` (`lib/square-payments.ts`) returns `already` without re-posting
"Payment received" when another path created the order first. One order per ticket was
already enforced by `orders_lead_id_unique`. Follow-up: the caller that loses the order
insert no longer repeats the delivery task, commission and rollups (the delivery task is
check-then-insert with no unique index, so doing it concurrently could add a second one),
and the commission insert is `onConflictDoNothing` on `commissions_order_id_unique`, so a
second call never errors or posts a second "Commission created". Verified by typecheck, lint and build only;
no test suite exists and the only DB is production, so the race was not reproduced.

### 2026-12-11: crons stop keeping Neon awake

Neon autosuspends after 5 idle minutes. The crypto and ops crons ran every 5 minutes and
both touched the DB on every run, so it never slept. Each now asks the outside service
first and touches the DB only when something is new.

- **Ops** (`app/api/cron/ops/route.ts`, `lib/ops/gate.ts`): one Discord call lists the
  channels; a full pass runs only if a `ticket-*` channel got a message or was opened in
  the last 12 minutes. Runs at UTC minute 0 to 4 always do a full pass, sharing the wake
  the hourly Discord poll causes anyway; they cover delays, refunds, chargebacks, snoozes,
  reminders and closed tickets. Nothing is lost by skipping: the pass compares each
  ticket's `last_message_id` with the stored one. The ops health alert now waits 2 hours
  (was 1) and the Operations page shows "stale" after 75 minutes (was 20).
- **Crypto** (`app/api/cron/crypto/route.ts`, `lib/crypto/precheck.ts`, checks in
  `lib/crypto/chains.ts`): reads wallets from `CRYPTO_WALLETS_MIRROR`, asks each chain
  whether anything arrived recently (BTC: last 6 blocks or unconfirmed; ETH/BSC/SOL: last
  20 minutes, BSC block range sized from measured block time) and runs the unchanged full
  scan only then, plus always at UTC minute 0 to 4. Cursors, `since` and the unique
  `(chain, tx, asset)` claim are untouched, so the hourly scan picks up anything a check
  missed and nothing is recorded twice. A failing check skips (the hourly scan records
  and alerts). No mirror means every run is a full scan, as before. The scan result
  now includes `walletMirror: match | mismatch | missing`.
- Verified: typecheck, lint, build; gates run against live Discord and chain APIs
  (activity and quiet paths, hourly slot, bad mirror falls back). There are no tests in
  this repo. Found the ETH scan failing since 2026-11-24 (open item 5).
