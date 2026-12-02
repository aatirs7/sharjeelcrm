import Anthropic from '@anthropic-ai/sdk'
import { and, desc, eq, gte, ilike, inArray, isNotNull, lt, or, sql } from 'drizzle-orm'
import { db } from '../db'
import { coaches, commissions, customers, inventoryItems, leads, opsItems, opsTicketScans, orders, payouts, products, tasks } from '../db/schema'
import { formatCents } from '../money'
import { getAnthropicKey } from './secret'
import { cleanReply, DRAFT_MODEL } from './ai'
import { dealFacts } from './facts'
import { CATEGORIES, CATEGORY_LABELS } from './labels'
import { recordUsage } from './usage'
import { ageText } from './alerts'

/**
 * "Ask the CRM": Claude answers questions using only the fixed, read-only
 * lookups below. It never writes queries of its own, so it can only report
 * what the CRM really holds, and people without money access never get
 * revenue figures (those fields are left out of what the lookups return).
 */
const MAX_ROWS = 15
const MAX_TURNS = 6
const HOUR = 3_600_000

type Json = Record<string, unknown>
interface Lookup {
  tool: Anthropic.Tool
  run: (input: Json, money: boolean) => Promise<unknown>
}

const dateRange = {
  from: { type: ['string', 'null'], description: 'Start date YYYY-MM-DD (inclusive), or null for 30 days ago.' },
  to: { type: ['string', 'null'], description: 'End date YYYY-MM-DD (inclusive), or null for today.' },
} as const

function range(input: Json): { from: Date; to: Date } {
  const to = typeof input.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.to) ? new Date(`${input.to}T23:59:59.999Z`) : new Date()
  const from = typeof input.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.from) ? new Date(`${input.from}T00:00:00.000Z`) : new Date(to.getTime() - 30 * 24 * HOUR)
  return { from, to }
}

const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null)
const ageH = (d: Date) => Math.round((Date.now() - d.getTime()) / HOUR)

/**
 * A lookup's definition. Nullable fields ("or null for the default") become
 * optional plain fields: the API limits how many union-typed fields strict
 * schemas may have, and every lookup already checks and defaults its inputs.
 */
function tool(name: string, description: string, properties: Record<string, unknown>): Anthropic.Tool {
  const props: Record<string, unknown> = {}
  const required: string[] = []
  for (const [k, v] of Object.entries(properties)) {
    const p = { ...(v as Record<string, unknown>) }
    let optional = false
    if (Array.isArray(p.type)) {
      optional = (p.type as string[]).includes('null')
      p.type = (p.type as string[]).find((t) => t !== 'null')
    }
    if (Array.isArray(p.anyOf)) {
      const branches = p.anyOf as Record<string, unknown>[]
      optional = branches.some((b) => b.type === 'null')
      Object.assign(p, branches.find((b) => b.type !== 'null'))
      delete p.anyOf
    }
    if (Array.isArray(p.enum)) p.enum = (p.enum as unknown[]).filter((e) => e !== null)
    props[k] = p
    if (!optional) required.push(k)
  }
  return { name, description, input_schema: { type: 'object', properties: props, required } } as Anthropic.Tool
}

const LOOKUPS: Lookup[] = [
  {
    tool: tool('sales_summary', 'Sales in a date range: paid orders, refunds, chargebacks, delivered vs not, and (if allowed) revenue. Dates are payment dates.', dateRange),
    run: async (input, money) => {
      const { from, to } = range(input)
      const rows = await db.select().from(orders).where(and(gte(orders.paidAt, from), lt(orders.paidAt, to)))
      const paid = rows.filter((o) => o.paymentStatus === 'paid')
      return {
        from: day(from),
        to: day(to),
        orders: rows.length,
        paid: paid.length,
        refunded: rows.filter((o) => o.paymentStatus === 'refunded' || o.status === 'refunded').length,
        chargebacks: rows.filter((o) => o.paymentStatus === 'chargeback' || o.status === 'chargeback').length,
        delivered: paid.filter((o) => o.deliveryStatus === 'delivered').length,
        not_marked_delivered: paid.filter((o) => o.deliveryStatus !== 'delivered').length,
        ...(money ? { revenue: formatCents(paid.reduce((s, o) => s + o.priceCents, 0)) } : {}),
      }
    },
  },
  {
    tool: tool('sales_by_product', 'Paid orders grouped by product in a date range.', dateRange),
    run: async (input, money) => {
      const { from, to } = range(input)
      const rows = await db
        .select({ product: orders.package, n: sql<number>`count(*)::int`, cents: sql<number>`sum(${orders.priceCents})::int` })
        .from(orders)
        .where(and(eq(orders.paymentStatus, 'paid'), gte(orders.paidAt, from), lt(orders.paidAt, to)))
        .groupBy(orders.package)
        .orderBy(desc(sql`count(*)`))
      return rows.map((r) => ({ product: r.product, orders: r.n, ...(money ? { revenue: formatCents(r.cents) } : {}) }))
    },
  },
  {
    tool: tool('paid_not_delivered', 'Paid orders not marked delivered, oldest first, with whether login details were already sent in the ticket.', {
      older_than_hours: { type: ['number', 'null'], description: 'Only orders paid at least this many hours ago, or null for all.' },
    }),
    run: async (input) => {
      const hours = typeof input.older_than_hours === 'number' ? input.older_than_hours : 0
      const rows = await db
        .select({ o: orders, deal: leads.dealNumber, user: leads.discordUsername, status: leads.status, handover: opsTicketScans.handoverAt })
        .from(orders)
        .leftJoin(leads, eq(leads.id, orders.leadId))
        .leftJoin(opsTicketScans, eq(opsTicketScans.channelId, leads.discordChannelId))
        .where(and(eq(orders.paymentStatus, 'paid'), sql`${orders.deliveryStatus} <> 'delivered'`, lt(orders.paidAt, new Date(Date.now() - hours * HOUR))))
        .orderBy(orders.paidAt)
      const open = rows.filter((r) => !r.status || ['payment_received', 'fulfillment'].includes(r.status))
      return {
        total: open.length,
        login_sent_in_ticket: open.filter((r) => r.handover).length,
        oldest: open.slice(0, MAX_ROWS).map((r) => ({
          deal: r.deal ? `DEAL-${r.deal}` : 'website order',
          customer: r.user,
          product: r.o.package,
          paid: day(r.o.paidAt),
          hours_since_paid: r.o.paidAt ? ageH(r.o.paidAt) : null,
          login_sent_in_ticket: day(r.handover),
        })),
      }
    },
  },
  {
    tool: tool('open_support_items', 'What is open on the Operations list right now: customers waiting for a reply, delayed orders, payment problems, escalations. Optionally filter by issue category.', {
      category: { anyOf: [{ type: 'string', enum: [...CATEGORIES] }, { type: 'null' }], description: 'Issue category, or null for all.' },
    }),
    run: async (input) => {
      const items = await db.select().from(opsItems).where(inArray(opsItems.status, ['open', 'escalated', 'snoozed']))
      const scans = await db.select({ ch: opsTicketScans.channelId, done: opsTicketScans.probablyDone }).from(opsTicketScans)
      const doneCh = new Set(scans.filter((x) => x.done).map((x) => x.ch))
      const quiet = (i: (typeof items)[number]) => i.kind === 'customer_waiting' && ((i.channelId && doneCh.has(i.channelId)) || i.needsReply === false)
      const filtered = items.filter((i) => i.kind !== 'unmarked_delivery' && !quiet(i) && (!input.category || i.category === input.category))
      const leadIds = [...new Set(filtered.map((i) => i.leadId).filter((x): x is string => !!x))]
      const leadRows = leadIds.length ? await db.select().from(leads).where(inArray(leads.id, leadIds)) : []
      const leadOf = new Map(leadRows.map((l) => [l.id, l]))
      const count = (k: string) => filtered.filter((i) => i.kind === k).length
      return {
        customers_waiting: count('customer_waiting'),
        probably_done_no_reply_needed: items.filter(quiet).length,
        delivered_in_chat_not_marked: items.filter((i) => i.kind === 'unmarked_delivery').length,
        delayed_orders: count('delayed_order'),
        payment_problems: count('payment_problem'),
        escalated: filtered.filter((i) => i.status === 'escalated').length,
        items: filtered
          .sort((a, b) => a.since.getTime() - b.since.getTime())
          .slice(0, MAX_ROWS)
          .map((i) => {
            const l = i.leadId ? leadOf.get(i.leadId) : undefined
            return {
              kind: i.kind,
              status: i.status,
              ticket: i.channelName,
              deal: l ? `DEAL-${l.dealNumber}` : null,
              customer: l?.discordUsername ?? null,
              category: i.category ? CATEGORY_LABELS[i.category as keyof typeof CATEGORY_LABELS] ?? i.category : null,
              summary: i.summary,
              open_for: ageText(Date.now() - i.since.getTime()),
            }
          }),
      }
    },
  },
  {
    tool: tool('support_history', 'Support items in a date range (open and closed), counted by category and by how they were closed. Use for questions like how many refund or replacement requests there were.', dateRange),
    run: async (input) => {
      const { from, to } = range(input)
      const rows = await db.select().from(opsItems).where(and(eq(opsItems.kind, 'customer_waiting'), gte(opsItems.since, from), lt(opsItems.since, to)))
      const by = <T extends string | null>(f: (i: (typeof rows)[number]) => T) =>
        Object.entries(rows.reduce<Record<string, number>>((m, i) => ((m[f(i) ?? 'not labelled'] = (m[f(i) ?? 'not labelled'] ?? 0) + 1), m), {}))
          .map(([k, n]) => ({ value: k, count: n }))
          .sort((a, b) => b.count - a.count)
      return {
        from: day(from),
        to: day(to),
        note: 'Only covers tickets since Operations started watching.',
        total: rows.length,
        by_category: by((i) => (i.category ? CATEGORY_LABELS[i.category as keyof typeof CATEGORY_LABELS] ?? i.category : null)),
        by_outcome: by((i) => (i.status === 'resolved' ? i.resolution : `still ${i.status}`)),
      }
    },
  },
  {
    tool: tool('repeat_contacts', 'Customers who opened several tickets in a date range.', {
      ...dateRange,
      min_tickets: { type: ['number', 'null'], description: 'At least this many tickets (default 2).' },
    }),
    run: async (input) => {
      const { from, to } = range(input)
      const min = typeof input.min_tickets === 'number' ? Math.max(2, input.min_tickets) : 2
      const rows = await db
        .select({ who: sql<string>`coalesce(${leads.discordUserId}, ${leads.discordUsername})`, user: sql<string>`max(${leads.discordUsername})`, n: sql<number>`count(*)::int`, deals: sql<string>`string_agg('DEAL-' || ${leads.dealNumber}, ', ' order by ${leads.dealNumber})` })
        .from(leads)
        .where(and(gte(leads.createdAt, from), lt(leads.createdAt, to)))
        .groupBy(sql`coalesce(${leads.discordUserId}, ${leads.discordUsername})`)
        .having(sql`count(*) >= ${min}`)
        .orderBy(desc(sql`count(*)`))
        .limit(MAX_ROWS)
      return rows.map((r) => ({ customer: r.user, tickets: r.n, deals: r.deals }))
    },
  },
  {
    tool: tool('find_customer', 'Look up a customer by Discord username (partial match): their deals, orders and anything open for them.', {
      username: { type: 'string', description: 'Discord username or part of it.' },
    }),
    run: async (input, money) => {
      const q = String(input.username ?? '').trim().slice(0, 50)
      if (q.length < 2) return { error: 'username too short' }
      const leadRows = await db.select().from(leads).where(ilike(leads.discordUsername, `%${q}%`)).orderBy(desc(leads.createdAt)).limit(MAX_ROWS)
      const custRows = await db.select().from(customers).where(ilike(customers.discordUsername, `%${q}%`)).limit(5)
      const orderRows = leadRows.length ? await db.select().from(orders).where(inArray(orders.leadId, leadRows.map((l) => l.id))) : []
      return {
        customers: custRows.map((c) => ({ username: c.discordUsername, orders: c.totalOrders, ...(money ? { spent: formatCents(c.totalSpentCents) } : {}), risk: c.riskStatus })),
        deals: leadRows.map((l) => {
          const o = orderRows.find((x) => x.leadId === l.id)
          return {
            deal: `DEAL-${l.dealNumber}`,
            customer: l.discordUsername,
            opened: day(l.createdAt),
            status: l.status,
            ticket_type: l.ticketType,
            order: o ? { product: o.package, paid: day(o.paidAt), payment: o.paymentStatus, delivered: day(o.deliveredAt), ...(money ? { price: formatCents(o.priceCents) } : {}) } : null,
          }
        }),
      }
    },
  },
  {
    tool: tool('deal_details', 'Everything about one deal by its number (e.g. 11447 for DEAL-11447): purchase, payment, delivery, warranty, open items.', {
      deal_number: { type: 'number', description: 'The deal number without the DEAL- prefix.' },
    }),
    run: async (input) => {
      const lead = await db.query.leads.findFirst({ where: eq(leads.dealNumber, Number(input.deal_number)) })
      if (!lead) return { error: 'no such deal' }
      const facts = await dealFacts(lead.id)
      const items = await db.select().from(opsItems).where(and(eq(opsItems.leadId, lead.id), inArray(opsItems.status, ['open', 'escalated', 'snoozed'])))
      return { customer: lead.discordUsername, facts: facts?.lines ?? [], open_items: items.map((i) => ({ kind: i.kind, summary: i.summary, status: i.status })) }
    },
  },
  {
    tool: tool('tickets_summary', 'New tickets opened in a date range, by type (purchase, support, question) and where they are now.', dateRange),
    run: async (input) => {
      const { from, to } = range(input)
      const rows = await db
        .select({ type: leads.ticketType, status: leads.status, n: sql<number>`count(*)::int` })
        .from(leads)
        .where(and(gte(leads.createdAt, from), lt(leads.createdAt, to)))
        .groupBy(leads.ticketType, leads.status)
      return { from: day(from), to: day(to), total: rows.reduce((s, r) => s + r.n, 0), breakdown: rows }
    },
  },
  {
    tool: tool('referral_sales', 'Sales brought in by each coach or affiliate (promo code) in a date range.', dateRange),
    run: async (input, money) => {
      const { from, to } = range(input)
      const rows = await db
        .select({ coach: coaches.name, code: coaches.promoCode, n: sql<number>`count(*)::int`, cents: sql<number>`sum(${orders.priceCents})::int` })
        .from(orders)
        .innerJoin(coaches, eq(coaches.id, orders.sourceCoachId))
        .where(and(eq(orders.paymentStatus, 'paid'), isNotNull(orders.sourceCoachId), gte(orders.paidAt, from), lt(orders.paidAt, to)))
        .groupBy(coaches.name, coaches.promoCode)
        .orderBy(desc(sql`count(*)`))
        .limit(MAX_ROWS)
      return rows.map((r) => ({ coach: r.coach, promo_code: r.code, sales: r.n, ...(money ? { revenue: formatCents(r.cents) } : {}) }))
    },
  },
]

const MORE_LOOKUPS: Lookup[] = [
  {
    tool: tool('coach_commissions', 'Commission per coach or affiliate: waiting out the 7-day hold, approved and ready to pay, paid, cancelled. Only for people with money access.', {
      coach: { type: ['string', 'null'], description: 'Coach name or promo code (partial match), or null for all coaches.' },
    }),
    run: async (input, money) => {
      if (!money) return { error: 'This person does not have access to commission figures.' }
      const q = typeof input.coach === 'string' && input.coach.trim() ? `%${input.coach.trim().slice(0, 40)}%` : null
      // Start from the coaches, so someone with no commissions shows as $0 rather than "not found".
      const sum = (st: string) => sql<number>`coalesce(sum(${commissions.amountCents}) filter (where ${commissions.status} = ${st}), 0)::int`
      const cnt = (st: string) => sql<number>`count(${commissions.id}) filter (where ${commissions.status} = ${st})::int`
      const rows = await db
        .select({
          coach: coaches.name,
          code: coaches.promoCode,
          status: coaches.status,
          perSale: coaches.commissionCents,
          holdC: sum('pending'), holdN: cnt('pending'),
          readyC: sum('approved'), readyN: cnt('approved'),
          paidC: sum('paid'), paidN: cnt('paid'),
          cancelledN: cnt('cancelled'), reversedC: sum('reversed'),
        })
        .from(coaches)
        .leftJoin(commissions, eq(commissions.coachId, coaches.id))
        .where(q ? or(ilike(coaches.name, q), ilike(coaches.promoCode, q), ilike(coaches.discordUsername, q)) : undefined)
        .groupBy(coaches.id, coaches.name, coaches.promoCode, coaches.status, coaches.commissionCents)
        .orderBy(desc(sql`coalesce(sum(${commissions.amountCents}) filter (where ${commissions.status} = 'approved'), 0)`))
        .limit(25)
      if (!rows.length) return { found: 0, note: q ? 'No coach or promo code matches that name.' : 'No coaches.' }
      return {
        note: 'in_hold = still in the 7-day hold (not payable yet); ready_to_pay = approved, owed now; paid = already paid out.',
        coaches: rows.map((r) => ({
          coach: `${r.coach} (${r.code ?? 'no code'})`,
          partner_status: r.status,
          commission_per_sale: formatCents(r.perSale ?? 10000),
          in_hold: `${formatCents(r.holdC)} (${r.holdN})`,
          ready_to_pay: `${formatCents(r.readyC)} (${r.readyN})`,
          paid: `${formatCents(r.paidC)} (${r.paidN})`,
          ...(r.cancelledN ? { cancelled_sales: r.cancelledN } : {}),
          ...(r.reversedC ? { reversed_after_payment: formatCents(r.reversedC) } : {}),
        })),
      }
    },
  },
  {
    tool: tool('open_tasks', 'Open staff tasks (deliveries to make, follow-ups, warranty expiry reminders), oldest due first.', {}),
    run: async () => {
      const rows = await db
        .select({ type: tasks.type, title: tasks.title, due: tasks.dueAt })
        .from(tasks)
        .where(eq(tasks.status, 'open'))
        .orderBy(tasks.dueAt)
      const byType = rows.reduce<Record<string, number>>((m, r) => ((m[r.type ?? 'other'] = (m[r.type ?? 'other'] ?? 0) + 1), m), {})
      return { total: rows.length, by_type: byType, oldest: rows.slice(0, MAX_ROWS).map((r) => ({ type: r.type, title: r.title, due: day(r.due) })) }
    },
  },
  {
    tool: tool('warranties', 'Delivered orders whose warranty ends within the next N days (or has ended in the last N days).', {
      days: { type: ['number', 'null'], description: 'Window in days, default 7.' },
      ended: { type: ['boolean', 'null'], description: 'True for warranties that already ended recently.' },
    }),
    run: async (input) => {
      const days = typeof input.days === 'number' ? Math.min(Math.max(input.days, 1), 90) : 7
      const now = new Date()
      const edge = new Date(now.getTime() + (input.ended ? -1 : 1) * days * 24 * HOUR)
      const rows = await db
        .select({ end: orders.warrantyEnd, product: orders.package, deal: leads.dealNumber, user: leads.discordUsername })
        .from(orders)
        .leftJoin(leads, eq(leads.id, orders.leadId))
        .where(input.ended ? and(gte(orders.warrantyEnd, edge), lt(orders.warrantyEnd, now)) : and(gte(orders.warrantyEnd, now), lt(orders.warrantyEnd, edge)))
        .orderBy(orders.warrantyEnd)
      return {
        note: 'Only orders marked delivered have a warranty date.',
        count: rows.length,
        orders: rows.slice(0, MAX_ROWS).map((r) => ({ deal: r.deal ? `DEAL-${r.deal}` : null, customer: r.user, product: r.product, warranty_ends: day(r.end) })),
      }
    },
  },
  {
    tool: tool('stock', 'Account stock in the inventory: how many are available, reserved or sold, per product.', {}),
    run: async () => {
      const rows = await db
        .select({ product: products.name, status: inventoryItems.status, n: sql<number>`count(*)::int` })
        .from(inventoryItems)
        .leftJoin(products, eq(products.id, inventoryItems.productId))
        .groupBy(products.name, inventoryItems.status)
      return { note: 'Only stock that staff added on the Inventory page.', rows }
    },
  },
  {
    tool: tool('recent_sales', 'The most recent paid sales, newest first, optionally in a date range.', dateRange),
    run: async (input, money) => {
      const { from, to } = range(input)
      const rows = await db
        .select({ o: orders, deal: leads.dealNumber, user: leads.discordUsername, coach: coaches.name })
        .from(orders)
        .leftJoin(leads, eq(leads.id, orders.leadId))
        .leftJoin(coaches, eq(coaches.id, orders.sourceCoachId))
        .where(and(eq(orders.paymentStatus, 'paid'), gte(orders.paidAt, from), lt(orders.paidAt, to)))
        .orderBy(desc(orders.paidAt))
        .limit(MAX_ROWS)
      return rows.map((r) => ({
        deal: r.deal ? `DEAL-${r.deal}` : 'website order',
        customer: r.user,
        product: r.o.package,
        paid: day(r.o.paidAt),
        method: r.o.paymentMethod,
        referred_by: r.coach,
        delivered: day(r.o.deliveredAt),
        ...(money ? { price: formatCents(r.o.priceCents) } : {}),
      }))
    },
  },
  {
    tool: tool('payouts_history', 'Payouts already sent to coaches, newest first. Only for people with money access.', dateRange),
    run: async (input, money) => {
      if (!money) return { error: 'This person does not have access to payout figures.' }
      const { from, to } = range(input)
      const rows = await db
        .select({ p: payouts, coach: coaches.name })
        .from(payouts)
        .innerJoin(coaches, eq(coaches.id, payouts.coachId))
        .where(and(gte(payouts.paidAt, from), lt(payouts.paidAt, to)))
        .orderBy(desc(payouts.paidAt))
        .limit(MAX_ROWS)
      return rows.map((r) => ({ coach: r.coach, amount: formatCents(r.p.totalCents), buyers: r.p.buyerCount, paid: day(r.p.paidAt), method: r.p.method }))
    },
  },
]

const ALL_LOOKUPS = [...LOOKUPS, ...MORE_LOOKUPS]

function system(money: boolean, lang: 'en' | 'ru' = 'en'): string {
  const today = new Date().toISOString().slice(0, 10)
  return `You answer questions from the ShahAccs team about their business, using only the lookups provided. ShahAccs sells TikTok Shop accounts through Discord tickets; each ticket is a deal (DEAL-number) and a paid deal has an order.

Today is ${today}. Times are UTC.

Rules:
- Use the lookups for every number and name. Never guess, estimate or fill in data a lookup did not return. If no lookup can answer (for example supplier data, which the CRM does not record), say plainly that the CRM does not track it.
- If a lookup returns a note about coverage (for example "only since Operations started"), mention it.
${money ? '' : '- This person does not have access to revenue or money figures. Do not provide or work out money amounts.\n'}${lang === 'ru' ? '- This person has the CRM in Russian: always answer in Russian, whatever language the question is in. Keep deal numbers, product names and usernames as they are.\n' : ''}- Reply in the same language the question is written in (the owner often writes Russian or casual English with slang and typos: "accs" means accounts, "tt" means TikTok, "g"/"bro" are just friendly words, "deal 11447" means DEAL-11447). Understand the meaning, don't correct the wording.
- Keep it SHORT and simple, like a quick chat reply from a colleague. Usually 1 to 3 short sentences. Answer exactly what was asked and stop.
- Only use a list when the person asks for several things (who / which / list / show all), and then at most 8 lines, one short line each ("DEAL-11447, nick.005, paid 5 days ago"). If there are more, give the count and say "showing the 8 oldest" or similar.
- Don't add extra facts they didn't ask for (warranty, risk flags, open items) unless they matter to the question. Don't explain how the CRM works unless asked. Never mention internal labels like "unmarked_delivery", "customer_waiting" or lookup names.
- Use deal numbers like DEAL-11447. Plain text: no headings, no tables, no bold. Never use the em dash character.
- If the question is unclear, give the most likely answer and say what you assumed.
- With no time period given: for sales, revenue and tickets use the last 30 days and say so; for totals of refunds, chargebacks, coaches or customers use all time (from 2020-01-01).
- Write durations in days once they pass 48 hours ("68 days", not "1633 hours").
- How the shop and CRM work (use these for "how" and "why" questions; no lookup needed):
  Every Discord ticket is a deal numbered DEAL-10001 and up, so a short number like "600" or "610" most likely means DEAL-10600 / DEAL-10610: look those up. Closed or deleted tickets keep their deal in the CRM, and admins can read the saved chat on the deal page.
  A sale is recorded when staff press Mark Paid in the ticket, or automatically for card (Square/Blitz) and exact crypto payments. A buyer who used a coach's promo code or link credits that coach.
  Commission: $100 per paid referred sale by default (some coaches have their own amount), held 7 days, then ready to pay. Refunds and chargebacks cancel it. The coach sees their referrals, commission and payouts on their own coach dashboard and can request a payout there.
  Paying coaches: the CRM never sends money. Staff pay the coach by their usual method (outside the CRM), then record it on the Payouts page, which marks those commissions paid.
  After delivery the bot asks the buyer for a review and mentions the referral program, a couple of days later.
- For "what do I need to do" questions: give 3 or 4 short lines with the main counts (customers waiting, paid but not delivered, payouts owed) and point them to the Operations page. Don't list individual deals unless asked.
- For "how do I" questions about using the CRM, answer from this map of the app:
  Operations: everything needing attention (customers waiting, delayed orders, chargebacks), AI reply drafts with Approve & send, and marking deliveries. Ask: this assistant and search. Deals: every ticket and its status. Orders: paid sales, mark delivered, warranty. Customers: buyer history. Money menu: dashboard, revenue, analytics, payouts (pay coaches). Partners menu: coaches (promo codes, login codes, commission), content, leaderboard. More menu: issues, tasks, products (prices), inventory (stock), workers (staff logins), fraud, audit log, settings (payment links, crypto wallets, Operations settings and policies), permissions.
  In Discord tickets staff use the buttons: Claim, Mark Paid (records the sale), Mark Completed (marks it delivered and starts the warranty).`
}

export interface AskResult {
  ok: boolean
  answer: string
  lookups: string[]
  usage?: { inputTokens: number; outputTokens: number }
}

export async function askCrm(
  question: string,
  money: boolean,
  history: { q: string; a: string }[] = [],
  feature: 'assistant' | 'testing' = 'assistant',
  lang: 'en' | 'ru' = 'en',
): Promise<AskResult> {
  const key = await getAnthropicKey()
  if (!key) return { ok: false, answer: 'Add a Claude API key in Settings to use this.', lookups: [] }
  const client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 50_000 })
  const tools = ALL_LOOKUPS.map((l) => l.tool)
  // Earlier turns of this chat, as plain text, so follow-ups like "and last month?" work.
  const messages: Anthropic.MessageParam[] = []
  for (const h of history.slice(-6)) {
    messages.push({ role: 'user', content: h.q.slice(0, 1000) }, { role: 'assistant', content: h.a.slice(0, 2000) || '(no answer)' })
  }
  messages.push({ role: 'user', content: question.slice(0, 1000) })
  const used: string[] = []
  const usage = { inputTokens: 0, outputTokens: 0 }
  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const res = await client.messages.create({
        model: DRAFT_MODEL,
        max_tokens: 4000,
        system: system(money, lang),
        tools,
        messages,
        output_config: { effort: 'medium' },
      })
      await recordUsage(feature, res.model ?? DRAFT_MODEL, res.usage, res.stop_reason !== 'refusal')
      usage.inputTokens += res.usage.input_tokens
      usage.outputTokens += res.usage.output_tokens
      if (res.stop_reason === 'refusal') return { ok: false, answer: 'Claude declined to answer that.', lookups: used, usage }
      messages.push({ role: 'assistant', content: res.content })
      const calls = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
      if (res.stop_reason !== 'tool_use' || !calls.length) {
        const text = res.content
          .filter((b): b is Anthropic.TextBlock => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
        // Plain text only: the chat shows raw text, so drop markdown bold and headings.
        const plain = text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '')
        return { ok: true, answer: cleanReply(plain).slice(0, 4000) || 'No answer.', lookups: used, usage }
      }
      const results: Anthropic.ToolResultBlockParam[] = []
      for (const call of calls) {
        const lookup = ALL_LOOKUPS.find((l) => l.tool.name === call.name)
        used.push(call.name)
        try {
          const out = lookup ? await lookup.run(call.input as Json, money) : { error: 'unknown lookup' }
          results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(out).slice(0, 20_000) })
        } catch (err) {
          results.push({ type: 'tool_result', tool_use_id: call.id, content: `Lookup failed: ${err instanceof Error ? err.message : 'error'}`, is_error: true })
        }
      }
      messages.push({ role: 'user', content: results })
    }
    return { ok: false, answer: 'That needed too many lookups. Try a narrower question.', lookups: used, usage }
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return { ok: false, answer: 'The Claude API key was rejected. Check it in Settings.', lookups: used }
    if (err instanceof Anthropic.RateLimitError) return { ok: false, answer: 'Claude is busy right now. Try again in a minute.', lookups: used }
    console.error('[ops/ask] failed', err)
    return { ok: false, answer: 'Something went wrong asking Claude. Try again.', lookups: used }
  }
}

export const LOOKUP_LABELS: Record<string, string> = {
  sales_summary: 'sales',
  sales_by_product: 'sales by product',
  paid_not_delivered: 'undelivered orders',
  open_support_items: 'open support items',
  support_history: 'support history',
  repeat_contacts: 'repeat contacts',
  find_customer: 'customer lookup',
  deal_details: 'deal details',
  tickets_summary: 'tickets',
  referral_sales: 'referral sales',
  coach_commissions: 'commissions',
  open_tasks: 'tasks',
  warranties: 'warranties',
  stock: 'stock',
  recent_sales: 'recent sales',
  payouts_history: 'payouts',
}

