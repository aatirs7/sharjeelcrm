'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, isNull } from 'drizzle-orm'
import { db } from '../db'
import { coaches, commissionAdjustments, commissions } from '../db/schema'
import { requireCapability } from '../auth'
import { recomputeCoachRollups } from '../automations'
import { logAudit } from '../audit'
import { getT } from '../i18n/server'
import { ADJUSTMENT_KINDS, type AdjustmentKind } from '../payouts/balance'

/**
 * Manual commission adjustments and settling reversed commissions. Payouts
 * access only. Adjustments are added to the partner's next payout; nothing
 * moves money by itself.
 */
type Result = { ok: true; message?: string } | { ok: false; error: string }

async function payer(): Promise<string | null> {
  try {
    const rep = await requireCapability('payouts')
    return rep.displayName ?? rep.id
  } catch {
    return null
  }
}

const refresh = (coachId: string) => {
  revalidatePath('/payouts')
  revalidatePath('/partners')
  revalidatePath(`/partners/${coachId}`)
  revalidatePath('/coach')
}

export async function addAdjustment(input: { coachId: string; kind: string; dollars: string; reason: string }): Promise<Result> {
  const t = await getT()
  const by = await payer()
  if (!by) return { ok: false, error: t('Only someone with payouts access can do that.') }
  const kind = input.kind as AdjustmentKind
  if (!(kind in ADJUSTMENT_KINDS) || kind === 'clawback') return { ok: false, error: t('Pick bonus or deduction.') }
  const cents = Math.round(Number(String(input.dollars).replace(/[$,\s]/g, '')) * 100)
  if (!Number.isFinite(cents) || cents <= 0 || cents > 500_000) return { ok: false, error: t('Amount must be between $0.01 and $5,000.') }
  const reason = input.reason?.trim().slice(0, 500)
  if (!reason || reason.length < 3) return { ok: false, error: t('Add a reason.') }
  const coach = await db.query.coaches.findFirst({ where: eq(coaches.id, input.coachId) })
  if (!coach) return { ok: false, error: t('Partner not found.') }
  const amountCents = kind === 'bonus' ? cents : -cents
  await db.insert(commissionAdjustments).values({ coachId: coach.id, amountCents, kind, reason, createdBy: by })
  await recomputeCoachRollups(coach.id)
  await logAudit({
    action: 'commission.adjustment',
    entity: 'coach',
    entityRef: coach.promoCode ?? coach.name,
    summary: `${ADJUSTMENT_KINDS[kind]} ${(amountCents / 100).toFixed(2)} for ${coach.name}: ${reason}`,
    meta: { coachId: coach.id, amountCents, kind },
  })
  refresh(coach.id)
  return { ok: true, message: t('Added. It goes into their next payout.') }
}

/** Cancel an adjustment that hasn't been paid out yet. */
export async function voidAdjustment(id: string): Promise<Result> {
  const t = await getT()
  const by = await payer()
  if (!by) return { ok: false, error: t('Only someone with payouts access can do that.') }
  const [row] = await db
    .update(commissionAdjustments)
    .set({ voidedAt: new Date(), voidedBy: by })
    .where(and(eq(commissionAdjustments.id, id), isNull(commissionAdjustments.payoutId), isNull(commissionAdjustments.voidedAt)))
    .returning()
  if (!row) return { ok: false, error: t('That adjustment was already paid out or removed.') }
  // A clawback created from a reversal sends the reversal back to review.
  if (row.commissionId) {
    await db
      .update(commissions)
      .set({ needsReview: true, reviewResolution: null, reviewedBy: null, reviewedAt: null })
      .where(eq(commissions.id, row.commissionId))
  }
  await recomputeCoachRollups(row.coachId)
  await logAudit({ action: 'commission.adjustment_void', entity: 'coach', entityRef: row.coachId.slice(0, 8), summary: `Removed adjustment ${(row.amountCents / 100).toFixed(2)}: ${row.reason}` })
  refresh(row.coachId)
  return { ok: true, message: t('Removed.') }
}

const OUTCOMES = ['recovered', 'written_off', 'deducted'] as const

/**
 * Settle a commission that was paid and then reversed by a refund or chargeback.
 * recovered: the partner paid it back outside the CRM. written_off: the shop
 * absorbs it. deducted: a clawback line comes off their next payout.
 */
export async function resolveReversal(commissionId: string, outcome: string, note?: string): Promise<Result> {
  const t = await getT()
  const by = await payer()
  if (!by) return { ok: false, error: t('Only someone with payouts access can do that.') }
  if (!(OUTCOMES as readonly string[]).includes(outcome)) return { ok: false, error: t('Pick how it was settled.') }
  const [c] = await db
    .update(commissions)
    .set({ needsReview: false, reviewResolution: outcome, reviewedBy: by, reviewedAt: new Date(), reviewNote: note?.trim().slice(0, 500) || null })
    .where(and(eq(commissions.id, commissionId), eq(commissions.status, 'reversed'), eq(commissions.needsReview, true)))
    .returning()
  if (!c) return { ok: false, error: t('Already settled.') }
  if (outcome === 'deducted') {
    await db.insert(commissionAdjustments).values({
      coachId: c.coachId,
      amountCents: -c.amountCents,
      kind: 'clawback',
      reason: note?.trim().slice(0, 500) || `Sale ${c.cancelReason ?? 'refunded'} after commission was paid`,
      commissionId: c.id,
      createdBy: by,
    })
  }
  await recomputeCoachRollups(c.coachId)
  await logAudit({
    action: 'commission.reversal_resolved',
    entity: 'coach',
    entityRef: c.coachId.slice(0, 8),
    summary: `Reversed commission ${(c.amountCents / 100).toFixed(2)} settled: ${outcome.replace('_', ' ')}`,
    meta: { commissionId: c.id, outcome },
  })
  refresh(c.coachId)
  return { ok: true, message: outcome === 'deducted' ? t('Will come off their next payout.') : t('Settled.') }
}
