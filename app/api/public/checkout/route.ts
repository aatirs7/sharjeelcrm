import { rememberBlitzCheckout } from '@/lib/blitz-payments'
import { NextResponse } from 'next/server'
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { products, leads, coaches } from '@/lib/db/schema'
import { cardLinkFor, getSetting } from '@/lib/settings'
import { createSquarePaymentLink, squareConfigured } from '@/lib/square'
import { lavaCheckoutFor, lavaOfferFor } from '@/lib/lava-payments'
import { blitzEnabled, createBlitzCheckout } from '@/lib/blitz'
import { postAdminNotify } from '@/lib/discord-posts'
import { formatCents } from '@/lib/money'

export const dynamic = 'force-dynamic'

// Same $10 promo discount the Discord ticket flow gives, kept in sync here.
const PROMO_DISCOUNT_CENTS = 1000

/**
 * The storefront website starts a checkout here. It creates a real CRM deal
 * (a lead) so the whole existing pipeline applies. Card buyers are sent to a
 * Square checkout for this deal; the Square webhook records the sale when they
 * pay, and staff fulfil it like any other.
 *
 * Server-to-server only: the website's server calls this with the shared
 * STOREFRONT_SECRET as a bearer token, so no browser ever sees it.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const secret = process.env.STOREFRONT_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: {
    productId?: string
    email?: string
    name?: string
    method?: 'card' | 'crypto'
    promoCode?: string
    returnUrl?: string
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }

  const { productId, email, name, method, promoCode, returnUrl } = body
  if (!productId || !email || !method || !returnUrl) {
    return NextResponse.json({ error: 'Missing productId, email, method or returnUrl' }, { status: 400 })
  }
  if (method !== 'card' && method !== 'crypto') {
    return NextResponse.json({ error: 'method must be card or crypto' }, { status: 400 })
  }

  const product = await db.query.products.findFirst({
    where: and(eq(products.id, productId), eq(products.active, true)),
  })
  if (!product) return NextResponse.json({ error: 'Product not found' }, { status: 404 })

  // Resolve a cited promo code to a coach, exactly like the ticket flow, so the
  // buyer gets the $10 off and the coach gets the referral credit.
  const code = promoCode?.trim() || null
  let sourceCoachId: string | null = null
  let promoCodeUsed: string | null = null
  if (code) {
    const coach = await db
      .select({ id: coaches.id, promoCode: coaches.promoCode })
      .from(coaches)
      .where(and(sql`lower(${coaches.promoCode}) = lower(${code})`, isNotNull(coaches.promoCode)))
      .limit(1)
    if (coach[0]) {
      sourceCoachId = coach[0].id
      promoCodeUsed = coach[0].promoCode
    }
  }

  const price = promoCodeUsed
    ? Math.max(product.priceCents - PROMO_DISCOUNT_CENTS, 0)
    : product.priceCents

  const cleanEmail = email.trim().toLowerCase()
  const label = (name?.trim() || cleanEmail).slice(0, 80)

  // A website buyer has no Discord ticket, so discordChannelId stays null (the
  // webhook's Discord post safely no-ops on it). The lead still flows to staff.
  const [lead] = await db
    .insert(leads)
    .values({
      discordUsername: label,
      email: cleanEmail,
      productId: product.id,
      source: 'direct',
      ticketType: 'purchase',
      referralCode: code,
      sourceCoachId,
      promoCodeUsed,
      paymentMethod: method,
      status: 'waiting_payment',
    })
    .returning({ id: leads.id, dealNumber: leads.dealNumber })

  if (method === 'crypto') {
    const wallets = (await getSetting('cryptoAddresses')) ?? []
    return NextResponse.json({
      method: 'crypto',
      dealNumber: lead.dealNumber,
      amountCents: price,
      wallets,
    })
  }

  // card: a Square checkout of this deal's own (its order carries the lead id,
  // so the webhook records the sale automatically). A saved shared link for the
  // amount is the fallback if Square errors.
  let url: string | null = null
  let automatic = false
  const lavaOffer = await lavaOfferFor(product.id)
  const useBlitz = !lavaOffer && blitzEnabled()
  const processor = lavaOffer ? 'Lava' : useBlitz ? 'Blitz' : 'Square'
  if (lavaOffer) {
    try {
      url = await lavaCheckoutFor({ leadId: lead.id, email: cleanEmail, offer: lavaOffer, priceCents: price, discounted: !!promoCodeUsed, returnUrl })
      automatic = true
    } catch (e) {
      console.error('[public checkout] lava checkout failed:', e)
    }
  } else if (useBlitz && price >= 100) {
    // The buyer returns to the storefront; the CRM confirms the payment with
    // Blitz's status check (webhook + hourly sweep), never from the redirect.
    try {
      const bz = await createBlitzCheckout({ leadId: lead.id, amountCents: price, returnUrl })
      await rememberBlitzCheckout(lead.id, bz.orderId, price)
      url = bz.url
      automatic = true
    } catch (e) {
      console.error('[public checkout] blitz checkout failed:', e)
    }
  } else if (squareConfigured() && price >= 100) {
    try {
      const sq = await createSquarePaymentLink({
        leadId: lead.id,
        dealNumber: lead.dealNumber,
        productName: product.name,
        amountCents: price,
        redirectUrl: returnUrl,
        buyerEmail: cleanEmail,
      })
      url = sq.url
      automatic = true
    } catch (e) {
      console.error('[public checkout] square link failed:', e)
    }
  }
  if (!url && !useBlitz && !lavaOffer) url = (await cardLinkFor(price))?.url ?? null

  const who = [`Deal: DEAL-${lead.dealNumber}`, `Customer: ${label}`, `Email: ${cleanEmail}`, `Product: ${product.name} (${formatCents(price)})`]
  if (!url) {
    await postAdminNotify(
      '🌐 Website card checkout failed',
      [...who, `${processor} checkout is unavailable and no payment link is saved for ${formatCents(price)}. Email the buyer a link.`],
      0xf59e0b,
    )
    return NextResponse.json(
      { error: 'Card checkout is unavailable for this item right now. Please pay with crypto or contact us.' },
      { status: 503 },
    )
  }
  await db.update(leads).set({ paymentLink: url }).where(eq(leads.id, lead.id))
  await postAdminNotify(
    '🌐 Website card checkout',
    [
      ...who,
      automatic
        ? `Sent to a ${processor} checkout. The sale records itself in the CRM when they pay.`
        : 'Sent to a shared payment link (Square checkout was unavailable). Check Square for the payment.',
    ],
    0x3b82f6,
  )
  return NextResponse.json({ method: 'card', url, dealNumber: lead.dealNumber })
}
