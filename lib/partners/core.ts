import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm'
import { db } from '../db'
import {
  coaches,
  commissions,
  partnerContent,
  partnerProfiles,
  partnerRewards,
  payoutRequests,
  orders,
  leads,
  type ContentRequirement,
} from '../db/schema'

/**
 * Partner Hub building blocks: New York months, link checks, and the numbers
 * every partner view needs, all computed from the existing tables (orders,
 * commissions, payout requests) plus the hub's own content and rewards.
 */
const TZ = 'America/New_York'

/** 'YYYY-MM' of a moment, in New York time. */
export function nyMonth(d: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).formatToParts(d)
  return `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}`
}

/** The UTC instant New York midnight starts on a given day. */
function nyMidnight(y: number, m: number, day: number): Date {
  // Try both possible offsets (EST -5, EDT -4) and keep the one that lands on midnight.
  for (const off of [5, 4]) {
    const t = new Date(Date.UTC(y, m - 1, day, off))
    const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }).format(t))
    if (h === 0 || h === 24) return t
  }
  return new Date(Date.UTC(y, m - 1, day, 5))
}

/** [start, end) of a New York month as UTC instants. */
export function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split('-').map(Number)
  const next = m === 12 ? [y + 1, 1] : [y, m + 1]
  return { start: nyMidnight(y, m, 1), end: nyMidnight(next[0], next[1], 1) }
}

/** Day of the month and days in it, New York time (for "behind on content" checks). */
export function monthProgress(now = new Date()): { day: number; days: number } {
  const day = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, day: 'numeric' }).format(now))
  const [y, m] = nyMonth(now).split('-').map(Number)
  return { day, days: new Date(Date.UTC(y, m, 0)).getUTCDate() }
}

export const PLATFORMS = ['tiktok', 'instagram', 'youtube', 'x', 'facebook', 'live', 'other'] as const

/**
 * Check a submitted link: http(s) only (staff click these), and a normalised
 * key so the same video can't be counted twice however it was pasted.
 */
export function normaliseContentUrl(raw: string): { ok: true; url: string; key: string; platform: string } | { ok: false; error: string } {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return { ok: false, error: 'That is not a valid link.' }
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'Links must start with https://' }
  const host = u.hostname.toLowerCase().replace(/^(www|m|vm|vt)\./, '')
  const path = u.pathname.replace(/\/+$/, '')
  let platform = 'other'
  let key = `${host}${path.toLowerCase()}`
  if (host.endsWith('tiktok.com')) {
    platform = 'tiktok'
    const id = path.match(/\/video\/(\d+)/)?.[1]
    if (id) key = `tiktok:${id}`
  } else if (host.endsWith('instagram.com')) {
    platform = 'instagram'
    const id = path.match(/\/(reel|reels|p|tv)\/([\w-]+)/)?.[2]
    if (id) key = `instagram:${id}`
  } else if (host === 'youtu.be' || host.endsWith('youtube.com')) {
    platform = 'youtube'
    const id = host === 'youtu.be' ? path.slice(1) : u.searchParams.get('v') ?? path.match(/\/shorts\/([\w-]+)/)?.[1]
    if (id) key = `youtube:${id}`
  } else if (host === 'x.com' || host === 'twitter.com') {
    platform = 'x'
    const id = path.match(/\/status\/(\d+)/)?.[1]
    if (id) key = `x:${id}`
  } else if (host.endsWith('facebook.com') || host === 'fb.watch') {
    platform = 'facebook'
  }
  return { ok: true, url: u.toString(), key, platform }
}

export const requirementTotal = (reqs: ContentRequirement[] | null | undefined) =>
  (reqs ?? []).reduce((s, r) => s + (Number(r.count) || 0), 0)

/**
 * Approved videos that count toward the monthly target. Each platform only
 * counts up to its own number, so 6 TikToks against "5 TikTok + 1 LIVE" is
 * 5 of 6, not 6 of 6. With no target, every approved video counts.
 */
export function creditedCount(reqs: ContentRequirement[] | null | undefined, approvedByPlatform: Record<string, number>): number {
  const list = reqs ?? []
  if (!list.length) return Object.values(approvedByPlatform).reduce((a, b) => a + b, 0)
  const left = { ...approvedByPlatform }
  let credited = 0
  for (const r of list) {
    const want = Number(r.count) || 0
    const got = Math.min(want, left[r.platform] ?? 0)
    left[r.platform] = (left[r.platform] ?? 0) - got
    credited += got
  }
  return credited
}

/**
 * The moment a video counts from: its published day at noon New York time
 * (so a video dated the 1st is never pushed into the previous month), or
 * when it was submitted if no date was given.
 */
export const contentMoment = sql`coalesce((${partnerContent.publishedOn} + time '12:00') at time zone 'America/New_York', ${partnerContent.createdAt})`

export interface PartnerRow {
  id: string
  name: string
  promoCode: string | null
  accessStatus: string // coaches.status
  hubStatus: string
  tier: string
  category: string | null
  hasLogin: boolean
  hasProfile: boolean
  requirement: number
  contentThisMonth: number // approved this month that count toward the target (see creditedCount)
  contentPending: number
  lastContentAt: Date | null
  salesThisMonth: number
  salesAllTime: number
  referralsAllTime: number
  holdCents: number
  readyCents: number
  readySince: Date | null // oldest approval still unpaid
  paidCents: number
  payoutRequestPendingCents: number
  payoutRequestSince: Date | null
  rewardThisMonth: string | null // reward status for this month
  rewardEligible: boolean
  linkInBio: string
  contractEnd: string | null
  nextReview: string | null
  nextFollowUp: string | null
  lastContactAt: Date | null
  commissionPerSaleCents: number
}

/** Every partner with the numbers the hub shows, in a handful of grouped queries. */
export async function partnerRows(month = nyMonth()): Promise<PartnerRow[]> {
  const { start, end } = monthRange(month)
  const [cs, profiles, contentAgg, approvedByPlatform, salesM, salesAll, refs, comm, reqs, rewards] = await Promise.all([
    db.select().from(coaches),
    db.select().from(partnerProfiles),
    db
      .select({
        coachId: partnerContent.coachId,
        pending: sql<number>`count(*) filter (where ${partnerContent.status} = 'submitted')::int`,
        // Rejected links don't count as activity.
        last: sql<Date | null>`max(${partnerContent.createdAt}) filter (where ${partnerContent.status} <> 'rejected')`,
      })
      .from(partnerContent)
      .groupBy(partnerContent.coachId),
    db
      .select({ coachId: partnerContent.coachId, platform: partnerContent.platform, n: sql<number>`count(*)::int` })
      .from(partnerContent)
      .where(and(eq(partnerContent.status, 'approved'), sql`${contentMoment} >= ${start}`, sql`${contentMoment} < ${end}`))
      .groupBy(partnerContent.coachId, partnerContent.platform),
    db
      .select({ coachId: orders.sourceCoachId, n: sql<number>`count(*)::int` })
      .from(orders)
      .where(and(eq(orders.paymentStatus, 'paid'), gte(orders.paidAt, start), lt(orders.paidAt, end)))
      .groupBy(orders.sourceCoachId),
    db.select({ coachId: orders.sourceCoachId, n: sql<number>`count(*)::int` }).from(orders).where(eq(orders.paymentStatus, 'paid')).groupBy(orders.sourceCoachId),
    db.select({ coachId: leads.sourceCoachId, n: sql<number>`count(*)::int` }).from(leads).groupBy(leads.sourceCoachId),
    db
      .select({
        coachId: commissions.coachId,
        hold: sql<number>`coalesce(sum(${commissions.amountCents}) filter (where ${commissions.status} = 'pending'), 0)::int`,
        ready: sql<number>`coalesce(sum(${commissions.amountCents}) filter (where ${commissions.status} = 'approved' and ${commissions.payoutId} is null), 0)::int`,
        readySince: sql<Date | null>`min(${commissions.approvedAt}) filter (where ${commissions.status} = 'approved' and ${commissions.payoutId} is null)`,
        paid: sql<number>`coalesce(sum(${commissions.amountCents}) filter (where ${commissions.status} = 'paid'), 0)::int`,
      })
      .from(commissions)
      .groupBy(commissions.coachId),
    db
      .select({
        coachId: payoutRequests.coachId,
        cents: sql<number>`coalesce(sum(${payoutRequests.amountCents}), 0)::int`,
        since: sql<Date | null>`min(${payoutRequests.createdAt})`,
      })
      .from(payoutRequests)
      .where(eq(payoutRequests.status, 'pending'))
      .groupBy(payoutRequests.coachId),
    db.select().from(partnerRewards).where(eq(partnerRewards.month, month)),
  ])
  const by = <T extends { coachId: string | null }>(rows: T[]) => new Map(rows.filter((r) => r.coachId).map((r) => [r.coachId!, r]))
  const prof = new Map(profiles.map((p) => [p.coachId, p]))
  const content = by(contentAgg)
  const sm = by(salesM)
  const sa = by(salesAll)
  const rf = by(refs)
  const cm = by(comm)
  const rq = by(reqs)
  const rw = new Map(rewards.map((r) => [r.coachId, r]))
  const plat = new Map<string, Record<string, number>>()
  for (const a of approvedByPlatform) plat.set(a.coachId, { ...(plat.get(a.coachId) ?? {}), [a.platform]: a.n })
  return cs.map((c) => {
    const p = prof.get(c.id)
    const ct = content.get(c.id)
    const co = cm.get(c.id)
    const r = rq.get(c.id)
    return {
      id: c.id,
      name: p?.fullName || c.name,
      promoCode: c.promoCode,
      accessStatus: c.status,
      hubStatus: p?.hubStatus ?? 'active',
      tier: p?.partnerTier ?? 'affiliate',
      category: p?.category ?? null,
      hasLogin: !!c.loginCodeHash || !!c.discordUserId,
      hasProfile: !!p,
      requirement: requirementTotal(p?.requirements),
      contentThisMonth: creditedCount(p?.requirements, plat.get(c.id) ?? {}),
      contentPending: ct?.pending ?? 0,
      lastContentAt: ct?.last ? new Date(ct.last) : null,
      salesThisMonth: sm.get(c.id)?.n ?? 0,
      salesAllTime: sa.get(c.id)?.n ?? 0,
      referralsAllTime: rf.get(c.id)?.n ?? 0,
      holdCents: co?.hold ?? 0,
      readyCents: co?.ready ?? 0,
      readySince: co?.readySince ? new Date(co.readySince) : null,
      paidCents: co?.paid ?? 0,
      payoutRequestPendingCents: r?.cents ?? 0,
      payoutRequestSince: r?.since ? new Date(r.since) : null,
      rewardThisMonth: rw.get(c.id)?.status ?? null,
      rewardEligible: !!p?.rewardEligible,
      linkInBio: p?.linkInBioStatus ?? 'not_required',
      contractEnd: p?.contractEnd ?? null,
      nextReview: p?.nextReview ?? null,
      nextFollowUp: p?.nextFollowUp ?? null,
      lastContactAt: p?.lastContactAt ?? null,
      commissionPerSaleCents: c.commissionCents ?? 10000,
    }
  })
}

export type AttentionKind =
  | 'payout_request'
  | 'ready_to_pay'
  | 'reward_ready'
  | 'content_review'
  | 'behind_on_content'
  | 'no_content'
  | 'top_performer'
  | 'contract_ending'
  | 'contract_expired'
  | 'contract_review'
  | 'link_missing'
  | 'follow_up_due'

export interface Attention {
  kind: AttentionKind
  partnerId: string
  partner: string
  detail: string
  priority: number // lower = more urgent
  values?: Record<string, string | number>
}

const DAY = 86_400_000

/**
 * What needs a person's attention, from rules only (no AI). Partners with no
 * content requirement are never flagged for content, so the 80 existing
 * partners don't flood the list on day one.
 */
export function attentionFor(rows: PartnerRow[], now = new Date()): Attention[] {
  const out: Attention[] = []
  const { day, days } = monthProgress(now)
  const today = now.toISOString().slice(0, 10)
  for (const r of rows) {
    if (r.accessStatus !== 'active') continue
    const a = (kind: AttentionKind, detail: string, priority: number, values?: Record<string, string | number>) =>
      out.push({ kind, partnerId: r.id, partner: r.name, detail, priority, values })
    if (r.payoutRequestPendingCents > 0 && r.payoutRequestSince)
      a('payout_request', 'Asked for a payout {days} days ago', 1, { days: Math.max(0, Math.floor((now.getTime() - r.payoutRequestSince.getTime()) / DAY)) })
    else if (r.readyCents > 0 && r.readySince && now.getTime() - r.readySince.getTime() > 7 * DAY)
      a('ready_to_pay', 'Commission ready to pay for over {days} days', 2, { days: Math.floor((now.getTime() - r.readySince.getTime()) / DAY) })
    if (r.contentPending > 0) a('content_review', '{n} video links waiting for review', 3, { n: r.contentPending })
    if (r.rewardEligible && r.requirement > 0 && r.contentThisMonth >= r.requirement && !r.rewardThisMonth)
      a('reward_ready', 'Met this month’s content target: reward can be approved', 3)
    if (r.contractEnd) {
      const left = Math.ceil((new Date(`${r.contractEnd}T12:00:00Z`).getTime() - now.getTime()) / DAY)
      if (left < 0) a('contract_expired', 'Agreement ended {days} days ago', 4, { days: -left })
      else if (left <= 7) a('contract_ending', 'Agreement ends in {days} days', 4, { days: left })
    }
    if (r.nextReview) {
      const left = Math.ceil((new Date(`${r.nextReview}T12:00:00Z`).getTime() - now.getTime()) / DAY)
      if (left <= 7) a('contract_review', left < 0 ? 'Agreement review was due {date}' : 'Agreement review due {date}', 4, { date: r.nextReview })
    }
    if (r.requirement > 0) {
      const expected = Math.floor((r.requirement * day) / days)
      if (day >= 15 && r.contentThisMonth < expected)
        a('behind_on_content', '{done} of {target} videos this month', 5, { done: r.contentThisMonth, target: r.requirement })
      if (!r.lastContentAt || now.getTime() - r.lastContentAt.getTime() > 14 * DAY) a('no_content', 'No video submitted in 14 days', 6)
    }
    if (r.linkInBio === 'not_found') a('link_missing', 'Our link is missing from their bio', 6)
    if (r.nextFollowUp && r.nextFollowUp <= today) a('follow_up_due', 'Follow-up was due {date}', 5, { date: r.nextFollowUp })
    if (r.salesThisMonth >= 5) a('top_performer', '{n} sales this month: consider better terms', 7, { n: r.salesThisMonth })
  }
  return out.sort((x, y) => x.priority - y.priority)
}

export async function partnerIdsWithContent(ids: string[]) {
  if (!ids.length) return new Set<string>()
  const rows = await db.select({ id: partnerContent.coachId }).from(partnerContent).where(inArray(partnerContent.coachId, ids))
  return new Set(rows.map((r) => r.id))
}
