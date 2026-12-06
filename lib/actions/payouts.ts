'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { db } from '../db'
import { commissionAdjustments, commissions, payouts, coaches } from '../db/schema'
import { requireAdmin, requireCapability } from '../auth'
import { recomputeCoachRollups } from '../automations'
import { postPayoutProof } from '../discord-posts'
import { logAudit } from '../audit'

const DAY = 86_400_000

export interface PayoutInput {
  method?: string | null
  transactionRef?: string | null
  notes?: string | null
}

/**
 * Batch a coach's approved, unpaid commissions into a single paid payout for the
 * current 7-day cycle: create the payout row, flip those commissions to `paid`
 * with the payout id, then refresh the coach's rollups. Returns the payout id
 * (or null when there is nothing to pay).
 */
export async function payoutCoach(coachId: string, input: PayoutInput = {}): Promise<string | null> {
  const rep = await requireCapability('payouts')
  const now = new Date()
  const periodStart = new Date(now.getTime() - 7 * DAY)

  // Create the payout first, then claim its commissions in one conditional
  // update. A double-click (or "Pay" racing "Approve & pay") makes the second
  // call claim nothing, so the same commissions can never be paid twice, and
  // a commission cancelled or refunded meanwhile is never flipped to paid.
  const [payout] = await db
    .insert(payouts)
    .values({
      coachId,
      periodStart: periodStart.toISOString().slice(0, 10),
      periodEnd: now.toISOString().slice(0, 10),
      buyerCount: 0,
      totalCents: 0,
      status: 'paid',
      paidAt: now,
      method: input.method?.trim() || null,
      transactionRef: input.transactionRef?.trim() || null,
      notes: input.notes?.trim() || null,
      paidBy: rep.displayName ?? rep.id,
    })
    .returning()
  const approved = await db
    .update(commissions)
    .set({ status: 'paid', paidAt: now, payoutId: payout.id })
    .where(
      and(
        eq(commissions.coachId, coachId),
        eq(commissions.status, 'approved'),
        isNull(commissions.payoutId),
        sql`${commissions.orderId} in (select id from orders where payment_status = 'paid')`,
      ),
    )
    .returning({ amountCents: commissions.amountCents })
  // Open bonus / deduction / clawback lines ride along in the same payout.
  const adjusted = await db
    .update(commissionAdjustments)
    .set({ payoutId: payout.id })
    .where(and(eq(commissionAdjustments.coachId, coachId), isNull(commissionAdjustments.payoutId), isNull(commissionAdjustments.voidedAt)))
    .returning({ amountCents: commissionAdjustments.amountCents })
  const totalCents = approved.reduce((s, c) => s + c.amountCents, 0) + adjusted.reduce((s, a) => s + a.amountCents, 0)
  if (totalCents <= 0) {
    // Nothing to send (or deductions cover it all): put everything back as it was.
    if (approved.length) await db.update(commissions).set({ status: 'approved', paidAt: null, payoutId: null }).where(eq(commissions.payoutId, payout.id))
    if (adjusted.length) await db.update(commissionAdjustments).set({ payoutId: null }).where(eq(commissionAdjustments.payoutId, payout.id))
    await db.delete(payouts).where(eq(payouts.id, payout.id))
    return null
  }
  await db.update(payouts).set({ totalCents, buyerCount: approved.length }).where(eq(payouts.id, payout.id))

  await recomputeCoachRollups(coachId)

  // Announce the payout in the coach-facing Discord channel (best-effort).
  const coach = await db.query.coaches.findFirst({ where: eq(coaches.id, coachId) })
  if (coach) {
    await postPayoutProof({
      coachName: coach.name,
      amountCents: totalCents,
      buyerCount: approved.length,
      method: input.method,
      ref: input.transactionRef,
    })
  }

  await logAudit({
    action: 'payout.paid',
    entity: 'payout',
    entityRef: payout.id.slice(0, 8),
    summary: `Paid ${(totalCents / 100).toFixed(2)} to ${coach?.name ?? 'coach'} (${approved.length} commissions${adjusted.length ? `, ${adjusted.length} adjustments` : ''})`,
    meta: { payoutId: payout.id, coachId, totalCents, adjustments: adjusted.length, method: input.method ?? null, ref: input.transactionRef ?? null },
  })

  revalidatePath('/payouts')
  revalidatePath('/coaches')
  return payout.id
}
