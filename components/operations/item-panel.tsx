import Link from 'next/link'
import { desc, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { kbArticles, leads, opsEvents, opsItems, opsTicketScans, orders } from '@/lib/db/schema'
import { dget, type DiscordChannel } from '@/lib/discord'
import { getSetting } from '@/lib/settings'
import { dealFacts } from '@/lib/ops/facts'
import { contextFor, recentMessages } from '@/lib/ops/watch'
import { conversationState, sideOf, type ConvMessage, type Side } from '@/lib/ops/conversation'
import { redactMessage } from '@/lib/ops/redact'
import { CATEGORY_LABELS } from '@/lib/ops/labels'
import { localAge } from './age'
import { getT } from '@/lib/i18n/server'
import { titleCase } from '@/lib/labels'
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
  const t = await getT()
  const ageText = (ms: number) => localAge(ms, t)
  const item = await db.query.opsItems.findFirst({ where: eq(opsItems.id, itemId) })
  if (!item) return <p className="text-center text-sm text-muted-foreground">{t('This item no longer exists.')}</p>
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
    <div className="space-y-4">
      <div className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{KIND_TITLE[item.kind] ? t(KIND_TITLE[item.kind]) : item.kind}</div>
            <h2 className="font-heading text-xl font-semibold">{item.channelName ?? (lead ? `DEAL-${lead.dealNumber}` : t('Order'))}</h2>
            <div className="text-sm text-muted-foreground">
              {lead ? `DEAL-${lead.dealNumber} · ${lead.discordUsername}` : order ? `${order.package} · ${formatCents(order.priceCents)}` : null}
              {' · '}{t('since {age} ago', { age: ageText(now.getTime() - item.since.getTime()) })}
            </div>
          </div>
          <div className="flex gap-3 font-mono text-[11px] uppercase tracking-[0.1em]">
            {item.channelId && guildId && !ticketGone && (
              <a className="text-muted-foreground hover:text-foreground" href={`https://discord.com/channels/${guildId}/${item.channelId}`} target="_blank" rel="noreferrer">
                {t('discord ↗')}
              </a>
            )}
            {lead && (
              <Link className="text-muted-foreground hover:text-foreground" href={`/tickets/${lead.id}`}>
                {t('deal page →')}
              </Link>
            )}
          </div>
        </div>
        {(item.summary || item.category) && (
          <div className="mt-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
            {item.category && <span className="mr-2 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">{CATEGORY_LABELS[item.category as keyof typeof CATEGORY_LABELS] ? t(CATEGORY_LABELS[item.category as keyof typeof CATEGORY_LABELS]) : item.category}{item.urgency ? ` · ${t(titleCase(item.urgency))}` : ''}</span>}
            {item.kind === 'payment_problem' && item.summary ? t(item.summary) : item.summary}
          </div>
        )}
        {item.status === 'escalated' && (
          <p className="mt-3 rounded-lg border border-violet-500/30 bg-violet-500/5 px-3 py-2 text-sm">
            {t('Escalated by {name}', { name: item.escalatedBy ?? '' })}{item.escalationNote ? `: ${item.escalationNote}` : ''}
          </p>
        )}
        {!open && <p className="mt-3 text-sm text-muted-foreground">{t('Closed: {resolution} ({by})', { resolution: item.resolution ? t(item.resolution) : '', by: item.resolvedBy === 'system' ? t('automatically') : item.resolvedBy ?? '' })}</p>}
      </div>

      {facts && (
        <div className="rounded-xl border bg-card p-4">
          <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{t('deal facts')}</div>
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
            {t('latest in the ticket')} {messages.length ? t('(last {n})', { n: messages.length }) : ''}
          </div>
          {ticketGone ? (
            <p className="text-sm text-muted-foreground">{t('This ticket has been closed in Discord.')}</p>
          ) : (
            <ol className="max-h-[26rem] space-y-2 overflow-y-auto pr-1">
              {messages.map((m) => {
                const side = sides.get(m.id) ?? 'auto'
                const text = redactMessage(m.text, m.attachments)
                const files = m.attachments.length ? t('{n} file(s)', { n: m.attachments.length }) : ''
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
                        {side === 'customer' ? t('customer') : side === 'staff' ? t('staff') : t('bot')} · {t('{age} ago', { age: ageText(now.getTime() - m.at.getTime()) })}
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
          draftSources={item.draftSources?.length ? await db.select({ id: kbArticles.id, title: kbArticles.title }).from(kbArticles).where(inArray(kbArticles.id, item.draftSources)) : []}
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
          <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{t('history')}</div>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {history.map((e) => (
              <li key={e.id}>
                {t('{age} ago', { age: ageText(now.getTime() - e.at.getTime()) })} · {e.actor === 'system' ? t('system') : e.actor} · {t(e.action.replace(/_/g, ' '))}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
