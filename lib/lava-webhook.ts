import { createHmac, timingSafeEqual } from 'node:crypto'
import { and, eq, notInArray, sql } from 'drizzle-orm'
import { crmBaseUrl } from './app-url'
import { recomputeOrderRollups } from './automations'
import { db } from './db'
import { leads, orders } from './db/schema'
import { postAdminNotify } from './discord-posts'
import { confirmLavaForLead } from './lava-payments'

/**
 * Lava webhooks, version 3. Set up in the shop's own Lava dashboard. Env:
 *   LAVA_WEBHOOK_SECRET   the whole whsec_... string (sensitive)
 *
 * Lava sends events for everything sold on the account, so an event about a
 * payment that is not stored on a ticket is somebody else's sale and is ignored.
 */
export type LavaEvent = { eventType?: string; data?: { object?: { id?: string; paymentIntentId?: string; type?: string; amount?: { currency?: string; total?: number } } } }
/** 'retry' makes Lava send the event again (first after one minute). */
export type HookResult = 'ignored' | 'done' | 'already' | 'retry'

export function verifyLavaSignature(raw: string, header: string | null, secret = process.env.LAVA_WEBHOOK_SECRET?.trim(), nowMs = Date.now()): { ok: true } | { ok: false; reason: string } {
  if (!secret) return { ok: false, reason: 'LAVA_WEBHOOK_SECRET is not set' }
  const parts = (header ?? '').split(',').map((p) => p.trim())
  const t = parts.find((p) => p.startsWith('t='))?.slice(2) ?? ''
  if (!/^\d+$/.test(t) || Math.abs(nowMs / 1000 - Number(t)) > 300) return { ok: false, reason: 'stale or missing time' }
  const want = Buffer.from(createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex'))
  // Several v1 values for a day after the secret is replaced. One match is enough.
  const match = parts.filter((p) => p.startsWith('v1=')).some((p) => {
    const got = Buffer.from(p.slice(3).toLowerCase())
    return got.length === want.length && timingSafeEqual(got, want)
  })
  return match ? { ok: true } : { ok: false, reason: 'signature mismatch' }
}

/** From this delivery on (about two and a half hours in) a person is told instead. */
const LAST_WAIT = 5

export async function handleLavaEvent(e: LavaEvent, attempt = 1): Promise<HookResult> {
  const o = e.data?.object
  if (e.eventType === 'payment.success') {
    const lead = await leadOf(o?.id)
    if (!lead) return 'ignored'
    // The event only says "look now". What Lava's own API answers is the proof,
    // and that can lag a little behind the event.
    const r = await confirmLavaForLead(lead.id)
    return r.kind === 'unpaid' ? 'retry' : r.kind === 'already' ? 'already' : 'done'
  }
  if (e.eventType !== 'refund.success' && e.eventType !== 'chargeback.initiated') return 'ignored'

  const paymentId = o?.paymentIntentId
  const lead = await leadOf(paymentId)
  if (!lead || !paymentId) return 'ignored'
  const order = await db.query.orders.findFirst({ where: eq(orders.transactionId, paymentId), columns: { id: true } })
  const asked = `${o?.amount?.total ?? '?'} ${o?.amount?.currency ?? ''}`.trim()
  const where = [`Deal: DEAL-${lead.dealNumber}`, `[Open in CRM](${crmBaseUrl()}/tickets/${lead.id})`]
  if (!order) {
    // The sale may not be in yet: events can arrive in any order. It can also be a
    // ticket marked paid by hand, or a second payment on it, so the ticket's own
    // order is never touched on a guess.
    if (attempt < LAST_WAIT) return 'retry'
    await postAdminNotify(e.eventType === 'refund.success' ? '↩️ Lava refund without a matching order' : '⚠️ Lava chargeback without a matching order', [...where, `Amount: ${asked}`, `Lava payment ${paymentId}`, 'No order holds this payment, so nothing was changed. Check the ticket and set the order by hand.'], 0xef4444)
    return 'done'
  }
  if (e.eventType === 'refund.success' && o?.type !== 'FULL') {
    await postAdminNotify('↩️ Partial Lava refund', [...where, `Refunded: ${asked}`, 'The sale is still counted. Adjust it in the CRM if needed.'], 0xf59e0b)
    return 'done'
  }
  // The daily sweep then stops or reverses the coach commission. A refund never
  // hides a chargeback, and the same event twice changes nothing.
  const next = e.eventType === 'refund.success' ? ('refunded' as const) : ('chargeback' as const)
  const keep = next === 'refunded' ? (['refunded', 'chargeback'] as const) : (['chargeback'] as const)
  const changed = await db.update(orders).set({ paymentStatus: next, status: next }).where(and(eq(orders.id, order.id), notInArray(orders.paymentStatus, [...keep]))).returning({ id: orders.id })
  if (!changed.length) return 'already'
  await recomputeOrderRollups(order.id)
  await postAdminNotify(next === 'refunded' ? '↩️ Lava refund' : '⚠️ Lava chargeback', [...where, `Amount: ${asked}`, next === 'refunded' ? 'The order is marked refunded.' : 'The buyer disputed the payment with their bank. The order is marked as a chargeback.'], next === 'refunded' ? 0xf59e0b : 0xef4444)
  return 'done'
}

async function leadOf(paymentId: string | undefined) {
  if (!paymentId) return null
  const [lead] = await db.select({ id: leads.id, dealNumber: leads.dealNumber }).from(leads).where(sql`${leads.lavaCheckouts} @> ${JSON.stringify([{ id: paymentId }])}::jsonb`).limit(1)
  return lead ?? null
}
