import { NextResponse } from 'next/server'
import { desc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { leads, customers, commissions, payouts, coaches, leaderboardMonths, partnerContent, partnerRewards } from '@/lib/db/schema'
import { partnerRows } from '@/lib/partners/core'
import { getSession, hasCapability } from '@/lib/auth'
import type { Capability } from '@/lib/permissions'

export const dynamic = 'force-dynamic'

function csv(rows: (string | number | null | undefined)[][]): string {
  return rows
    .map((r) =>
      r
        .map((v) => {
          let s = v == null ? '' : String(v)
          // A cell starting with = + - @ would run as a formula in Excel or Sheets.
          if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
        })
        .join(',')
    )
    .join('\n')
}

const money = (c: number | null | undefined) => ((c ?? 0) / 100).toFixed(2)
const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : '')

/** CSV export for the owner and admins (spec §44). Deals, customers, money and Partner Hub data. */
export async function GET(req: Request): Promise<NextResponse | Response> {
  const session = await getSession()
  if (session?.role !== 'admin' && session?.role !== 'owner') {
    return NextResponse.json({ error: 'Owner or admin only' }, { status: 403 })
  }

  const type = new URL(req.url).searchParams.get('type') ?? 'deals'
  // Each export follows the same permission as the page it comes from, including owner-set revokes.
  const need: Record<string, Capability> = {
    deals: 'deals',
    customers: 'deals',
    commissions: 'payouts',
    payouts: 'payouts',
    leaderboard: 'leaderboard',
    partners: 'partners',
    partner_videos: 'partners',
    partner_rewards: 'partners',
  }
  if (!need[type] || !(await hasCapability(need[type]))) {
    return NextResponse.json({ error: 'Not allowed' }, { status: 403 })
  }
  let out: (string | number | null)[][] = []

  if (type === 'deals') {
    const rows = await db.select().from(leads).orderBy(desc(leads.createdAt))
    out = [
      ['deal', 'discord', 'status', 'source', 'promo_code', 'email', 'created'],
      ...rows.map((l) => [`DEAL-${l.dealNumber}`, l.discordUsername, l.status, l.source, l.promoCodeUsed ?? l.referralCode, l.email, iso(l.createdAt)]),
    ]
  } else if (type === 'customers') {
    const rows = await db.select().from(customers).orderBy(desc(customers.totalSpentCents))
    out = [
      ['discord', 'orders', 'total_spent', 'risk', 'last_purchase'],
      ...rows.map((c) => [c.discordUsername, c.totalOrders, money(c.totalSpentCents), c.riskStatus, iso(c.lastPurchaseAt)]),
    ]
  } else if (type === 'commissions') {
    const [rows, coachRows] = await Promise.all([
      db.select().from(commissions).orderBy(desc(commissions.createdAt)),
      db.select().from(coaches),
    ])
    const name = new Map(coachRows.map((c) => [c.id, c.name]))
    out = [
      ['coach', 'amount', 'status', 'eligible_at', 'approved_at', 'paid_at', 'reason'],
      ...rows.map((c) => [name.get(c.coachId) ?? c.coachId, money(c.amountCents), c.status, iso(c.eligibleAt), iso(c.approvedAt), iso(c.paidAt), c.cancelReason]),
    ]
  } else if (type === 'payouts') {
    const [rows, coachRows] = await Promise.all([
      db.select().from(payouts).orderBy(desc(payouts.createdAt)),
      db.select().from(coaches),
    ])
    const name = new Map(coachRows.map((c) => [c.id, c.name]))
    out = [
      ['coach', 'buyers', 'total', 'status', 'paid_at', 'method', 'ref'],
      ...rows.map((p) => [name.get(p.coachId) ?? p.coachId, p.buyerCount, money(p.totalCents), p.status, iso(p.paidAt), p.method, p.transactionRef]),
    ]
  } else if (type === 'leaderboard') {
    const rows = await db.select().from(leaderboardMonths).orderBy(desc(leaderboardMonths.month))
    out = [['month', 'rank', 'coach', 'buyers', 'reward']]
    for (const m of rows) {
      const standings = (m.standings as { rank: number; name: string; buyers: number; rewardCents: number }[] | null) ?? []
      for (const s of standings) out.push([m.month, s.rank, s.name, s.buyers, money(s.rewardCents)])
    }
  } else if (type === 'partners') {
    const rows = await partnerRows()
    out = [
      ['partner', 'promo_code', 'access', 'stage', 'tier', 'sales_this_month', 'sales_all_time', 'referred_tickets', 'video_target', 'videos_counted_this_month', 'videos_waiting_review', 'reward_this_month', 'contract_end', 'next_follow_up', 'commission_per_sale', 'in_hold', 'ready_to_pay', 'paid'],
      ...rows.map((r) => [r.name, r.promoCode, r.accessStatus, r.hubStatus, r.tier, r.salesThisMonth, r.salesAllTime, r.referralsAllTime, r.requirement || '', r.contentThisMonth, r.contentPending, r.rewardThisMonth, r.contractEnd, r.nextFollowUp, money(r.commissionPerSaleCents), money(r.holdCents), money(r.readyCents), money(r.paidCents)]),
    ]
  } else if (type === 'partner_videos') {
    const rows = await db.select({ c: partnerContent, partner: coaches.name }).from(partnerContent).innerJoin(coaches, eq(coaches.id, partnerContent.coachId)).orderBy(desc(partnerContent.createdAt))
    out = [
      ['partner', 'platform', 'url', 'published_on', 'campaign', 'status', 'feedback', 'reviewed_by', 'submitted_by', 'submitted_at'],
      ...rows.map((r) => [r.partner, r.c.platform, r.c.url, r.c.publishedOn, r.c.campaign, r.c.status, r.c.feedback, r.c.reviewedBy, r.c.submittedBy, iso(r.c.createdAt)]),
    ]
  } else if (type === 'partner_rewards') {
    const rows = await db.select({ r: partnerRewards, partner: coaches.name }).from(partnerRewards).innerJoin(coaches, eq(coaches.id, partnerRewards.coachId)).orderBy(desc(partnerRewards.month))
    out = [
      ['month', 'partner', 'status', 'package', 'cost', 'approved_by', 'approved_at', 'issued_at'],
      ...rows.map((x) => [x.r.month, x.partner, x.r.status, x.r.package, x.r.costCents == null ? '' : money(x.r.costCents), x.r.approvedBy, iso(x.r.approvedAt), iso(x.r.issuedAt)]),
    ]
  } else {
    return NextResponse.json({ error: 'Unknown type' }, { status: 400 })
  }

  return new Response(csv(out), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${type}.csv"`,
    },
  })
}
