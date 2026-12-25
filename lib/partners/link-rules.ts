/**
 * The rules for partner links, without a database or Discord, so they can be
 * tested on their own. See lib/partners/links.ts for the parts that do the work.
 */

const DAY = 86_400_000

/** The address partners share: shahaccs.com/r/<their handle>. */
export const PARTNER_LINK_BASE = 'shahaccs.com/r'

/** Lowercase handle for a link, or null when there is nothing usable in it. */
export function linkSlug(coach: { coachCode: string | null; promoCode: string | null }): string | null {
  const s = (coach.coachCode || coach.promoCode || '').trim().toLowerCase()
  return /^[a-z0-9][a-z0-9._-]{0,59}$/.test(s) ? s : null
}

export function partnerLink(coach: { coachCode: string | null; promoCode: string | null }): string | null {
  const s = linkSlug(coach)
  return s ? `${PARTNER_LINK_BASE}/${s}` : null
}

/** Chat apps fetch a link to draw its preview. That is not a visitor. */
export function isPreviewBot(userAgent: string | null): boolean {
  return !userAgent || /bot|crawl|spider|preview|facebookexternalhit|whatsapp|slurp|curl|wget|python|headless/i.test(userAgent)
}

/** The host a visitor came from, never the full address. */
export function referrerHost(ref: string | null): string | null {
  try {
    return ref ? new URL(ref).hostname.replace(/^www\./, '').slice(0, 100) || null : null
  } catch {
    return null
  }
}

export interface LinkCase {
  joinedAt: Date | null
  ticketAt: Date
  since: Date // links count for people who joined from this moment
  windowDays: number
  coach: { status: string; discordUserId: string | null } | null
  buyerId: string
}

/** Does the partner whose invite this buyer joined with get the credit? */
export function linkCounts(c: LinkCase): boolean {
  if (!c.coach || c.coach.status !== 'active' || !c.joinedAt) return false
  if (c.coach.discordUserId === c.buyerId) return false // their own link
  if (c.joinedAt < c.since) return false
  return c.ticketAt.getTime() - c.joinedAt.getTime() <= c.windowDays * DAY
}
