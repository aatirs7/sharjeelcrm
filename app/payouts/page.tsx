import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { commissions, coaches as coachesTable, payoutRequests } from '@/lib/db/schema'
import { getPayoutSummary } from '@/lib/queries/payouts'
import { formatCents } from '@/lib/money'
import { titleCase, paymentMethodLabel } from '@/lib/labels'
import { fmtDate } from '@/lib/dates'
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

export const dynamic = 'force-dynamic'

const NONE = <span className="text-muted-foreground/60">None</span>

export default async function PayoutsPage() {
  const { coaches, history } = await getPayoutSummary()
  const totalPayable = coaches.reduce((s, c) => s + c.pendingCents, 0)

  // Paid commissions later reversed by a refund/dispute — money went out, needs review.
  const reviews = await db
    .select({
      id: commissions.id,
      amountCents: commissions.amountCents,
      reason: commissions.cancelReason,
      coachName: coachesTable.name,
    })
    .from(commissions)
    .leftJoin(coachesTable, eq(commissions.coachId, coachesTable.id))
    .where(and(eq(commissions.status, 'reversed'), eq(commissions.needsReview, true)))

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
      <PageHeader
        marker="payouts"
        title="Payouts"
        meta={`${formatCents(totalPayable)} payable now`}
      />

      {reviews.length > 0 && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm dark:border-rose-900 dark:bg-rose-950/40">
          <p className="font-medium text-rose-700 dark:text-rose-300">
            {reviews.length} paid commission{reviews.length === 1 ? '' : 's'} reversed, needs review
          </p>
          <p className="mt-1 text-rose-600/90 dark:text-rose-300/80">
            These were already paid out, then the sale was refunded or disputed. Ask for the money back
            by hand:
          </p>
          <ul className="mt-2 space-y-1 text-rose-700 dark:text-rose-300">
            {reviews.map((r) => (
              <li key={r.id}>
                {r.coachName ?? 'Unknown coach'}: {formatCents(r.amountCents)} ({titleCase(r.reason ?? 'refund')})
              </li>
            ))}
          </ul>
        </div>
      )}

      {requests.length > 0 && (
        <div className="space-y-3">
          <SectionLabel>payout requests</SectionLabel>
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Coach</TableHead>
                  <TableHead className="text-right">Requested</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {requests.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.coachName ?? 'Unknown coach'}</TableCell>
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
        <SectionLabel>coach balances</SectionLabel>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Coach</TableHead>
                <TableHead className="text-right">Held (in 7d hold)</TableHead>
                <TableHead className="text-right">Approved (payable)</TableHead>
                <TableHead className="text-right">Paid to date</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {coaches.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                    No coaches yet.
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
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {formatCents(c.paidCents)}
                  </TableCell>
                  <TableCell className="text-right">
                    <PayCoachDialog
                      coachId={c.coachId}
                      coachName={c.name}
                      amountCents={c.pendingCents}
                      count={c.pendingCount}
                      defaultMethod={c.payoutMethod}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          Commissions approve automatically 7 days after payment, unless the charge is refunded or
          disputed.
        </p>
      </div>

      {/* Payout history */}
      <div className="space-y-3">
        <SectionLabel>payout history</SectionLabel>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Coach</TableHead>
                <TableHead>Period</TableHead>
                <TableHead className="text-right">Buyers</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Method</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                    No payouts yet.
                  </TableCell>
                </TableRow>
              )}
              {history.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.coachName}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {fmtDate(p.periodStart)} to {fmtDate(p.periodEnd)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{p.buyerCount}</TableCell>
                  <TableCell className="text-right tabular-nums font-medium">{formatCents(p.totalCents)}</TableCell>
                  <TableCell>{titleCase(p.status)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {p.method ? paymentMethodLabel(p.method) : NONE}
                    {p.transactionRef ? ` · ${p.transactionRef}` : ''}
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
