import { listGuildChannels, snowflakeMs, type DiscordChannel } from '../discord'

/**
 * Should the 5-minute ops cron do a full pass? Asked of Discord only, so a
 * quiet run never wakes the database (Neon bills while it is awake).
 *
 *  - Every run in the first 5 minutes of the hour is a full pass. The hourly
 *    Discord poll wakes the database at that moment anyway, so it costs no
 *    extra wake-up, and it covers everything Discord can't signal: delayed
 *    orders, refunds and chargebacks, snoozes ending, reminders, closed
 *    tickets, and a "customer waiting" alert coming due on a quiet ticket.
 *  - Otherwise a full pass runs only if a ticket got a message (or was opened)
 *    in the last ACTIVITY_WINDOW_MS, which spans two cron periods plus slack.
 *
 * Nothing is lost by skipping: the full pass compares each ticket's
 * last_message_id with the one it stored, so whatever happened during skipped
 * runs is picked up by the next full pass.
 */
export const ACTIVITY_WINDOW_MS = 12 * 60_000

/** The channels the watcher reads (lib/ops/watch.ts uses this same test). */
export function isTicketChannel(c: Pick<DiscordChannel, 'type' | 'name'>): boolean {
  return c.type === 0 && /^ticket-/i.test(c.name)
}

export function isHourlySlot(now: Date): boolean {
  return now.getUTCMinutes() < 5
}

/** Newest activity in a channel: its last message, or its creation when empty. */
export function lastActivityMs(c: Pick<DiscordChannel, 'id' | 'last_message_id'>): number {
  return snowflakeMs(c.last_message_id || c.id)
}

export type OpsGate = { run: true; reason: 'hourly' | 'activity' } | { run: false; reason: 'quiet' | 'discord-error' }

export async function opsGate(guildId: string, now = new Date()): Promise<OpsGate> {
  if (isHourlySlot(now)) return { run: true, reason: 'hourly' }
  let channels: DiscordChannel[]
  try {
    channels = await listGuildChannels(guildId)
  } catch {
    // The hourly pass hits Discord too and records the failure for staff.
    return { run: false, reason: 'discord-error' }
  }
  const since = now.getTime() - ACTIVITY_WINDOW_MS
  const active = channels.some((c) => isTicketChannel(c) && lastActivityMs(c) > since)
  return active ? { run: true, reason: 'activity' } : { run: false, reason: 'quiet' }
}
