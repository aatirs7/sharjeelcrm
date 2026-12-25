import { and, asc, eq, gt, inArray, isNull, notInArray, or, sql } from 'drizzle-orm'
import { db } from '../db'
import { coaches, leads, partnerInvites, referralClicks } from '../db/schema'
import { assignMemberRole, dget, dpost } from '../discord'
import { getSetting } from '../settings'
import { linkCounts } from './link-rules'

/**
 * Partner links. shahaccs.com/r/<handle> opens /ref/<handle> here, which sends
 * the visitor to a Discord invite that belongs to that partner only. Discord
 * remembers which invite a member joined with, so when they open a ticket the
 * CRM asks for it and credits the partner. Nobody types anything.
 */

/** Where a link goes when its partner is unknown or Discord can't make an invite. */
export const MAIN_INVITE = 'https://discord.gg/rayvQYbUmY'
/** #open-a-ticket: new partner invites open there. */
const INVITE_CHANNEL = process.env.INVITE_CHANNEL_ID || '1547267292893810850'

const inviteUrl = (code: string) => `https://discord.gg/${code}`

/** The partner a link handle belongs to: their handle first, then their promo code. */
export async function coachForSlug(raw: string) {
  const slug = raw.trim().toLowerCase()
  if (!slug) return undefined
  return (
    (await db.query.coaches.findFirst({ where: sql`lower(${coaches.coachCode}) = ${slug}` })) ??
    (await db.query.coaches.findFirst({ where: sql`lower(${coaches.promoCode}) = ${slug}` }))
  )
}

/** This partner's Discord invite, made the first time it is needed. Null when Discord refuses. */
export async function ensurePartnerInvite(coachId: string): Promise<string | null> {
  const oldest = () =>
    db.query.partnerInvites.findFirst({
      where: and(eq(partnerInvites.coachId, coachId), eq(partnerInvites.active, true), eq(partnerInvites.forLink, true)),
      orderBy: [asc(partnerInvites.createdAt), asc(partnerInvites.code)],
    })
  const have = await oldest()
  if (have) return inviteUrl(have.code)
  // unique: Discord must not hand back an invite another partner already has.
  const res = await dpost(`/channels/${INVITE_CHANNEL}/invites`, { max_age: 0, max_uses: 0, unique: true })
  if (!res.ok) {
    console.error('[links] invite not created', res.status)
    return null
  }
  const { code } = (await res.json()) as { code: string }
  await db.insert(partnerInvites).values({ code, coachId }).onConflictDoNothing()
  return inviteUrl((await oldest())?.code ?? code)
}

/** Count one visit to a partner's link. */
export async function recordClick(coachId: string, country: string | null, referrer: string | null): Promise<void> {
  await db.insert(referralClicks).values({ coachId, country, referrer })
  await db.update(coaches).set({ referralClicks: sql`${coaches.referralClicks} + 1` }).where(eq(coaches.id, coachId))
}

type MemberJoin = { found: boolean; code: string | null; joinedAt: Date | null }

/** Which invite this member joined with. Throws when Discord can't answer right now. */
async function memberJoin(guildId: string, userId: string): Promise<MemberJoin> {
  const res = await dpost(`/guilds/${guildId}/members-search`, { limit: 1, and_query: { user_id: { or_query: [userId] } } })
  // 202: Discord is still building its list. Ask again later.
  if (res.status !== 200) throw new Error(`members-search ${res.status}`)
  const body = (await res.json()) as {
    members?: { source_invite_code?: string | null; member?: { joined_at?: string | null; user?: { id: string } } }[]
  }
  const m = body.members?.find((x) => x.member?.user?.id === userId)
  return {
    found: !!m,
    code: m?.source_invite_code ?? null,
    joinedAt: m?.member?.joined_at ? new Date(m.member.joined_at) : null,
  }
}

const RECHECK_MS = 3 * 86_400_000

/**
 * Credit the partner whose link brought this buyer, if the ticket has no
 * partner yet. A promo code always wins: one already on the ticket is left
 * alone, and one added later replaces this. Never throws. Returns the partner
 * now on the ticket.
 */
export async function creditFromLink(leadId: string): Promise<string | null> {
  const lead = await db.query.leads.findFirst({ where: eq(leads.id, leadId) })
  if (!lead) return null
  const guildId = process.env.GUILD_ID
  if (lead.sourceCoachId || lead.promoCodeUsed || lead.referralCheckedAt || !lead.discordUserId || !guildId) return lead.sourceCoachId
  try {
    const join = await memberJoin(guildId, lead.discordUserId)
    // A very new member may not be in Discord's list yet: leave it for the next try.
    if (!join.found) return null
    const invite = join.code ? await db.query.partnerInvites.findFirst({ where: eq(partnerInvites.code, join.code) }) : undefined
    const coach = invite ? await db.query.coaches.findFirst({ where: eq(coaches.id, invite.coachId) }) : undefined
    const { since, windowDays } = await getSetting('partnerLinks')
    const counts = linkCounts({
      joinedAt: join.joinedAt,
      ticketAt: lead.createdAt,
      since: new Date(since),
      windowDays,
      coach: coach ?? null,
      buyerId: lead.discordUserId,
    })
    const [row] = await db
      .update(leads)
      .set({
        referralCheckedAt: new Date(),
        ...(counts && coach && invite
          ? { sourceCoachId: coach.id, referralSource: 'link', referralInvite: invite.code, source: 'affiliate' as const }
          : {}),
      })
      .where(and(eq(leads.id, leadId), isNull(leads.sourceCoachId), isNull(leads.promoCodeUsed)))
      .returning({ sourceCoachId: leads.sourceCoachId })
    if (row?.sourceCoachId && coach?.leadRole) {
      await assignMemberRole(guildId, lead.discordUserId, coach.leadRole).catch(() => false)
    }
    return row?.sourceCoachId ?? null
  } catch (err) {
    console.error('[links] could not look up the invite', err instanceof Error ? err.message : err)
    return null
  }
}

/** The staff notice line for a new ticket: who sent this buyer, and how we know. */
export async function referredByLine(leadId: string): Promise<string> {
  try {
    const [r] = await db
      .select({ name: coaches.name, via: leads.referralSource, code: leads.promoCodeUsed })
      .from(leads)
      .innerJoin(coaches, eq(coaches.id, leads.sourceCoachId))
      .where(eq(leads.id, leadId))
    if (!r) return 'Referred by: nobody yet'
    return `Referred by: ${r.name}${r.via === 'link' ? ' (their link)' : r.code ? ` (code ${r.code})` : ''}`
  } catch {
    return 'Referred by: could not check, see the deal page'
  }
}

/** Is this handle free? It must not match anybody else's handle or promo code, or it would take over their link. */
export async function handleTaken(handle: string, exceptId?: string): Promise<boolean> {
  const h = handle.trim().toLowerCase()
  const rows = await db
    .select({ id: coaches.id })
    .from(coaches)
    .where(or(sql`lower(${coaches.coachCode}) = ${h}`, sql`lower(${coaches.promoCode}) = ${h}`))
  return rows.some((r) => r.id !== exceptId)
}

/** Hourly: look up recent tickets Discord had no answer for yet. */
export async function recheckRecentTickets(): Promise<number> {
  const rows = await db
    .select({ id: leads.id })
    .from(leads)
    .where(
      and(
        isNull(leads.referralCheckedAt),
        isNull(leads.sourceCoachId),
        isNull(leads.promoCodeUsed),
        gt(leads.createdAt, new Date(Date.now() - RECHECK_MS)),
        notInArray(leads.status, ['cancelled', 'refunded', 'disputed', 'completed']),
      ),
    )
    .limit(15)
  let credited = 0
  for (const r of rows) if (await creditFromLink(r.id)) credited++
  return credited
}

/** Hourly: an invite somebody deleted in Discord must not be handed out again. */
export async function retireDeletedInvites(): Promise<number> {
  const guildId = process.env.GUILD_ID
  if (!guildId) return 0
  const ours = await db.select({ code: partnerInvites.code }).from(partnerInvites).where(eq(partnerInvites.active, true))
  if (!ours.length) return 0
  const live = new Set((await dget<{ code: string }[]>(`/guilds/${guildId}/invites`)).map((i) => i.code))
  const gone = ours.map((o) => o.code).filter((c) => !live.has(c))
  // An empty answer is far more likely to be a hiccup than every invite deleted.
  if (!live.size || !gone.length) return 0
  await db.update(partnerInvites).set({ active: false }).where(inArray(partnerInvites.code, gone))
  return gone.length
}
