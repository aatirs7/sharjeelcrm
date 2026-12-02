import Link from 'next/link'
import { desc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { leads, opsEvents, opsItems, opsTicketScans, orders } from '@/lib/db/schema'
import { dget, type DiscordChannel } from '@/lib/discord'
import { getSetting } from '@/lib/settings'
import { dealFacts } from '@/lib/ops/facts'
import { contextFor, recentMessages } from '@/lib/ops/watch'
import { conversationState, sideOf, type ConvMessage, type Side } from '@/lib/ops/conversation'
import { redactMessage } from '@/lib/ops/redact'
import { CATEGORY_LABELS } from '@/lib/ops/labels'
import { ageText } from '@/lib/ops/alerts'
import { formatCents } from '@/lib/money'
import { cn } from '@/lib/utils'
import { ItemActions } from './item-actions'

const KIND_TITLE: Record<string, string> = {
  customer_waiting: 'Customer waiting',
  delayed_order: 'Delayed order',
  payment_problem: 'Payment problem',
  unmarked_delivery: 'Delivered in the ticket, not marked',
}

/** The selected item: live chat (logins hidden), deal facts, AI draft and actions. */
export async function ItemPanel({ itemId, aiOn }: { itemId: string; aiOn: boolean }) {
  const item = await db.query.opsItems.findFirst({ where: eq(opsItems.id, itemId) })
  if (!item) return <p className="text-center text-sm text-muted-foreground">This item no longer exists.</p>
  const now = new Date()
  const [lead, order, facts, ops, history] = await Promise.all([
    item.leadId ? db.query.leads.findFirst({ where: eq(leads.id, item.leadId) }) : null,
    item.orderId ? db.query.orders.findFirst({ where: eq(orders.id, item.orderId) }) : null,
    item.leadId ? dealFacts(item.leadId) : null,
    getSetting('ops'),
    db.select().from(opsEvents).where(eq(opsEvents.itemId, item.id)).orderBy(desc(opsEvents.at)).limit(8),
  ])

  let messages: ConvMessage[] = []
  let sides = new Map<string, Side>()
  let latestWaitingId: string | null = null
  let ticketGone = false
  if (item.channelId) {
    try {
      const channel = await dget<DiscordChannel>(`/channels/${item.channelId}`)
      const scan = await db.query.opsTicketScans.findFirst({ where: eq(opsTicketScans.channelId, item.channelId) })
      messages = await recentMessages(item.channelId, 25)
      const { ctx } = contextFor(channel, lead?.discordUserId, ops, (scan?.sentIds as string[]) ?? [], messages)
      sides = new Map(messages.map((m) => [m.id, sideOf(m, ctx)]))
      latestWaitingId = conversationState(messages, ctx).waitingIds.at(-1) ?? null
    } catch {
      ticketGone = true
    }
  }
  const open = item.status !== 'resolved'
  const guildId = process.env.GUILD_ID
  // The draft was written for an older message: say so instead of hiding it.
  const draftStale = !!item.draftText && !!latestWaitingId && item.aiForMessageId !== latestWaitingId

  return (
    <div className="space-y-4 lg:sticky lg:top-20">
      <div className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{KIND_TITLE[item.kind] ?? item.kind}</div>
            <h2 className="font-heading text-xl font-semibold">{item.channelName ?? (lead ? `DEAL-${lead.dealNumber}` : 'Order')}</h2>
            <div className="text-sm text-muted-foreground">
              {lead ? `DEAL-${lead.dealNumber} · ${lead.discordUsername}` : order ? `${order.package} · ${formatCents(order.priceCents)}` : null}
              {' · '}since {ageText(now.getTime() - item.since.getTime())} ago
            </div>
          </div>
          <div className="flex gap-3 font-mono text-[11px] uppercase tracking-[0.1em]">
            {item.channelId && guildId && !ticketGone && (
              <a className="text-muted-foreground hover:text-foreground" href={`https://discord.com/channels/${guildId}/${item.channelId}`} target="_blank" rel="noreferrer">
                discord ↗
              </a>
            )}
            {lead && (
              <Link className="text-muted-foreground hover:text-foreground" href={`/tickets/${lead.id}`}>
                deal page →
              </Link>
            )}
          </div>
        </div>
        {(item.summary || item.category) && (
          <div className="mt-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
            {item.category && <span className="mr-2 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">{CATEGORY_LABELS[item.category as keyof typeof CATEGORY_LABELS] ?? item.category}{item.urgency ? ` · ${item.urgency}` : ''}</span>}
            {item.summary}
          </div>
        )}
        {item.status === 'escalated' && (
          <p className="mt-3 rounded-lg border border-violet-500/30 bg-violet-500/5 px-3 py-2 text-sm">
            Escalated by {item.escalatedBy}{item.escalationNote ? `: ${item.escalationNote}` : ''}
          </p>
        )}
        {!open && <p className="mt-3 text-sm text-muted-foreground">Closed: {item.resolution} ({item.resolvedBy})</p>}
      </div>

      {facts && (
        <div className="rounded-xl border bg-card p-4">
          <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">deal facts</div>
          <ul className="space-y-1 text-sm">
            {facts.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}

      {item.channelId && (
        <div className="rounded-xl border bg-card p-4">
          <div className="mb-3 font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">
            latest in the ticket {messages.length ? `(last ${messages.length})` : ''}
          </div>
          {ticketGone ? (
            <p className="text-sm text-muted-foreground">This ticket has been closed in Discord.</p>
          ) : (
            <ol className="max-h-[26rem] space-y-2 overflow-y-auto pr-1">
              {messages.map((m) => {
                const side = sides.get(m.id) ?? 'auto'
                const text = redactMessage(m.text, m.attachments)
                const files = m.attachments.length ? `${m.attachments.length} file${m.attachments.length === 1 ? '' : 's'}` : ''
                if (!text && !files) return null
                return (
                  <li key={m.id} className={cn('flex', side === 'customer' ? 'justify-start' : 'justify-end')}>
                    <div
                      className={cn(
                        'max-w-[85%] rounded-lg px-3 py-2 text-sm',
                        side === 'customer' && 'bg-muted',
                        side === 'staff' && 'bg-primary/10',
                        side === 'auto' && 'border border-dashed text-muted-foreground',
                      )}
                    >
                      <div className="mb-0.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
                        {side === 'customer' ? 'customer' : side === 'staff' ? 'staff' : 'bot'} · {ageText(now.getTime() - m.at.getTime())} ago
                      </div>
                      <div className="whitespace-pre-wrap break-words">{text || <span className="italic text-muted-foreground">{files}</span>}</div>
                      {text && files && <div className="mt-1 text-xs italic text-muted-foreground">{files}</div>}
                    </div>
                  </li>
                )
              })}
            </ol>
          )}
        </div>
      )}

      {open && (
        <ItemActions
          // A new draft (or a new item) starts the reply box fresh.
          key={`${item.id}:${item.draftedAt?.toISOString() ?? ''}`}
          itemId={item.id}
          kind={item.kind}
          status={item.status}
          draftText={item.draftText}
          draftReason={item.draftReason}
          draftNextStep={item.draftNextStep}
          draftEscalate={!!item.draftEscalate}
          draftStale={draftStale}
          needsReply={item.needsReply}
          aiError={item.aiError}
          aiOn={aiOn}
          canReply={item.kind === 'customer_waiting' && !ticketGone && !!latestWaitingId}
          basedOnMessageId={latestWaitingId}
          orderId={item.orderId}
          deliveredAtDefault={item.kind === 'unmarked_delivery' ? item.since.toISOString() : null}
        />
      )}

      {history.length > 0 && (
        <div className="rounded-xl border bg-card p-4">
          <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">history</div>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {history.map((e) => (
              <li key={e.id}>
                {ageText(now.getTime() - e.at.getTime())} ago · {e.actor} · {e.action.replace(/_/g, ' ')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
