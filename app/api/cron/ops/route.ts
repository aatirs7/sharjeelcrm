import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { runOpsWatch } from '@/lib/ops/watch'
import { opsGate } from '@/lib/ops/gate'
import { postAdminNotify } from '@/lib/discord-posts'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const HOUR = 3_600_000

/**
 * Every 5 minutes: the Operations watcher (lib/ops/watch.ts). Vercel Cron
 * sends `Authorization: Bearer <CRON_SECRET>`; checked before any work.
 * OPS_ENABLED=true switches it on. Discord is asked first (lib/ops/gate.ts):
 * the database is touched only when a ticket was active in the last few
 * minutes, or on the hourly pass. If it keeps failing for two hours, staff
 * are told once (then every 6 hours), so a silent outage can't hide problems.
 */
export async function GET(req: Request): Promise<NextResponse> {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (process.env.OPS_ENABLED !== 'true') return NextResponse.json({ enabled: false })
  const guildId = process.env.GUILD_ID
  if (guildId && process.env.BOT_TOKEN) {
    const gate = await opsGate(guildId)
    if (!gate.run) return NextResponse.json({ skipped: true, reason: gate.reason })
  }
  try {
    const summary = await runOpsWatch()
    if (summary.ran) await recordHealth(summary.errors.length ? summary.errors.slice(0, 3).join('; ') : null)
    return NextResponse.json(summary)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[cron/ops] failed', err)
    await recordHealth(message).catch(() => {})
    return NextResponse.json({ error: 'watch failed' }, { status: 500 })
  }
}

async function recordHealth(error: string | null) {
  const now = new Date()
  const rows = await db.execute(sql`select value from settings where key = 'opsHealth'`)
  const prev = (rows.rows[0]?.value ?? {}) as { lastOkAt?: string; alertedAt?: string }
  const next: Record<string, string | null> = {
    lastRunAt: now.toISOString(),
    lastOkAt: error ? prev.lastOkAt ?? null : now.toISOString(),
    lastError: error ? error.slice(0, 300) : null,
    alertedAt: prev.alertedAt ?? null,
  }
  const lastOk = prev.lastOkAt ? new Date(prev.lastOkAt).getTime() : 0
  const alerted = prev.alertedAt ? new Date(prev.alertedAt).getTime() : 0
  // Two hours: on quiet days a full pass runs only hourly, so one failed
  // hourly pass must not look like an hour-long outage.
  if (error && lastOk && now.getTime() - lastOk > 2 * HOUR && now.getTime() - alerted > 6 * HOUR) {
    next.alertedAt = now.toISOString()
    await postAdminNotify(
      '⚠️ Operations checks are failing',
      ['Tickets and orders have not been checked for over two hours, so new problems may not show up on the Operations page.', `Last error: ${error.slice(0, 200)}`],
      0xef4444,
    ).catch(() => false)
  }
  await db.execute(sql`
    insert into settings (key, value) values ('opsHealth', ${JSON.stringify(next)}::jsonb)
    on conflict (key) do update set value = excluded.value`)
}
