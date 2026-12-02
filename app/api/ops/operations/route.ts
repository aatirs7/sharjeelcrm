import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { runOpsWatch } from '@/lib/ops/watch'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

function authorized(req: Request): boolean {
  const secret = process.env.SQUARE_OPS_SECRET
  const header = req.headers.get('authorization') ?? ''
  if (!secret) return false
  const a = Buffer.from(header)
  const b = Buffer.from(`Bearer ${secret}`)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Ops (Bearer SQUARE_OPS_SECRET):
 *   ?mode=stats  read-only numbers about the live data (default)
 *   ?mode=dry    run the Operations watcher without writing or alerting
 *   ?mode=run    run the watcher now, same as the cron
 */
export async function GET(req: Request): Promise<NextResponse> {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const mode = new URL(req.url).searchParams.get('mode') ?? 'stats'
  if (mode === 'dry') return NextResponse.json(await runOpsWatch({ dryRun: true, readLimit: 400 }))
  if (mode === 'run') return NextResponse.json(await runOpsWatch())
  const q = async (s: ReturnType<typeof sql>) => (await db.execute(s)).rows
  return NextResponse.json({
    leadStatus: await q(sql`select status, ticket_type, count(*)::int n from leads group by 1,2 order by 1,2`),
    paidOpenAge: await q(sql`
      select l.status, width_bucket(extract(epoch from now() - coalesce(o.paid_at, l.updated_at))/3600, array[24,48,96,168,336,720]) bucket, count(*)::int n
      from leads l left join orders o on o.lead_id = l.id
      where l.status in ('payment_received','fulfillment') group by 1,2 order by 1,2`),
    orderDelivery: await q(sql`select o.status, o.delivery_status, l.status lead_status, count(*)::int n from orders o left join leads l on l.id=o.lead_id group by 1,2,3 order by 4 desc`),
    paymentStatus: await q(sql`select payment_status, count(*)::int n from orders group by 1`),
    customersNoDiscordId: await q(sql`select count(*) filter (where discord_id is null)::int missing, count(*)::int total from customers`),
    leadsNoDiscordId: await q(sql`select count(*) filter (where discord_user_id is null)::int missing, count(*)::int total from leads`),
    ticketsPerDay: await q(sql`select date_trunc('day', created_at)::date d, count(*)::int n from leads where created_at > now() - interval '21 days' group by 1 order by 1`),
    issues: await q(sql`select issue_type, replacement_status, count(*)::int n from issues group by 1,2`),
    repsDiscord: await q(sql`select role, active, (discord_user_id is not null) has_discord, count(*)::int n from reps group by 1,2,3`),
    products: await q(sql`select name, price_cents, active from products`).catch(() => []),
    tasksOpen: await q(sql`select type, status, count(*)::int n from tasks group by 1,2`),
    transcripts: await q(sql`select count(*)::int n, avg(message_count)::int avg_msgs from ticket_transcripts`),
  })
}
