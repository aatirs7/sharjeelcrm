import { SectionLabel } from '@/components/page-header'
import { MetricCard } from '@/components/dashboard/metric-card'
import { formatCents } from '@/lib/money'
import { fmtDate } from '@/lib/dates'
import { getLang } from '@/lib/i18n/server'
import { makeT, type Lang, type TFn } from '@/lib/i18n/core'
import type { BlitzBalance as Balance, BlitzTotals } from '@/lib/queries/blitz'
import {
  BlitzFeeDialog,
  MatchBalanceDialog,
  RecordWithdrawalDialog,
  RemoveLedgerEntryButton,
} from '@/components/dashboard/blitz-ledger-forms'

const BLITZ_DASHBOARD = 'https://useblitz.co/commerce'

function ago(d: Date | null, t: TFn): string {
  if (!d) return t('no Blitz sales yet')
  const mins = Math.round((Date.now() - d.getTime()) / 60000)
  if (mins < 60) return t('last sale {mins} min ago', { mins })
  const hrs = Math.round(mins / 60)
  if (hrs < 48) return t('last sale {hrs}h ago', { hrs })
  return t('last sale {days} days ago', { days: Math.round(hrs / 24) })
}

function balanceSub(b: Balance, t: TFn, lang: Lang): string {
  if (!b.lastCheck)
    return b.feeBps ? t('after fees · not matched to Blitz yet') : t('before fees · not matched to Blitz yet')
  const since = t('matched to Blitz {date}', { date: fmtDate(b.lastCheck.occurredAt, lang) })
  if (b.salesSinceCheckCents > 0 && !b.feeBps) return t('{since} · new sales before fees', { since })
  return since
}

/**
 * Blitz card money. Sales come in automatically from confirmed Blitz orders;
 * withdrawals and balance checks are recorded here, because Blitz can't be
 * asked for its balance (see getBlitzBalance in lib/queries/blitz.ts).
 */
export async function BlitzBalance({ totals, b }: { totals: BlitzTotals; b: Balance | null }) {
  const lang = await getLang()
  const t = makeT(lang)
  const day = (d: Date) => fmtDate(d, lang)
  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <SectionLabel>{t('blitz · card payments')}</SectionLabel>
        <a
          href={BLITZ_DASHBOARD}
          target="_blank"
          rel="noreferrer"
          className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground hover:text-foreground"
        >
          {t('open blitz ↗')}
        </a>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {b && (
          <MetricCard
            label={b.estimated ? t('Blitz balance (est.)') : t('Blitz balance')}
            value={formatCents(b.balanceCents)}
            sub={balanceSub(b, t, lang)}
            accent="admin"
          />
        )}
        {b && (
          <MetricCard
            label={t('Withdrawn')}
            value={formatCents(b.withdrawnTotalCents)}
            sub={
              b.lastWithdrawal
                ? t('last {amount} on {date}', {
                    amount: formatCents(b.lastWithdrawal.amountCents),
                    date: day(b.lastWithdrawal.occurredAt),
                  })
                : t('no withdrawals recorded')
            }
          />
        )}
        <MetricCard
          label={t('Collected through Blitz')}
          value={formatCents(totals.collectedCents)}
          sub={t('{sales} sales · today {today} · {ago}', {
            sales: totals.sales,
            today: formatCents(totals.todayCents),
            ago: ago(totals.lastSaleAt, t),
          })}
        />
        <MetricCard
          label={t('Waiting to pay')}
          value={totals.waitingCheckouts}
          sub={
            totals.refundedCents
              ? t('{amount} refunded', { amount: formatCents(totals.refundedCents) })
              : t('card links sent, not paid yet')
          }
        />
      </div>

      {b && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <RecordWithdrawalDialog />
          <MatchBalanceDialog />
          <BlitzFeeDialog bps={b.feeBps} />
        </div>
      )}

      {b && b.recent.length > 0 && (
        <ul className="mx-auto max-w-xl divide-y rounded-xl border bg-card text-sm">
          {b.recent.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-2">
              <span className="text-muted-foreground">
                {day(e.occurredAt)} · {e.kind === 'withdrawal' ? t('Withdrawal') : t('Matched to Blitz')}
                {e.note ? ` · ${e.note}` : ''}
              </span>
              <span className="flex items-center gap-3">
                <span className="tabular-nums">
                  {e.kind === 'withdrawal' ? `−${formatCents(e.amountCents)}` : formatCents(e.amountCents)}
                </span>
                <RemoveLedgerEntryButton id={e.id} />
              </span>
            </li>
          ))}
        </ul>
      )}

      <p className="text-center text-xs text-muted-foreground">
        {t(
          'New Blitz sales add to the balance automatically. Record each withdrawal here so it comes off. Every so often, match it to the number Blitz shows to correct for fees.'
        )}
      </p>
    </div>
  )
}
