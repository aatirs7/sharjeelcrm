import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from './db'
import { leads, customers, orders, coaches, tasks, opsItems, opsEvents, paymentMethod as paymentMethodEnum } from './db/schema'
import { computeOrderMoney, commissionForSale, formatCents } from './money'
import { syncOrderCommission } from './commissions'
import { createDeliveryFollowupTasks, createDeliveryTaskForOrder, recomputeOrderRollups } from './automations'
import { logAudit } from './audit'
import { postAdminNotify } from './discord-posts'
import { crmBaseUrl } from './app-url'
import { getUserAvatarUrl } from './discord'
import { creditFromLink } from './partners/links'

type PaymentMethodValue = (typeof paymentMethodEnum.enumValues)[number]

export interface CreateOrderInput {
  packageName: string
  priceCents: number
  paymentMethod?: PaymentMethodValue | null
  coachId?: string | null
}

/**
 * Record a sale: upsert the customer, create the paid order with money on
 * write (which creates the coach commission), schedule the post-sale vouch
 * prompt, fire delivery task + rollups, audit, and notify. Marks the deal
 * `completed` unless `markCompleted: false` (used by Mark Paid, where delivery
 * is still to come). Shared by the CRM convert action and the in-Discord Mark
 * Paid / Mark Completed buttons. Idempotent per ticket. Returns the order id.
 */
export async function createOrderForLead(
  leadId: string,
  input: CreateOrderInput,
  opts: { markCompleted?: boolean } = {},
): Promise<string> {
  return (await recordOrderForLead(leadId, input, opts)).orderId
}

/**
 * createOrderForLead, also saying whether this call created the order
 * (`created: false` when the ticket already had one, including when another
 * payment path won a race). Callers that tell the buyer use it to tell them once.
 */
export async function recordOrderForLead(
  leadId: string,
  input: CreateOrderInput,
  opts: { markCompleted?: boolean } = {},
): Promise<{ orderId: string; created: boolean }> {
  const reused = async (orderId: string, lead: typeof leads.$inferSelect, markCompleted: boolean) => ({
    orderId: await reuseOrder(orderId, lead, markCompleted),
    created: false,
  })
  const markCompleted = opts.markCompleted ?? true
  const lead = await db.query.leads.findFirst({ where: eq(leads.id, leadId) })
  if (!lead) throw new Error('Deal not found')

  // One ticket is one sale. If it already has an order (Mark Paid then Mark
  // Completed, or a synced card charge), reuse it rather than double-count.
  const existingOrder = await db.query.orders.findFirst({ where: eq(orders.leadId, leadId) })
  if (existingOrder) return reused(existingOrder.id, lead, markCompleted)

  // Recognize repeat customers by stable Discord id first (§30), then username.
  let customer = lead.discordUserId
    ? await db.query.customers.findFirst({ where: eq(customers.discordId, lead.discordUserId) })
    : undefined
  if (!customer) {
    customer = await db.query.customers.findFirst({
      where: eq(customers.discordUsername, lead.discordUsername),
    })
  }
  if (!customer) {
    const avatarUrl = lead.discordUserId ? await getUserAvatarUrl(lead.discordUserId) : null
    // Two payment paths racing (Blitz return page + webhook) can both get
    // here. The username is unique: the loser inserts nothing and reads the
    // winner's row, so both record against the same customer.
    const [created] = await db
      .insert(customers)
      .values({
        discordUsername: lead.discordUsername,
        discordId: lead.discordUserId ?? null,
        avatarUrl,
        displayName: lead.discordUsername,
      })
      .onConflictDoNothing({ target: customers.discordUsername })
      .returning()
    customer = created ?? (await db.query.customers.findFirst({ where: eq(customers.discordUsername, lead.discordUsername) }))
    if (!customer) throw new Error('Could not record the customer')
    if (!created && lead.discordUserId && !customer.discordId) {
      await db.update(customers).set({ discordId: lead.discordUserId }).where(eq(customers.id, customer.id))
    }
  } else if (lead.discordUserId && !customer.discordId) {
    // Backfill the Discord id on an older username-keyed customer.
    await db.update(customers).set({ discordId: lead.discordUserId }).where(eq(customers.id, customer.id))
  }

  let coachId = input.coachId || lead.sourceCoachId || null
  if (!coachId && lead.referralCode) {
    const code = lead.referralCode.trim()
    const byCode = await db.query.coaches.findFirst({ where: sql`lower(${coaches.promoCode}) = lower(${code})` })
    if (byCode) coachId = byCode.id
  }
  // Last chance to find the partner whose link this buyer joined with.
  let viaLink = lead.referralSource === 'link' && coachId === lead.sourceCoachId
  if (!coachId) {
    coachId = await creditFromLink(lead.id)
    viaLink = !!coachId
  }
  let coach: typeof coaches.$inferSelect | undefined
  if (coachId) {
    coach = await db.query.coaches.findFirst({ where: eq(coaches.id, coachId) })
    if (!coach) coachId = null
  }

  const priceCents = input.priceCents
  const commissionCents = commissionForSale(priceCents, coach ?? null)
  const money = computeOrderMoney({ priceCents, commissionCents })

  // Schedule the review + referral prompt for a couple of days after the sale
  // instead of firing it the instant the deal completes; the daily sweep sends
  // any that have come due. Default 2 days, so buyers see it once the account
  // has had time to settle.
  const vouchDelayDays = Number(process.env.VOUCH_DELAY_DAYS || '2')
  const vouchDueAt = new Date(Date.now() + vouchDelayDays * 24 * 60 * 60 * 1000)

  const [order] = await db
    .insert(orders)
    .values({
      leadId,
      customerId: customer.id,
      sourceCoachId: coachId,
      // The code that earned the credit. A sale through a link had no code.
      promoCodeUsed: viaLink ? null : (coach?.promoCode ?? lead.promoCodeUsed ?? null),
      package: input.packageName.trim(),
      priceCents,
      supplierPayoutCents: money.supplierPayoutCents,
      serviceFeeCents: money.serviceFeeCents,
      profitCents: money.profitCents,
      commissionCents: money.commissionCents,
      netProfitCents: money.netProfitCents,
      // Fall back to what the buyer chose in the ticket (card / crypto).
      paymentMethod: input.paymentMethod ?? lead.paymentMethod ?? null,
      paymentLink: lead.paymentLink ?? null,
      transactionId: lead.paymentRef ?? null,
      paymentStatus: 'paid',
      paidAt: new Date(),
      status: 'paid',
      vouchDueAt,
    })
    // Two payment paths racing (Blitz return page + webhook, Mark Paid + a card
    // webhook) both get past the check above: the unique index on lead_id
    // lets only one insert win, and the other reuses its order.
    .onConflictDoNothing()
    .returning()
  if (!order) {
    const winner = await db.query.orders.findFirst({ where: eq(orders.leadId, leadId) })
    if (!winner) throw new Error('Could not record the sale')
    // The winner is running the delivery task, commission and rollups right
    // now. Repeating them at the same moment could add a second delivery task
    // (it is check-then-insert), so only close the deal if asked.
    if (markCompleted) await db.update(leads).set({ status: 'completed' }).where(eq(leads.id, leadId))
    return { orderId: winner.id, created: false }
  }

  if (markCompleted) {
    await db.update(leads).set({ status: 'completed' }).where(eq(leads.id, leadId))
  }
  await createDeliveryTaskForOrder(order.id)
  await syncOrderCommission(order.id)
  await recomputeOrderRollups(order.id)

  await logAudit({
    action: 'deal.completed',
    entity: 'deal',
    entityRef: `DEAL-${lead.dealNumber}`,
    summary: `Deal completed: ${input.packageName.trim()} for ${formatCents(priceCents)}${coach ? ` (coach ${coach.name})` : ''}`,
    meta: { orderId: order.id, priceCents, coachId },
  })
  await postAdminNotify(
    '💰 New sale',
    [
      `Deal: DEAL-${lead.dealNumber}`,
      `Customer: ${lead.discordUsername}`,
      `Product: ${input.packageName.trim()}`,
      `Amount: ${formatCents(priceCents)}`,
      coach ? `Referrer: ${coach.name} (${formatCents(commissionCents)} commission)` : 'Referrer: none',
      // Website buyers have no Discord ticket: say so, and where to deliver.
      ...(lead.discordChannelId
        ? []
        : [
            'Bought on the website, so there is no Discord ticket.',
            `Deliver by email to: ${lead.email ?? lead.discordUsername}`,
            `Deal page: ${crmBaseUrl()}/tickets/${lead.id}`,
          ]),
    ],
    0x22c55e
  )
  // The review + referral prompt is not sent here; it is scheduled via
  // `vouchDueAt` and delivered by the daily sweep a couple of days later.
  return { orderId: order.id, created: true }
}

const DAY_MS = 86_400_000

/**
 * The sale is already recorded: finish anything a crash may have left undone
 * (every step here is safe to repeat) and close the deal if asked.
 */
async function reuseOrder(orderId: string, lead: typeof leads.$inferSelect, markCompleted: boolean): Promise<string> {
  if (markCompleted && lead.status !== 'completed') {
    await db.update(leads).set({ status: 'completed' }).where(eq(leads.id, lead.id))
  }
  try {
    const o = await db.query.orders.findFirst({ where: eq(orders.id, orderId), columns: { deliveryStatus: true } })
    if (o && o.deliveryStatus !== 'delivered') await createDeliveryTaskForOrder(orderId)
    await syncOrderCommission(orderId)
    await recomputeOrderRollups(orderId)
  } catch (err) {
    console.error('[deal] follow-up on existing order failed', orderId, err)
  }
  return orderId
}

export type MarkDeliveredResult = { ok: true; already: boolean; deliveredAt: Date } | { ok: false; error: string }

/**
 * The one way an order becomes delivered, used by Discord's Mark Completed,
 * the order page and Operations: sets the delivery date and starts the
 * warranty from it, closes the deal, ticks off the delivery task and clears
 * any Operations item about it. Safe to call twice.
 *
 * `at` is when the account was actually handed over (for older deals, the
 * time the login details were posted in the ticket). It is kept between the
 * payment and now. `followups` adds the proof + buyer-confirmation tasks;
 * tidying up old deals leaves them out.
 */
export async function markOrderDelivered(
  orderId: string,
  opts: { at?: Date; followups?: boolean; actor?: string } = {},
): Promise<MarkDeliveredResult> {
  const order = await db.query.orders.findFirst({ where: eq(orders.id, orderId) })
  if (!order) return { ok: false, error: 'Order not found' }
  if (order.paymentStatus !== 'paid') {
    return { ok: false, error: `This order is ${order.paymentStatus}, so it can't be marked delivered.` }
  }
  const now = new Date()
  let at = opts.at ?? now
  if (at > now) at = now
  if (order.paidAt && at < order.paidAt) at = order.paidAt
  const already = order.deliveryStatus === 'delivered'
  const deliveredAt = already && order.deliveredAt ? order.deliveredAt : at

  if (!already) {
    await db
      .update(orders)
      .set({
        deliveredAt,
        deliveryStatus: 'delivered',
        warrantyStart: deliveredAt,
        warrantyEnd: new Date(deliveredAt.getTime() + order.warrantyDays * DAY_MS),
        ...(order.status === 'paid' || order.status === 'awaiting_delivery' ? { status: 'delivered' as const } : {}),
      })
      .where(eq(orders.id, orderId))
  }
  let dealRef: string | null = null
  if (order.leadId) {
    const lead = await db.query.leads.findFirst({ where: eq(leads.id, order.leadId) })
    dealRef = lead ? `DEAL-${lead.dealNumber}` : null
    if (lead && (lead.status === 'payment_received' || lead.status === 'fulfillment')) {
      await db.update(leads).set({ status: 'completed' }).where(eq(leads.id, lead.id))
    }
  }
  await db
    .update(tasks)
    .set({ status: 'done', completedAt: now })
    .where(and(eq(tasks.orderId, orderId), eq(tasks.type, 'delivery'), eq(tasks.status, 'open')))
  if (opts.followups && !already) await createDeliveryFollowupTasks(orderId)

  const resolved = await db
    .update(opsItems)
    .set({ status: 'resolved', resolvedAt: now, resolvedBy: opts.actor ?? 'system', resolution: 'Marked delivered' })
    .where(and(inArray(opsItems.key, [`delay:${orderId}`, `delivery:${orderId}`]), inArray(opsItems.status, ['open', 'escalated', 'snoozed'])))
    .returning({ id: opsItems.id })
  if (resolved.length) {
    await db.insert(opsEvents).values(
      resolved.map((r) => ({ itemId: r.id, action: 'resolved', actor: opts.actor ?? 'system', detail: { resolution: 'Marked delivered' } })),
    )
  }
  if (!already) {
    await logAudit(
      {
        action: 'deal.delivered',
        entity: 'deal',
        entityRef: dealRef,
        summary: `Marked delivered (${deliveredAt.toISOString().slice(0, 10)}), warranty ${order.warrantyDays} days`,
        meta: { orderId },
      },
      { id: null, role: opts.actor ?? 'system' },
    )
  }
  return { ok: true, already, deliveredAt }
}
