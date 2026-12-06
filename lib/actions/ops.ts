'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import Anthropic from '@anthropic-ai/sdk'
import { db } from '../db'
import { leads, opsEvents, opsItems, opsTicketScans } from '../db/schema'
import { getCurrentRep, getSession, requireCapability } from '../auth'
import { logAudit } from '../audit'
import { dget, postMessage, type DiscordChannel } from '../discord'
import { postAdminNotify } from '../discord-posts'
import { crmBaseUrl } from '../app-url'
import { getSetting, setSetting, type OpsSettings } from '../settings'
import { markOrderDelivered } from '../deal'
import { conversationState } from '../ops/conversation'
import { cleanReply, TRIAGE_MODEL } from '../ops/ai'
import { contextFor, labelAndDraft, recentMessages } from '../ops/watch'
import { saveAnthropicKey } from '../ops/secret'
import { askCrm, LOOKUP_LABELS } from '../ops/ask'
import { assistantAvailable, opsAiAvailable } from '../ops/assistant-access'
import { getLang, getT } from '../i18n/server'
import { effectiveCan, effectiveCaps, type Role } from '../permissions'
import { titleCase } from '../labels'

/**
 * Operations page actions. Every one checks permission on the server and
 * returns { ok, error } (thrown messages are hidden in production, so a person
 * would only see "something went wrong").
 */
export type ActionResult = { ok: true; message?: string } | { ok: false; error: string }

const RANK = { worker: 1, manager: 2, admin: 3, owner: 4 } as const

async function actor(): Promise<{ name: string; role: string }> {
  await requireCapability('deals')
  const [rep, session] = await Promise.all([getCurrentRep(), getSession()])
  const role = session?.role ?? 'worker'
  const name = role === 'owner' && (!rep || rep.id === 'local_admin') ? 'Owner' : rep?.displayName || rep?.id || role
  return { name, role }
}

function done(): void {
  revalidatePath('/operations')
}

async function event(itemId: string, action: string, who: string, detail?: Record<string, unknown>) {
  await db.insert(opsEvents).values({ itemId, action, actor: who, detail: detail ?? null })
}

async function getItem(id: string) {
  return db.query.opsItems.findFirst({ where: eq(opsItems.id, id) })
}

const OPEN = ['open', 'escalated', 'snoozed']

// ---------------------------------------------------------------- reply

/**
 * Send a reply into the customer's ticket. Re-reads the ticket first: if the
 * customer wrote again, or staff already answered in Discord, nothing is sent.
 * A claim on the item stops two people (or two clicks) sending twice.
 */
export async function approveAndSend(itemId: string, text: string, basedOnMessageId: string): Promise<ActionResult> {
  const t = await getT()
  let who: { name: string; role: string }
  try {
    who = await actor()
  } catch {
    return { ok: false, error: t('You need to be signed in as staff.') }
  }
  const ops = await getSetting('ops')
  if ((RANK[who.role as keyof typeof RANK] ?? 0) < RANK[ops.approveRole]) {
    return { ok: false, error: t('Only {role} and above can send replies.', { role: t(titleCase(ops.approveRole)) }) }
  }
  const body = cleanReply(text)
  if (!body) return { ok: false, error: t('The reply is empty.') }

  const [claimed] = await db
    .update(opsItems)
    .set({ sendingAt: new Date() })
    .where(
      and(
        eq(opsItems.id, itemId),
        inArray(opsItems.status, OPEN),
        or(isNull(opsItems.sendingAt), lt(opsItems.sendingAt, new Date(Date.now() - 120_000))),
      ),
    )
    .returning()
  if (!claimed) return { ok: false, error: t('This was just answered or closed by someone else. The page has been refreshed.') }
  const release = () => db.update(opsItems).set({ sendingAt: null }).where(eq(opsItems.id, itemId))
  if (claimed.draftEscalate && (RANK[who.role as keyof typeof RANK] ?? 0) < RANK.manager) {
    await release()
    return { ok: false, error: t('The AI flagged this one for a manager. Ask a manager to check and send it.') }
  }

  try {
    if (!claimed.channelId) {
      await release()
      return { ok: false, error: t('This item has no ticket to reply in.') }
    }
    let channel: DiscordChannel
    try {
      channel = await dget<DiscordChannel>(`/channels/${claimed.channelId}`)
    } catch {
      await release()
      return { ok: false, error: t('This ticket has been closed in Discord, so the reply was not sent.') }
    }
    const [scan, lead] = await Promise.all([
      db.query.opsTicketScans.findFirst({ where: eq(opsTicketScans.channelId, claimed.channelId) }),
      claimed.leadId ? db.query.leads.findFirst({ where: eq(leads.id, claimed.leadId) }) : null,
    ])
    const messages = await recentMessages(claimed.channelId, 50)
    const sentIds = (scan?.sentIds as string[]) ?? []
    const { ctx } = contextFor(channel, lead?.discordUserId, ops, sentIds, messages)
    const st = conversationState(messages, ctx)
    if (!st.waitingSince) {
      await release()
      done()
      return { ok: false, error: t('Someone already answered in the ticket, so this was not sent.') }
    }
    if (st.waitingIds.at(-1) !== basedOnMessageId) {
      await release()
      done()
      return { ok: false, error: t('The customer sent a new message. Read it first; the page has been refreshed.') }
    }

    const messageId = await postMessage(claimed.channelId, { content: body, allowed_mentions: { parse: [] } })
    if (!messageId) {
      await release()
      return { ok: false, error: t('Discord did not accept the message. Try again in a moment.') }
    }
    const now = new Date()
    await db
      .update(opsTicketScans)
      .set({ sentIds: [...sentIds, messageId].slice(-30), lastMessageId: messageId, lastSide: 'staff', waitingSince: null, waitingIds: [], probablyDone: false })
      .where(eq(opsTicketScans.channelId, claimed.channelId))
    await db
      .update(opsItems)
      .set({ status: 'resolved', resolvedAt: now, resolvedBy: who.name, resolution: 'Replied from the CRM', sendingAt: null })
      .where(eq(opsItems.id, itemId))
    if (lead && !lead.firstResponseAt) {
      await db.update(leads).set({ firstResponseAt: now, lastContactAt: now }).where(eq(leads.id, lead.id))
    } else if (lead) {
      await db.update(leads).set({ lastContactAt: now }).where(eq(leads.id, lead.id))
    }
    const edited = !!claimed.draftText && claimed.draftText.trim() !== body
    await event(itemId, 'sent', who.name, {
      messageId,
      fromDraft: !!claimed.draftText,
      edited,
      draft: claimed.draftText,
      sent: body,
      category: claimed.category,
    })
    await logAudit({
      action: 'ops.reply_sent',
      entity: 'deal',
      entityRef: lead ? `DEAL-${lead.dealNumber}` : claimed.channelName,
      summary: `${who.name} sent a reply in #${claimed.channelName}${claimed.draftText ? (edited ? ' (AI draft, edited)' : ' (AI draft)') : ''}`,
    })
    done()
    return { ok: true, message: t('Sent in the ticket.') }
  } catch (err) {
    await release()
    console.error('[ops] send failed', err)
    return { ok: false, error: t('Something went wrong while sending. Nothing was posted.') }
  }
}

// ---------------------------------------------------------------- AI draft

export async function regenerateDraft(itemId: string): Promise<ActionResult> {
  const t = await getT()
  let who: { name: string; role: string }
  try {
    who = await actor()
  } catch {
    return { ok: false, error: t('You need to be signed in as staff.') }
  }
  if (!(await opsAiAvailable())) return { ok: false, error: t('AI drafts are not switched on yet.') }
  const item = await getItem(itemId)
  if (!item || item.kind !== 'customer_waiting') return { ok: false, error: t('Nothing to draft for this item.') }
  if (item.draftedAt && Date.now() - item.draftedAt.getTime() < 15_000) {
    return { ok: false, error: t('A draft was just made. Give it a few seconds.') }
  }
  const ops = await getSetting('ops')
  const res = await labelAndDraft(item, ops, undefined, who.name)
  done()
  if (res === 'drafted') return { ok: true, message: t('New draft ready.') }
  if (res === 'labelled') return { ok: true, message: t('The AI thinks no reply is needed. You can still write one.') }
  if (res === 'skipped') return { ok: false, error: t('The customer is no longer waiting in this ticket.') }
  const fresh = await getItem(itemId)
  return { ok: false, error: fresh?.aiError || t('The AI could not draft a reply. Write one yourself.') }
}

// ---------------------------------------------------------------- triage actions

export async function escalateItem(itemId: string, note: string): Promise<ActionResult> {
  const t = await getT()
  let who: { name: string; role: string }
  try {
    who = await actor()
  } catch {
    return { ok: false, error: t('You need to be signed in as staff.') }
  }
  const item = await getItem(itemId)
  if (!item || !OPEN.includes(item.status)) return { ok: false, error: t('This item is already closed.') }
  const clean = note.trim().slice(0, 500)
  await db
    .update(opsItems)
    .set({ status: 'escalated', escalatedAt: new Date(), escalatedBy: who.name, escalationNote: clean || null })
    .where(eq(opsItems.id, itemId))
  await event(itemId, 'escalated', who.name, { note: clean || null })
  const lead = item.leadId ? await db.query.leads.findFirst({ where: eq(leads.id, item.leadId) }) : null
  const guildId = process.env.GUILD_ID
  await postAdminNotify(
    '🙋 Escalated to a manager',
    [
      lead ? `Deal: DEAL-${lead.dealNumber} (${lead.discordUsername})` : item.channelName ? `Ticket: ${item.channelName}` : '',
      item.summary ? `Issue: ${item.summary}` : '',
      clean ? `Note from ${who.name}: ${clean}` : `Escalated by ${who.name}`,
      [
        item.channelId && guildId ? `[Open ticket](https://discord.com/channels/${guildId}/${item.channelId})` : '',
        `[Open in CRM](${crmBaseUrl()}/operations?item=${item.id})`,
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    0x8b5cf6,
  ).catch(() => false)
  done()
  return { ok: true, message: t('Escalated. Managers have been told in Discord.') }
}

const RESOLUTIONS: Record<string, string> = {
  no_reply: 'No reply needed',
  handled: 'Handled in Discord',
  not_delivered: 'Not delivered yet',
  payment_handled: 'Payment problem dealt with',
  other: 'Closed',
}

export async function resolveItem(itemId: string, reason: keyof typeof RESOLUTIONS | string): Promise<ActionResult> {
  const t = await getT()
  let who: { name: string; role: string }
  try {
    who = await actor()
  } catch {
    return { ok: false, error: t('You need to be signed in as staff.') }
  }
  const resolution = RESOLUTIONS[reason] ?? RESOLUTIONS.other
  const [row] = await db
    .update(opsItems)
    .set({ status: 'resolved', resolvedAt: new Date(), resolvedBy: who.name, resolution, sendingAt: null })
    .where(and(eq(opsItems.id, itemId), inArray(opsItems.status, OPEN)))
    .returning({ id: opsItems.id })
  if (!row) return { ok: false, error: t('This item is already closed.') }
  await event(itemId, 'resolved', who.name, { resolution })
  done()
  return { ok: true, message: t(resolution) }
}

export async function snoozeItem(itemId: string, hours: number): Promise<ActionResult> {
  const t = await getT()
  let who: { name: string; role: string }
  try {
    who = await actor()
  } catch {
    return { ok: false, error: t('You need to be signed in as staff.') }
  }
  const h = Math.min(Math.max(Math.round(hours), 1), 24 * 7)
  const until = new Date(Date.now() + h * 3_600_000)
  const [row] = await db
    .update(opsItems)
    .set({ status: 'snoozed', snoozedUntil: until })
    .where(and(eq(opsItems.id, itemId), inArray(opsItems.status, OPEN)))
    .returning({ id: opsItems.id })
  if (!row) return { ok: false, error: t('This item is already closed.') }
  await event(itemId, 'snoozed', who.name, { hours: h })
  done()
  return { ok: true, message: h >= 24 ? t('Snoozed for {n} day(s).', { n: Math.round(h / 24) }) : t('Snoozed for {n} hours.', { n: h }) }
}

// ---------------------------------------------------------------- delivery

/**
 * Mark orders delivered from the Operations page. Uses the date the login
 * details were handed over in the ticket when known, otherwise the date given.
 * Old deals skip the proof/confirmation tasks (they would only be noise).
 */
export async function markDelivered(entries: { orderId: string; at: string | null }[]): Promise<ActionResult> {
  const t = await getT()
  let who: { name: string; role: string }
  try {
    who = await actor()
  } catch {
    return { ok: false, error: t('You need to be signed in as staff.') }
  }
  if (!entries.length) return { ok: false, error: t('Nothing selected.') }
  if (entries.length > 300) return { ok: false, error: t('Mark at most 300 at a time.') }
  let ok = 0
  const failed: string[] = []
  for (const e of entries) {
    const at = e.at ? new Date(e.at) : null
    if (!at || Number.isNaN(at.getTime())) {
      failed.push('a deal with no delivery date')
      continue
    }
    const res = await markOrderDelivered(e.orderId, { at, followups: false, actor: who.name })
    if (res.ok) ok++
    else failed.push(res.error)
  }
  done()
  revalidatePath('/')
  revalidatePath('/orders')
  if (!ok) return { ok: false, error: failed[0] ? t(failed[0]) : t('Nothing was marked.') }
  return {
    ok: true,
    message: failed.length
      ? t('Marked {ok} delivered, {skipped} skipped.', { ok, skipped: failed.length })
      : t('Marked {ok} delivered.', { ok }),
  }
}

// ---------------------------------------------------------------- settings

const validTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
function validTimezone(v: unknown): v is string {
  if (typeof v !== 'string' || !v) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v })
    return true
  } catch {
    return false
  }
}

export async function saveOpsSettings(input: Partial<OpsSettings>): Promise<ActionResult> {
  const t = await getT()
  try {
    await requireCapability('settings')
  } catch {
    return { ok: false, error: t('Only the owner can change Operations settings.') }
  }
  const cur = await getSetting('ops')
  const num = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback
  }
  const staff = (input.staffDiscordIds ?? cur.staffDiscordIds)
    .map((s) => String(s).replace(/[^0-9]/g, ''))
    .filter((s) => s.length >= 15 && s.length <= 21)
  const next: OpsSettings = {
    ...cur,
    alertsEnabled: input.alertsEnabled ?? cur.alertsEnabled,
    replyHours: num(input.replyHours, 0.5, 72, cur.replyHours),
    delayHours: num(input.delayHours, 1, 24 * 14, cur.delayHours),
    remindHours: num(input.remindHours, 1, 24 * 7, cur.remindHours),
    maxReminders: Math.round(num(input.maxReminders, 0, 20, cur.maxReminders)),
    staffDiscordIds: [...new Set(staff)],
    approveRole: input.approveRole && input.approveRole in RANK ? input.approveRole : cur.approveRole,
    policies: (input.policies ?? cur.policies).slice(0, 20_000),
    alertChannelId: (input.alertChannelId ?? cur.alertChannelId).replace(/[^0-9]/g, ''),
    awayEnabled: input.awayEnabled ?? cur.awayEnabled,
    timezone: validTimezone(input.timezone) ? input.timezone! : cur.timezone,
    openDays: Array.isArray(input.openDays) ? [...new Set(input.openDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : cur.openDays,
    openTime: validTime(input.openTime) ? input.openTime! : cur.openTime,
    closeTime: validTime(input.closeTime) ? input.closeTime! : cur.closeTime,
    holidays: Array.isArray(input.holidays) ? [...new Set(input.holidays.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort().slice(0, 100) : cur.holidays,
    awayMessage: cleanReply(input.awayMessage ?? cur.awayMessage).slice(0, 1500),
    promoButton: input.promoButton ?? cur.promoButton,
  }
  if (next.awayEnabled && !next.awayMessage) return { ok: false, error: t('Write the away message before switching it on.') }
  await setSetting('ops', next)
  await logAudit({ action: 'settings.ops', entity: 'settings', summary: 'Updated Operations settings' })
  done()
  revalidatePath('/settings')
  return { ok: true, message: t('Saved.') }
}

/** Check the Claude key works (a free model lookup) before storing it, encrypted. */
export async function saveClaudeKey(key: string | null): Promise<ActionResult> {
  const t = await getT()
  try {
    await requireCapability('settings')
  } catch {
    return { ok: false, error: t('Only the owner can change the Claude API key.') }
  }
  const k = key?.trim() || null
  if (k) {
    if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) return { ok: false, error: t('That does not look like a Claude API key (it starts with sk-ant-).') }
    try {
      await new Anthropic({ apiKey: k, maxRetries: 1, timeout: 15_000 }).models.retrieve(TRIAGE_MODEL)
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) return { ok: false, error: t('Claude rejected this key. Copy it again from console.anthropic.com.') }
      if (!(err instanceof Anthropic.APIError)) return { ok: false, error: t('Could not reach Claude to check the key. Try again.') }
    }
  }
  await saveAnthropicKey(k)
  await logAudit({ action: 'settings.ops_key', entity: 'settings', summary: k ? 'Saved the Claude API key' : 'Removed the Claude API key' })
  done()
  revalidatePath('/settings')
  return { ok: true, message: k ? t('Key saved. Drafts start on the next check (within 5 minutes).') : t('Key removed.') }
}

// ---------------------------------------------------------------- ask the CRM

/**
 * Links for every deal an answer mentions: the Operations reply box when the
 * customer is waiting on us, otherwise the deal page.
 */
async function answerLinks(answer: string): Promise<Record<string, { href: string; reply: boolean }>> {
  const nums = [...new Set([...answer.matchAll(/DEAL-(\d+)/g)].map((m) => Number(m[1])))].filter((n) => Number.isSafeInteger(n)).slice(0, 40)
  if (!nums.length) return {}
  const rows = await db.select({ id: leads.id, n: leads.dealNumber }).from(leads).where(inArray(leads.dealNumber, nums))
  if (!rows.length) return {}
  const items = await db
    .select({ id: opsItems.id, leadId: opsItems.leadId, kind: opsItems.kind })
    .from(opsItems)
    .where(and(inArray(opsItems.leadId, rows.map((r) => r.id)), inArray(opsItems.status, ['open', 'escalated', 'snoozed'])))
  const out: Record<string, { href: string; reply: boolean }> = {}
  for (const r of rows) {
    const mine = items.filter((i) => i.leadId === r.id)
    const item = mine.find((i) => i.kind === 'customer_waiting') ?? mine[0]
    out[`DEAL-${r.n}`] = item ? { href: `/operations?item=${item.id}`, reply: item.kind === 'customer_waiting' } : { href: `/tickets/${r.id}`, reply: false }
  }
  return out
}

export async function askTheCrm(question: string, history: { q: string; a: string }[] = []): Promise<{ ok: boolean; answer: string; lookups: string[]; links?: Record<string, { href: string; reply: boolean }> }> {
  const t = await getT()
  let who: { name: string; role: string }
  try {
    who = await actor()
  } catch {
    return { ok: false, answer: t('You need to be signed in as staff.'), lookups: [] }
  }
  if (!(await assistantAvailable())) return { ok: false, answer: t('The assistant is not switched on yet.'), lookups: [] }
  const q = question.trim()
  if (q.length < 3) return { ok: false, answer: t('Type a question first.'), lookups: [] }
  // Spending guard: at most ASSISTANT_DAILY_LIMIT questions a day across the shop (default 300, about $3 to $5).
  const cap = Number(process.env.ASSISTANT_DAILY_LIMIT) || 300
  const [asked] = await db.select({ n: sql<number>`count(*)::int` }).from(opsEvents).where(and(eq(opsEvents.action, 'asked'), gte(opsEvents.at, new Date(Date.now() - 86_400_000))))
  if ((asked?.n ?? 0) >= cap) return { ok: false, answer: t('The assistant has answered its daily limit of questions. It will be back within 24 hours.'), lookups: [] }
  const overrides = await getSetting('roleOverrides')
  const money = effectiveCan(who.role as Role, 'financials', overrides)
  const lang = await getLang()
  const res = await askCrm(q, money, Array.isArray(history) ? history.slice(-6).map((h) => ({ q: String(h.q ?? ''), a: String(h.a ?? '') })) : [], 'assistant', lang, { caps: effectiveCaps(who.role as Role, overrides), role: who.role })
  await db.insert(opsEvents).values({ itemId: null, action: 'asked', actor: who.name, detail: { question: q.slice(0, 500), answer: res.answer.slice(0, 2000), ok: res.ok, lookups: res.lookups, usage: res.usage ?? null } })
  const links = res.ok ? await answerLinks(res.answer).catch(() => ({})) : {}
  return { ok: res.ok, answer: res.answer, lookups: res.lookups.map((l) => t(LOOKUP_LABELS[l] ?? l)), links }
}
