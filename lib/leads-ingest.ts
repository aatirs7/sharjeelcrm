import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { db } from './db'
import { leads, coaches, leadSource } from './db/schema'
import { creditFromLink } from './partners/links'

export interface TicketLeadInput {
  discordUsername: string
  discordUserId?: string | null
  discordChannelId?: string | null
  ticketLink?: string | null
  source?: string | null
  interest?: string | null
  referralCode?: string | null
  ticketType?: 'purchase' | 'support' | 'question' | 'other' | null
  routeCategory?: string | null
  email?: string | null
  // A deal number reserved up front with `nextDealNumber()` so the Discord
  // channel can be named after it before the lead row exists. Only used on insert.
  dealNumber?: number | null
}

/**
 * Reserve the next DEAL-#### number from the shared Postgres sequence without
 * inserting a row. Lets the bot name the ticket channel `ticket-<number>` and
 * then save the lead under that same number, so Discord and the CRM match.
 */
export async function nextDealNumber(): Promise<number> {
  const res = await db.execute<{ n: string | number }>(sql`select nextval('deal_number_seq') as n`)
  const n = Number(res.rows[0]?.n)
  if (!Number.isFinite(n)) throw new Error('could not reserve a deal number')
  return n
}

/** The coach id resolved for a lead, so callers can provision Discord roles. */
export interface IngestResult {
  leadId: string
  created: boolean
  sourceCoachId: string | null
}

/**
 * Create or update a lead from a Discord ticket. Idempotent per ticket channel
 * (updates the existing lead rather than duplicating).
 *
 * Attribution (M2): the extracted referral code is resolved to a coach by
 * `promo_code`. A valid code wins and sets `source_coach_id` + `promo_code_used`
 * (and source 'affiliate'); an unknown or missing code leaves attribution null
 * for an admin to assign manually. Shared by the Discord webhook route + poll.
 */
export async function ingestTicketLead(input: TicketLeadInput): Promise<IngestResult> {
  const referralCode = input.referralCode?.trim() || null

  let source: (typeof leadSource.enumValues)[number] = (
    leadSource.enumValues as readonly string[]
  ).includes(input.source ?? '')
    ? (input.source as (typeof leadSource.enumValues)[number])
    : 'discord'

  // Resolve the code to a coach (valid promo code wins).
  let sourceCoachId: string | null = null
  let promoCodeUsed: string | null = null
  let referralSource: string | null = null
  if (referralCode) {
    const coach = await db.query.coaches.findFirst({
      where: and(sql`lower(${coaches.promoCode}) = lower(${referralCode.trim()})`, isNotNull(coaches.promoCode)),
    })
    if (coach) {
      source = 'affiliate'
      sourceCoachId = coach.id
      promoCodeUsed = coach.promoCode
      referralSource = 'promo'
    }
  }

  const values = {
    discordUsername: input.discordUsername.trim(),
    discordUserId: input.discordUserId?.trim() || null,
    ticketLink: input.ticketLink?.trim() || null,
    discordChannelId: input.discordChannelId?.trim() || null,
    source,
    referralCode,
    sourceCoachId,
    promoCodeUsed,
    referralSource,
    routeCategory: input.routeCategory?.trim() || null,
    interest: input.interest?.trim() || null,
    ticketType: input.ticketType ?? null,
    email: input.email?.trim().toLowerCase() || null,
  }

  if (values.discordChannelId) {
    const existing = await db.query.leads.findFirst({
      where: eq(leads.discordChannelId, values.discordChannelId),
    })
    if (existing) {
      // Attribution is sticky — an existing coach link is never clobbered by a
      // re-poll, but a newly-matched code fills a previously-null link.
      // A code beats a link: it replaces a partner that came from the buyer's invite.
      const codeWins = existing.referralSource === 'link' && !!values.sourceCoachId
      const coachId = codeWins ? values.sourceCoachId : (existing.sourceCoachId ?? values.sourceCoachId)
      await db
        .update(leads)
        .set({
          discordUsername: values.discordUsername,
          discordUserId: values.discordUserId ?? existing.discordUserId,
          ticketLink: values.ticketLink ?? existing.ticketLink,
          referralCode: values.referralCode ?? existing.referralCode,
          sourceCoachId: coachId,
          promoCodeUsed: existing.promoCodeUsed ?? values.promoCodeUsed,
          referralSource: codeWins ? 'promo' : (existing.referralSource ?? values.referralSource),
          routeCategory: existing.routeCategory ?? values.routeCategory,
          interest: values.interest ?? existing.interest,
          source: existing.referralSource === 'link' ? existing.source : values.source,
          ticketType: existing.ticketType ?? values.ticketType, // don't clobber a staff tag
          email: existing.email ?? values.email, // don't clobber a set email
        })
        .where(eq(leads.id, existing.id))
      return { leadId: existing.id, created: false, sourceCoachId: coachId ?? (await creditFromLink(existing.id)) }
    }
  }

  const [lead] = await db
    .insert(leads)
    .values(input.dealNumber ? { ...values, dealNumber: input.dealNumber } : values)
    .returning({ id: leads.id })
  // No code: see whose link the buyer joined with.
  return { leadId: lead.id, created: true, sourceCoachId: values.sourceCoachId ?? (await creditFromLink(lead.id)) }
}
