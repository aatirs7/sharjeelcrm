import { inArray } from 'drizzle-orm'
import { db } from '../db'
import { leads, opsEvents, opsItems, orders } from '../db/schema'
import { postToChannel } from '../discord'
import { sendPush } from '../push'
import { crmBaseUrl } from '../app-url'
import { formatCents } from '../money'
import type { OpsSettings } from '../settings'

const HOUR = 3_600_000
const REMIND_EVERY = 24 * HOUR
const MAX_REMINDERS = 5
const MAX_LINES = 12

type Item = typeof opsItems.$inferSelect
type Scan = { probablyDone: boolean; channelName: string }

export function ageText(ms: number): string {
  const h = Math.floor(ms / HOUR)
  if (h < 1) return `${Math.max(1, Math.floor(ms / 60_000))} min`
  if (h < 48) return `${h}h`
  return `${Math.floor(h / 24)} days`
}

/** Whether an item should be in an alert right now, and as what. */
export function alertDue(i: Item, scan: Scan | undefined, ops: OpsSettings, now: Date): 'new' | 'reminder' | null {
  if (i.baseline || (i.status !== 'open' && i.status !== 'escalated')) return null
  if (i.kind === 'customer_waiting') {
    if (now.getTime() - i.since.getTime() < ops.replyHours * HOUR) return null
    if (scan?.probablyDone || i.needsReply === false) return null
  } else if (i.kind !== 'delayed_order' && i.kind !== 'payment_problem') {
    return null
  }
  if (!i.alertedAt) return 'new'
  if (i.alertCount < MAX_REMINDERS && now.getTime() - i.alertedAt.getTime() >= REMIND_EVERY) return 'reminder'
  return null
}

/**
 * One message per run listing what newly needs attention (and daily
 * reminders for what is still open), instead of one ping per problem. Every
 * line names the ticket and links to it in Discord and to the Operations page,
 * because a bare channel mention shows as "#unknown" to anyone outside it.
 */
export async function postOpsAlerts(items: Item[], scanOf: Map<string, Scan>, ops: OpsSettings, now: Date): Promise<number> {
  const due = items
    .map((i) => ({ i, kind: alertDue(i, i.channelId ? scanOf.get(i.channelId) : undefined, ops, now) }))
    .filter((x): x is { i: Item; kind: 'new' | 'reminder' } => !!x.kind)
    .sort((a, b) => urgencyRank(b.i) - urgencyRank(a.i) || a.i.since.getTime() - b.i.since.getTime())
  if (!due.length) return 0

  const leadIds = [...new Set(due.map((d) => d.i.leadId).filter((x): x is string => !!x))]
  const orderIds = [...new Set(due.map((d) => d.i.orderId).filter((x): x is string => !!x))]
  const [leadRows, orderRows] = await Promise.all([
    leadIds.length ? db.select().from(leads).where(inArray(leads.id, leadIds)) : [],
    orderIds.length ? db.select().from(orders).where(inArray(orders.id, orderIds)) : [],
  ])
  const leadOf = new Map(leadRows.map((l) => [l.id, l]))
  const orderOf = new Map(orderRows.map((o) => [o.id, o]))
  const guildId = process.env.GUILD_ID
  const base = crmBaseUrl()

  const lines = due.slice(0, MAX_LINES).map(({ i, kind }) => {
    const lead = i.leadId ? leadOf.get(i.leadId) : undefined
    const order = i.orderId ? orderOf.get(i.orderId) : undefined
    const who = lead ? `DEAL-${lead.dealNumber} (${lead.discordUsername})` : i.channelName ?? 'Order'
    const age = ageText(now.getTime() - i.since.getTime())
    const again = kind === 'reminder' ? ' Still open.' : ''
    let head: string
    if (i.kind === 'customer_waiting') {
      const tag = i.urgency === 'urgent' ? '🔴' : i.urgency === 'high' ? '🟠' : '⏳'
      head = `${tag} **${i.channelName ?? 'ticket'}** · ${who}: customer waiting ${age} for a reply.${again}`
      if (i.summary) head += `\n> ${i.summary}`
    } else if (i.kind === 'delayed_order') {
      head = `📦 ${who}: paid ${age} ago${order ? ` (${order.package}, ${formatCents(order.priceCents)})` : ''}, not delivered yet.${again}`
    } else {
      head = `⚠️ ${who}: payment ${order?.paymentStatus ?? 'problem'}${order ? ` on ${formatCents(order.priceCents)}` : ''}.${again}`
    }
    const links = [
      i.channelId && guildId ? `[Open ticket](https://discord.com/channels/${guildId}/${i.channelId})` : '',
      `[Open in CRM](${base}/operations?item=${i.id})`,
    ].filter(Boolean)
    return `${head}\n${links.join(' · ')}`
  })
  if (due.length > MAX_LINES) lines.push(`…and ${due.length - MAX_LINES} more on the [Operations page](${base}/operations).`)

  const fresh = due.filter((d) => d.kind === 'new').length
  const title =
    fresh > 0
      ? `🛎️ ${fresh} new thing${fresh === 1 ? '' : 's'} need${fresh === 1 ? 's' : ''} attention`
      : `🛎️ ${due.length} thing${due.length === 1 ? '' : 's'} still need${due.length === 1 ? 's' : ''} attention`
  const channel = ops.alertChannelId || process.env.ADMIN_NOTIFY_CHANNEL_ID || process.env.STAFF_CHANNEL_ID || null
  const ok = await postToChannel(channel, {
    embeds: [{ title, description: lines.join('\n\n').slice(0, 4000), color: 0xf59e0b }],
    // Never ping anyone from an alert by accident.
    allowed_mentions: { parse: [] },
  })
  if (!ok) throw new Error('Could not post the alert to Discord')
  if (fresh > 0) await sendPush({ title, body: 'Open the Operations page to see them.' }).catch(() => {})

  const sent = due.slice(0, MAX_LINES)
  for (const { i } of sent) {
    await db
      .update(opsItems)
      .set({ alertedAt: now, alertCount: i.alertCount + 1 })
      .where(inArray(opsItems.id, [i.id]))
  }
  await db.insert(opsEvents).values(sent.map(({ i, kind }) => ({ itemId: i.id, action: 'alerted', actor: 'system', detail: { kind } })))
  return sent.length
}

function urgencyRank(i: Item): number {
  if (i.kind === 'payment_problem') return 3
  return i.urgency === 'urgent' ? 4 : i.urgency === 'high' ? 2 : 1
}
