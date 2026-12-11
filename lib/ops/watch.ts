import { and, eq, inArray, or, sql } from 'drizzle-orm'
import { db } from '../db'
import { leads, opsEvents, opsItems, opsTicketScans, orders } from '../db/schema'
import { channelMemberIds, dget, listGuildChannels, snowflakeMs, type DiscordChannel, type TicketMessage } from '../discord'
import { getSetting, setSetting, type OpsSettings } from '../settings'
import { conversationState, sideOf, type ConvContext, type ConvMessage, type ConvState } from './conversation'
import { aiConfigured, draftReply, transcriptFor, triageTicket } from './ai'
import { approvedArticles } from './knowledge'
import { dealFacts } from './facts'
import { postOpsAlerts } from './alerts'
import { opsAiSwitchedOn } from './assistant-access'
import { isTicketChannel } from './gate'

/**
 * The Operations watcher (/api/cron/ops: every 5 minutes while tickets are
 * active, at least hourly; see lib/ops/gate.ts):
 *  1. reads tickets that changed since last time and works out who is waiting
 *  2. turns that, and the orders table, into a list of things that need doing
 *  3. alerts staff about new ones (once alerts are switched on)
 *  4. has the AI label waiting tickets and draft a reply (once a key is saved)
 *
 * Read positions are saved before any AI call, so a timeout never loses them
 * or causes a repeat alert. Only one run works at a time (a short lease).
 */
const HOUR = 3_600_000
const READ_PER_RUN = 60
const AI_PER_RUN = 6
const TIME_BUDGET_MS = 42_000
const OPEN = ['open', 'escalated', 'snoozed'] as const

export interface WatchSummary {
  ran: boolean
  dryRun: boolean
  firstRun: boolean
  tickets: number
  read: number
  backlog: number
  opened: number
  reopened: number
  resolved: number
  alerted: number
  drafted: number
  aiErrors: number
  items?: { kind: string; key: string; status: string; since: string; baseline: boolean; probablyDone?: boolean; channel?: string | null }[]
  errors: string[]
}

export function toConv(m: TicketMessage): ConvMessage {
  const embedText = (m.embeds ?? []).map((e) => e.title ?? '').filter(Boolean).join(' / ')
  return {
    id: m.id,
    authorId: m.author?.id ?? '',
    bot: !!m.author?.bot,
    at: new Date(m.timestamp),
    text: [m.content ?? '', m.author?.bot ? embedText : ''].filter(Boolean).join('\n'),
    attachments: (m.attachments ?? []).map((a) => a.filename),
  }
}

/** Newest messages of a ticket, oldest first. */
export async function recentMessages(channelId: string, limit = 50): Promise<ConvMessage[]> {
  const page = await dget<TicketMessage[]>(`/channels/${channelId}/messages?limit=${limit}`)
  return page.map(toConv).reverse()
}

/** Who is who in a ticket. With no buyer on record, the first human to write is taken as the customer. */
export function contextFor(
  channel: Pick<DiscordChannel, 'permission_overwrites'>,
  leadDiscordId: string | null | undefined,
  ops: Pick<OpsSettings, 'staffDiscordIds'>,
  sentIds: string[],
  messages: ConvMessage[],
): { ctx: ConvContext; guessed: boolean } {
  const staffIds = new Set(ops.staffDiscordIds.filter(Boolean))
  const customerIds = new Set([...channelMemberIds(channel as DiscordChannel), ...(leadDiscordId ? [leadDiscordId] : [])])
  for (const id of staffIds) customerIds.delete(id)
  let guessed = false
  if (customerIds.size === 0) {
    const first = messages.find((m) => !m.bot && !staffIds.has(m.authorId))
    if (first) {
      customerIds.add(first.authorId)
      guessed = true
    }
  }
  return { ctx: { customerIds, staffIds, sentIds: new Set(sentIds) }, guessed }
}

async function takeLease(): Promise<boolean> {
  const rows = await db.execute(sql`
    insert into settings (key, value) values ('opsLease', jsonb_build_object('until', now() + interval '100 seconds'))
    on conflict (key) do update set value = excluded.value
    where (settings.value->>'until')::timestamptz < now()
    returning key`)
  return rows.rows.length > 0
}

async function releaseLease() {
  await db.execute(sql`update settings set value = jsonb_build_object('until', now()) where key = 'opsLease'`)
}

type Item = typeof opsItems.$inferSelect
type NewItem = typeof opsItems.$inferInsert

export async function runOpsWatch(opts: { dryRun?: boolean; readLimit?: number } = {}): Promise<WatchSummary> {
  const dryRun = !!opts.dryRun
  const started = Date.now()
  const summary: WatchSummary = {
    ran: false, dryRun, firstRun: false, tickets: 0, read: 0, backlog: 0,
    opened: 0, reopened: 0, resolved: 0, alerted: 0, drafted: 0, aiErrors: 0, errors: [],
  }
  const guildId = process.env.GUILD_ID
  if (!guildId || !process.env.BOT_TOKEN) {
    summary.errors.push('GUILD_ID or BOT_TOKEN missing')
    return summary
  }
  if (!dryRun && !(await takeLease())) return summary
  summary.ran = true
  try {
    await watch(summary, dryRun, guildId, started, opts.readLimit ?? READ_PER_RUN)
  } finally {
    if (!dryRun) await releaseLease().catch(() => {})
  }
  return summary
}

async function watch(summary: WatchSummary, dryRun: boolean, guildId: string, started: number, readLimit: number) {
  const now = new Date()
  let ops = await getSetting('ops')
  // The first run sets the starting line. Anything already waiting or overdue
  // before it is shown but never alerted, so switching this on can't flood staff.
  if (!ops.baselineAt) {
    summary.firstRun = true
    ops = { ...ops, baselineAt: now.toISOString() }
    if (!dryRun) await setSetting('ops', ops)
  }
  const baselineAt = new Date(ops.baselineAt!)

  const items = await db.select().from(opsItems)
  const itemByKey = new Map(items.map((i) => [i.key, i]))
  const dry: Map<string, NewItem & { status: string }> = new Map()

  const events: (typeof opsEvents.$inferInsert)[] = []
  const save = async (key: string, values: Partial<NewItem>, event?: { action: string; detail?: Record<string, unknown> }) => {
    const existing = itemByKey.get(key)
    if (dryRun) {
      dry.set(key, { ...(existing ?? {}), ...values, key } as NewItem & { status: string })
      return
    }
    if (existing) {
      const [row] = await db.update(opsItems).set(values).where(eq(opsItems.id, existing.id)).returning()
      itemByKey.set(key, row)
      if (event) events.push({ itemId: row.id, action: event.action, actor: 'system', detail: event.detail ?? null })
    } else {
      const [row] = await db.insert(opsItems).values({ ...(values as NewItem), key }).onConflictDoNothing().returning()
      if (row) {
        itemByKey.set(key, row)
        if (event) events.push({ itemId: row.id, action: event.action, actor: 'system', detail: event.detail ?? null })
      }
    }
  }
  const isOpen = (i?: Item) => !!i && (OPEN as readonly string[]).includes(i.status)
  const resolve = async (key: string, resolution: string) => {
    const i = itemByKey.get(key)
    if (!isOpen(i)) return
    summary.resolved++
    await save(key, { status: 'resolved', resolvedAt: now, resolvedBy: 'system', resolution, sendingAt: null }, { action: 'resolved', detail: { resolution } })
  }

  // ------------------------------------------------------------ 1. tickets
  const chans = await listGuildChannels(guildId)
  const tickets = chans.filter(isTicketChannel)
  summary.tickets = tickets.length
  const ticketIds = new Set(tickets.map((c) => c.id))
  const scans = await db.select().from(opsTicketScans)
  const scanOf = new Map(scans.map((s) => [s.channelId, s]))
  const leadRows = tickets.length
    ? await db
        .select({ id: leads.id, channelId: leads.discordChannelId, discordUserId: leads.discordUserId, status: leads.status })
        .from(leads)
        .where(inArray(leads.discordChannelId, [...ticketIds]))
    : []
  const leadOf = new Map(leadRows.map((l) => [l.channelId!, l]))

  // Tickets that were closed or deleted: nobody can be waiting in them any more.
  for (const s of scans) {
    if (ticketIds.has(s.channelId)) continue
    await resolve(`waiting:${s.channelId}`, 'Ticket closed')
    if (!dryRun) await db.delete(opsTicketScans).where(eq(opsTicketScans.channelId, s.channelId))
  }

  const changed = tickets
    .filter((c) => (c.last_message_id ?? null) !== (scanOf.get(c.id)?.lastMessageId ?? undefined))
    .sort((a, b) => snowflakeMs(b.last_message_id || b.id) - snowflakeMs(a.last_message_id || a.id))
  summary.backlog = Math.max(0, changed.length - readLimit)
  const fresh = new Map<string, { messages: ConvMessage[]; ctx: ConvContext }>()

  for (const c of changed.slice(0, readLimit)) {
    if (readLimit <= READ_PER_RUN && Date.now() - started > TIME_BUDGET_MS / 2) {
      summary.backlog += 1
      continue
    }
    const prev = scanOf.get(c.id)
    const lead = leadOf.get(c.id)
    let messages: ConvMessage[]
    try {
      messages = await recentMessages(c.id, prev ? 50 : 100)
    } catch (err) {
      summary.errors.push(`${c.name}: ${err instanceof Error ? err.message : String(err)}`)
      continue
    }
    summary.read++
    const sentIds = (prev?.sentIds as string[] | undefined) ?? []
    const { ctx, guessed } = contextFor(c, lead?.discordUserId, ops, sentIds, messages)
    const st: ConvState = conversationState(messages, ctx)
    // More unanswered messages than one page: keep the earlier start time.
    let waitingSince = st.waitingSince
    if (waitingSince && prev?.waitingSince && prev.lastSide === 'customer' && st.staffMessageCount === 0 && prev.waitingSince < waitingSince) {
      waitingSince = prev.waitingSince
    }
    const handoverAt = prev?.handoverAt && (!st.handover || prev.handoverAt < st.handover.at) ? prev.handoverAt : st.handover?.at ?? null
    const handoverMessageId = handoverAt === prev?.handoverAt ? prev?.handoverMessageId ?? null : st.handover?.id ?? null
    const scanValues = {
      channelName: c.name,
      leadId: lead?.id ?? null,
      lastMessageId: c.last_message_id ?? messages[messages.length - 1]?.id ?? null,
      lastSide: st.lastSide === 'auto' ? null : st.lastSide,
      waitingSince: st.closingOnly ? null : waitingSince,
      waitingIds: st.closingOnly ? [] : st.waitingIds,
      probablyDone: st.probablyDone,
      customerUnknown: st.customerUnknown || guessed,
      handoverAt,
      handoverMessageId,
      sentIds: sentIds.slice(-30),
      scannedAt: now,
    }
    if (!dryRun) {
      await db
        .insert(opsTicketScans)
        .values({ channelId: c.id, ...scanValues })
        .onConflictDoUpdate({ target: opsTicketScans.channelId, set: scanValues })
    }
    scanOf.set(c.id, { channelId: c.id, ...scanValues })
    fresh.set(c.id, { messages, ctx })

    const key = `waiting:${c.id}`
    const existing = itemByKey.get(key)
    if (scanValues.waitingSince) {
      const since = scanValues.waitingSince
      const baseline = since < baselineAt
      if (!existing) {
        summary.opened++
        await save(key, { kind: 'customer_waiting', status: 'open', leadId: lead?.id ?? null, channelId: c.id, channelName: c.name, since, baseline }, { action: 'opened' })
      } else if (existing.status === 'resolved') {
        // A person closed this same wait on purpose: leave it closed until the
        // customer writes again after a reply.
        if (existing.resolvedBy !== 'system' && existing.since.getTime() === since.getTime()) continue
        summary.reopened++
        await save(
          key,
          {
            status: 'open', since, baseline, channelName: c.name, leadId: lead?.id ?? existing.leadId,
            alertedAt: null, alertCount: 0, resolvedAt: null, resolvedBy: null, resolution: null,
            escalatedAt: null, escalatedBy: null, escalationNote: null, snoozedUntil: null, sendingAt: null,
          },
          { action: 'reopened' },
        )
      } else if (existing.since.getTime() !== since.getTime()) {
        // Staff answered and the customer wrote again between two runs: a new wait.
        await save(key, { since, baseline, channelName: c.name, alertedAt: null, alertCount: 0 })
      } else if (existing.channelName !== c.name) {
        await save(key, { channelName: c.name })
      }
    } else if (existing) {
      await resolve(key, st.lastSide === 'staff' ? 'Answered in the ticket' : 'Customer said thanks')
    }
  }

  // ------------------------------------------------------------ 2. orders
  const paidOpen = await db
    .select({
      id: orders.id, leadId: orders.leadId, paidAt: orders.paidAt, createdAt: orders.createdAt,
      leadStatus: leads.status, channelId: leads.discordChannelId,
    })
    .from(orders)
    .leftJoin(leads, eq(leads.id, orders.leadId))
    .where(and(eq(orders.paymentStatus, 'paid'), sql`${orders.deliveryStatus} <> 'delivered'`))
  const stillOwed = new Set<string>()
  for (const o of paidOpen) {
    if (o.leadStatus && !['payment_received', 'fulfillment'].includes(o.leadStatus)) continue
    stillOwed.add(o.id)
    const scan = o.channelId ? scanOf.get(o.channelId) : undefined
    const paidAt = o.paidAt ?? o.createdAt
    if (scan?.handoverAt) {
      // Login details went out in the ticket: suggest marking it delivered.
      const prevItem = itemByKey.get(`delivery:${o.id}`)
      // Reopen only what the watcher closed itself, never a person's "not delivered".
      if (!prevItem || (prevItem.status === 'resolved' && prevItem.resolvedBy === 'system')) {
        const reopen = !!prevItem
        if (!reopen) summary.opened++
        await save(
          `delivery:${o.id}`,
          { kind: 'unmarked_delivery', status: 'open', orderId: o.id, leadId: o.leadId, channelId: o.channelId, channelName: scan.channelName, since: scan.handoverAt, baseline: true, resolvedAt: null, resolvedBy: null, resolution: null },
          { action: reopen ? 'reopened' : 'opened' },
        )
      }
      await resolve(`delay:${o.id}`, 'Login details were handed over in the ticket')
      continue
    }
    // Delays count only for payments after the start: older ones are tidied
    // up from the list on the Operations page instead of alerting.
    if (paidAt >= baselineAt && now.getTime() - paidAt.getTime() >= ops.delayHours * HOUR) {
      const key = `delay:${o.id}`
      const existing = itemByKey.get(key)
      if (!existing) {
        summary.opened++
        await save(key, { kind: 'delayed_order', status: 'open', orderId: o.id, leadId: o.leadId, channelId: o.channelId, channelName: scan?.channelName ?? null, since: paidAt, baseline: false }, { action: 'opened' })
      }
    }
  }
  for (const i of itemByKey.values()) {
    if ((i.kind === 'delayed_order' || i.kind === 'unmarked_delivery') && i.orderId && !stillOwed.has(i.orderId)) {
      await resolve(i.key, 'Delivered, refunded or closed')
    }
  }

  // Chargebacks and refunds: listed until someone has dealt with them.
  const problems = await db
    .select({ id: orders.id, leadId: orders.leadId, updatedAt: orders.updatedAt, channelId: leads.discordChannelId, ps: orders.paymentStatus, st: orders.status })
    .from(orders)
    .leftJoin(leads, eq(leads.id, orders.leadId))
    .where(or(inArray(orders.paymentStatus, ['chargeback', 'refunded']), inArray(orders.status, ['chargeback', 'refunded'])))
  for (const p of problems) {
    const key = `payment:${p.id}`
    const what = p.ps === 'chargeback' || p.st === 'chargeback' ? 'Chargeback on this order' : 'This order was refunded'
    const existing = itemByKey.get(key)
    if (existing) {
      // Same order, new problem (a refund later turned into a chargeback): it comes back.
      if (!existing.summary) await save(key, { summary: what })
      else if (existing.summary !== what && existing.status === 'resolved') {
        summary.reopened++
        await save(key, { status: 'open', summary: what, since: now, baseline: false, resolvedAt: null, resolvedBy: null, resolution: null }, { action: 'reopened', detail: { reason: what } })
      }
      continue
    }
    summary.opened++
    await save(key, { kind: 'payment_problem', status: 'open', orderId: p.id, leadId: p.leadId, channelId: p.channelId, summary: what, since: p.updatedAt, baseline: p.updatedAt < baselineAt }, { action: 'opened' })
  }

  // Snoozes that ran out come back.
  for (const i of itemByKey.values()) {
    if (i.status === 'snoozed' && i.snoozedUntil && i.snoozedUntil <= now) {
      await save(i.key, { status: 'open', snoozedUntil: null }, { action: 'reopened', detail: { reason: 'snooze ended' } })
    }
  }

  if (!dryRun && events.length) {
    await db.insert(opsEvents).values(events)
    events.length = 0
  }

  if (dryRun) {
    const merged = new Map<string, Partial<Item>>([...itemByKey.entries()])
    for (const [k, v] of dry) merged.set(k, { ...(merged.get(k) ?? {}), ...v })
    summary.items = [...merged.values()]
      .filter((i) => i.status !== 'resolved')
      .map((i) => ({
        kind: i.kind!,
        key: i.key!,
        status: i.status!,
        since: new Date(i.since!).toISOString(),
        baseline: !!i.baseline,
        probablyDone: i.channelId ? scanOf.get(i.channelId)?.probablyDone : undefined,
        channel: i.channelName,
      }))
    return
  }

  // ------------------------------------------------------------ 3. alerts
  if (ops.alertsEnabled) {
    try {
      summary.alerted = await postOpsAlerts([...itemByKey.values()], scanOf, ops, now)
    } catch (err) {
      summary.errors.push(`alerts: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // ------------------------------------------------------------ 4. AI
  if (!opsAiSwitchedOn() || !(await aiConfigured())) return
  const waiting = [...itemByKey.values()]
    .filter((i) => i.kind === 'customer_waiting' && (i.status === 'open' || i.status === 'escalated') && i.channelId)
    .filter((i) => {
      const scan = scanOf.get(i.channelId!)
      const newest = (scan?.waitingIds as string[] | undefined)?.at(-1)
      return !!newest && !scan?.probablyDone && i.aiForMessageId !== newest
    })
    // New problems first, then the backlog, newest first.
    .sort((a, b) => Number(a.baseline) - Number(b.baseline) || b.since.getTime() - a.since.getTime())
  for (const item of waiting.slice(0, AI_PER_RUN)) {
    if (Date.now() - started > TIME_BUDGET_MS) break
    const res = await labelAndDraft(item, ops, fresh.get(item.channelId!))
    if (res === 'drafted') summary.drafted++
    else if (res === 'error') summary.aiErrors++
  }
}

/**
 * Label a waiting ticket and draft a reply. Saves only if nothing newer was
 * saved meanwhile (the ticket may have moved on while the AI was thinking).
 */
export async function labelAndDraft(
  item: Item,
  ops: OpsSettings,
  have?: { messages: ConvMessage[]; ctx: ConvContext },
  actor = 'ai',
): Promise<'drafted' | 'labelled' | 'skipped' | 'error'> {
  if (!item.channelId) return 'skipped'
  let messages = have?.messages
  let ctx = have?.ctx
  if (!messages || !ctx) {
    try {
      messages = await recentMessages(item.channelId, 40)
    } catch {
      return 'skipped' // ticket gone; the next run resolves the item
    }
    const scan = await db.query.opsTicketScans.findFirst({ where: eq(opsTicketScans.channelId, item.channelId) })
    const lead = item.leadId ? await db.query.leads.findFirst({ where: eq(leads.id, item.leadId) }) : null
    let channel: DiscordChannel | null = null
    try {
      channel = await dget<DiscordChannel>(`/channels/${item.channelId}`)
    } catch {
      return 'skipped'
    }
    ctx = contextFor(channel, lead?.discordUserId, ops, (scan?.sentIds as string[]) ?? [], messages).ctx
  }
  const st = conversationState(messages, ctx)
  const newest = st.waitingIds.at(-1)
  if (!newest) return 'skipped'
  const facts = item.leadId ? (await dealFacts(item.leadId))?.lines ?? [] : []
  const transcript = transcriptFor(messages.slice(-30), (m) => sideOf(m, ctx!))

  const triage = await triageTicket(facts, transcript)
  if (!triage.ok) {
    await recordAiError(item, triage.error)
    return 'error'
  }
  let draft: Awaited<ReturnType<typeof draftReply>> | null = null
  if (triage.data.needs_reply) {
    draft = await draftReply(ops.policies, facts, transcript, await approvedArticles())
    if (!draft.ok) {
      await recordAiError(item, draft.error, triage.data)
      return 'error'
    }
  }
  const values: Partial<NewItem> = {
    category: triage.data.category,
    urgency: triage.data.urgency,
    summary: triage.data.summary,
    needsReply: triage.data.needs_reply,
    aiForMessageId: newest,
    aiError: null,
    draftText: draft?.ok ? draft.data.reply : null,
    draftNextStep: draft?.ok ? draft.data.next_step || null : null,
    draftReason: draft?.ok ? draft.data.reason : null,
    draftEscalate: draft?.ok ? draft.data.needs_manager : null,
    draftSources: draft?.ok ? draft.data.sources : [],
    draftedAt: draft?.ok ? new Date() : null,
  }
  // Don't overwrite labels made for a newer message by an overlapping run.
  const saved = await db
    .update(opsItems)
    .set(values)
    .where(
      and(
        eq(opsItems.id, item.id),
        sql`(${opsItems.aiForMessageId} is null or ${opsItems.aiForMessageId}::numeric <= ${newest}::numeric)`,
      ),
    )
    .returning({ id: opsItems.id })
  if (!saved.length) return 'skipped'
  const usage = [triage.usage, ...(draft?.ok ? [draft.usage] : [])]
  await db.insert(opsEvents).values({
    itemId: item.id,
    action: draft?.ok ? 'drafted' : 'labelled',
    actor,
    detail: {
      category: triage.data.category,
      urgency: triage.data.urgency,
      needsReply: triage.data.needs_reply,
      needsManager: draft?.ok ? draft.data.needs_manager : null,
      forMessageId: newest,
      // Every recommendation is kept, even after a newer draft replaces it.
      draft: draft?.ok ? { reply: draft.data.reply, nextStep: draft.data.next_step || null, reason: draft.data.reason } : null,
      summary: triage.data.summary,
      usage,
    },
  })
  // When the policies don't cover it, the AI hands it to a manager instead of guessing.
  if (draft?.ok && draft.data.needs_manager) {
    const esc = await db
      .update(opsItems)
      .set({ status: 'escalated', escalatedAt: new Date(), escalatedBy: 'AI', escalationNote: draft.data.reason.slice(0, 500) })
      .where(and(eq(opsItems.id, item.id), eq(opsItems.status, 'open')))
      .returning({ id: opsItems.id })
    if (esc.length) await db.insert(opsEvents).values({ itemId: item.id, action: 'escalated', actor: 'ai', detail: { reason: draft.data.reason.slice(0, 500) } })
  }
  return draft?.ok ? 'drafted' : 'labelled'
}

async function recordAiError(item: Item, error: string, triage?: { category: string; urgency: string; summary: string; needs_reply: boolean }) {
  await db
    .update(opsItems)
    .set({
      aiError: error,
      ...(triage ? { category: triage.category, urgency: triage.urgency, summary: triage.summary, needsReply: triage.needs_reply } : {}),
    })
    .where(eq(opsItems.id, item.id))
  await db.insert(opsEvents).values({ itemId: item.id, action: 'ai_error', actor: 'ai', detail: { error } })
}

/** Items that are open right now (for the page and the daily report). */
export async function openItems(): Promise<Item[]> {
  return db.select().from(opsItems).where(inArray(opsItems.status, [...OPEN]))
}

