import { and, desc, eq, isNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { commissionAdjustments, commissions, coaches as coachesTable, payoutRequests } from '@/lib/db/schema'
import { getPayoutSummary } from '@/lib/queries/payouts'
import { formatCents } from '@/lib/money'
import { titleCase, paymentMethodLabel } from '@/lib/labels'
import { fmtDate } from '@/lib/dates'
import { getLang } from '@/lib/i18n/server'
import { makeT } from '@/lib/i18n/core'
import { PayoutRequestActions } from '@/components/payouts/payout-request'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { PageHeader, SectionLabel } from '@/components/page-header'
import { PayCoachDialog } from '@/components/payouts/pay-coach-dialog'
import { MoneyTabs } from '@/components/money-tabs'
import { AdjustmentForm, ReversalActions, VoidAdjustment } from '@/components/payouts/adjustments'
import { ADJUSTMENT_KINDS, type AdjustmentKind } from '@/lib/payouts/balance'

export const dynamic = 'force-dynamic'

export default async function PayoutsPage() {
  const lang = await getLang()
  const t = makeT(lang)
  const NONE = <span className="text-muted-foreground/60">{t('None')}</span>
  const { coaches, history } = await getPayoutSummary()
  const totalPayable = coaches.reduce((s, c) => s + Math.max(0, c.dueCents), 0)

  // Paid commissions later reversed by a refund/dispute — money went out, needs review.
  const reviews = await db
    .select({
      id: commissions.id,
      amountCents: commissions.amountCents,
      paidAt: commissions.paidAt,
      reason: commissions.cancelReason,
      coachName: coachesTable.name,
    })
    .from(commissions)
    .leftJoin(coachesTable, eq(commissions.coachId, coachesTable.id))
    .where(and(eq(commissions.status, 'reversed'), eq(commissions.needsReview, true)))

  // Open adjustments (go into each partner's next payout).
  const openAdjustments = await db
    .select({
      id: commissionAdjustments.id,
      amountCents: commissionAdjustments.amountCents,
      kind: commissionAdjustments.kind,
      reason: commissionAdjustments.reason,
      createdBy: commissionAdjustments.createdBy,
      createdAt: commissionAdjustments.createdAt,
      coachName: coachesTable.name,
    })
    .from(commissionAdjustments)
    .leftJoin(coachesTable, eq(commissionAdjustments.coachId, coachesTable.id))
    .where(and(isNull(commissionAdjustments.payoutId), isNull(commissionAdjustments.voidedAt)))
    .orderBy(desc(commissionAdjustments.createdAt))
  const partnerOptions = coaches.map((c) => ({ id: c.coachId, name: c.promoCode ? `${c.name} (${c.promoCode})` : c.name })).sort((a, b) => a.name.localeCompare(b.name))

  // Pending payout requests from coaches (spec §28).
  const requests = await db
    .select({
      id: payoutRequests.id,
      amountCents: payoutRequests.amountCents,
      note: payoutRequests.note,
      createdAt: payoutRequests.createdAt,
      coachName: coachesTable.name,
    })
    .from(payoutRequests)
    .leftJoin(coachesTable, eq(payoutRequests.coachId, coachesTable.id))
    .where(eq(payoutRequests.status, 'pending'))

  return (
    <div className="space-y-8">
      <MoneyTabs current="/payouts" />
      <PageHeader
        marker={t('payouts')}
        title={t('Payouts')}
        meta={t('{amount} payable now', { amount: formatCents(totalPayable) })}
      />

      {reviews.length > 0 && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm dark:border-rose-900 dark:bg-rose-950/40">
          <p className="font-medium text-rose-700 dark:text-rose-300">
            {t('Paid commissions reversed, needs review: {count}', { count: reviews.length })}
          </p>
          <p className="mt-1 text-rose-600/90 dark:text-rose-300/80">
            {t(
              'These were already paid out, then the sale was refunded or disputed. Choose how each one is settled:'
            )}
          </p>
          <ul className="mt-2 space-y-1 text-rose-700 dark:text-rose-300">
            {reviews.map((r) => (
              <li key={r.id}>
                {r.coachName ?? t('Unknown coach')}: {formatCents(r.amountCents)} ({t(titleCase(r.reason ?? 'refund'))})
                {r.paidAt ? ` · ${t('paid {date}', { date: fmtDate(r.paidAt, lang) })}` : ''}
                <ReversalActions commissionId={r.id} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {requests.length > 0 && (
        <div className="space-y-3">
          <SectionLabel>{t('payout requests')}</SectionLabel>
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Coach')}</TableHead>
                  <TableHead className="text-right">{t('Requested')}</TableHead>
                  <TableHead>{t('Note')}</TableHead>
                  <TableHead className="text-right">{t('Action')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {requests.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.coachName ?? t('Unknown coach')}</TableCell>
                    <TableCell className="text-right tabular-nums font-medium">{formatCents(r.amountCents)}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{r.note ?? NONE}</TableCell>
                    <TableCell>
                      <PayoutRequestActions id={r.id} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {/* Coaches — approved (payable), held, paid */}
      <div className="space-y-3">
        <SectionLabel>{t('coach balances')}</SectionLabel>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Coach')}</TableHead>
                <TableHead className="text-right">{t('Held (in 7d hold)')}</TableHead>
                <TableHead className="text-right">{t('Approved (payable)')}</TableHead>
                <TableHead className="text-right">{t('Adjustments')}</TableHead>
                <TableHead className="text-right">{t('Paid to date')}</TableHead>
                <TableHead className="text-right">{t('Action')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {coaches.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                    {t('No coaches yet.')}
                  </TableCell>
                </TableRow>
              )}
              {coaches.map((c) => (
                <TableRow key={c.coachId}>
                  <TableCell className="font-medium">
                    {c.name}
                    {c.promoCode && (
                      <span className="ml-2 font-mono text-xs text-muted-foreground">{c.promoCode}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {c.heldCount ? `${formatCents(c.heldCents)} · ${c.heldCount}` : NONE}
                  </TableCell>
                  <TableCell className="text-right tabular-nums font-medium">
                    {c.pendingCount ? `${formatCents(c.pendingCents)} · ${c.pendingCount}` : NONE}
                  </TableCell>
                  <TableCell className={c.adjustmentCents < 0 ? 'text-right tabular-nums text-rose-600' : 'text-right tabular-nums'}>
                    {c.adjustmentCount ? `${c.adjustmentCents > 0 ? '+' : ''}${formatCents(c.adjustmentCents)}` : NONE}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {formatCents(c.paidCents)}
                  </TableCell>
                  <TableCell className="text-right">
                    <PayCoachDialog
                      coachId={c.coachId}
                      coachName={c.name}
                      amountCents={c.dueCents}
                      count={c.pendingCount}
                      adjustmentCents={c.adjustmentCents}
                      defaultMethod={c.payoutMethod}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          {t(
            'Commissions approve automatically 7 days after payment, unless the charge is refunded or disputed.'
          )}
        </p>
      </div>

      {/* Adjustments */}
      <div className="space-y-3">
        <SectionLabel>{t('adjustments')}</SectionLabel>
        <AdjustmentForm partners={partnerOptions} />
        {openAdjustments.length > 0 && (
          <ul className="space-y-1 rounded-xl border bg-card p-4 text-sm">
            {openAdjustments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <span className="font-medium">{a.coachName ?? t('Unknown coach')}</span>
                  {' · '}
                  <span className={a.amountCents < 0 ? 'tabular-nums text-rose-600' : 'tabular-nums text-emerald-600'}>
                    {a.amountCents > 0 ? '+' : ''}
                    {formatCents(a.amountCents)}
                  </span>
                  {' · '}
                  {t(ADJUSTMENT_KINDS[a.kind as AdjustmentKind] ?? a.kind)}
                  <span className="text-muted-foreground">
                    {' · '}
                    {a.reason} · {a.createdBy}, {fmtDate(a.createdAt, lang)}
                  </span>
                </span>
                <VoidAdjustment id={a.id} />
              </li>
            ))}
          </ul>
        )}
        <p className="text-center text-xs text-muted-foreground">{t('Adjustments are added to the partner’s next payout. If deductions are larger than what they’ve earned, nothing is paid and the rest carries over.')}</p>
      </div>

      {/* Payout history */}
      <div className="space-y-3">
        <SectionLabel>{t('payout history')}</SectionLabel>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Coach')}</TableHead>
                <TableHead>{t('Period')}</TableHead>
                <TableHead className="text-right">{t('Buyers')}</TableHead>
                <TableHead className="text-right">{t('Amount')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead>{t('Method')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                    {t('No payouts yet.')}
                  </TableCell>
                </TableRow>
              )}
              {history.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.coachName}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {t('{from} to {to}', { from: fmtDate(p.periodStart, lang), to: fmtDate(p.periodEnd, lang) })}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{p.buyerCount}</TableCell>
                  <TableCell className="text-right tabular-nums font-medium">{formatCents(p.totalCents)}</TableCell>
                  <TableCell>{t(titleCase(p.status))}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {p.method ? t(paymentMethodLabel(p.method)) : NONE}
                    {p.transactionRef ? ` · ${p.transactionRef}` : ''}
                    {p.paidBy ? ` · ${t('by {name}', { name: p.paidBy })}` : ''}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  )
}
