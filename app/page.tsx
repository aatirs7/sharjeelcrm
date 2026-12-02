import { getCurrentRep } from '@/lib/auth'
import { getDashboardMetrics, getTodaySnapshot, type Period } from '@/lib/queries/dashboard'
import { formatCents, SUPPLIER_PCT, SERVICE_PCT, PROFIT_PCT } from '@/lib/money'
import { titleCase } from '@/lib/labels'
import { MetricCard } from '@/components/dashboard/metric-card'
import { PeriodToggle } from '@/components/dashboard/period-toggle'
import { TaskInbox } from '@/components/tasks/task-inbox'
import { PageHeader, SectionLabel } from '@/components/page-header'
import { BlitzBalance } from '@/components/dashboard/blitz-balance'
import { getBlitzBalance, getBlitzTotals } from '@/lib/queries/blitz'
import { getT } from '@/lib/i18n/server'
import type { TFn } from '@/lib/i18n/core'

/** "3 won / 5 decided" from the dashboard query, re-said in the person's language. */
function closeBasis(basis: string, t: TFn): string {
  const m = /^(\d+) won \/ (\d+) decided$/.exec(basis)
  return m ? t('{won} won / {decided} decided', { won: m[1], decided: m[2] }) : basis
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>
}) {
  const { period: periodParam } = await searchParams
  const period: Period = periodParam === 'week' ? 'week' : 'month'

  const rep = await getCurrentRep()
  const t = await getT()
  const isAdmin = rep?.role === 'admin' || rep?.role === 'owner'
  const [m, today, blitz, blitzBalance] = await Promise.all([
    getDashboardMetrics(period),
    getTodaySnapshot(),
    isAdmin ? getBlitzTotals().catch(() => null) : Promise.resolve(null),
    isAdmin ? getBlitzBalance().catch(() => null) : Promise.resolve(null),
  ])

  // CRM orders are the source of truth for money: past Stripe charges were
  // synced into orders, and card-link (Square) and crypto sales are recorded
  // as orders by Mark Paid.
  const revenueCents = m.revenueCents
  const payCount = m.paidOrders
  const aovCents = payCount ? Math.round(revenueCents / payCount) : 0
  const payoutCents = m.supplierPayoutCents
  const serviceCents = m.serviceFeeCents
  const profitCents = m.netProfitCents
  const refundsCount = m.refundsCount
  const refundsCents = m.refundsCents

  return (
    <div className="space-y-8">
      <PageHeader
        marker={t('overview')}
        title={t('Dashboard')}
        meta={rep ? t('Signed in as {name}', { name: rep.displayName ?? rep.email ?? rep.id }) : undefined}
      />

      {/* Today */}
      <div className="space-y-3">
        <SectionLabel>{t('today')}</SectionLabel>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <MetricCard label={t('New tickets')} value={today.newLeads} />
          <MetricCard label={t('Completed')} value={today.completed} />
          <MetricCard label={t('Revenue')} value={formatCents(today.revenueCents)} />
          <MetricCard label={t('Referral sales')} value={today.referralSales} />
          <MetricCard label={t('Follow-ups due')} value={today.followUpsDue} sub={today.followUpsDue ? t('today') : t('all clear')} />
        </div>
      </div>

      {isAdmin && blitz && <BlitzBalance totals={blitz} b={blitzBalance} />}

      {/* Everything below follows the week / month toggle. */}
      <div className="flex flex-col items-center gap-2 border-t border-border/60 pt-8">
        <PeriodToggle period={period} keepScroll />
        <span className="font-mono text-xs text-muted-foreground">{t('Below: {range}', { range: t(m.rangeLabel).toLowerCase() })}</span>
      </div>

      {/* Revenue / sales */}
      <div className="space-y-3">
      <SectionLabel>{t('revenue & sales')}</SectionLabel>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label={period === 'week' ? t('Revenue (week)') : t('Revenue (month)')} value={formatCents(revenueCents)} sub={t('{count} payments', { count: payCount })} />
        <MetricCard label={t('Avg order value')} value={formatCents(aovCents)} />
        <MetricCard
          label={t('Refunds / chargebacks')}
          value={refundsCount}
          sub={refundsCount ? formatCents(refundsCents) : t('none')}
        />
        <MetricCard label={t('Orders awaiting delivery')} value={m.awaitingDelivery} />
      </div>
      {isAdmin && (
        <div className="grid gap-3 sm:grid-cols-3">
          <MetricCard
            label={t('Supplier payout ({pct})', { pct: SUPPLIER_PCT })}
            value={formatCents(payoutCents)}
            accent="admin"
          />
          <MetricCard
            label={t('Service ({pct})', { pct: SERVICE_PCT })}
            value={formatCents(serviceCents)}
            accent="admin"
          />
          <MetricCard
            label={t('Profit ({pct})', { pct: PROFIT_PCT })}
            value={formatCents(profitCents)}
            accent="admin"
          />
        </div>
      )}
      </div>

      {/* Pipeline / support */}
      <div className="space-y-3">
      <SectionLabel>{t('pipeline & support')}</SectionLabel>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <MetricCard label={period === 'week' ? t('New tickets (week)') : t('New tickets (month)')} value={m.newLeads} />
        <MetricCard
          label={t('Close rate')}
          value={m.closeRatePct == null ? '—' : `${m.closeRatePct}%`}
          sub={closeBasis(m.closeRateBasis, t)}
        />
        <MetricCard
          label={t('Top source')}
          value={m.bestLeadSource ? t(titleCase(m.bestLeadSource)) : '—'}
        />
        <MetricCard
          label={t('Active warranties')}
          value={m.activeWarranties}
          sub={m.expiringWarranties ? t('{count} expiring ≤7d', { count: m.expiringWarranties }) : t('none expiring')}
        />
        <MetricCard label={t('Open issues')} value={m.openIssues} />
        <MetricCard
          label={t('Overdue tasks')}
          value={m.overdueTasks}
          sub={m.overdueLoginSent ? t('{n} more already sent the login: mark delivered on Operations', { n: m.overdueLoginSent }) : m.overdueTasks ? t('needs attention') : t('all clear')}
        />
      </div>
      </div>

      {rep && <TaskInbox repId={rep.id} />}
    </div>
  )
}
