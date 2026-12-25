import { relations, sql } from 'drizzle-orm'
import {
  pgEnum,
  pgTable,
  text,
  integer,
  boolean,
  numeric,
  timestamp,
  date,
  uuid,
  jsonb,
  index,
  uniqueIndex,
  unique,
} from 'drizzle-orm/pg-core'

// Lost-deal reasons (spec §23), captured when a deal is cancelled.
export const lostReason = pgEnum('lost_reason', [
  'no_response',
  'too_expensive',
  'changed_mind',
  'payment_problem',
  'product_unavailable',
  'bought_elsewhere',
  'other',
])

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

// The deal pipeline (spec §6). A lead IS the deal — it carries the full
// lifecycle. Commission is created when a deal reaches `completed`.
export const leadStatus = pgEnum('lead_status', [
  'new_lead',
  'contacted',
  'product_selected',
  'waiting_payment',
  'payment_received',
  'fulfillment',
  'completed',
  'cancelled',
  'refunded',
  'disputed',
])

export const leadSource = pgEnum('lead_source', [
  'discord',
  'tiktok',
  'referral',
  'affiliate',
  'repeat',
  'direct',
  'telegram',
  'twitter',
  'existing',
  'other',
])

// Inventory item lifecycle (spec §32).
export const inventoryStatus = pgEnum('inventory_status', [
  'available',
  'reserved',
  'sold',
  'unavailable',
])

export const orderStatus = pgEnum('order_status', [
  'paid',
  'awaiting_delivery',
  'delivered',
  'closed',
  'refunded',
  'chargeback',
])

export const paymentStatus = pgEnum('payment_status', [
  'pending',
  'paid',
  'failed',
  'refunded',
  'chargeback',
])

export const paymentMethod = pgEnum('payment_method', [
  'paypal',
  'crypto',
  'zelle',
  'cashapp',
  'card',
  'other',
])

export const deliveryStatus = pgEnum('delivery_status', [
  'not_started',
  'in_progress',
  'delivered',
])

export const issueType = pgEnum('issue_type', [
  'login_issue',
  'account_banned',
  'not_as_described',
  'access_lost',
  'payout_hold',
  'other',
])

export const replacementStatus = pgEnum('replacement_status', [
  'none',
  'requested',
  'in_progress',
  'replaced',
  'refunded',
  'resolved',
])

export const taskType = pgEnum('task_type', [
  'follow_up',
  'delivery',
  'upload_proof',
  'buyer_confirmation',
  'warranty_expiry',
])

export const taskStatus = pgEnum('task_status', ['open', 'done', 'snoozed'])

// What a ticket is about — set by the bot tag buttons / classifier.
export const ticketType = pgEnum('ticket_type', ['purchase', 'support', 'question', 'other'])

export const riskStatus = pgEnum('risk_status', ['good', 'watch', 'high_risk', 'blocked'])

// --- v2 coach/affiliate enums ---
export const coachTier = pgEnum('coach_tier', ['bronze', 'silver', 'gold'])
export const coachStatus = pgEnum('coach_status', ['active', 'paused', 'banned'])
// Commission state machine (7-day hold-and-approve).
export const commissionStatus = pgEnum('commission_status', [
  'not_eligible',
  'pending',
  'approved',
  'paid',
  'cancelled',
  'reversed', // an already-paid commission whose sale was later refunded/disputed
])
export const payoutStatus = pgEnum('payout_status', ['pending', 'paid'])

// ---------------------------------------------------------------------------
// Shared column helpers
// ---------------------------------------------------------------------------

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

// ---------------------------------------------------------------------------
// reps — local admin/rep accounts. `id` is a stable string (Clerk removed).
// ---------------------------------------------------------------------------

export const reps = pgTable('reps', {
  id: text('id').primaryKey(),
  displayName: text('display_name'),
  email: text('email'),
  // 'admin' | 'worker'. admin sees money/coaches; workers handle deals only.
  role: text('role').notNull().default('worker'),
  active: boolean('active').notNull().default(true),
  discordUserId: text('discord_user_id'), // maps a Discord user to this worker (Claim)
  loginCodeHash: text('login_code_hash'), // HMAC of the worker's login code
  createdAt: createdAt(),
})

// ---------------------------------------------------------------------------
// coaches — affiliate/coach partners (evolved from the old `affiliates` table).
// Declared before orders (orders references it). Rollup counters are persisted.
// ---------------------------------------------------------------------------

export const coaches = pgTable('coaches', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  discordUsername: text('discord_username'),
  // Handle used for role names + the coach dashboard (e.g. "ishhy-printss").
  coachCode: text('coach_code').unique(),
  // Promo / discount code buyers cite (e.g. "ISHHY100"). Unique so codes map 1:1.
  promoCode: text('promo_code').unique(),
  trackingLink: text('tracking_link'),
  discordInviteLink: text('discord_invite_link'),
  leadRole: text('lead_role'),
  partnerRole: text('partner_role'),
  // Percent-mode rate. numeric returns as a string; see lib/money.ts.
  // TODO(sharjeel): confirm rate + whether commission comes off gross or profit.
  commissionRate: numeric('commission_rate', { precision: 5, scale: 4 }).notNull().default('0.10'),
  // A different flat commission for this coach, in cents (null = the default $100).
  commissionCents: integer('commission_cents'),
  tier: coachTier('tier').notNull().default('bronze'),
  payoutMethod: text('payout_method'),
  status: coachStatus('status').notNull().default('active'),
  // HMAC of the coach's login code, never the code itself. See lib/session.ts.
  loginCodeHash: text('login_code_hash'),
  discordUserId: text('discord_user_id'), // for Discord OAuth + self-referral checks
  referralClicks: integer('referral_clicks').notNull().default(0), // /ref/<code> hits
  // Persisted rollups (recomputed on order/commission mutations).
  referralsCount: integer('referrals_count').notNull().default(0),
  closedSalesCount: integer('closed_sales_count').notNull().default(0),
  revenueCents: integer('revenue_cents').notNull().default(0),
  commissionOwedCents: integer('commission_owed_cents').notNull().default(0),
  commissionPaidCents: integer('commission_paid_cents').notNull().default(0),
  notes: text('notes'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

// ---------------------------------------------------------------------------
// partner_invites: Discord invites that belong to one partner. Whoever joins
// with one of these codes was sent by that partner. A partner can have several.
// ---------------------------------------------------------------------------

export const partnerInvites = pgTable('partner_invites', {
  code: text('code').primaryKey(),
  coachId: uuid('coach_id')
    .notNull()
    .references(() => coaches.id),
  active: boolean('active').notNull().default(true), // false once Discord no longer has it
  // True for the invite the bot made for this partner's link. Older invites,
  // made by hand, still count but are never handed out (they also give a role).
  forLink: boolean('for_link').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [index('partner_invites_coach_idx').on(t.coachId)])

// One row per visit to a partner's link. No IP or other personal data.
export const referralClicks = pgTable('referral_clicks', {
  id: uuid('id').primaryKey().defaultRandom(),
  coachId: uuid('coach_id')
    .notNull()
    .references(() => coaches.id),
  country: text('country'), // two letters, from the hosting edge
  referrer: text('referrer'), // host name only
  createdAt: createdAt(),
}, (t) => [index('referral_clicks_coach_idx').on(t.coachId, t.createdAt)])

// ---------------------------------------------------------------------------
// customers — one row per buyer, keyed by discord username. Rollups persisted.
// ---------------------------------------------------------------------------

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    discordUsername: text('discord_username').notNull(),
    discordId: text('discord_id'), // stable Discord user id (repeat recognition §30)
    email: text('email'), // billing email (matches Stripe + the ticket's email)
    avatarUrl: text('avatar_url'),
    displayName: text('display_name'),
    totalOrders: integer('total_orders').notNull().default(0),
    totalSpentCents: integer('total_spent_cents').notNull().default(0),
    lastPurchaseAt: timestamp('last_purchase_at', { withTimezone: true }),
    riskStatus: riskStatus('risk_status').notNull().default('good'),
    notes: text('notes'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('customers_discord_username_unique').on(t.discordUsername)]
)

// ---------------------------------------------------------------------------
// leads — pre-payment pipeline.
// ---------------------------------------------------------------------------

export const leads = pgTable('leads', {
  id: uuid('id').primaryKey().defaultRandom(),
  // Human deal id: displayed as DEAL-<number>. Backed by a Postgres sequence
  // starting at 10001 (see migration). Shared across CRM / Discord / records.
  dealNumber: integer('deal_number')
    .notNull()
    .unique()
    .default(sql`nextval('deal_number_seq'::regclass)`),
  discordUsername: text('discord_username').notNull(),
  discordUserId: text('discord_user_id'), // buyer's Discord user id (for role provisioning)
  ticketLink: text('ticket_link'),
  discordChannelId: text('discord_channel_id'), // filled by the poll cron
  routeCategory: text('route_category'), // SHOP|BUNDLE|COACH|PARTNER|SUPPORT keyword tag
  source: leadSource('source').notNull().default('discord'),
  ticketType: ticketType('ticket_type'), // purchase | support | question — for tabs
  email: text('email'), // buyer email — matches Stripe charge billing email
  referralCode: text('referral_code'), // raw code the buyer cited (attribution signal)
  // Resolved attribution (set at ingest when the code matches a coach's promo code).
  sourceCoachId: uuid('source_coach_id').references(() => coaches.id),
  promoCodeUsed: text('promo_code_used'), // the matched promo code, snapshot
  // How the coach above was found: 'link' (the partner invite the buyer joined
  // with) or 'promo'. A link never sets promoCodeUsed, because that is what
  // gives the buyer the promo discount.
  referralSource: text('referral_source'),
  // The partner invite the buyer joined with, and when it was looked up (null
  // = not looked up yet, so the hourly poll or the sale tries again).
  referralInvite: text('referral_invite'),
  referralCheckedAt: timestamp('referral_checked_at', { withTimezone: true }),
  interest: text('interest'),
  budgetCents: integer('budget_cents'),
  productId: uuid('product_id').references(() => products.id), // selected in the ticket menu
  // How the buyer chose to pay in the ticket (card = Stripe checkout, crypto = wallet transfer).
  paymentMethod: paymentMethod('payment_method'),
  paymentLink: text('payment_link'), // Stripe checkout url when card was chosen
  paymentRef: text('payment_ref'), // Stripe payment intent / charge id, or crypto tx hash
  stripeSessionId: text('stripe_session_id'), // checkout session, matched by the webhook
  // Blitz card checkout for this ticket: its order id and the exact amount we
  // asked for. A payment only counts when Blitz reports this order PAID for
  // exactly this amount (see lib/blitz-payments.ts).
  blitzOrderId: text('blitz_order_id'),
  blitzAmountCents: integer('blitz_amount_cents'),
  // Earlier Blitz checkouts on this ticket (a new link replaced them). A buyer
  // can still pay an old link, so these are checked too. Newest last, max 5.
  blitzPriorCheckouts: jsonb('blitz_prior_checkouts').$type<{ id: string; amountCents: number }[]>().notNull().default([]),
  // When the away (out of hours) message was posted in this ticket. Set once, so a
  // re-run or a reopened channel never posts it twice.
  awayPostedAt: timestamp('away_posted_at', { withTimezone: true }),
  firstResponseAt: timestamp('first_response_at', { withTimezone: true }), // SLA tracking §36
  slaAlerted: boolean('sla_alerted').notNull().default(false),
  status: leadStatus('status').notNull().default('new_lead'),
  lostReason: lostReason('lost_reason'), // set when cancelled (spec §23)
  assignedRepId: text('assigned_rep_id').references(() => reps.id),
  lastContactAt: timestamp('last_contact_at', { withTimezone: true }),
  nextFollowUpAt: timestamp('next_follow_up_at', { withTimezone: true }),
  notes: text('notes'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

// ---------------------------------------------------------------------------
// orders — post-payment fulfillment. Money computed on write (lib/money.ts).
// ---------------------------------------------------------------------------

export const orders = pgTable('orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  leadId: uuid('lead_id').references(() => leads.id), // origin lead, nullable
  customerId: uuid('customer_id')
    .notNull()
    .references(() => customers.id),
  // Locked attribution — copied from the lead at paid time, authoritative for credit.
  sourceCoachId: uuid('source_coach_id').references(() => coaches.id), // nullable
  promoCodeUsed: text('promo_code_used'), // snapshot of the code that earned credit
  package: text('package').notNull(),
  priceCents: integer('price_cents').notNull(),
  supplierPayoutCents: integer('supplier_payout_cents').notNull(),
  serviceFeeCents: integer('service_fee_cents').notNull().default(0),
  profitCents: integer('profit_cents').notNull(),
  commissionCents: integer('commission_cents').notNull().default(0),
  netProfitCents: integer('net_profit_cents'),
  paymentMethod: paymentMethod('payment_method'),
  paymentLink: text('payment_link'),
  paymentStatus: paymentStatus('payment_status').notNull().default('pending'),
  transactionId: text('transaction_id'), // Stripe charge id when recorded
  paidAt: timestamp('paid_at', { withTimezone: true }),
  deliveryStatus: deliveryStatus('delivery_status').notNull().default('not_started'),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  deliveryProofUrl: text('delivery_proof_url'),
  buyerConfirmed: boolean('buyer_confirmed').notNull().default(false),
  buyerConfirmedAt: timestamp('buyer_confirmed_at', { withTimezone: true }),
  warrantyDays: integer('warranty_days').notNull().default(30),
  warrantyStart: timestamp('warranty_start', { withTimezone: true }),
  warrantyEnd: timestamp('warranty_end', { withTimezone: true }),
  // Post-sale review + referral prompt is sent a couple of days after the deal
  // (not immediately). `vouchDueAt` is when it becomes eligible; `vouchPostedAt`
  // is set once the daily sweep has delivered it. Null due = never scheduled.
  vouchDueAt: timestamp('vouch_due_at', { withTimezone: true }),
  vouchPostedAt: timestamp('vouch_posted_at', { withTimezone: true }),
  status: orderStatus('status').notNull().default('paid'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  // One ticket is one sale: two payment paths racing (Blitz return page and
  // webhook, Mark Paid and a card webhook) can't create two orders.
  uniqueIndex('orders_lead_id_unique').on(t.leadId).where(sql`${t.leadId} is not null`),
])

// ---------------------------------------------------------------------------
// payouts — a 7-day batch of a coach's approved commissions. Declared before
// commissions (commissions references payouts).
// ---------------------------------------------------------------------------

export const payouts = pgTable('payouts', {
  id: uuid('id').primaryKey().defaultRandom(),
  coachId: uuid('coach_id')
    .notNull()
    .references(() => coaches.id),
  periodStart: date('period_start'),
  periodEnd: date('period_end'),
  buyerCount: integer('buyer_count').notNull().default(0),
  totalCents: integer('total_cents').notNull().default(0),
  status: payoutStatus('status').notNull().default('pending'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  method: text('method'),
  transactionRef: text('transaction_ref'), // id or proof url
  notes: text('notes'),
  paidBy: text('paid_by'), // the staff member who recorded the payment
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

// ---------------------------------------------------------------------------
// commissions — one row per attributed sale. This is the state machine.
// ---------------------------------------------------------------------------

export const commissions = pgTable('commissions', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id')
    .notNull()
    .unique()
    .references(() => orders.id),
  coachId: uuid('coach_id')
    .notNull()
    .references(() => coaches.id),
  // Provisional at pending; frozen at approval.
  amountCents: integer('amount_cents').notNull().default(0),
  status: commissionStatus('status').notNull().default('pending'),
  eligibleAt: timestamp('eligible_at', { withTimezone: true }), // = order.paidAt + 7d
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelReason: text('cancel_reason'), // 'refund' | 'chargeback'
  // Set when a PAID commission is reversed by a later refund/dispute — the money
  // already went out, so an admin must review/claw back (spec §13).
  needsReview: boolean('needs_review').notNull().default(false),
  // How a reversed, already-paid commission was settled: recovered | written_off | deducted
  reviewResolution: text('review_resolution'),
  reviewedBy: text('reviewed_by'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewNote: text('review_note'),
  tierAtApproval: coachTier('tier_at_approval'), // snapshot
  payoutId: uuid('payout_id').references(() => payouts.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

// commission_adjustments — manual bonus / deduction / clawback lines. Signed
// cents. Open (no payout_id, not voided) lines are added to the partner's next
// payout; the payout claims them atomically.
export const commissionAdjustments = pgTable('commission_adjustments', {
  id: uuid('id').primaryKey().defaultRandom(),
  coachId: uuid('coach_id')
    .notNull()
    .references(() => coaches.id),
  amountCents: integer('amount_cents').notNull(), // + bonus, - deduction / clawback
  kind: text('kind').notNull(), // bonus | deduction | clawback
  reason: text('reason').notNull(), // staff only, never shown to the partner
  commissionId: uuid('commission_id').references(() => commissions.id), // the reversed sale, for clawbacks
  createdBy: text('created_by').notNull(),
  createdAt: createdAt(),
  payoutId: uuid('payout_id').references(() => payouts.id),
  voidedAt: timestamp('voided_at', { withTimezone: true }),
  voidedBy: text('voided_by'),
})

// ---------------------------------------------------------------------------
// coach_content — per-coach content tracking (mostly manual entry).
// ---------------------------------------------------------------------------

// coach_achievements — unlocked gamification milestones (spec §19).
export const coachAchievements = pgTable(
  'coach_achievements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    coachId: uuid('coach_id')
      .notNull()
      .references(() => coaches.id),
    key: text('key').notNull(), // first_sale | five | ten | twenty_five | fifty | hundred
    unlockedAt: timestamp('unlocked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('coach_achievements_coach_key_unique').on(t.coachId, t.key)]
)

export const coachContent = pgTable('coach_content', {
  id: uuid('id').primaryKey().defaultRandom(),
  coachId: uuid('coach_id')
    .notNull()
    .references(() => coaches.id),
  videoLink: text('video_link'),
  views: integer('views').notNull().default(0),
  comments: integer('comments').notNull().default(0),
  dms: integer('dms').notNull().default(0),
  leadsGenerated: integer('leads_generated').notNull().default(0),
  ticketsOpened: integer('tickets_opened').notNull().default(0),
  buyers: integer('buyers').notNull().default(0),
  revenueCents: integer('revenue_cents').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

// ---------------------------------------------------------------------------
// issues — warranty / replacement tracking. One order → many issues.
// ---------------------------------------------------------------------------

export const issues = pgTable('issues', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => orders.id),
  issueType: issueType('issue_type'),
  openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
  warrantyValidAtOpen: boolean('warranty_valid_at_open'), // snapshot at open time
  replacementStatus: replacementStatus('replacement_status').notNull().default('none'),
  resolutionNotes: text('resolution_notes'),
  proofUrl: text('proof_url'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

// ---------------------------------------------------------------------------
// tasks — the rep action inbox; every automation reminder lands here.
// ---------------------------------------------------------------------------

export const tasks = pgTable('tasks', {
  id: uuid('id').primaryKey().defaultRandom(),
  type: taskType('type'),
  status: taskStatus('status').notNull().default('open'),
  title: text('title'),
  dueAt: timestamp('due_at', { withTimezone: true }),
  leadId: uuid('lead_id').references(() => leads.id),
  orderId: uuid('order_id').references(() => orders.id),
  assignedRepId: text('assigned_rep_id').references(() => reps.id),
  createdAt: createdAt(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
})

// ---------------------------------------------------------------------------
// audit_logs — every sensitive admin/worker action (spec §39). Append-only.
// ---------------------------------------------------------------------------

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorId: text('actor_id'), // rep id, coach id, or null for 'system'
  actorRole: text('actor_role'), // admin | worker | coach | system
  action: text('action').notNull(), // e.g. 'deal.status', 'commission.approve', 'referral.change'
  entity: text('entity'), // 'deal' | 'commission' | 'coach' | 'payout' | ...
  entityRef: text('entity_ref'), // human ref, e.g. DEAL-10428
  summary: text('summary').notNull(), // one-line human description
  meta: jsonb('meta'), // { before, after, ... }
  createdAt: createdAt(),
})

// ---------------------------------------------------------------------------
// settings — configurable business rules (spec §17/§30/§40). Key/value.
// ---------------------------------------------------------------------------

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value'),
  updatedAt: updatedAt(),
})

// ---------------------------------------------------------------------------
// push_subscriptions — Web Push endpoints for the installed admin PWA, so the
// owner's phone is pushed on new tickets, payments, and other admin alerts.
// One row per device, keyed by its unique push endpoint.
// ---------------------------------------------------------------------------

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: createdAt(),
})

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect

// ---------------------------------------------------------------------------
// leaderboard_months — archived monthly standings + rewards (spec §17).
// ---------------------------------------------------------------------------

export const leaderboardMonths = pgTable('leaderboard_months', {
  id: uuid('id').primaryKey().defaultRandom(),
  month: text('month').notNull().unique(), // 'YYYY-MM'
  standings: jsonb('standings'), // [{ rank, coachId, name, buyers, rewardCents }]
  finalizedAt: timestamp('finalized_at', { withTimezone: true }).notNull().defaultNow(),
})

// ---------------------------------------------------------------------------
// products — catalog shown in the ticket menu + tagged on deals (spec §31).
// ---------------------------------------------------------------------------

export const products = pgTable('products', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  category: text('category'),
  priceCents: integer('price_cents').notNull().default(0),
  active: boolean('active').notNull().default(true),
  description: text('description'),
  notes: text('notes'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

// ---------------------------------------------------------------------------
// payout_requests — a coach asks to be paid; admin approves/rejects (spec §28).
// ---------------------------------------------------------------------------

export const payoutRequests = pgTable('payout_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  coachId: uuid('coach_id')
    .notNull()
    .references(() => coaches.id),
  amountCents: integer('amount_cents').notNull().default(0),
  status: text('status').notNull().default('pending'), // pending | approved | rejected | paid
  note: text('note'),
  payoutId: uuid('payout_id').references(() => payouts.id),
  createdAt: createdAt(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
})

// ---------------------------------------------------------------------------
// fraud_flags — suspicious activity for admin review, never auto-ban (spec §29).
// ---------------------------------------------------------------------------

export const fraudFlags = pgTable('fraud_flags', {
  id: uuid('id').primaryKey().defaultRandom(),
  type: text('type').notNull(), // self_referral | duplicate_id | rapid_referrals | repeat_refunder | attribution_churn
  coachId: uuid('coach_id').references(() => coaches.id),
  customerId: uuid('customer_id').references(() => customers.id),
  detail: text('detail').notNull(),
  refKey: text('ref_key').unique(), // dedupe key so the sweep doesn't re-flag
  status: text('status').notNull().default('open'), // open | reviewed | dismissed
  createdAt: createdAt(),
})

// ---------------------------------------------------------------------------
// inventory_items — trackable stock for digital products (spec §32). Sensitive
// credentials stay here, never exposed in Discord logs.
// ---------------------------------------------------------------------------

export const inventoryItems = pgTable('inventory_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  productId: uuid('product_id').references(() => products.id),
  label: text('label').notNull(), // e.g. "USA Shop #A-102"
  status: inventoryStatus('status').notNull().default('available'),
  credentials: text('credentials'), // sensitive; admin-only
  orderId: uuid('order_id').references(() => orders.id), // assigned deal, if any
  notes: text('notes'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------

export const repsRelations = relations(reps, ({ many }) => ({
  leads: many(leads),
  tasks: many(tasks),
}))

export const leadsRelations = relations(leads, ({ one, many }) => ({
  assignedRep: one(reps, { fields: [leads.assignedRepId], references: [reps.id] }),
  sourceCoach: one(coaches, { fields: [leads.sourceCoachId], references: [coaches.id] }),
  orders: many(orders),
  tasks: many(tasks),
}))

export const customersRelations = relations(customers, ({ many }) => ({
  orders: many(orders),
}))

export const coachesRelations = relations(coaches, ({ many }) => ({
  orders: many(orders),
  commissions: many(commissions),
  payouts: many(payouts),
  content: many(coachContent),
}))

export const ordersRelations = relations(orders, ({ one, many }) => ({
  lead: one(leads, { fields: [orders.leadId], references: [leads.id] }),
  customer: one(customers, { fields: [orders.customerId], references: [customers.id] }),
  sourceCoach: one(coaches, { fields: [orders.sourceCoachId], references: [coaches.id] }),
  commission: one(commissions, { fields: [orders.id], references: [commissions.orderId] }),
  issues: many(issues),
  tasks: many(tasks),
}))

export const commissionsRelations = relations(commissions, ({ one }) => ({
  order: one(orders, { fields: [commissions.orderId], references: [orders.id] }),
  coach: one(coaches, { fields: [commissions.coachId], references: [coaches.id] }),
  payout: one(payouts, { fields: [commissions.payoutId], references: [payouts.id] }),
}))

export const payoutsRelations = relations(payouts, ({ one, many }) => ({
  coach: one(coaches, { fields: [payouts.coachId], references: [coaches.id] }),
  commissions: many(commissions),
}))

export const coachContentRelations = relations(coachContent, ({ one }) => ({
  coach: one(coaches, { fields: [coachContent.coachId], references: [coaches.id] }),
}))

export const issuesRelations = relations(issues, ({ one }) => ({
  order: one(orders, { fields: [issues.orderId], references: [orders.id] }),
}))

export const tasksRelations = relations(tasks, ({ one }) => ({
  lead: one(leads, { fields: [tasks.leadId], references: [leads.id] }),
  order: one(orders, { fields: [tasks.orderId], references: [orders.id] }),
  assignedRep: one(reps, { fields: [tasks.assignedRepId], references: [reps.id] }),
}))

// ---------------------------------------------------------------------------
// Inferred types
// ---------------------------------------------------------------------------

export type Rep = typeof reps.$inferSelect
export type Lead = typeof leads.$inferSelect
export type NewLead = typeof leads.$inferInsert
export type Customer = typeof customers.$inferSelect
export type Order = typeof orders.$inferSelect
export type NewOrder = typeof orders.$inferInsert
export type Issue = typeof issues.$inferSelect
export type Coach = typeof coaches.$inferSelect
export type NewCoach = typeof coaches.$inferInsert
export type Commission = typeof commissions.$inferSelect
export type NewCommission = typeof commissions.$inferInsert
export type Payout = typeof payouts.$inferSelect
export type NewPayout = typeof payouts.$inferInsert
export type CoachContent = typeof coachContent.$inferSelect
export type Task = typeof tasks.$inferSelect
export type NewTask = typeof tasks.$inferInsert
export type AuditLog = typeof auditLogs.$inferSelect
export type Setting = typeof settings.$inferSelect
export type LeaderboardMonth = typeof leaderboardMonths.$inferSelect
export type Product = typeof products.$inferSelect
export type NewProduct = typeof products.$inferInsert
export type InventoryItem = typeof inventoryItems.$inferSelect
export type PayoutRequest = typeof payoutRequests.$inferSelect
export type FraudFlag = typeof fraudFlags.$inferSelect

// ---------------------------------------------------------------------------
// blitz_ledger — what the CRM can't read from Blitz: bank withdrawals and
// balance checks (the balance staff saw in Blitz at a moment). The Blitz API
// has no balance or withdrawal endpoint, so these are entered by an admin and
// the CRM keeps a running balance from them plus confirmed Blitz sales.
// ---------------------------------------------------------------------------

export const blitzLedger = pgTable('blitz_ledger', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(), // withdrawal | balance_check
  amountCents: integer('amount_cents').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  note: text('note'),
  createdBy: text('created_by'),
  createdAt: createdAt(),
})

// ---------------------------------------------------------------------------
// ticket_transcripts — a copy of a Discord ticket's chat, saved right before
// the idle-ticket cleanup deletes the channel, so delivered logins and the
// conversation survive. Admin-only: these can contain account credentials.
// ---------------------------------------------------------------------------

export const ticketTranscripts = pgTable('ticket_transcripts', {
  id: uuid('id').primaryKey().defaultRandom(),
  channelId: text('channel_id').notNull().unique(),
  channelName: text('channel_name').notNull(),
  leadId: uuid('lead_id').references(() => leads.id),
  buyerDiscordId: text('buyer_discord_id'),
  // [{ at, authorId, author, bot, content, attachments: [filename] }], oldest first
  messages: jsonb('messages').notNull(),
  messageCount: integer('message_count').notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }).notNull().defaultNow(),
})

// ---------------------------------------------------------------------------
// Crypto auto-confirm (lib/crypto). When a buyer picks crypto the bot quotes
// an exact amount per coin that no other open order shares; a scanner watches
// the shop's wallets and a payment of exactly that amount confirms the deal.
// ---------------------------------------------------------------------------

export const cryptoQuotes = pgTable(
  'crypto_quotes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leadId: uuid('lead_id').notNull().references(() => leads.id),
    asset: text('asset').notNull(), // BTC | ETH | USDT | SOL
    // Exact amount in the asset's base unit: sats, wei, USDT micro-units (6
    // decimals on every chain), lamports. Stored as a decimal string.
    amountUnits: text('amount_units').notNull(),
    usdCents: integer('usd_cents').notNull(), // what this quote is worth; recorded as the sale
    tagCents: integer('tag_cents').notNull(), // taken off the price to make the amount unique
    rateUsd: text('rate_usd'), // coin price used (null for USDT)
    status: text('status').notNull().default('open'), // open | expired | paid | cancelled | replaced
    expiresAt: timestamp('expires_at', { withTimezone: true }), // null = no price risk (USDT)
    paidTx: text('paid_tx'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('crypto_quotes_open_amount').on(t.asset, t.amountUnits).where(sql`status = 'open'`),
  ]
)

export const cryptoPayments = pgTable(
  'crypto_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    chain: text('chain').notNull(), // btc | eth | bsc | sol
    txHash: text('tx_hash').notNull(),
    asset: text('asset').notNull(),
    amountUnits: text('amount_units').notNull(),
    blockTime: timestamp('block_time', { withTimezone: true }).notNull(),
    // matched | unmatched | late | duplicate | ignored (dust/spam) | already_paid
    status: text('status').notNull(),
    quoteId: uuid('quote_id').references(() => cryptoQuotes.id),
    leadId: uuid('lead_id').references(() => leads.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('crypto_payments_tx').on(t.chain, t.txHash, t.asset)]
)

export const cryptoScanState = pgTable('crypto_scan_state', {
  chain: text('chain').primaryKey(),
  since: timestamp('since', { withTimezone: true }).notNull(), // payments before this are history, never matched
  cursor: text('cursor'), // last block (bsc) or newest signature (sol) scanned
  lastOkAt: timestamp('last_ok_at', { withTimezone: true }),
  lastError: text('last_error'),
  alertedAt: timestamp('alerted_at', { withTimezone: true }),
})

// ---------------------------------------------------------------------------
// ticket_idle_notices — the idle-ticket cleanup's memory: the "closes in 48
// hours" warning posted in a quiet ticket (kind 'warning', with its message id,
// so any reply after it cancels the close), or the last time staff were pinged
// about a customer left waiting (kind 'staff_ping').
// ---------------------------------------------------------------------------

export const ticketIdleNotices = pgTable('ticket_idle_notices', {
  channelId: text('channel_id').primaryKey(),
  kind: text('kind').notNull(), // warning | staff_ping
  messageId: text('message_id'),
  notedAt: timestamp('noted_at', { withTimezone: true }).notNull().defaultNow(),
})

// ---------------------------------------------------------------------------
// Operations: the watcher's per-ticket read position, the list of things that
// need attention, and a log of everything done to them (see lib/ops/*).
// Raw chat is never stored here; only ids, times and short labels.
// ---------------------------------------------------------------------------

export const opsTicketScans = pgTable('ops_ticket_scans', {
  channelId: text('channel_id').primaryKey(),
  channelName: text('channel_name').notNull(),
  leadId: uuid('lead_id').references(() => leads.id),
  lastMessageId: text('last_message_id'), // newest message already read
  lastSide: text('last_side'), // customer | staff | null
  waitingSince: timestamp('waiting_since', { withTimezone: true }),
  waitingIds: jsonb('waiting_ids').$type<string[]>().notNull().default([]),
  probablyDone: boolean('probably_done').notNull().default(false),
  customerUnknown: boolean('customer_unknown').notNull().default(false),
  // First message that looked like an account hand-over (login details), so a
  // deal can be marked delivered with the real date.
  handoverAt: timestamp('handover_at', { withTimezone: true }),
  handoverMessageId: text('handover_message_id'),
  // Replies sent from the CRM (posted by the bot, but they are staff replies).
  sentIds: jsonb('sent_ids').$type<string[]>().notNull().default([]),
  scannedAt: timestamp('scanned_at', { withTimezone: true }).notNull().defaultNow(),
})

export const opsItems = pgTable('ops_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  // One row per problem: 'waiting:<channelId>', 'delay:<orderId>',
  // 'delivery:<orderId>', 'payment:<orderId>'.
  key: text('key').notNull().unique(),
  kind: text('kind').notNull(), // customer_waiting | delayed_order | unmarked_delivery | payment_problem
  status: text('status').notNull().default('open'), // open | escalated | snoozed | resolved
  leadId: uuid('lead_id').references(() => leads.id),
  orderId: uuid('order_id').references(() => orders.id),
  channelId: text('channel_id'),
  channelName: text('channel_name'),
  since: timestamp('since', { withTimezone: true }).notNull(), // when the problem started
  // Created on the first run (or for something that was already old then):
  // shown, never alerted.
  baseline: boolean('baseline').notNull().default(false),
  // AI labels (never decide whether an item exists).
  category: text('category'),
  urgency: text('urgency'), // low | normal | high | urgent
  summary: text('summary'),
  needsReply: boolean('needs_reply'),
  aiForMessageId: text('ai_for_message_id'), // newest customer message the labels/draft are based on
  aiError: text('ai_error'),
  draftText: text('draft_text'),
  draftNextStep: text('draft_next_step'),
  draftReason: text('draft_reason'),
  draftEscalate: boolean('draft_escalate'),
  // Knowledge base articles the draft relied on (ids, checked against the approved set).
  draftSources: jsonb('draft_sources').$type<string[]>().notNull().default([]),
  draftedAt: timestamp('drafted_at', { withTimezone: true }),
  alertedAt: timestamp('alerted_at', { withTimezone: true }),
  alertCount: integer('alert_count').notNull().default(0),
  sendingAt: timestamp('sending_at', { withTimezone: true }), // claim while a reply is being sent
  snoozedUntil: timestamp('snoozed_until', { withTimezone: true }),
  escalatedAt: timestamp('escalated_at', { withTimezone: true }),
  escalatedBy: text('escalated_by'),
  escalationNote: text('escalation_note'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedBy: text('resolved_by'), // a person, or 'system'
  resolution: text('resolution'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const opsEvents = pgTable('ops_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').references(() => opsItems.id),
  action: text('action').notNull(), // opened | reopened | resolved | drafted | sent | escalated | snoozed | delivered | alerted | ai_error
  actor: text('actor').notNull(), // display name, or 'system' / 'ai'
  detail: jsonb('detail'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
})

// ---------------------------------------------------------------------------
// ai_usage — one row per Claude API call, so the cost can be billed to the
// client. Cost is worked out when recorded, in millionths of a dollar.
// ---------------------------------------------------------------------------

export const aiUsage = pgTable('ai_usage', {
  id: uuid('id').primaryKey().defaultRandom(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  feature: text('feature').notNull(), // triage | draft | assistant | partner_message | testing
  model: text('model').notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
  cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
  costMicros: integer('cost_micros').notNull().default(0),
  ok: boolean('ok').notNull().default(true),
})

// ---------------------------------------------------------------------------
// Partner Hub: management on top of `coaches` (a partner IS a coach row).
// Commissions and payouts stay in their existing tables; nothing here holds
// money. `coaches.status` still decides login and commission (active, paused,
// banned); `hubStatus` is the relationship stage and never changes access.
// ---------------------------------------------------------------------------

export interface PartnerSocials {
  tiktok?: string
  instagram?: string
  youtube?: string
  x?: string
  facebook?: string
  discord?: string
  skool?: string
  website?: string
  linktree?: string
}

export interface ContentRequirement {
  platform: string // tiktok | instagram | youtube | live | other
  count: number // per month
}

export const partnerProfiles = pgTable('partner_profiles', {
  coachId: uuid('coach_id')
    .primaryKey()
    .references(() => coaches.id),
  fullName: text('full_name'),
  email: text('email'),
  country: text('country'),
  businessName: text('business_name'),
  category: text('category'), // coach | creator | affiliate | community | agency | other
  hubStatus: text('hub_status').notNull().default('active'), // new | onboarding | active | needs_attention | inactive | contract_expired
  partnerTier: text('partner_tier').notNull().default('affiliate'), // affiliate | creator | premium | strategic
  managerRepId: text('manager_rep_id').references(() => reps.id),
  socials: jsonb('socials').$type<PartnerSocials>().notNull().default({}),
  linkInBioStatus: text('link_in_bio_status').notNull().default('not_required'), // verified | not_found | needs_review | not_required
  linkInBioCheckedAt: timestamp('link_in_bio_checked_at', { withTimezone: true }),
  linkInBioSource: text('link_in_bio_source'),
  requirements: jsonb('requirements').$type<ContentRequirement[]>().notNull().default([]),
  rewardEligible: boolean('reward_eligible').notNull().default(false),
  rewardTerms: text('reward_terms'),
  partnershipStart: date('partnership_start'),
  contractStart: date('contract_start'),
  contractEnd: date('contract_end'),
  nextReview: date('next_review'),
  specialTerms: text('special_terms'),
  agreementText: text('agreement_text'),
  scheduleA: text('schedule_a'), // commission, content and reward terms that sit under the agreement
  agreementFileId: uuid('agreement_file_id'), // signed copy, partner_files
  agreementVersion: integer('agreement_version').notNull().default(0),
  agreementAcceptedAt: timestamp('agreement_accepted_at', { withTimezone: true }),
  agreementAcceptedText: text('agreement_accepted_text'), // exactly what they accepted
  lastContactAt: timestamp('last_contact_at', { withTimezone: true }),
  nextFollowUp: date('next_follow_up'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/** Uploaded agreement files (signed PDFs, scans). Kept in the database, base64, max 3 MB. */
export const partnerFiles = pgTable('partner_files', {
  id: uuid('id').primaryKey().defaultRandom(),
  coachId: uuid('coach_id')
    .notNull()
    .references(() => coaches.id),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  dataB64: text('data_b64').notNull(),
  uploadedBy: text('uploaded_by').notNull(),
  createdAt: createdAt(),
})

/** Every saved change to a partner's agreement, Schedule A, dates or file. Never edited or deleted. */
export const partnerAgreementVersions = pgTable(
  'partner_agreement_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    coachId: uuid('coach_id')
      .notNull()
      .references(() => coaches.id),
    version: integer('version').notNull(),
    agreementText: text('agreement_text'),
    scheduleA: text('schedule_a'),
    specialTerms: text('special_terms'),
    contractStart: date('contract_start'),
    contractEnd: date('contract_end'),
    fileId: uuid('file_id'),
    changeNote: text('change_note'),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique('partner_agreement_versions_coach_version_unique').on(t.coachId, t.version)],
)

export const partnerContent = pgTable(
  'partner_content',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    coachId: uuid('coach_id')
      .notNull()
      .references(() => coaches.id),
    platform: text('platform').notNull(),
    url: text('url').notNull(),
    urlKey: text('url_key').notNull(), // normalised, for duplicate checks
    publishedOn: date('published_on'),
    description: text('description'),
    campaign: text('campaign'),
    screenshotUrl: text('screenshot_url'),
    notes: text('notes'),
    status: text('status').notNull().default('submitted'), // submitted | approved | rejected | needs_correction
    feedback: text('feedback'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    submittedBy: text('submitted_by').notNull().default('partner'), // partner | staff
    createdAt: createdAt(),
  },
  (t) => [unique('partner_content_url_key_unique').on(t.urlKey)],
)

export const partnerRewards = pgTable(
  'partner_rewards',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    coachId: uuid('coach_id')
      .notNull()
      .references(() => coaches.id),
    month: text('month').notNull(), // YYYY-MM, New York time
    status: text('status').notNull().default('eligible'), // eligible | approved | issued | redeemed | rejected | expired
    package: text('package'),
    costCents: integer('cost_cents'),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    notes: text('notes'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('partner_rewards_coach_month_unique').on(t.coachId, t.month)],
)

export const partnerNotes = pgTable('partner_notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  coachId: uuid('coach_id')
    .notNull()
    .references(() => coaches.id),
  kind: text('kind').notNull().default('note'), // note | call | message | payment | content | contract | system
  body: text('body').notNull(),
  author: text('author').notNull(),
  createdAt: createdAt(),
})

export const partnerTasks = pgTable('partner_tasks', {
  id: uuid('id').primaryKey().defaultRandom(),
  coachId: uuid('coach_id').references(() => coaches.id),
  title: text('title').notNull(),
  description: text('description'),
  assigneeRepId: text('assignee_rep_id').references(() => reps.id),
  priority: text('priority').notNull().default('normal'), // low | normal | high
  dueOn: date('due_on'),
  status: text('status').notNull().default('todo'), // todo | in_progress | waiting | done
  createdBy: text('created_by').notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  createdAt: createdAt(),
})

export const partnerResources = pgTable('partner_resources', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title').notNull(),
  kind: text('kind').notNull().default('script'), // script | hook | idea | banner | testimonial | guideline | faq | other
  body: text('body'),
  url: text('url'),
  visible: boolean('visible').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

// ---------------------------------------------------------------------------
// Knowledge base (spec Project F): approved answers the AI support may use.
// Only status 'approved' reaches the AI. Every save keeps the previous text in
// kb_article_versions.
// ---------------------------------------------------------------------------

export const kbArticles = pgTable('kb_articles', {
  id: uuid('id').primaryKey().defaultRandom(),
  category: text('category').notNull().default('general'),
  title: text('title').notNull(),
  body: text('body').notNull(),
  audience: text('audience').notNull().default('customer'), // customer | internal
  status: text('status').notNull().default('draft'), // draft | approved | archived
  owner: text('owner'),
  version: integer('version').notNull().default(1),
  updatedBy: text('updated_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const kbArticleVersions = pgTable('kb_article_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  articleId: uuid('article_id')
    .notNull()
    .references(() => kbArticles.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  audience: text('audience').notNull(),
  status: text('status').notNull(),
  editedBy: text('edited_by'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
})

// Failed sign-in attempts, for the login rate limit (one row per failure).
export const loginFailures = pgTable('login_failures', {
  id: uuid('id').primaryKey().defaultRandom(),
  ipKey: text('ip_key').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
})
