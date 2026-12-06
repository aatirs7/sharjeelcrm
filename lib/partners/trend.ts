import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'

export interface TrendMonth {
  month: string // YYYY-MM, New York time
  tickets: number
  sales: number
  commissionCents: number
  videos: number
}

/** The last six months for one partner, in New York months, oldest first. */
export async function partnerTrend(coachId: string): Promise<TrendMonth[]> {
  const res = await db.execute(sql`
    with months as (
      select to_char(generate_series(
        date_trunc('month', (now() at time zone 'America/New_York')) - interval '5 months',
        date_trunc('month', (now() at time zone 'America/New_York')),
        interval '1 month'), 'YYYY-MM') as m
    )
    select m as month,
      (select count(*)::int from leads where source_coach_id = ${coachId}
         and to_char(created_at at time zone 'America/New_York', 'YYYY-MM') = m) as tickets,
      (select count(*)::int from orders where source_coach_id = ${coachId} and payment_status = 'paid'
         and to_char(paid_at at time zone 'America/New_York', 'YYYY-MM') = m) as sales,
      (select coalesce(sum(amount_cents), 0)::int from commissions where coach_id = ${coachId}
         and status not in ('cancelled', 'reversed')
         and to_char(created_at at time zone 'America/New_York', 'YYYY-MM') = m) as commission_cents,
      (select count(*)::int from partner_content where coach_id = ${coachId} and status = 'approved'
         and to_char(coalesce(published_on::timestamp, created_at at time zone 'America/New_York'), 'YYYY-MM') = m) as videos
    from months order by m`)
  const rows = (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as Record<string, unknown>[]
  return rows.map((r) => ({
    month: String(r.month),
    tickets: Number(r.tickets),
    sales: Number(r.sales),
    commissionCents: Number(r.commission_cents),
    videos: Number(r.videos),
  }))
}
