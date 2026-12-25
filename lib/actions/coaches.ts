'use server'

import { randomBytes } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { eq } from 'drizzle-orm'
import { db } from '../db'
import { coaches, coachTier, coachStatus } from '../db/schema'
import { requireCapability } from '../auth'
import { recomputeCoachRollups } from '../automations'
import { hashLoginCode } from '../session'
import { logAudit } from '../audit'
import { titleCase } from '../labels'
import { ensurePartnerInvite, handleTaken } from '../partners/links'

type Tier = (typeof coachTier.enumValues)[number]
type Status = (typeof coachStatus.enumValues)[number]

export interface CoachInput {
  name: string
  coachCode?: string | null
  promoCode?: string | null
  discordUsername?: string | null
  commissionRatePercent?: number | string | null
  tier?: Tier | null
  payoutMethod?: string | null
  trackingLink?: string | null
  discordInviteLink?: string | null
  notes?: string | null
}

function percentToRate(percent: number | string | null | undefined): string | undefined {
  if (percent == null || percent === '') return undefined
  const n = typeof percent === 'string' ? parseFloat(percent) : percent
  if (!Number.isFinite(n)) return undefined
  return (n / 100).toFixed(4)
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'coach'
  )
}

/** A handle becomes part of the partner's link: lowercase, no spaces, nobody else's. */
async function cleanHandle(raw: string, exceptId?: string): Promise<string> {
  const h = raw.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+|[-._]+$/g, '').slice(0, 40)
  if (!h || (await handleTaken(h, exceptId))) throw new Error('That handle is already used')
  return h
}

export async function createCoach(input: CoachInput): Promise<string> {
  await requireCapability('coaches')
  const rate = percentToRate(input.commissionRatePercent)
  let handle = input.coachCode?.trim() ? await cleanHandle(input.coachCode) : slugify(input.name)
  if (await handleTaken(handle)) handle = `${handle}-${randomBytes(2).toString('hex')}`
  const [row] = await db
    .insert(coaches)
    .values({
      name: input.name.trim(),
      coachCode: handle,
      promoCode: input.promoCode?.trim() || null,
      discordUsername: input.discordUsername?.trim() || null,
      commissionRate: rate ?? '0.10',
      tier: input.tier ?? 'bronze',
      payoutMethod: input.payoutMethod?.trim() || null,
      trackingLink: input.trackingLink?.trim() || null,
      discordInviteLink: input.discordInviteLink?.trim() || null,
      // leadRole / partnerRole hold Discord role IDs, filled by role provisioning
      // (the Discord import / partner-role creation), not names.
      notes: input.notes?.trim() || null,
    })
    .returning()
  await ensurePartnerInvite(row.id).catch(() => null) // otherwise made on the first visit to their link
  revalidatePath('/coaches')
  return row.id
}

export async function updateCoach(id: string, input: Partial<CoachInput>): Promise<void> {
  await requireCapability('coaches')
  const patch: Partial<typeof coaches.$inferInsert> = {}
  if (input.name !== undefined) patch.name = input.name.trim()
  if (input.coachCode !== undefined) patch.coachCode = input.coachCode?.trim() ? await cleanHandle(input.coachCode, id) : null
  if (input.promoCode !== undefined) patch.promoCode = input.promoCode?.trim() || null
  if (input.discordUsername !== undefined) patch.discordUsername = input.discordUsername?.trim() || null
  if (input.tier !== undefined && input.tier) patch.tier = input.tier
  if (input.payoutMethod !== undefined) patch.payoutMethod = input.payoutMethod?.trim() || null
  if (input.trackingLink !== undefined) patch.trackingLink = input.trackingLink?.trim() || null
  if (input.discordInviteLink !== undefined) patch.discordInviteLink = input.discordInviteLink?.trim() || null
  if (input.notes !== undefined) patch.notes = input.notes?.trim() || null
  const rate = percentToRate(input.commissionRatePercent)
  if (rate !== undefined) patch.commissionRate = rate

  await db.update(coaches).set(patch).where(eq(coaches.id, id))
  // Rate changes don't retroactively alter already-computed commissions.
  await recomputeCoachRollups(id)
  revalidatePath('/coaches')
}

export async function setCoachStatus(id: string, status: Status): Promise<void> {
  await requireCapability('coaches')
  const coach = await db.query.coaches.findFirst({ where: eq(coaches.id, id) })
  await db.update(coaches).set({ status }).where(eq(coaches.id, id))
  await logAudit({
    action: 'coach.status',
    entity: 'coach',
    entityRef: coach?.name ?? id.slice(0, 8),
    summary: `Coach ${coach?.name ?? ''} status → ${titleCase(status)}`,
    meta: { coachId: id, from: coach?.status, to: status },
  })
  revalidatePath('/coaches')
}

/**
 * Generate (or rotate) a coach's login code. Returns the PLAINTEXT code to show
 * the admin ONCE — only its HMAC is stored, so it can never be read back later.
 */
export async function generateLoginCode(id: string): Promise<string> {
  await requireCapability('coaches')
  const code = randomBytes(5).toString('hex').toUpperCase() // 10 hex chars
  await db.update(coaches).set({ loginCodeHash: hashLoginCode(code) }).where(eq(coaches.id, id))
  await logAudit({
    action: 'coach.login_code',
    entity: 'coach',
    entityRef: id.slice(0, 8),
    summary: 'Generated/rotated a coach login code',
    meta: { coachId: id },
  })
  revalidatePath('/coaches')
  return code
}
