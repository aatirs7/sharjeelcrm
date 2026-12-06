import { and, isNull, sql } from 'drizzle-orm'
import { db } from '../db'
import { commissionAdjustments, commissions } from '../db/schema'

/**
 * One place for "what is this partner owed right now". Every screen and the
 * payout itself use these rules, so the numbers always agree:
 *  - commissions: approved, not yet in a payout, and the sale is still paid
 *  - adjustments: open bonus / deduction / clawback lines (not voided, not paid out)
 *  - due = commissions + adjustments (can be zero or negative: nothing is paid then)
 */
export interface Balance {
  commissionCents: number
  commissionCount: number
  adjustmentCents: number
  adjustmentCount: number
  dueCents: number
  oldestApprovedAt: Date | null
}

export const PAYABLE_COMMISSION = sql`${commissions.status} = 'approved' and ${commissions.payoutId} is null and ${commissions.orderId} in (select id from orders where payment_status = 'paid')`

const EMPTY: Balance = { commissionCents: 0, commissionCount: 0, adjustmentCents: 0, adjustmentCount: 0, dueCents: 0, oldestApprovedAt: null }

export async function balances(coachId?: string): Promise<Map<string, Balance>> {
  const [comm, adj] = await Promise.all([
    db
      .select({
        coachId: commissions.coachId,
        cents: sql<number>`coalesce(sum(${commissions.amountCents}), 0)::int`,
        n: sql<number>`count(*)::int`,
        oldest: sql<Date | null>`min(${commissions.approvedAt})`,
      })
      .from(commissions)
      .where(coachId ? and(PAYABLE_COMMISSION, sql`${commissions.coachId} = ${coachId}`) : PAYABLE_COMMISSION)
      .groupBy(commissions.coachId),
    db
      .select({
        coachId: commissionAdjustments.coachId,
        cents: sql<number>`coalesce(sum(${commissionAdjustments.amountCents}), 0)::int`,
        n: sql<number>`count(*)::int`,
      })
      .from(commissionAdjustments)
      .where(
        and(
          isNull(commissionAdjustments.payoutId),
          isNull(commissionAdjustments.voidedAt),
          coachId ? sql`${commissionAdjustments.coachId} = ${coachId}` : undefined,
        ),
      )
      .groupBy(commissionAdjustments.coachId),
  ])
  const out = new Map<string, Balance>()
  const get = (id: string) => {
    if (!out.has(id)) out.set(id, { ...EMPTY })
    return out.get(id)!
  }
  for (const c of comm) {
    const b = get(c.coachId)
    b.commissionCents = Number(c.cents)
    b.commissionCount = Number(c.n)
    b.oldestApprovedAt = c.oldest ? new Date(c.oldest) : null
  }
  for (const a of adj) {
    const b = get(a.coachId)
    b.adjustmentCents = Number(a.cents)
    b.adjustmentCount = Number(a.n)
  }
  for (const b of out.values()) b.dueCents = b.commissionCents + b.adjustmentCents
  return out
}

export async function balanceFor(coachId: string): Promise<Balance> {
  return (await balances(coachId)).get(coachId) ?? { ...EMPTY }
}

export const ADJUSTMENT_KINDS = {
  bonus: 'Bonus',
  deduction: 'Deduction',
  clawback: 'Refunded sale',
} as const
export type AdjustmentKind = keyof typeof ADJUSTMENT_KINDS
