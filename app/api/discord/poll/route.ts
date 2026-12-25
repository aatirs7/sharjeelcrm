import { NextResponse } from 'next/server'
import { and, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { leads, coaches } from '@/lib/db/schema'
import { ingestTicketLead } from '@/lib/leads-ingest'
import { postAdminNotify } from '@/lib/discord-posts'
import { closeIdleTickets } from '@/lib/ticket-cleanup'
import { sweepBlitzCheckouts } from '@/lib/blitz-payments'
import { postAwayIfClosed } from '@/lib/ops/away'
import { recheckRecentTickets, retireDeletedInvites } from '@/lib/partners/links'
import {
  listTicketChannels,
  findBuyer,
  firstBuyerMessage,
  detectReferralCode,
  matchKnownPromo,
  classifyTicket,
  classifyTicketCategory,
  assignMemberRole,
  postTicketNotice,
  snowflakeMs,
} from '@/lib/discord'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_PER_RUN = 15

/**
 * Hourly Vercel Cron: find tickets opened since the last run, create/enrich a
 * lead for each (auto-classified from the buyer's first message), and post a
 * plain staff notice with the detected type. Watermark = the highest ticket
 * channel id we've already turned into a lead (channel ids are time-ordered
 * snowflakes), so each run only handles genuinely new tickets.
 *
 * Vercel Cron sends GET with `Authorization: Bearer <CRON_SECRET>`.
 */
async function handle(req: Request): Promise<NextResponse> {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const guildId = process.env.GUILD_ID
  if (!process.env.BOT_TOKEN || !guildId) {
    return NextResponse.json({ error: 'BOT_TOKEN / GUILD_ID not configured' }, { status: 500 })
  }

  // Every open ticket channel the CRM doesn't know yet. (A "newer than the
  // newest known channel" watermark skipped Ticket Tool tickets opened just
  // before a panel ticket, and any channel where no buyer was found at first.)
  // Only the last 14 days, so a channel that never gets a buyer isn't retried forever.
  const channels = await listTicketChannels(guildId)
  const known = channels.length
    ? await db
        .select({ id: leads.discordChannelId })
        .from(leads)
        .where(inArray(leads.discordChannelId, channels.map((c) => c.id)))
    : []
  const knownIds = new Set(known.map((k) => k.id))
  const ingestFloor = Date.now() - 14 * 86_400_000
  const fresh = channels
    .filter((c) => !knownIds.has(c.id) && snowflakeMs(c.id) > ingestFloor)
    .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1)) // oldest first
    .slice(0, MAX_PER_RUN)

  // Known coach promo codes drive attribution (reliable match beats the regex).
  const promoRows = await db
    .select({ promoCode: coaches.promoCode })
    .from(coaches)
    .where(isNotNull(coaches.promoCode))
  const promoCodes = promoRows.map((r) => r.promoCode!).filter(Boolean)

  let created = 0
  let noBuyer = 0
  let rolesAssigned = 0
  for (const ch of fresh) {
    const buyer = await findBuyer(ch)
    if (!buyer) {
      noBuyer++
      continue
    }
    const ticketLink = `https://discord.com/channels/${guildId}/${ch.id}`
    const message = await firstBuyerMessage(ch.id, buyer.id)
    const code = matchKnownPromo(message, promoCodes) ?? detectReferralCode(message)
    const email = message?.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/)?.[0] ?? null

    const ticketType = classifyTicket(message)
    const result = await ingestTicketLead({
      discordUsername: buyer.username,
      discordUserId: buyer.id,
      discordChannelId: ch.id,
      ticketLink,
      interest: message,
      referralCode: code,
      source: code ? 'affiliate' : 'discord',
      ticketType,
      routeCategory: classifyTicketCategory(message),
      email,
    })

    // If the ticket is attributed to a coach, give the buyer that coach's lead role.
    if (result.sourceCoachId) {
      const coach = await db.query.coaches.findFirst({ where: eq(coaches.id, result.sourceCoachId) })
      if (coach?.leadRole && (await assignMemberRole(guildId, buyer.id, coach.leadRole))) {
        rolesAssigned++
      }
    }

    await postTicketNotice(buyer.username, ticketLink, ticketType)
    if (result.leadId) await postAwayIfClosed(result.leadId, ch.id, new Date(snowflakeMs(ch.id)))
    created++
  }

  // SLA: alert on tickets still unclaimed with no response after 2 hours (§36).
  const slaHours = Number(process.env.SLA_HOURS || '2')
  const cutoff = new Date(Date.now() - slaHours * 3_600_000)
  const stale = await db
    .select()
    .from(leads)
    .where(
      and(
        eq(leads.status, 'new_lead'),
        isNull(leads.assignedRepId),
        isNull(leads.firstResponseAt),
        eq(leads.slaAlerted, false),
        lt(leads.createdAt, cutoff)
      )
    )
    .limit(10)
  for (const l of stale) {
    await postAdminNotify(
      '⏰ Ticket waiting',
      [`Deal: DEAL-${l.dealNumber}`, `Customer: ${l.discordUsername}`, `Unclaimed for ${slaHours}h+`],
      0xf59e0b
    )
    await db.update(leads).set({ slaAlerted: true }).where(eq(leads.id, l.id))
  }

  // Close idle tickets a few at a time every hour, so the server never fills
  // up between daily sweeps. Isolated: a failure here never fails the poll.
  let ticketsClosed = 0
  try {
    ticketsClosed = (await closeIdleTickets(20)).deleted
  } catch (err) {
    console.error('[poll] idle ticket cleanup failed', err)
  }

  // Partner links: tickets Discord had no answer for yet, and deleted invites.
  let linkCredited = 0
  try {
    linkCredited = await recheckRecentTickets()
    await retireDeletedInvites()
  } catch (err) {
    console.error('[poll] partner links check failed', err)
  }

  // Backstop for Blitz card payments: confirm any open Blitz checkout that got
  // paid but whose buyer never came back through the return link.
  let blitzRecorded = 0
  try {
    blitzRecorded = (await sweepBlitzCheckouts()).recorded
  } catch (err) {
    console.error('[poll] blitz sweep failed', err)
  }

  return NextResponse.json({
    ok: true,
    ranAt: new Date().toISOString(),
    ticketsClosed,
    linkCredited,
    blitzRecorded,
    scanned: channels.length,
    newTickets: fresh.length,
    leadsCreated: created,
    rolesAssigned,
    slaAlerts: stale.length,
    noBuyer,
    capped: fresh.length >= MAX_PER_RUN,
  })
}

export const GET = handle
export const POST = handle
