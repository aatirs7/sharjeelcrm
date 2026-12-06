import { and, eq, gt, gte, inArray, isNotNull, isNull, lte, ne, or } from 'drizzle-orm'
import { db } from './db'
import { issues, leads, orders, opsItems, opsTicketScans } from './db/schema'
import { getSetting } from './settings'
import { crmBaseUrl } from './app-url'
import { dget, dpost, postToChannel } from './discord'
import { getLeaderboard } from './queries/leaderboard'
import { formatCents } from './money'
import { sendPush } from './push'

// Coach-facing channel for leaderboard + payout proofs (#＄・affiliates-program).
function affiliateChannel(): string | null {
  return process.env.AFFILIATE_CHANNEL_ID || null
}

// Shahmir (2026-12-06): nothing gets posted in the affiliates channel (payout
// proofs, leaderboards, winners, achievements). The vouch prompt may still link
// to it. Set AFFILIATE_POSTS=true to turn the posts back on.
export function affiliatePostsOn(): boolean {
  return process.env.AFFILIATE_POSTS === 'true'
}

// Private staff channel for sale/payment/refund notifications (spec §25).
function adminChannel(): string | null {
  return process.env.ADMIN_NOTIFY_CHANNEL_ID || process.env.STAFF_CHANNEL_ID || null
}

// Public channel where happy buyers leave reviews. When set, the post-sale
// vouch prompt links straight to it; otherwise it just names "the vouches channel".
function vouchesChannel(): string | null {
  return process.env.VOUCHES_CHANNEL_ID || null
}

/** The post-sale review + referral prompt, shared by the delayed sender. */
function vouchEmbeds(): unknown[] {
  const vch = vouchesChannel()
  const where = vch ? `in <#${vch}>` : 'in the vouches channel'
  const ach = affiliateChannel()
  const join = ach
    ? `Check out <#${ach}> to grab your own referral link.`
    : 'Just ask a team member here and we will set you up with your own referral link.'
  return [
    {
      title: '⭐ How is the account treating you?',
      description:
        `Hope everything is running smooth with your account! If you're happy with it, dropping a quick review ${where} would mean a lot. It helps other buyers trust the shop.\n\n` +
        'A short screen recording or a couple of lines of text both work. Appreciate you!',
      color: 0xf5c542,
    },
    {
      title: '💸 Earn $100 per referral',
      description:
        `If you know anyone else who needs one, you can make $100 for every completed referral. ${join}`,
      color: 0x22c55e,
    },
  ]
}

/**
 * Deliver the vouch prompt to a buyer. Prefers their ticket channel while it is
 * still open; if the ticket was closed (Ticket Tool renames it `closed-*`) or
 * deleted, falls back to a direct message so the prompt still lands. Returns
 * true only if it reached one of the two.
 */
async function deliverVouch(
  channelId: string | null,
  userId: string | null,
): Promise<boolean> {
  const embeds = vouchEmbeds()
  // DM the buyer directly first — the owner wants the post-sale vouch +
  // affiliate prompt to land in their DMs. Many Discord users have DMs from
  // server members turned off, in which case the send returns 403 and we fall
  // back to posting in their ticket channel (while it is still open).
  if (userId) {
    try {
      const res = await dpost('/users/@me/channels', { recipient_id: userId })
      if (res.ok) {
        const dm = (await res.json()) as { id?: string }
        if (dm?.id && (await postToChannel(dm.id, { embeds }))) return true
      }
    } catch {
      // fall through to the ticket-channel path
    }
  }
  if (channelId) {
    try {
      const ch = await dget<{ name?: string }>(`/channels/${channelId}`)
      if (!/^closed-/i.test(ch?.name ?? '')) {
        if (await postToChannel(channelId, { embeds })) return true
      }
    } catch {
      // 404 / gone
    }
  }
  return false
}

/**
 * Send the review + referral prompt for deals that completed a couple of days
 * ago and have not been prompted yet. Called from the daily sweep, so the real
 * gap is VOUCH_DELAY_DAYS to that plus a day — which is the "2-3 days after the
 * deal" the client asked for. Per-order best-effort; a Discord hiccup on one
 * leaves it pending for the next run. A 14-day floor stops a permanently
 * failing post from retrying forever, and `isNotNull(vouchDueAt)` keeps orders
 * from before this change (which already got the old instant prompt) out.
 */
export async function postDueVouchRequests(): Promise<{ posted: number; eligible: number }> {
  const now = new Date()
  // Undelivered orders wait (up to 30 days) instead of being skipped for good.
  const floor = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
  const settled = new Date(now.getTime() - Number(process.env.VOUCH_DELAY_DAYS || '2') * 24 * 60 * 60 * 1000)
  const due = await db
    .select({
      orderId: orders.id,
      channelId: leads.discordChannelId,
      userId: leads.discordUserId,
    })
    .from(orders)
    .innerJoin(leads, eq(orders.leadId, leads.id))
    .leftJoin(opsTicketScans, eq(opsTicketScans.channelId, leads.discordChannelId))
    .where(
      and(
        isNotNull(orders.vouchDueAt),
        lte(orders.vouchDueAt, now),
        gt(orders.vouchDueAt, floor),
        isNull(orders.vouchPostedAt),
        // Only buyers who paid and have had their account for a couple of days
        // (marked delivered, or login details seen in the ticket). Nobody gets
        // "how is the account treating you?" before it arrives, or after a refund.
        eq(orders.paymentStatus, 'paid'),
        or(
          lte(orders.deliveredAt, settled),
          lte(opsTicketScans.handoverAt, settled),
        ),
      ),
    )
    .limit(25)

  let posted = 0
  for (const row of due) {
    let ok = false
    try {
      ok = await deliverVouch(row.channelId, row.userId)
    } catch {
      ok = false
    }
    if (ok) {
      await db.update(orders).set({ vouchPostedAt: new Date() }).where(eq(orders.id, row.orderId))
      posted += 1
    }
  }
  return { posted, eligible: due.length }
}

/** Post the sales panel (buttons that open a ticket) to a public channel (spec §3). */
export async function postSalesPanel(channelId: string): Promise<boolean> {
  return postToChannel(channelId, {
    embeds: [
      {
        title: '🛍️ Open a ticket',
        description:
          'Pick what you need below and a private ticket opens just for you.\n\n' +
          '🛒 **Buy an account** · 📦 **Bulk order** · 🛟 **Support** · 🤝 **Become a partner** · ❓ **Other**',
        color: 0x2f66e6,
      },
    ],
    components: [
      {
        type: 1,
        components: [
          { type: 2, style: 3, label: 'Buy Account', emoji: { name: '🛒' }, custom_id: 'panel:buy' },
          { type: 2, style: 1, label: 'Bulk Order', emoji: { name: '📦' }, custom_id: 'panel:bulk' },
          { type: 2, style: 2, label: 'Support', emoji: { name: '🛟' }, custom_id: 'panel:support' },
        ],
      },
      {
        type: 1,
        components: [
          { type: 2, style: 2, label: 'Become a Partner', emoji: { name: '🤝' }, custom_id: 'panel:partner' },
          { type: 2, style: 2, label: 'Other', emoji: { name: '❓' }, custom_id: 'panel:other' },
        ],
      },
    ],
  })
}

/**
 * Daily report to the private admin channel (spec §26): yesterday-to-now sales,
 * plus where operations stand (who is waiting, what is owed, what is open).
 */
export async function postDailyReport(): Promise<boolean> {
  const now = new Date()
  const start = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  const [newLeads, paidToday, deliveredToday, owed, open, ops, openIssues, awaitingPayment] = await Promise.all([
    db.select({ id: leads.id }).from(leads).where(gte(leads.createdAt, start)),
    db.select().from(orders).where(and(gte(orders.paidAt, start), eq(orders.paymentStatus, 'paid'))),
    db.select({ id: orders.id }).from(orders).where(gte(orders.deliveredAt, start)),
    db
      .select({ paidAt: orders.paidAt, leadStatus: leads.status })
      .from(orders)
      .leftJoin(leads, eq(leads.id, orders.leadId))
      .where(and(eq(orders.paymentStatus, 'paid'), ne(orders.deliveryStatus, 'delivered'))),
    db.select().from(opsItems).where(inArray(opsItems.status, ['open', 'escalated', 'snoozed'])),
    getSetting('ops'),
    db.select({ r: issues.replacementStatus }).from(issues).where(isNull(issues.resolvedAt)),
    db.select({ id: leads.id }).from(leads).where(inArray(leads.status, ['product_selected', 'waiting_payment'])),
  ])
  const stillOwed = owed.filter((o) => !o.leadStatus || ['payment_received', 'fulfillment'].includes(o.leadStatus))
  const delayed = open.filter((i) => i.kind === 'delayed_order').length
  const waiting = open.filter((i) => i.kind === 'customer_waiting' && i.needsReply !== false && i.status !== 'snoozed')
  const oldest = waiting.reduce<Date | null>((m, i) => (!m || i.since < m ? i.since : m), null)
  const cat = (c: string) => waiting.filter((i) => i.category === c).length
  const unmarked = open.filter((i) => i.kind === 'unmarked_delivery').length
  const days = (d: Date) => Math.max(1, Math.round((now.getTime() - d.getTime()) / 86_400_000))
  const revenue = paidToday.reduce((s, o) => s + o.priceCents, 0)
  const referral = paidToday.filter((o) => o.sourceCoachId).length
  return postAdminNotify(
    '📊 Daily report (last 24 hours)',
    [
      `New tickets: ${newLeads.length}`,
      `Paid sales: ${paidToday.length} (${formatCents(revenue)})${referral ? `, ${referral} from referrals` : ''}`,
      `Delivered: ${deliveredToday.length}`,
      `Paid, not delivered yet: ${stillOwed.length}${delayed ? ` (${delayed} over ${ops.delayHours}h)` : ''}`,
      unmarked ? `Login sent but not marked delivered: ${unmarked}` : '',
      `Open support tickets: ${open.filter((i) => i.kind === 'customer_waiting').length}`,
      `Deals waiting for payment: ${awaitingPayment.length}`,
      openIssues.length ? `Open issues on delivered accounts: ${openIssues.length}${openIssues.filter((x) => x.r === 'requested' || x.r === 'in_progress').length ? ` (${openIssues.filter((x) => x.r === 'requested' || x.r === 'in_progress').length} replacements pending)` : ''}` : '',
      `Customers waiting for a reply: ${waiting.length}${oldest ? ` (oldest ${days(oldest)} day${days(oldest) === 1 ? '' : 's'})` : ''}`,
      cat('refund') ? `Refund requests open: ${cat('refund')}` : '',
      cat('replacement') ? `Replacement requests open: ${cat('replacement')}` : '',
      open.filter((i) => i.status === 'escalated').length ? `Escalated to a manager: ${open.filter((i) => i.status === 'escalated').length}` : '',
      open.filter((i) => i.kind === 'payment_problem').length ? `Chargebacks or refunds to deal with: ${open.filter((i) => i.kind === 'payment_problem').length}` : '',
      `[Open the Operations page](${crmBaseUrl()}/operations)`,
    ],
    0x2f66e6
  )
}

/** Post an event notification to the private admin channel. */
export async function postAdminNotify(
  title: string,
  lines: string[],
  color = 0x3b82f6
): Promise<boolean> {
  const ok = await postToChannel(adminChannel(), {
    embeds: [{ title, description: lines.filter(Boolean).join('\n'), color }],
  })
  // Also buzz the owner's installed CRM app (no-op until push is set up).
  await sendPush({ title, body: lines.filter(Boolean).join(' · ').slice(0, 180) })
  return ok
}

/** Announce a paid payout in the affiliates channel. */
export async function postPayoutProof(input: {
  coachName: string
  amountCents: number
  buyerCount: number
  method?: string | null
  ref?: string | null
}): Promise<boolean> {
  if (!affiliatePostsOn()) return false
  const lines = [
    `**${input.coachName}** was paid **${formatCents(input.amountCents)}** for ${input.buyerCount} confirmed buyer${input.buyerCount === 1 ? '' : 's'}.`,
  ]
  // Method and payment reference stay in the CRM: this channel is public to partners.
  return postToChannel(affiliateChannel(), {
    embeds: [{ title: '💸 Payout sent', description: lines.join('\n'), color: 0x22c55e }],
  })
}

/** Post the current weekly leaderboard (top 10 by confirmed buyers this week). */
export async function postWeeklyLeaderboard(): Promise<boolean> {
  if (!affiliatePostsOn()) return false
  const rows = (await getLeaderboard()).filter((r) => r.weeklyBuyers > 0).slice(0, 10)
  if (rows.length === 0) return false
  const medals = ['🥇', '🥈', '🥉']
  const body = rows
    .map((r, i) => `${medals[i] ?? `**${i + 1}.**`} ${r.name}: ${r.weeklyBuyers} buyer${r.weeklyBuyers === 1 ? '' : 's'} (${r.tier})`)
    .join('\n')
  return postToChannel(affiliateChannel(), {
    embeds: [
      {
        title: '🏆 Weekly leaderboard',
        description: `Top coaches by confirmed buyers this week:\n\n${body}`,
        color: 0xf59e0b,
      },
    ],
  })
}
