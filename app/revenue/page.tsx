import Link from 'next/link'
import { and, eq, gte, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { leads, orders } from '@/lib/db/schema'
import { getFinanceStats } from '@/lib/queries/finance'
import { getBlitzBalance, getBlitzTotals } from '@/lib/queries/blitz'
import { getSquareBalance, listSquarePayments, squareConfigured, type SquareBalance, type SquarePayment } from '@/lib/square'
import {
  formatCents,
  splitRevenue,
  SUPPLIER_PCT,
  SERVICE_PCT,
  PROFIT_PCT,
  SUPPLIER_SHARE,
  SERVICE_SHARE,
  PROFIT_SHARE,
} from '@/lib/money'
import { paymentMethodLabel } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { MetricCard } from '@/components/dashboard/metric-card'
import { PeriodToggle } from '@/components/dashboard/period-toggle'
import { PageHeader, SectionLabel } from '@/components/page-header'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Card, CardContent } from '@/components/ui/card'
import { fmtDateTime } from '@/lib/dates'
import { getLang } from '@/lib/i18n/server'
import { makeT } from '@/lib/i18n/core'
import { MoneyTabs } from '@/components/money-tabs'

export const dynamic = 'force-dynamic'

type Period = 'all' | 'month' | 'week'

const PERIOD_OPTIONS = [
  { value: 'all', label: 'all-time' },
  { value: 'month', label: 'month' },
  { value: 'week', label: 'week' },
]

/** Window start that matches how Stripe's month/week figures are bucketed. */
function windowStart(period: Period): Date | null {
  if (period === 'all') return null
  const now = new Date()
  if (period === 'week') {
    const d = new Date(now)
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7)) // Monday = 0
    return d
  }
  return new Date(now.getFullYear(), now.getMonth(), 1)
}

// Translated at render; the Russian reads as "за ..." so it fits every sentence below.
const WINDOW_LABEL: Record<Period, string> = {
  all: 'all time',
  month: 'this month',
  week: 'this week',
}

/**
 * Latest card payments straight from Square (the processor), each linked to
 * the ticket it was recorded on. Square is the live feed; the headline money
 * above comes from CRM orders.
 */
async function getSquareActivity(): Promise<
  | { ok: true; payments: (SquarePayment & { ticket: { id: string; deal: number; user: string | null } | null })[] }
  | { ok: false; error: string }
> {
  if (!squareConfigured()) return { ok: false, error: 'Square is not connected.' }
  try {
    const all = await listSquarePayments(new Date(Date.now() - 14 * 86400_000))
    const recent = all.filter((p) => p.status === 'COMPLETED').reverse().slice(0, 25)
    const ids = recent.map((p) => p.id)
    const linked = ids.length
      ? await db
          .select({ tx: orders.transactionId, id: leads.id, deal: leads.dealNumber, user: leads.discordUsername })
          .from(orders)
          .innerJoin(leads, eq(leads.id, orders.leadId))
          .where(inArray(orders.transactionId, ids))
      : []
    const byTx = new Map(linked.map((l) => [l.tx, { id: l.id, deal: l.deal, user: l.user }]))
    return { ok: true, payments: recent.map((p) => ({ ...p, ticket: byTx.get(p.id) ?? null })) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Square request failed' }
  }
}

interface CardRow {
  key: string
  via: 'Square' | 'Blitz'
  buyer: string
  email: string | null
  at: string
  ticket: { id: string; deal: number; user: string | null } | null
  amountCents: number
  refunded: boolean
}

/** Card sales confirmed through Blitz in the last 14 days, from CRM orders
 *  (Blitz has no list endpoint; each order's transactionId is its Blitz order). */
async function getBlitzActivity(): Promise<CardRow[]> {
  const since = new Date(Date.now() - 14 * 86400_000)
  const rows = await db
    .select({
      tx: orders.transactionId,
      price: orders.priceCents,
      status: orders.status,
      paidAt: orders.paidAt,
      createdAt: orders.createdAt,
      id: leads.id,
      deal: leads.dealNumber,
      user: leads.discordUsername,
      email: leads.email,
    })
    .from(orders)
    .innerJoin(leads, and(eq(leads.id, orders.leadId), eq(orders.transactionId, leads.blitzOrderId)))
    .where(gte(orders.createdAt, since))
  return rows.map((r) => ({
    key: `blitz-${r.tx}`,
    via: 'Blitz' as const,
    buyer: r.email ?? r.user ?? `DEAL-${r.deal}`,
    email: r.email,
    at: new Date(r.paidAt ?? r.createdAt).toISOString(),
    ticket: { id: r.id, deal: r.deal, user: r.user },
    amountCents: r.price,
    refunded: r.status === 'refunded' || r.status === 'chargeback',
  }))
}

export default async function RevenuePage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>
}) {
  const { period: periodParam } = await searchParams
  const period: Period =
    periodParam === 'week' ? 'week' : periodParam === 'month' ? 'month' : 'all'
  const lang = await getLang()
  const t = makeT(lang)
  const windowLabel = t(WINDOW_LABEL[period])
  const fmtWhen = (iso: string) => fmtDateTime(iso, lang)

  const blitzPromise = getBlitzTotals().catch(() => null)
  const blitzBalancePromise = getBlitzBalance().catch(() => null)
  const blitzActivityPromise = getBlitzActivity().catch((): CardRow[] => [])
  const [f, square, balance] = await Promise.all([
    getFinanceStats(windowStart(period)),
    getSquareActivity(),
    squareConfigured()
      ? getSquareBalance().catch((): SquareBalance | null => null)
      : Promise.resolve<SquareBalance | null>(null),
  ])
  const blitz = await blitzPromise
  const blitzBalance = await blitzBalancePromise
  // One card feed: Square (its own API) + Blitz (CRM orders), newest first.
  const cardRows: CardRow[] = [
    ...(square.ok
      ? square.payments.map((p) => ({
          key: `square-${p.id}`,
          via: 'Square' as const,
          buyer: p.card_details?.card?.cardholder_name ?? p.buyer_email_address ?? p.id.slice(0, 14),
          email: p.buyer_email_address ?? null,
          at: p.created_at,
          ticket: p.ticket,
          amountCents: p.amount_money.amount,
          refunded: (p.refunded_money?.amount ?? 0) > 0,
        }))
      : []),
    ...(await blitzActivityPromise),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 40)
  const maxMethod = Math.max(1, ...f.byMethod.map((m) => m.cents))

  // Headline money comes from CRM orders. Every past Stripe charge was synced
  // into orders, and card-link (Square) and crypto sales are recorded as
  // orders by Mark Paid, so orders are the one complete source now that Stripe
  // is no longer the processor.
  const revenueCents = f.revenueCents
  const paidCount = f.paidCount

  const split = splitRevenue(revenueCents)
  const supplierPayoutCents = split.supplierPayoutCents
  const serviceFeeCents = split.serviceFeeCents
  const grossProfitCents = split.profitCents
  const commissionCents = f.commissionCents // order-level, windowed
  const netProfitCents = grossProfitCents - commissionCents
  // Refunds come from synced orders (which carry Stripe's refund state) so they
  // follow the selected window like every other flow on this page.
  const refundsCount = f.refundsCount
  const refundsCents = f.refundsCents

  const segments = [
    { key: 'supplier', label: t('Supplier {pct}', { pct: SUPPLIER_PCT }), cents: supplierPayoutCents, pct: SUPPLIER_SHARE * 100, bar: 'bg-muted-foreground/40', dot: 'bg-muted-foreground/60' },
    { key: 'service', label: t('Service {pct}', { pct: SERVICE_PCT }), cents: serviceFeeCents, pct: SERVICE_SHARE * 100, bar: 'bg-sky-500/50', dot: 'bg-sky-500' },
    { key: 'profit', label: t('Profit {pct}', { pct: PROFIT_PCT }), cents: grossProfitCents, pct: PROFIT_SHARE * 100, bar: 'bg-primary/60', dot: 'bg-primary' },
  ]

  return (
    <div className="space-y-10">
      <MoneyTabs current="/revenue" />
      <PageHeader
        marker={t('revenue')}
        title={t('Revenue')}
        meta={t('{count} payments · {window} · crm', { count: paidCount, window: windowLabel })}
        action={
          <div className="flex flex-wrap items-center justify-center gap-2">
            <PeriodToggle period={period} basePath="/revenue" options={PERIOD_OPTIONS} />
          </div>
        }
      />

      {/* FLOW: money earned in the selected window, and where it splits */}
      <section className="space-y-3">
        <SectionLabel>{t('money {window}', { window: windowLabel })}</SectionLabel>

        <Card>
          <CardContent className="space-y-6 py-6">
            {/* Headline revenue for the window */}
            <div className="text-center">
              <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">
                {t('Revenue · {window}', { window: windowLabel })}
              </div>
              <div className="mt-2 font-heading text-[2.6rem] leading-none font-semibold tabular-nums">
                {formatCents(revenueCents)}
              </div>
              <div className="mt-2 font-mono text-[11px] text-muted-foreground">
                {t('{count} payments', { count: paidCount })}
              </div>
            </div>

            {/* Where that revenue goes: the 55 / 10 / 35 split as one bar */}
            <div className="space-y-3">
              <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">
                <span>{t('where it goes')}</span>
                <span>{t('of {amount}', { amount: formatCents(revenueCents) })}</span>
              </div>
              <div className="flex h-3 w-full overflow-hidden rounded-full">
                {segments.map((s) => (
                  <div key={s.key} className={cn('h-full', s.bar)} style={{ width: `${s.pct}%` }} />
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {segments.map((s) => (
                  <div key={s.key} className="flex items-center gap-2.5">
                    <span className={cn('size-2.5 shrink-0 rounded-full', s.dot)} />
                    <div className="min-w-0">
                      <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                        {s.label}
                      </div>
                      <div className="text-lg font-semibold tabular-nums">{formatCents(s.cents)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Profit math for the window: gross profit − commission = net */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label={t('Gross profit ({pct})', { pct: PROFIT_PCT })}
            value={formatCents(grossProfitCents)}
            sub={windowLabel}
            accent="admin"
          />
          <MetricCard
            label={t('Affiliate commissions')}
            value={`- ${formatCents(commissionCents)}`}
            sub={t('{window} · from attributed sales', { window: windowLabel })}
          />
          <MetricCard
            label={t('Net profit')}
            value={formatCents(netProfitCents)}
            sub={t('{window} · after commission', { window: windowLabel })}
            accent="admin"
          />
          <MetricCard
            label={t('Refunds / chargebacks')}
            value={refundsCount}
            sub={
              refundsCount
                ? `${formatCents(refundsCents)} · ${windowLabel}`
                : t('none {window}', { window: windowLabel })
            }
          />
        </div>
      </section>

      {/* BALANCES: current stocks, not tied to the window */}
      <section className="space-y-3">
        <SectionLabel>{t('balances · right now')}</SectionLabel>
        {!balance && (
          <Card>
            <CardContent className="py-4 text-sm text-muted-foreground">
              {t('The Square balance could not be loaded right now. Refresh to try again.')}
            </CardContent>
          </Card>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {balance && (
            <>
              <MetricCard
                label={t('In Square')}
                value={formatCents(balance.balanceCents)}
                sub={t('after Square fees · not yet sent to bank')}
                accent="admin"
              />
              <MetricCard
                label={t('On the way to bank')}
                value={formatCents(balance.inTransitCents)}
                sub={
                  balance.lastPayout?.arrivalDate
                    ? t('last deposit arrives {date}', { date: balance.lastPayout.arrivalDate })
                    : t('no deposits yet')
                }
              />
              <MetricCard
                label={t('Deposited to bank')}
                value={formatCents(balance.depositedCents)}
                sub={t('from Square · all-time')}
              />
            </>
          )}
          {blitzBalance && (
            <MetricCard
              label={blitzBalance.estimated ? t('Blitz balance (est.)') : t('Blitz balance')}
              value={formatCents(blitzBalance.balanceCents)}
              sub={t('{amount} withdrawn · manage on the dashboard', {
                amount: formatCents(blitzBalance.withdrawnTotalCents),
              })}
              accent="admin"
            />
          )}
          {blitz && (
            <MetricCard
              label={t('Collected through Blitz')}
              value={formatCents(blitz.collectedCents)}
              sub={t('{count} card sales · all-time', { count: blitz.sales })}
            />
          )}
          <MetricCard
            label={t('Commission owed')}
            value={formatCents(f.commissionOwedCents)}
            sub={t('{amount} paid · all-time', { amount: formatCents(f.commissionPaidCents) })}
          />
        </div>
      </section>

      {/* Payment mix for the window */}
      <section className="space-y-3">
        <SectionLabel>{t('payment mix · {window}', { window: windowLabel })}</SectionLabel>
        <Card>
          <CardContent className="space-y-3 py-5">
            {f.byMethod.length === 0 && (
              <p className="text-sm text-muted-foreground">{t('No paid orders {window}.', { window: windowLabel })}</p>
            )}
            {f.byMethod.map((m) => (
              <div key={m.method} className="flex items-center gap-3">
                <span className="w-24 shrink-0 font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                  {t(paymentMethodLabel(m.method))}
                </span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${Math.round((m.cents / maxMethod) * 100)}%` }}
                  />
                </div>
                <span className="w-24 shrink-0 text-right text-sm tabular-nums">{formatCents(m.cents)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </section>

      {/* Affiliates (running totals, all-time) */}
      <section className="space-y-3">
        <SectionLabel>{t('affiliates · all-time')}</SectionLabel>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Affiliate')}</TableHead>
                <TableHead>{t('Code')}</TableHead>
                <TableHead className="text-right">{t('Sales')}</TableHead>
                <TableHead className="text-right">{t('Revenue driven')}</TableHead>
                <TableHead className="text-right">{t('Owed')}</TableHead>
                <TableHead className="text-right">{t('Paid')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {f.affiliates.filter((a) => a.sales > 0).length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                    {t('No affiliate sales yet.')}
                  </TableCell>
                </TableRow>
              )}
              {f.affiliates
                .filter((a) => a.sales > 0)
                .map((a) => (
                  <TableRow key={a.name}>
                    <TableCell className="font-medium">{a.name}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {a.code ? <span className="rounded bg-muted px-1.5 py-0.5">{a.code}</span> : '—'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{a.sales}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCents(a.revenueCents)}</TableCell>
                    <TableCell className="text-right tabular-nums font-medium">{formatCents(a.owedCents)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{formatCents(a.paidCents)}</TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </div>
      </section>

      {/* Card activity (latest, not windowed): Square + Blitz */}
      <section className="space-y-3">
        <SectionLabel>{t('card payments · last 14 days')}</SectionLabel>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Buyer')}</TableHead>
                <TableHead>{t('Ticket')}</TableHead>
                <TableHead>{t('Via')}</TableHead>
                <TableHead className="text-right">{t('Amount')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cardRows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                    {t('No card payments in the last 14 days.')}
                  </TableCell>
                </TableRow>
              )}
              {cardRows.map((p) => (
                <TableRow key={p.key}>
                  <TableCell className="text-sm">
                    {p.buyer}
                    <div className="text-xs text-muted-foreground">
                      {p.email && p.email !== p.buyer ? `${p.email} · ` : ''}
                      {fmtWhen(p.at)}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm">
                    {p.ticket ? (
                      <Link href={`/tickets/${p.ticket.id}`} className="font-mono text-xs text-primary hover:underline">
                        DEAL-{p.ticket.deal}
                        {p.ticket.user && p.ticket.user !== p.buyer ? ` · @${p.ticket.user}` : ''}
                      </Link>
                    ) : (
                      <span className="text-xs text-amber-500">{t('not linked to a ticket yet')}</span>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{p.via}</TableCell>
                  <TableCell className={cn('text-right tabular-nums', p.refunded && 'text-muted-foreground line-through')}>
                    {formatCents(p.amountCents)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  )
}
