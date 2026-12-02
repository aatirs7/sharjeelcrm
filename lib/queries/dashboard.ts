import { nyStartOf } from '../dates'
import { isNull, sql } from 'drizzle-orm'
import { db } from '../db'
import { orders, leads, issues } from '../db/schema'
import { warrantyState } from '../warranty'

export type Period = 'week' | 'month'

export interface TodaySnapshot {
  newLeads: number
  completed: number
  revenueCents: number
  referralSales: number
  followUpsDue: number
}

/** "Today" figures for the dashboard (spec §20). */
export async function getTodaySnapshot(): Promise<TodaySnapshot> {
  const start = nyStartOf('day')
  const now = new Date()
  const [allOrders, allLeads] = await Promise.all([db.select().from(orders), db.select().from(leads)])
  const paidToday = allOrders.filter((o) => o.paymentStatus === 'paid' && o.paidAt && new Date(o.paidAt) >= start)
  return {
    newLeads: allLeads.filter((l) => new Date(l.createdAt) >= start).length,
    completed: paidToday.length,
    revenueCents: paidToday.reduce((s, o) => s + o.priceCents, 0),
    referralSales: paidToday.filter((o) => o.sourceCoachId).length,
    followUpsDue: allLeads.filter((l) => l.nextFollowUpAt && new Date(l.nextFollowUpAt) <= now).length,
  }
}

export interface DashboardMetrics {
  period: Period
  rangeLabel: string
  // range-based
  revenueCents: number
  paidOrders: number
  avgOrderValueCents: number
  refundsCount: number
  refundsCents: number
  supplierPayoutCents: number // admin
  serviceFeeCents: number // admin
  netProfitCents: number // admin
  newLeads: number
  closeRatePct: number | null
  closeRateBasis: string
  bestLeadSource: string | null
  // current-state
  awaitingDelivery: number
  activeWarranties: number
  expiringWarranties: number
  openIssues: number
  overdueTasks: number
  overdueLoginSent: number // delivery reminders where the login was already sent in the ticket
}

function rangeFor(period: Period): { start: Date; label: string } {
  const now = new Date()
  if (period === 'week') return { start: nyStartOf('week', now), label: 'This week' }
  const start = nyStartOf('month', now)
  return { start, label: 'This month' }
}

const onOrAfter = (date: Date | string | null | undefined, start: Date) =>
  !!date && new Date(date).getTime() >= start.getTime()

export async function getDashboardMetrics(period: Period): Promise<DashboardMetrics> {
  const { start, label } = rangeFor(period)
  const now = new Date()

  const [allOrders, allLeads, openIssuesRow, overdueTasksRow] = await Promise.all([
    db.select().from(orders),
    db.select().from(leads),
    db.select({ n: sql<number>`count(*)::int` }).from(issues).where(isNull(issues.resolvedAt)),
    // A delivery reminder whose ticket already shows the login being sent is
    // paperwork (mark it delivered on Operations), not real overdue work.
    db.execute(sql`select count(*)::int as n,
        count(*) filter (where t.type = 'delivery' and s.handover_at is not null)::int as sent
      from tasks t
      left join orders o on o.id = t.order_id
      left join leads l on l.id = o.lead_id
      left join ops_ticket_scans s on s.channel_id = l.discord_channel_id
      where t.status = 'open' and t.due_at < ${now}`).then((r) => r.rows as { n: number; sent: number }[]),
  ])

  // Range-based order metrics (bucketed by paidAt for revenue-linked figures).
  const paidInRange = allOrders.filter(
    (o) => o.paymentStatus === 'paid' && onOrAfter(o.paidAt, start)
  )
  const revenueCents = paidInRange.reduce((s, o) => s + o.priceCents, 0)
  const paidOrders = paidInRange.length
  const avgOrderValueCents = paidOrders ? Math.round(revenueCents / paidOrders) : 0
  const supplierPayoutCents = paidInRange.reduce((s, o) => s + o.supplierPayoutCents, 0)
  const serviceFeeCents = paidInRange.reduce((s, o) => s + (o.serviceFeeCents ?? 0), 0)
  const netProfitCents = paidInRange.reduce((s, o) => s + (o.netProfitCents ?? 0), 0)

  const refundsInRange = allOrders.filter(
    (o) =>
      (o.paymentStatus === 'refunded' || o.paymentStatus === 'chargeback') &&
      onOrAfter(o.paidAt ?? o.createdAt, start)
  )
  const refundsCount = refundsInRange.length
  const refundsCents = refundsInRange.reduce((s, o) => s + o.priceCents, 0)

  // Leads (cohort by created date in range).
  const leadsInRange = allLeads.filter((l) => onOrAfter(l.createdAt, start))
  const newLeads = leadsInRange.length
  const won = leadsInRange.filter((l) => l.status === 'completed')
  const lost = leadsInRange.filter((l) => l.status === 'cancelled').length
  const decided = won.length + lost
  const closeRatePct = decided ? Math.round((won.length / decided) * 100) : null

  // Best lead source among converted (completed) leads in range.
  const sourceCounts = new Map<string, number>()
  for (const l of won) sourceCounts.set(l.source, (sourceCounts.get(l.source) ?? 0) + 1)
  let bestLeadSource: string | null = null
  let bestN = 0
  for (const [src, n] of sourceCounts) {
    if (n > bestN) {
      bestN = n
      bestLeadSource = src
    }
  }

  // Current-state metrics (not range-bound).
  const awaitingDelivery = allOrders.filter(
    (o) => o.status === 'paid' || o.status === 'awaiting_delivery'
  ).length
  const deliveredWithWarranty = allOrders.filter(
    (o) => o.deliveryStatus === 'delivered' && o.warrantyEnd && new Date(o.warrantyEnd) >= now
  )
  const activeWarranties = deliveredWithWarranty.length
  const expiringWarranties = deliveredWithWarranty.filter(
    (o) => warrantyState(o.warrantyEnd, now) === 'expiring'
  ).length

  return {
    period,
    rangeLabel: label,
    revenueCents,
    paidOrders,
    avgOrderValueCents,
    refundsCount,
    refundsCents,
    supplierPayoutCents,
    serviceFeeCents,
    netProfitCents,
    newLeads,
    closeRatePct,
    closeRateBasis: `${won.length} won / ${decided} decided`,
    bestLeadSource,
    awaitingDelivery,
    activeWarranties,
    expiringWarranties,
    openIssues: openIssuesRow[0]?.n ?? 0,
    overdueTasks: (overdueTasksRow[0]?.n ?? 0) - (overdueTasksRow[0]?.sent ?? 0),
    overdueLoginSent: overdueTasksRow[0]?.sent ?? 0,
  }
}
