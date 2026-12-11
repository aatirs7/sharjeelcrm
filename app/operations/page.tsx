import Link from 'next/link'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { customers, leads, opsItems, opsTicketScans, orders } from '@/lib/db/schema'
import { getSetting } from '@/lib/settings'
import { assistantAvailable, opsAiAvailable } from '@/lib/ops/assistant-access'
import { PageHeader } from '@/components/page-header'
import { MetricCard } from '@/components/dashboard/metric-card'
import { ItemList, type ListItem } from '@/components/operations/item-list'
import { ItemPanel } from '@/components/operations/item-panel'
import { DeliveredList, type DeliveryRow } from '@/components/operations/delivered-list'
import { TidyList, type TidyRow } from '@/components/operations/tidy-list'
import { ResolvedList } from '@/components/operations/resolved-list'
import { AskBar } from '@/components/search/ask-bar'
import { localAge } from '@/components/operations/age'
import { getT } from '@/lib/i18n/server'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

type Tab = 'attention' | 'delivered' | 'tidy' | 'resolved'
const TABS: { key: Tab; label: string }[] = [
  { key: 'attention', label: 'needs attention' },
  { key: 'delivered', label: 'delivered, not marked' },
  { key: 'tidy', label: 'old paid deals' },
  { key: 'resolved', label: 'done' },
]

interface Health {
  lastRunAt?: string | null
  lastOkAt?: string | null
  lastError?: string | null
}

export default async function OperationsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; item?: string }>
}) {
  const sp = await searchParams
  const t = await getT()
  const ageText = (ms: number) => localAge(ms, t)
  const tab: Tab = (TABS.find((x) => x.key === sp.tab)?.key ?? 'attention') as Tab
  const now = new Date()

  const [ops, aiOn, askOn, healthRow, open] = await Promise.all([
    // (ask bar answers only when the assistant is switched on for this person)
    getSetting('ops'),
    opsAiAvailable(),
    assistantAvailable(),
    db.execute(sql`select value from settings where key = 'opsHealth'`),
    db.select().from(opsItems).where(inArray(opsItems.status, ['open', 'escalated', 'snoozed'])),
  ])
  const health = (healthRow.rows[0]?.value ?? null) as Health | null
  const channelIds = [...new Set(open.map((i) => i.channelId).filter((x): x is string => !!x))]
  const leadIds = [...new Set(open.map((i) => i.leadId).filter((x): x is string => !!x))]
  const orderIds = [...new Set(open.map((i) => i.orderId).filter((x): x is string => !!x))]
  const [scanRows, leadRows, orderRows] = await Promise.all([
    channelIds.length ? db.select().from(opsTicketScans).where(inArray(opsTicketScans.channelId, channelIds)) : [],
    leadIds.length ? db.select().from(leads).where(inArray(leads.id, leadIds)) : [],
    orderIds.length ? db.select().from(orders).where(inArray(orders.id, orderIds)) : [],
  ])
  const custIds = [...new Set(orderRows.map((o) => o.customerId))]
  const custRows = custIds.length ? await db.select({ id: customers.id, name: customers.discordUsername }).from(customers).where(inArray(customers.id, custIds)) : []
  const custOf = new Map(custRows.map((c) => [c.id, c.name]))
  const scanOf = new Map(scanRows.map((s) => [s.channelId, s]))
  const leadOf = new Map(leadRows.map((l) => [l.id, l]))
  const orderOf = new Map(orderRows.map((o) => [o.id, o]))

  const toList = (i: (typeof open)[number]): ListItem => {
    const lead = i.leadId ? leadOf.get(i.leadId) : undefined
    const order = i.orderId ? orderOf.get(i.orderId) : undefined
    const scan = i.channelId ? scanOf.get(i.channelId) : undefined
    return {
      id: i.id,
      kind: i.kind,
      status: i.status,
      channelName: i.channelName,
      deal: lead ? `DEAL-${lead.dealNumber}` : null,
      customer: lead?.discordUsername ?? (order ? custOf.get(order.customerId) ?? null : null),
      since: i.since.toISOString(),
      age: ageText(now.getTime() - i.since.getTime()),
      urgency: i.urgency,
      category: i.category,
      summary: i.summary,
      needsReply: i.needsReply,
      probablyDone: !!scan?.probablyDone,
      hasDraft: !!i.draftText,
      baseline: i.baseline,
      snoozedUntil: i.snoozedUntil?.toISOString() ?? null,
      product: order ? order.package : null,
    }
  }

  const attention = open.filter((i) => i.kind !== 'unmarked_delivery').map(toList)
  const quiet = (x: ListItem) => x.kind === 'customer_waiting' && (x.probablyDone || x.needsReply === false)
  const waiting = attention.filter((x) => x.kind === 'customer_waiting' && !quiet(x) && x.status !== 'snoozed')
  const delayed = attention.filter((x) => x.kind === 'delayed_order' && x.status !== 'snoozed')
  const payments = attention.filter((x) => x.kind === 'payment_problem' && x.status !== 'snoozed')
  const escalated = attention.filter((x) => x.status === 'escalated')
  const deliveries = open.filter((i) => i.kind === 'unmarked_delivery')
  const oldestWait = waiting.reduce<string | null>((m, x) => (!m || x.since < m ? x.since : m), null)

  const selected = sp.item ? await db.query.opsItems.findFirst({ where: eq(opsItems.id, sp.item) }) : null

  const lastRun = health?.lastRunAt ? new Date(health.lastRunAt) : null
  // Quiet hours get one full check an hour (app/api/cron/ops), so only past
  // about 75 minutes does a missing check mean something is wrong.
  const stale = !lastRun || now.getTime() - lastRun.getTime() > 75 * 60_000
  const status = !lastRun
    ? t('not checked yet')
    : t('checked {age} ago', { age: ageText(now.getTime() - lastRun.getTime()) })

  return (
    <div className="space-y-6">
      <PageHeader
        marker={t('operations')}
        title={t('Operations')}
        meta={
          <span className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
            <span className={cn(stale && 'text-amber-600 dark:text-amber-400')}>{status}</span>
            <span>·</span>
            <span>{ops.alertsEnabled ? t('alerts on') : t('alerts off (silent)')}</span>
            <span>·</span>
            <span>{aiOn ? t('ai drafts on') : t('ai drafts off')}</span>
          </span>
        }
      />
      {health?.lastError && (
        <p className="mx-auto max-w-2xl rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-center text-xs text-amber-700 dark:text-amber-300">
          {t('The last check had a problem: {error}', { error: health.lastError })}
        </p>
      )}

      <div className="mx-auto max-w-3xl">
        <AskBar aiOn={askOn} size="md" />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <MetricCard label={t('Waiting for a reply')} value={waiting.length} sub={oldestWait ? t('oldest {age}', { age: ageText(now.getTime() - new Date(oldestWait).getTime()) }) : t('nobody waiting')} />
        <MetricCard label={t('Delayed orders')} value={delayed.length} sub={t('paid over {hours}h, not delivered', { hours: ops.delayHours })} />
        <MetricCard label={t('Payment problems')} value={payments.length} sub={t('chargebacks and refunds')} />
        <MetricCard label={t('Escalated')} value={escalated.length} sub={t('waiting on a manager')} />
        <MetricCard label={t('Delivered, not marked')} value={deliveries.length} sub={t('login sent in the ticket')} />
      </div>

      <nav className="flex flex-wrap items-center justify-center gap-1 border-b border-border/60 pb-3">
        {TABS.map((tb) => (
          <Link
            key={tb.key}
            href={`/operations?tab=${tb.key}`}
            className={cn(
              'rounded-md px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.12em] transition-colors',
              tab === tb.key ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t(tb.label)}
            {tb.key === 'delivered' && deliveries.length > 0 && <span className="ml-1.5 tabular-nums">{deliveries.length}</span>}
          </Link>
        ))}
      </nav>

      {tab === 'attention' && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className={cn('space-y-6', selected ? 'lg:col-span-5' : 'lg:col-span-12 mx-auto w-full max-w-3xl')}>
            <ItemList title={t('needs a reply or action')} items={sortAttention(attention.filter((x) => !quiet(x) && x.status !== 'snoozed'))} selectedId={selected?.id ?? null} emptyText={t('Nothing needs attention right now.')} />
            <ItemList title={t('probably done (no alert)')} items={sortAttention(attention.filter(quiet))} selectedId={selected?.id ?? null} collapsed />
            <ItemList title={t('snoozed')} items={sortAttention(attention.filter((x) => x.status === 'snoozed'))} selectedId={selected?.id ?? null} collapsed />
          </div>
          {selected && (
            <div className="lg:col-span-7">
              <ItemPanel itemId={selected.id} aiOn={aiOn} />
            </div>
          )}
        </div>
      )}

      {tab === 'delivered' && <DeliveredList rows={await deliveryRows(deliveries, leadOf, orderOf)} />}
      {tab === 'tidy' && <TidyList rows={await tidyRows(ops.baselineAt ? new Date(ops.baselineAt) : null)} />}
      {tab === 'resolved' && <ResolvedList />}
    </div>
  )
}

const URGENCY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 }
function sortAttention(list: ListItem[]): ListItem[] {
  return list.slice().sort((a, b) => {
    if ((a.status === 'escalated') !== (b.status === 'escalated')) return a.status === 'escalated' ? -1 : 1
    if (a.kind === 'payment_problem' && b.kind !== 'payment_problem') return -1
    if (b.kind === 'payment_problem' && a.kind !== 'payment_problem') return 1
    const u = (URGENCY_RANK[a.urgency ?? 'normal'] ?? 2) - (URGENCY_RANK[b.urgency ?? 'normal'] ?? 2)
    if (u) return u
    if (a.baseline !== b.baseline) return a.baseline ? 1 : -1 // new problems before the old backlog
    // New problems: longest wait first. The pre-launch backlog: most recent first.
    return a.baseline ? b.since.localeCompare(a.since) : a.since.localeCompare(b.since)
  })
}

async function deliveryRows(
  items: (typeof opsItems.$inferSelect)[],
  leadOf: Map<string, typeof leads.$inferSelect>,
  orderOf: Map<string, typeof orders.$inferSelect>,
): Promise<DeliveryRow[]> {
  return items
    .filter((i) => i.orderId)
    .map((i) => {
      const lead = i.leadId ? leadOf.get(i.leadId) : undefined
      const order = orderOf.get(i.orderId!)
      return {
        orderId: i.orderId!,
        itemId: i.id,
        deal: lead ? `DEAL-${lead.dealNumber}` : null,
        leadId: lead?.id ?? null,
        customer: lead?.discordUsername ?? null,
        channelId: i.channelId,
        channelName: i.channelName,
        product: order?.package ?? null,
        priceCents: order?.priceCents ?? null,
        paidAt: order?.paidAt?.toISOString() ?? null,
        handoverAt: i.since.toISOString(),
      }
    })
    .sort((a, b) => b.handoverAt.localeCompare(a.handoverAt))
}

/**
 * Paid before Operations started, never marked delivered, and no hand-over
 * found in a ticket. Newer orders are tracked as delayed instead.
 */
async function tidyRows(baselineAt: Date | null): Promise<TidyRow[]> {
  const rows = await db
    .select({
      orderId: orders.id,
      package: orders.package,
      priceCents: orders.priceCents,
      paidAt: orders.paidAt,
      createdAt: orders.createdAt,
      leadId: leads.id,
      dealNumber: leads.dealNumber,
      username: leads.discordUsername,
      leadStatus: leads.status,
      channelId: leads.discordChannelId,
      handoverAt: opsTicketScans.handoverAt,
    })
    .from(orders)
    .leftJoin(leads, eq(leads.id, orders.leadId))
    .leftJoin(opsTicketScans, eq(opsTicketScans.channelId, leads.discordChannelId))
    .where(and(eq(orders.paymentStatus, 'paid'), sql`${orders.deliveryStatus} <> 'delivered'`))
    .orderBy(desc(orders.paidAt))
  return rows
    .filter((r) => !r.handoverAt && (!r.leadStatus || ['payment_received', 'fulfillment'].includes(r.leadStatus)))
    .filter((r) => !baselineAt || (r.paidAt ?? r.createdAt) < baselineAt)
    .map((r) => ({
      orderId: r.orderId,
      deal: r.dealNumber ? `DEAL-${r.dealNumber}` : null,
      leadId: r.leadId,
      customer: r.username,
      product: r.package,
      priceCents: r.priceCents,
      paidAt: (r.paidAt ?? r.createdAt).toISOString(),
      hasTicket: !!r.channelId,
    }))
}
