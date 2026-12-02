import { getAnalytics, type Bar } from '@/lib/queries/analytics'
import { formatCents } from '@/lib/money'
import { MetricCard } from '@/components/dashboard/metric-card'
import { PageHeader, SectionLabel } from '@/components/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { titleCase } from '@/lib/labels'
import { getT } from '@/lib/i18n/server'
import type { TFn } from '@/lib/i18n/core'
import { MoneyTabs } from '@/components/money-tabs'

export const dynamic = 'force-dynamic'

/** "3 sold" / "3 sales" from the analytics query, re-said in the person's language. */
function barSub(sub: string, t: TFn): string {
  const m = /^(\d+) (sold|sales)$/.exec(sub)
  if (!m) return sub
  return m[2] === 'sold' ? t('{count} sold', { count: m[1] }) : t('{count} sales', { count: m[1] })
}

function BarList({ bars, money = true, empty, t }: { bars: Bar[]; money?: boolean; empty: string; t: TFn }) {
  const max = Math.max(1, ...bars.map((b) => b.value))
  if (bars.length === 0) return <p className="text-center text-sm text-muted-foreground">{empty}</p>
  return (
    <div className="space-y-2.5">
      {bars.map((b) => (
        <div key={b.label} className="space-y-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate font-medium">{b.label}</span>
            <span className="shrink-0 tabular-nums">
              {money ? formatCents(b.value) : b.value}
              {b.sub && <span className="ml-2 text-xs text-muted-foreground">{barSub(b.sub, t)}</span>}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((b.value / max) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

function RevenueChart({ data, t }: { data: { day: string; cents: number }[]; t: TFn }) {
  const w = 720
  const h = 120
  const max = Math.max(1, ...data.map((d) => d.cents))
  const step = data.length > 1 ? w / (data.length - 1) : w
  const pts = data.map((d, i) => [i * step, h - (d.cents / max) * (h - 12) - 4] as const)
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const area = `0,${h} ${line} ${w},${h}`
  const total = data.reduce((s, d) => s + d.cents, 0)
  return (
    <Card>
      <CardContent className="space-y-2 py-5">
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">{t('Last 30 days')}</span>
          <span className="font-mono text-sm">{formatCents(total)}</span>
        </div>
        <div className="overflow-x-auto">
          <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} preserveAspectRatio="none" role="img" aria-label={t('Revenue over the last 30 days')}>
            <polygon points={area} fill="var(--primary)" opacity="0.12" />
            <polyline points={line} fill="none" stroke="var(--primary)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      </CardContent>
    </Card>
  )
}

export default async function AnalyticsPage() {
  const a = await getAnalytics()
  const t = await getT()

  return (
    <div className="space-y-8">
      <MoneyTabs current="/analytics" />
      <PageHeader marker={t('analytics')} title={t('Analytics')} meta={t('Performance breakdowns')} />

      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label={t('Avg order value')} value={formatCents(a.avgOrderValueCents)} />
        <MetricCard label={t('Refund rate')} value={`${a.refundRatePct}%`} />
        <MetricCard label={t('Repeat customer rate')} value={`${a.repeatCustomerRatePct}%`} />
      </div>

      <div className="space-y-3">
        <SectionLabel>{t('revenue over time')}</SectionLabel>
        <RevenueChart data={a.revenueByDay} t={t} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <SectionLabel>{t('sales by product')}</SectionLabel>
          <Card>
            <CardContent className="py-5">
              <BarList t={t} bars={a.salesByProduct} empty={t('No paid sales yet, so nothing to split by product.')} />
            </CardContent>
          </Card>
        </div>
        <div className="space-y-3">
          <SectionLabel>{t('sales by worker')}</SectionLabel>
          <Card>
            <CardContent className="py-5">
              <BarList t={t} bars={a.salesByWorker} empty={t('No sales from claimed deals yet.')} />
            </CardContent>
          </Card>
        </div>
        <div className="space-y-3">
          <SectionLabel>{t('revenue by coach')}</SectionLabel>
          <Card>
            <CardContent className="py-5">
              <BarList t={t} bars={a.revenueByCoach} empty={t('No coach has brought in a sale yet.')} />
            </CardContent>
          </Card>
        </div>
        <div className="space-y-3">
          <SectionLabel>{t('lost-deal reasons')}</SectionLabel>
          <Card>
            <CardContent className="py-5">
              <BarList
                t={t}
                bars={a.lostReasons.map((b) => ({ ...b, label: t(titleCase(b.label)) }))}
                money={false}
                empty={t('No deals have been lost with a reason yet.')}
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
