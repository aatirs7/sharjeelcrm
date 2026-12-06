import { and, eq, isNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { leads } from '@/lib/db/schema'
import { postToChannel } from '@/lib/discord'
import { getSetting } from '@/lib/settings'
import { cleanReply } from './ai'
import { isOpen } from './hours'

/**
 * Spec C1: one away message in a new ticket opened outside business hours.
 * Claimed on the lead row first, so a cron re-run or a reopened channel never
 * posts it twice. Does nothing while the feature is switched off.
 */
export async function postAwayIfClosed(leadId: string, channelId: string, openedAt: Date = new Date()): Promise<boolean> {
  try {
    const ops = await getSetting('ops')
    if (!ops.awayEnabled || !ops.awayMessage.trim() || isOpen(ops, openedAt)) return false
    // A ticket picked up late (the hourly poll) only gets it while it is still fresh.
    if (Date.now() - openedAt.getTime() > 2 * 3_600_000) return false
    const [claimed] = await db
      .update(leads)
      .set({ awayPostedAt: new Date() })
      .where(and(eq(leads.id, leadId), isNull(leads.awayPostedAt)))
      .returning({ id: leads.id })
    if (!claimed) return false
    await postToChannel(channelId, { content: cleanReply(ops.awayMessage), allowed_mentions: { parse: [] } })
    return true
  } catch (e) {
    console.error('[away] could not post', e)
    return false
  }
}
