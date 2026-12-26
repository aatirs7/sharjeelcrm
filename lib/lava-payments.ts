import { and, eq, gte, inArray, sql } from 'drizzle-orm'
import { crmBaseUrl } from './app-url'
import { db } from './db'
import { leads } from './db/schema'
import { createLavaInvoice, getLavaPayment, lavaConfigured, LavaError, paidCents } from './lava'
import { postAdminNotify } from './discord-posts'
import { formatCents } from './money'
import { getSetting, type LavaOffer } from './settings'
import { alreadyRecorded, recordForLead, type RecordResult } from './square-payments'
import type { SquarePayment } from './square'

/**
 * Lava checkouts for tickets, confirmed the same way as Blitz ones: only a
 * payment id we stored on the ticket, reported COMPLETED by Lava itself, in
 * dollars and for exactly the price we asked, counts as a sale.
 */
export type LavaCheckout = { id: string; url: string; amountCents: number; at: string; /** Staff were told that this one was paid at another amount. */ told?: true }
export type LavaConfirm = RecordResult | { kind: 'no_checkout' } | { kind: 'unpaid'; status: string } | { kind: 'amount_mismatch'; expected: number; got: number }

const OPEN_STATUSES = ['new_lead', 'contacted', 'product_selected', 'waiting_payment', 'cancelled'] as const
/** The same page is handed out again for this long, so a second tap makes no second payment. */
const REUSE_MS = 6 * 60 * 60_000

/** The Lava product for this CRM product, or null when it is not sold there. */
export async function lavaOfferFor(productId: string): Promise<LavaOffer | null> {
  if (!lavaConfigured()) return null
  const { on, offers } = await getSetting('lava')
  return on ? (offers.find((o) => o.productId === productId) ?? null) : null
}

export async function lavaCheckoutFor(input: { leadId: string; email: string; offer: LavaOffer; priceCents: number; discounted: boolean; returnUrl?: string }): Promise<string> {
  const { leadId, offer, priceCents, discounted } = input
  const lead = await db.query.leads.findFirst({ where: eq(leads.id, leadId), columns: { lavaCheckouts: true } })
  const last = lead?.lavaCheckouts.at(-1)
  if (last && last.amountCents === priceCents && Date.now() - Date.parse(last.at) < REUSE_MS) return last.url
  const { promoCode } = await getSetting('lava')
  if (discounted && !promoCode) throw new LavaError('This ticket has a discount, and no Lava promo code is saved', 0)
  const inv = await createLavaInvoice({ email: input.email, offerId: offer.offerId, promoCode: discounted ? promoCode : null, leadId, returnUrl: input.returnUrl ?? `${crmBaseUrl()}/api/lava/return/${leadId}` })
  // A page with another price is never sent. Nobody has paid it, so it just expires.
  if (inv.totalCents !== priceCents) throw new LavaError(`Lava asks ${inv.totalCents / 100} where the ticket says ${priceCents / 100}`, 0)
  const now: LavaCheckout = { id: inv.id, url: inv.url, amountCents: priceCents, at: new Date().toISOString() }
  // Appended in the database, so two taps at once keep both.
  await db.update(leads).set({ lavaCheckouts: sql`${leads.lavaCheckouts} || ${JSON.stringify([now])}::jsonb` }).where(eq(leads.id, leadId))
  return inv.url
}

/** Is this one paid, and at our price? */
export function judgeLava(p: Awaited<ReturnType<typeof getLavaPayment>>, amountCents: number): 'paid' | Extract<LavaConfirm, { kind: 'unpaid' | 'amount_mismatch' }> {
  if (p.status !== 'COMPLETED') return { kind: 'unpaid', status: p.status || 'unknown' }
  const got = paidCents(p)
  return p.amount.currency === 'USD' && got === amountCents ? 'paid' : { kind: 'amount_mismatch', expected: amountCents, got }
}

export async function confirmLavaForLead(leadId: string): Promise<LavaConfirm> {
  const lead = await db.query.leads.findFirst({ where: eq(leads.id, leadId), columns: { id: true, dealNumber: true, lavaCheckouts: true } })
  if (!lead?.lavaCheckouts.length) return { kind: 'no_checkout' }
  const answers: LavaConfirm[] = []
  // Newest first. An older page can still be the one that was paid.
  for (const c of [...lead.lavaCheckouts].reverse().slice(0, 6)) {
    if (await alreadyRecorded(c.id)) return { kind: 'already', paymentId: c.id }
    const said = judgeLava(await getLavaPayment(c.id), c.amountCents)
    if (said === 'paid') return recordForLead(lead.id, { id: c.id, status: 'COMPLETED', amount_money: { amount: c.amountCents, currency: 'USD' }, created_at: new Date().toISOString() } as SquarePayment)
    answers.push(said)
    // Money came in and the ticket does not move by itself, so a person has to know. Once for each payment.
    if (said.kind === 'amount_mismatch' && !c.told) {
      const list = lead.lavaCheckouts.map((x) => (x.id === c.id ? { ...x, told: true as const } : x))
      await db.update(leads).set({ lavaCheckouts: list }).where(eq(leads.id, lead.id))
      await postAdminNotify('⚠️ Lava payment with another amount', [`Deal: DEAL-${lead.dealNumber}`, `[Open in CRM](${crmBaseUrl()}/tickets/${lead.id})`, `Asked ${formatCents(said.expected)}, paid ${formatCents(said.got)}`, 'The ticket was not marked paid. Check the payment in Lava, then mark it by hand.'], 0xf59e0b)
    }
  }
  return answers.find((r) => r.kind === 'amount_mismatch') ?? answers[0]
}

export async function sweepLavaCheckouts(days = 14, cap = 60): Promise<{ checked: number; recorded: number; mismatched: number; errors: number }> {
  const out = { checked: 0, recorded: 0, mismatched: 0, errors: 0 }
  if (!lavaConfigured()) return out
  const rows = await db
    .select({ id: leads.id })
    .from(leads)
    .where(and(sql`jsonb_array_length(${leads.lavaCheckouts}) > 0`, inArray(leads.status, [...OPEN_STATUSES]), gte(leads.updatedAt, new Date(Date.now() - days * 86_400_000))))
    .limit(cap)
  for (const r of rows) {
    out.checked++
    try {
      const res = await confirmLavaForLead(r.id)
      if (res.kind === 'recorded') out.recorded++
      if (res.kind === 'amount_mismatch') out.mismatched++
    } catch (e) {
      out.errors++
      console.error('[lava sweep]', r.id, e)
    }
  }
  return out
}
