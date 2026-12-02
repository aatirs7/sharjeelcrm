import { and, desc, eq, ne } from 'drizzle-orm'
import { db } from '../db'
import { customers, leads, opsTicketScans, orders, products } from '../db/schema'
import { formatCents } from '../money'
import { paymentMethodLabel } from '../labels'

const DAY = 86_400_000

export interface DealFacts {
  dealRef: string
  customer: string
  lines: string[] // plain facts, for the AI and the page
  deliveredAt: Date | null
  deliveredSource: 'marked' | 'chat' | null
  warrantyEndsAt: Date | null
}

const fmtDate = (d: Date) => d.toISOString().slice(0, 10)

/**
 * The facts about one deal that support needs: what was bought, when it was
 * paid and delivered, and the warranty. Only data the CRM holds; never logins.
 */
export async function dealFacts(leadId: string, now = new Date()): Promise<DealFacts | null> {
  const lead = await db.query.leads.findFirst({ where: eq(leads.id, leadId) })
  if (!lead) return null
  const [order] = await db.select().from(orders).where(eq(orders.leadId, lead.id)).orderBy(desc(orders.createdAt)).limit(1)
  const product = !order && lead.productId ? await db.query.products.findFirst({ where: eq(products.id, lead.productId) }) : null
  const customer = order ? await db.query.customers.findFirst({ where: eq(customers.id, order.customerId) }) : null
  const scan = lead.discordChannelId
    ? await db.query.opsTicketScans.findFirst({ where: eq(opsTicketScans.channelId, lead.discordChannelId) })
    : null

  const lines: string[] = []
  const kind = lead.ticketType === 'purchase' ? 'a ticket to buy' : lead.ticketType === 'support' ? 'a support ticket' : lead.ticketType === 'question' ? 'a question ticket' : 'a ticket'
  lines.push(`Deal: DEAL-${lead.dealNumber}, opened as ${kind}, current status: ${lead.status.replace(/_/g, ' ')}`)
  if (order) {
    lines.push(`Bought: ${order.package} for ${formatCents(order.priceCents)}`)
    if (order.paidAt) lines.push(`Paid: ${fmtDate(order.paidAt)} by ${paymentMethodLabel(order.paymentMethod)}`)
    if (order.paymentStatus !== 'paid') lines.push(`Payment status: ${order.paymentStatus} (order ${order.status})`)
  } else if (product) {
    lines.push(`Interested in: ${product.name} (${formatCents(product.priceCents)}), not paid yet`)
  } else {
    lines.push('No purchase recorded on this deal yet')
  }

  // A past buyer opening a new (support) ticket: their purchases live on
  // earlier deals. Match by Discord user id only, never by username.
  if (!order && lead.discordUserId) {
    const past = await db
      .select({ o: orders, deal: leads.dealNumber })
      .from(orders)
      .innerJoin(leads, eq(leads.id, orders.leadId))
      .where(and(eq(leads.discordUserId, lead.discordUserId), ne(leads.id, lead.id), eq(orders.paymentStatus, 'paid')))
      .orderBy(desc(orders.paidAt))
      .limit(3)
    for (const p of past) {
      const delivered = p.o.deliveredAt
      const ends = delivered ? p.o.warrantyEnd ?? new Date(delivered.getTime() + p.o.warrantyDays * DAY) : null
      lines.push(
        `Earlier purchase on DEAL-${p.deal}: ${p.o.package}${p.o.paidAt ? `, paid ${fmtDate(p.o.paidAt)}` : ''}${delivered ? `, delivered ${fmtDate(delivered)}, warranty ${ends!.getTime() >= now.getTime() ? `until ${fmtDate(ends!)}` : `ended ${fmtDate(ends!)}`}` : ', not marked delivered'}`,
      )
    }
  }

  let deliveredAt: Date | null = null
  let deliveredSource: DealFacts['deliveredSource'] = null
  if (order?.deliveredAt) {
    deliveredAt = order.deliveredAt
    deliveredSource = 'marked'
  } else if (scan?.handoverAt && order) {
    deliveredAt = scan.handoverAt
    deliveredSource = 'chat'
  }
  let warrantyEndsAt: Date | null = null
  if (order && deliveredAt) {
    warrantyEndsAt = order.warrantyEnd ?? new Date(deliveredAt.getTime() + order.warrantyDays * DAY)
    const left = Math.ceil((warrantyEndsAt.getTime() - now.getTime()) / DAY)
    lines.push(
      deliveredSource === 'chat'
        ? `Delivery: login details were sent in the ticket on ${fmtDate(deliveredAt)}, but the order is NOT marked delivered in the CRM yet`
        : `Delivered: ${fmtDate(deliveredAt)} (marked in the CRM)`
    )
    lines.push(
      left >= 0
        ? `Warranty: ${order.warrantyDays} days, ends ${fmtDate(warrantyEndsAt)} (${left} day${left === 1 ? '' : 's'} left)`
        : `Warranty: ${order.warrantyDays} days, ended ${fmtDate(warrantyEndsAt)} (${-left} days ago)`
    )
  } else if (order) {
    const hours = order.paidAt ? Math.floor((now.getTime() - order.paidAt.getTime()) / 3_600_000) : null
    lines.push(`Delivered: not yet${hours != null ? ` (paid ${hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours} hours`} ago)` : ''}`)
  }
  if (customer && customer.totalOrders > 1) {
    lines.push(`Customer has bought ${customer.totalOrders} times (${formatCents(customer.totalSpentCents)} total)`)
  }
  if (customer && customer.riskStatus !== 'good') lines.push(`Customer risk flag: ${customer.riskStatus.replace(/_/g, ' ')}`)

  return {
    dealRef: `DEAL-${lead.dealNumber}`,
    customer: lead.discordUsername,
    lines,
    deliveredAt,
    deliveredSource,
    warrantyEndsAt,
  }
}
