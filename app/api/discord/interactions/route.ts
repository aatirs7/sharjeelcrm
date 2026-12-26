import { rememberBlitzCheckout } from '@/lib/blitz-payments'
import { NextResponse, after } from 'next/server'
import crypto from 'node:crypto'
import { cryptoAutoEnabled } from '@/lib/crypto/assets'
import { cancelOpenQuotes, createQuotes, quoteMessage } from '@/lib/crypto/quotes'
import { applyTicketTag, type TicketTag } from '@/lib/ticket-tag'
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { leads, orders, products, reps, coaches } from '@/lib/db/schema'
import { createTicketChannel, postToChannel, dget, matchKnownPromo, detectReferralCode, assignMemberRole } from '@/lib/discord'
import { ingestTicketLead, nextDealNumber } from '@/lib/leads-ingest'
import { postAdminNotify } from '@/lib/discord-posts'
import { createOrderForLead, markOrderDelivered } from '@/lib/deal'
import { formatCents } from '@/lib/money'
import { cardLinkFor, getSetting } from '@/lib/settings'
import { effectivePrice, PROMO_DISCOUNT_CENTS } from '@/lib/pricing'
import { createSquarePaymentLink, squareConfigured } from '@/lib/square'
import { lavaCheckoutFor, lavaOfferFor } from '@/lib/lava-payments'
import { blitzEnabled, createBlitzCheckout } from '@/lib/blitz'
import { crmBaseUrl } from '@/lib/app-url'
import { postAwayIfClosed } from '@/lib/ops/away'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// Discord interaction + response type constants.
const PING = 1
const MESSAGE_COMPONENT = 3
const MODAL_SUBMIT = 5
const MODAL = 9
const PONG = 1
const UPDATE_MESSAGE = 7
const EPHEMERAL = 64
const MANAGE_CHANNELS = BigInt(16) // 1 << 4

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

/** Verify Discord's Ed25519 request signature (no external deps). */
function verify(publicKeyHex: string, signatureHex: string, timestamp: string, body: string): boolean {
  try {
    const key = crypto.createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(publicKeyHex, 'hex')]),
      format: 'der',
      type: 'spki',
    })
    return crypto.verify(
      null,
      Buffer.from(timestamp + body),
      key,
      Buffer.from(signatureHex, 'hex')
    )
  } catch {
    return false
  }
}

const TAG_LABEL: Record<TicketTag, string> = {
  purchase: '🛒 Purchase',
  support: '🛟 Support',
  question: '❓ Question',
}

// Sales-panel button config: label, welcome copy, CRM ticket type + route tag.
const PANEL = {
  buy: { label: 'purchase', welcome: 'thanks for your interest in a TikTok Shop account!', ticketType: 'purchase' as const, route: 'SHOP' },
  bulk: { label: 'bulk order', welcome: 'thanks for your interest in a bulk order!', ticketType: 'purchase' as const, route: 'BUNDLE' },
  support: { label: 'support', welcome: 'how can we help with your existing order?', ticketType: 'support' as const, route: 'SUPPORT' },
  partner: { label: 'partner', welcome: 'thanks for your interest in becoming a referral partner!', ticketType: 'question' as const, route: 'PARTNER' },
  other: { label: 'question', welcome: 'thanks for reaching out!', ticketType: 'question' as const, route: 'SHOP' },
}


/** "$589.00 (promo SAVE10, $10.00 off)" style price line, or just the price. */
function priceLine(baseCents: number, lead: { promoCodeUsed?: string | null } | null | undefined): string {
  const price = effectivePrice(baseCents, lead)
  if (price === baseCents) return formatCents(price)
  return `~~${formatCents(baseCents)}~~ ${formatCents(price)} (promo ${lead!.promoCodeUsed}, ${formatCents(baseCents - price)} off)`
}

/**
 * Catch a promo code the buyer typed anywhere in the ticket, right now, at pay
 * time. Attribution normally happens on the hourly poll reading the first
 * message, which is too slow for a live sale, so at checkout we scan the recent
 * ticket messages, match a known coach code, and set it on the lead so the
 * discount and referral credit apply immediately. Returns the lead, updated.
 */
async function resolvePromoFromTicket<
  T extends { id: string; promoCodeUsed?: string | null; discordUserId?: string | null },
>(lead: T, channelId: string): Promise<T> {
  if (lead.promoCodeUsed) return lead
  try {
    const msgs = await dget<{ content: string; author: { id: string } }[]>(
      `/channels/${channelId}/messages?limit=30`,
    )
    const text = msgs
      .filter((m) => !lead.discordUserId || m.author?.id === lead.discordUserId)
      .map((m) => m.content)
      .filter(Boolean)
      .join('\n')
    if (!text.trim()) return lead
    const promoRows = await db
      .select({ promoCode: coaches.promoCode })
      .from(coaches)
      .where(isNotNull(coaches.promoCode))
    const codes = promoRows.map((r) => r.promoCode!).filter(Boolean)
    const matched = matchKnownPromo(text, codes) ?? detectReferralCode(text)
    if (!matched) return lead
    const coach = await db.query.coaches.findFirst({
      where: sql`lower(${coaches.promoCode}) = lower(${matched})`,
    })
    if (!coach?.promoCode) return lead
    await db
      .update(leads)
      .set({ referralCode: matched, promoCodeUsed: coach.promoCode, sourceCoachId: coach.id, source: 'affiliate' })
      .where(eq(leads.id, lead.id))
    lead.promoCodeUsed = coach.promoCode
    return lead
  } catch {
    return lead
  }
}

/** Post the ticket controls: a product picker (buyer) + staff action buttons. */
async function postTicketControls(channelId: string): Promise<void> {
  const list = await db.select().from(products).where(eq(products.active, true)).limit(25)
  const rows: unknown[] = []
  if (list.length) {
    rows.push({
      type: 1,
      components: [
        {
          type: 3, // string select
          custom_id: `product:${channelId}`,
          placeholder: 'Select a product',
          options: list.map((p) => ({
            label: `${p.name}: ${formatCents(p.priceCents)}`.slice(0, 100),
            value: p.id,
          })),
        },
      ],
    })
  }
  rows.push({
    type: 1,
    components: [
      { type: 2, style: 1, label: 'Claim', emoji: { name: '🙋' }, custom_id: `deal:claim:${channelId}` },
      { type: 2, style: 2, label: 'Mark Paid', emoji: { name: '💳' }, custom_id: `deal:paid:${channelId}` },
      { type: 2, style: 3, label: 'Mark Completed', emoji: { name: '✅' }, custom_id: `deal:complete:${channelId}` },
    ],
  })
  if ((await getSetting('ops')).promoButton) {
    rows.push({
      type: 1,
      components: [{ type: 2, style: 2, label: 'Have a promo code?', emoji: { name: '🏷️' }, custom_id: `promo:open:${channelId}` }],
    })
  }
  await postToChannel(channelId, {
    embeds: [
      {
        title: 'Ticket controls',
        description: 'Buyer: pick your product above. Staff: claim and progress the deal below.',
        color: 0x2f66e6,
      },
    ],
    components: rows,
  })
}

/**
 * After the buyer picks a product, ask how they want to pay. Card posts the
 * saved payment link for that amount; crypto posts the saved wallets (or asks
 * them to wait for the owner when none are saved).
 */
async function postPaymentPicker(channelId: string, productName: string, priceText: string): Promise<void> {
  await postToChannel(channelId, {
    embeds: [
      {
        title: '💳 How would you like to pay?',
        description: `**${productName}**: ${priceText}\n\nPay online through our secure checkout (Apple Pay, Google Pay, PayPal or card), or send crypto to one of our wallets. Either way your payment is confirmed right here.`,
        color: 0x2f66e6,
      },
    ],
    components: [
      {
        type: 1,
        components: [
          { type: 2, style: 3, label: 'Apple Pay / PayPal / Card', emoji: { name: '💳' }, custom_id: `pay:card:${channelId}` },
          { type: 2, style: 1, label: 'Crypto', emoji: { name: '🪙' }, custom_id: `pay:crypto:${channelId}` },
        ],
      },
    ],
  })
}

const MANAGE = BigInt(16)
const isStaff = (interaction: { member?: { permissions?: string } }) =>
  (BigInt(interaction.member?.permissions ?? '0') & MANAGE) === MANAGE

export async function POST(req: Request): Promise<NextResponse> {
  const publicKey = process.env.DISCORD_PUBLIC_KEY
  const signature = req.headers.get('x-signature-ed25519')
  const timestamp = req.headers.get('x-signature-timestamp')
  const raw = await req.text()

  if (!publicKey || !signature || !timestamp || !verify(publicKey, signature, timestamp, raw)) {
    return new NextResponse('invalid request signature', { status: 401 })
  }

  const interaction = JSON.parse(raw)

  if (interaction.type === PING) {
    return NextResponse.json({ type: PONG })
  }

  // Discord gives up after 3 seconds. If the work isn't done by ~1.5s, tell
  // Discord we're on it (a deferred reply), finish in the background, then
  // fill in the real reply. Fast clicks behave exactly as before.
  const work = handleInteraction(interaction)
  const quick = await Promise.race([work, new Promise<null>((r) => setTimeout(() => r(null), 1500))])
  if (quick) return quick
  const editsMessage = String(interaction.data?.custom_id ?? '').startsWith('tag:')
  after(async () => {
    try {
      const body = (await (await work).json()) as { data?: Record<string, unknown> }
      const { flags: _flags, ...data } = body.data ?? {}
      void _flags
      const res = await fetch(`https://discord.com/api/v10/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!res.ok) console.error('[interactions] follow-up failed', res.status, await res.text())
    } catch (e) {
      console.error('[interactions] deferred handling failed', e)
    }
  })
  // 6: "updating the message" (tag panel); 5: a private "thinking..." reply.
  return NextResponse.json(editsMessage ? { type: 6 } : { type: 5, data: { flags: EPHEMERAL } })
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handleInteraction(interaction: any): Promise<NextResponse> {
  // Spec B1: buyer types a promo code in a pop-up instead of the chat.
  if (interaction.type === MODAL_SUBMIT && String(interaction.data?.custom_id ?? '').startsWith('promo:submit:')) {
    return applyPromoFromModal(interaction)
  }

  // Lava needs the buyer's email. It is kept on the ticket, then the card
  // button's own path runs as if it was tapped again.
  if (interaction.type === MODAL_SUBMIT && String(interaction.data?.custom_id ?? '').startsWith('lava:submit:')) {
    const channelId = String(interaction.data.custom_id).split(':')[2]
    const email = String(interaction.data?.components?.[0]?.components?.[0]?.value ?? '').trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return NextResponse.json({ type: 4, data: { content: 'That email does not look right. Tap the card button and try once more.', flags: EPHEMERAL } })
    }
    const buyer = (interaction.member?.user ?? interaction.user)?.id
    const lead = await db.query.leads.findFirst({ where: eq(leads.discordChannelId, channelId), columns: { id: true, discordUserId: true } })
    if (!lead || (lead.discordUserId && lead.discordUserId !== buyer && !isStaff(interaction))) {
      return NextResponse.json({ type: 4, data: { content: 'Only the ticket owner can do this.', flags: EPHEMERAL } })
    }
    await db.update(leads).set({ email }).where(eq(leads.id, lead.id))
    return handleInteraction({ ...interaction, type: MESSAGE_COMPONENT, data: { custom_id: `pay:card:${channelId}` } })
  }

  if (interaction.type === MESSAGE_COMPONENT) {
    const customId: string = interaction.data?.custom_id ?? ''

    // Answer instantly (no database work) so Discord shows the pop-up in time.
    if (customId.startsWith('promo:open:')) {
      return NextResponse.json({
        type: MODAL,
        data: {
          custom_id: `promo:submit:${customId.split(':')[2]}`,
          title: 'Promo code',
          components: [
            {
              type: 1,
              components: [
                { type: 4, custom_id: 'code', label: 'Your promo or referral code', style: 1, min_length: 2, max_length: 40, required: true, placeholder: 'e.g. ACCOUNT' },
              ],
            },
          ],
        },
      })
    }

    if (customId.startsWith('lava:email:')) {
      return NextResponse.json({
        type: MODAL,
        data: {
          custom_id: `lava:submit:${customId.split(':')[2]}`,
          title: 'Your email',
          components: [{ type: 1, components: [{ type: 4, custom_id: 'email', label: 'Email for your receipt', style: 1, min_length: 6, max_length: 120, required: true, placeholder: 'you@example.com' }] }],
        },
      })
    }

    // Sales panel (spec §3): a buyer clicks a panel button -> open a private
    // ticket channel + seed the deal card.
    if (customId.startsWith('panel:')) {
      const kind = customId.split(':')[1] as keyof typeof PANEL
      const cfg = PANEL[kind] ?? PANEL.other
      const guildId = interaction.guild_id
      const user = interaction.member?.user ?? interaction.user
      if (!guildId || !user?.id) {
        return NextResponse.json({ type: 4, data: { content: 'Could not open a ticket.', flags: EPHEMERAL } })
      }
      // Channels are numbered (ticket-10042), not named after the buyer, so the
      // owner can track them at a glance. The number is the CRM deal number, so
      // the Discord channel and the DEAL-#### row always match.
      let dealNumber: number
      try {
        dealNumber = await nextDealNumber()
      } catch {
        return NextResponse.json({ type: 4, data: { content: 'Could not create your ticket, please ping staff.', flags: EPHEMERAL } })
      }
      const channelId = await createTicketChannel(guildId, user.id, `ticket-${dealNumber}`)
      if (!channelId) {
        return NextResponse.json({ type: 4, data: { content: 'Could not create your ticket, please ping staff.', flags: EPHEMERAL } })
      }
      const link = `https://discord.com/channels/${guildId}/${channelId}`
      await postToChannel(channelId, {
        content: `<@${user.id}> ${cfg.welcome}\n\nIf you have a **referral or promo code**, drop it here and a team member will be with you shortly.`,
      })
      // Anti-impersonation notice on every ticket, so a buyer is warned before a
      // scammer copying our name can DM them (spec: server safety).
      await postToChannel(channelId, {
        embeds: [
          {
            title: '🛡️ Stay safe from scammers',
            description:
              'Please read before you pay:\n\n' +
              '- We will never DM you first. Every deal happens here inside your ticket, never in DMs.\n' +
              '- Only staff with the official role are real. Anyone copying our name in DMs is a scammer, block and report them.\n' +
              '- Payment and delivery only happen in this ticket. If someone asks you to pay anywhere else, it is a scam.',
            color: 0xf59e0b,
          },
        ],
      })
      const ingested = await ingestTicketLead({
        discordUsername: user.username ?? 'buyer',
        discordUserId: user.id,
        discordChannelId: channelId,
        ticketLink: link,
        source: 'discord',
        ticketType: cfg.ticketType,
        routeCategory: cfg.route,
        dealNumber,
      })
      await postAdminNotify(
        '🎫 New ticket',
        // The channel mention alone shows as "#unknown" for anyone who can't see
        // the private ticket (or once it is closed), so also spell out the
        // channel name and link straight to the deal in the CRM.
        [
          `Deal: DEAL-${dealNumber}`,
          `Type: ${cfg.label}`,
          `Customer: ${user.username ?? user.id}`,
          `Channel: <#${channelId}> (ticket-${dealNumber})`,
          `[Open in Discord](${link}) · [Open in CRM](${crmBaseUrl()}/tickets/${ingested.leadId})`,
        ],
        0x3b82f6
      )
      await postTicketControls(channelId)
      await postAwayIfClosed(ingested.leadId, channelId)
      return NextResponse.json({
        type: 4,
        data: { content: `Your ${cfg.label} ticket is ready: <#${channelId}>`, flags: EPHEMERAL },
      })
    }

    // Buyer picks a product from the ticket menu (spec §31).
    if (customId.startsWith('product:')) {
      const channelId = customId.split(':')[1]
      const productId = interaction.data?.values?.[0]
      const product = productId ? await db.query.products.findFirst({ where: eq(products.id, productId) }) : null
      if (product) {
        const lead = await db.query.leads.findFirst({ where: eq(leads.discordChannelId, channelId) })
        const patch: Partial<typeof leads.$inferInsert> = { productId: product.id }
        // Changing product invalidates any checkout link made for the old price.
        if (lead?.productId && lead.productId !== product.id) {
          patch.paymentLink = null
          patch.stripeSessionId = null
        }
        if (lead && (lead.status === 'new_lead' || lead.status === 'contacted')) patch.status = 'product_selected'
        await db.update(leads).set(patch).where(eq(leads.discordChannelId, channelId))
        // Catch a promo code the buyer already typed so the pay card shows the
        // discounted price now. It used to resolve only when they clicked pay,
        // so the card showed full price and looked like the discount was broken.
        const fresh = await db.query.leads.findFirst({ where: eq(leads.discordChannelId, channelId) })
        const selLead = fresh ? await resolvePromoFromTicket(fresh, channelId) : lead
        await postPaymentPicker(channelId, product.name, priceLine(product.priceCents, selLead))
        return NextResponse.json({
          type: 4,
          data: { content: `Selected **${product.name}** (${formatCents(effectivePrice(product.priceCents, selLead))}). Pick a payment method below.`, flags: EPHEMERAL },
        })
      }
      return NextResponse.json({
        type: 4,
        data: { content: 'Not found.', flags: EPHEMERAL },
      })
    }

    // Buyer picks how to pay: card (a saved payment link) or crypto (wallet transfer).
    if (customId.startsWith('pay:')) {
      const [, method, channelId] = customId.split(':')
      const lead = await db.query.leads.findFirst({ where: eq(leads.discordChannelId, channelId) })
      if (!lead) {
        return NextResponse.json({ type: 4, data: { content: 'No deal is linked to this ticket.', flags: EPHEMERAL } })
      }
      const clicker = interaction.member?.user ?? interaction.user
      if (lead.discordUserId && clicker?.id !== lead.discordUserId && !isStaff(interaction)) {
        return NextResponse.json({ type: 4, data: { content: 'Only the ticket owner can choose a payment method.', flags: EPHEMERAL } })
      }
      if (['payment_received', 'fulfillment', 'completed'].includes(lead.status)) {
        return NextResponse.json({ type: 4, data: { content: 'This ticket is already paid.', flags: EPHEMERAL } })
      }
      const product = lead.productId
        ? await db.query.products.findFirst({ where: eq(products.id, lead.productId) })
        : null
      if (!product) {
        return NextResponse.json({ type: 4, data: { content: 'Pick a product from the menu first.', flags: EPHEMERAL } })
      }
      // Catch a promo code the buyer typed in the ticket right now, so the $10
      // discount and referral credit land at pay time, not on the hourly poll.
      const paidLead = await resolvePromoFromTicket(lead, channelId)
      const price = effectivePrice(product.priceCents, paidLead)
      const priceText = priceLine(product.priceCents, paidLead)
      // Every payment alert links back to this ticket and its CRM deal page.
      const ticketHref =
        lead.ticketLink ?? (interaction.guild_id ? `https://discord.com/channels/${interaction.guild_id}/${channelId}` : null)
      const dealLine = [
        `Deal: DEAL-${lead.dealNumber}`,
        [ticketHref ? `[Open in Discord](${ticketHref})` : '', `[Open in CRM](${crmBaseUrl()}/tickets/${lead.id})`].filter(Boolean).join(' · '),
      ].join('\n')
      const customerLine = `Customer: ${lead.discordUsername}`
      const productLine = `Product: ${product.name} (${formatCents(price)}${price !== product.priceCents ? `, promo ${paidLead.promoCodeUsed}` : ''})`

      if (method === 'card') {
        // Card goes through Square. With the Square API connected, every ticket
        // gets its own checkout whose order carries this deal's id, so paying it
        // marks the ticket paid and records the sale automatically (webhook +
        // daily sync). A saved shared link for the amount is only a fallback if
        // Square errors; with neither, staff are pinged to send one.
        const guildId = interaction.guild_id
        const ticketUrl =
          lead.ticketLink ?? (guildId ? `https://discord.com/channels/${guildId}/${channelId}` : undefined)
        let url: string | null = null
        let automatic = false
        const lavaOffer = await lavaOfferFor(product.id)
        if (lavaOffer && !lead.email) {
          return NextResponse.json({
            type: 4,
            data: {
              content: 'One quick thing: which email should the receipt go to?',
              flags: EPHEMERAL,
              components: [{ type: 1, components: [{ type: 2, style: 1, label: 'Enter my email', emoji: { name: '✉️' }, custom_id: `lava:email:${channelId}` }] }],
            },
          })
        }
        const useBlitz = !lavaOffer && blitzEnabled()
        const processor = lavaOffer ? 'Lava' : useBlitz ? 'Blitz' : 'Square'
        if (lavaOffer) {
          try {
            url = await lavaCheckoutFor({ leadId: lead.id, email: lead.email!, offer: lavaOffer, priceCents: price, discounted: price !== product.priceCents })
            automatic = true
          } catch (e) {
            await postAdminNotify('⚠️ Lava checkout failed', [dealLine, customerLine, productLine, `Error: ${e instanceof Error ? e.message : 'unknown'}`], 0xf59e0b)
          }
        } else if (useBlitz && price >= 100) {
          // Blitz is the card processor: one checkout per ticket, stored on the
          // lead so only this order at this amount can mark the ticket paid.
          try {
            const bz = await createBlitzCheckout({
              leadId: lead.id,
              amountCents: price,
              returnUrl: `${crmBaseUrl()}/api/blitz/return/${lead.id}`,
            })
            await rememberBlitzCheckout(lead.id, bz.orderId, price)
            url = bz.url
            automatic = true
          } catch (e) {
            await postAdminNotify(
              '⚠️ Blitz checkout failed',
              [dealLine, customerLine, productLine, `Error: ${e instanceof Error ? e.message : 'unknown'}`],
              0xf59e0b
            )
          }
        } else if (squareConfigured() && price >= 100) {
          try {
            const sq = await createSquarePaymentLink({
              leadId: lead.id,
              dealNumber: lead.dealNumber,
              productName: product.name,
              amountCents: price,
              redirectUrl: ticketUrl,
              buyerEmail: lead.email,
            })
            url = sq.url
            automatic = true
          } catch (e) {
            await postAdminNotify(
              '⚠️ Square checkout failed',
              [dealLine, customerLine, productLine, `Error: ${e instanceof Error ? e.message : 'unknown'}`],
              0xf59e0b
            )
          }
        }
        // Saved links are Square links, so they are only a fallback while Square is the processor.
        if (!url && !useBlitz && !lavaOffer) {
          const saved = await cardLinkFor(price)
          if (saved) url = saved.url
        }
        if (url) {
          await db
            .update(leads)
            .set({ paymentMethod: 'card', paymentLink: url, stripeSessionId: null, status: 'waiting_payment' })
            .where(eq(leads.id, lead.id))
          await postToChannel(channelId, {
            embeds: [
              {
                title: '💳 Pay securely',
                description:
                  `**${product.name}**: ${priceText}\n\n` +
                  (lavaOffer
                    ? 'Tap the button below to pay securely. This ticket updates once your payment goes through.'
                    : automatic
                    ? 'Tap the button below to pay securely with Apple Pay, Google Pay, PayPal or card. This ticket updates automatically once your payment goes through.'
                    : 'Tap the button below to pay securely. Once you have paid, post a screenshot of your receipt here and a team member will confirm it.'),
                color: 0x22c55e,
              },
            ],
            components: [
              { type: 1, components: [{ type: 2, style: 5, label: 'Pay now', emoji: { name: '🔒' }, url }] },
            ],
          })
          await postAdminNotify(
            '💳 Card link sent',
            [
              dealLine,
              customerLine,
              productLine,
              automatic
                ? `${processor} checkout for ${formatCents(price)} posted. The ticket marks itself paid when the buyer pays.`
                : `Shared payment link for ${formatCents(price)} posted (Square checkout was unavailable). Check Square for the payment.`,
            ],
            0x3b82f6
          )
          return NextResponse.json({ type: 4, data: { content: 'Your secure payment link is posted above.', flags: EPHEMERAL } })
        }
        // No link at all for this amount: staff send one by hand.
        await db
          .update(leads)
          .set({ paymentMethod: 'card', status: 'waiting_payment' })
          .where(eq(leads.id, lead.id))
        await postToChannel(channelId, {
          embeds: [
            {
              title: '💳 Payment link',
              description: `**${product.name}**: ${priceText}\n\nA team member will send your secure payment link here shortly.`,
              color: 0x3b82f6,
            },
          ],
        })
        await postAdminNotify(
          '💳 Buyer chose card, send a link',
          [dealLine, customerLine, productLine, `${processor} checkout is unavailable and no payment link is saved for ${formatCents(price)}. Send the buyer a link by hand.`],
          0xf59e0b
        )
        return NextResponse.json({ type: 4, data: { content: 'Noted, a team member will send your payment link shortly.', flags: EPHEMERAL } })
      }

      if (method === 'crypto') {
        const wallets = await getSetting('cryptoAddresses')
        await db
          .update(leads)
          .set({ paymentMethod: 'crypto', paymentLink: null, stripeSessionId: null, status: 'waiting_payment' })
          .where(eq(leads.id, lead.id))
        // Exact per-order amounts, so the payment confirms itself (lib/crypto).
        // Falls back to the plain wallet list if quoting fails for any reason.
        if (wallets.length > 0 && cryptoAutoEnabled()) {
          try {
            const quoted = await createQuotes(lead.id, price, wallets)
            if (quoted.some((q) => q.amount)) {
              await postToChannel(channelId, {
                embeds: [
                  {
                    title: '🪙 Pay with crypto',
                    description: quoteMessage(`**${product.name}**: ${priceText}`, quoted, formatCents(price)).slice(0, 4000),
                    color: 0xf59e0b,
                  },
                ],
              })
              await postAdminNotify(
                '🪙 Crypto payment requested',
                [dealLine, customerLine, productLine, `Exact amounts sent for ${quoted.filter((q) => q.amount).map((q) => q.coin).join(', ')}. The payment will be confirmed automatically.`],
                0xf59e0b
              )
              return NextResponse.json({ type: 4, data: { content: 'Your exact amounts are posted above. Your payment is confirmed automatically once it arrives.', flags: EPHEMERAL } })
            }
          } catch (err) {
            console.error('[crypto] quoting failed, falling back to plain wallets', err)
          }
        }
        if (wallets.length > 0) {
          const list = wallets
            .map((w) => `**${w.coin}**${w.network ? ` · ${w.network}` : ''}\n\`${w.address}\``)
            .join('\n\n')
          await postToChannel(channelId, {
            embeds: [
              {
                title: '🪙 Pay with crypto',
                description:
                  `**${product.name}**: ${priceText}\n\n` +
                  `Send the equivalent of **${formatCents(price)}** to one of these wallets:\n\n${list}\n\n` +
                  'Double-check the network before sending. Then reply here with the transaction hash (or a screenshot) and a team member will confirm your payment.',
                color: 0xf59e0b,
              },
            ],
          })
          await postAdminNotify('🪙 Crypto payment requested', [dealLine, customerLine, productLine, `Wallets posted: ${wallets.map((w) => w.coin).join(', ')}. Confirm the transfer, then press Mark Paid.`], 0xf59e0b)
          return NextResponse.json({ type: 4, data: { content: 'Wallet addresses are posted above. Reply with your transaction hash once sent.', flags: EPHEMERAL } })
        }
        await postToChannel(channelId, {
          embeds: [
            {
              title: '🪙 Pay with crypto',
              description: `**${product.name}**: ${priceText}\n\nPlease hold on, a team member will reply here with a wallet address shortly.`,
              color: 0xf59e0b,
            },
          ],
        })
        await postAdminNotify(
          '🪙 Crypto payment requested, reply needed',
          [dealLine, customerLine, productLine, `The buyer is waiting for a wallet address in <#${channelId}>.`, 'Tip: save wallets under Settings → Payments and the bot will post them automatically next time.'],
          0xf59e0b
        )
        return NextResponse.json({ type: 4, data: { content: 'Noted, a team member will reply with a wallet address shortly.', flags: EPHEMERAL } })
      }
      return NextResponse.json({ type: PONG })
    }

    // Staff deal actions from inside the ticket (spec §41/§49).
    if (customId.startsWith('deal:')) {
      const [, action, channelId] = customId.split(':')
      if (!isStaff(interaction)) {
        return NextResponse.json({ type: 4, data: { content: 'Staff only.', flags: EPHEMERAL } })
      }
      const lead = await db.query.leads.findFirst({ where: eq(leads.discordChannelId, channelId) })
      if (!lead) {
        return NextResponse.json({ type: 4, data: { content: 'No deal is linked to this ticket.', flags: EPHEMERAL } })
      }
      const clicker = interaction.member?.user ?? interaction.user
      const firstResp = lead.firstResponseAt ? {} : { firstResponseAt: new Date() }

      if (action === 'claim') {
        const rep = clicker?.id
          ? await db.query.reps.findFirst({ where: and(eq(reps.discordUserId, clicker.id), eq(reps.active, true)) })
          : null
        const repId = rep?.id ?? 'local_admin'
        await db.update(leads).set({ assignedRepId: repId, ...firstResp }).where(eq(leads.id, lead.id))
        return NextResponse.json({ type: 4, data: { content: `Claimed by ${rep?.displayName ?? clicker?.username ?? 'staff'}.`, flags: EPHEMERAL } })
      }
      if (action === 'paid') {
        // Never move a finished deal backwards or tell the buyer twice.
        const already = await db.query.orders.findFirst({ where: eq(orders.leadId, lead.id), columns: { id: true } })
        if (already || ['payment_received', 'fulfillment', 'completed', 'refunded', 'disputed'].includes(lead.status)) {
          return NextResponse.json({ type: 4, data: { content: `DEAL-${lead.dealNumber} is already ${lead.status.replace(/_/g, ' ')}${already ? ' and the sale is recorded' : ''}. Nothing changed.`, flags: EPHEMERAL } })
        }
        await db.update(leads).set({ status: 'payment_received', ...firstResp }).where(eq(leads.id, lead.id))
        await cancelOpenQuotes(lead.id).catch(() => {})
        // Tell the buyer in their ticket too, with the same delivery promise the
        // card flow gives, so crypto/manual payments are not left silent.
        await postToChannel(channelId, {
          embeds: [
            {
              title: '✅ Payment received',
              description: 'Thanks, your payment is confirmed! We will send your login details within 24-48 hours.',
              color: 0x22c55e,
            },
          ],
        })
        // Card and crypto are both confirmed by hand now (no Stripe sync), so
        // Mark Paid is what records the sale: revenue, the coach commission and
        // the post-sale vouch prompt all hang off the order. Idempotent, and the
        // deal stays open for delivery (Mark Completed closes it).
        const product = lead.productId
          ? await db.query.products.findFirst({ where: eq(products.id, lead.productId) })
          : null
        if (product) {
          const paidCents = effectivePrice(product.priceCents, lead)
          await createOrderForLead(
            lead.id,
            { packageName: product.name, priceCents: paidCents, paymentMethod: lead.paymentMethod ?? null },
            { markCompleted: false },
          )
          return NextResponse.json({ type: 4, data: { content: `Marked paid and recorded the sale (${product.name}, ${formatCents(paidCents)}). The buyer has been told login details come within 24-48 hours.`, flags: EPHEMERAL } })
        }
        await postAdminNotify(
          '💳 Payment received, sale not recorded',
          [`Deal: DEAL-${lead.dealNumber}`, `Customer: ${lead.discordUsername}`, 'No product was picked on this ticket, so no sale was recorded. Pick the product, then press Mark Paid again.'],
          0xf59e0b
        )
        return NextResponse.json({ type: 4, data: { content: 'Marked paid, but no product is picked on this ticket so the sale was not recorded. Pick the product and press Mark Paid again.', flags: EPHEMERAL } })
      }
      if (action === 'complete') {
        // A sale already recorded (card, crypto, Square) only needs delivering,
        // even when no product was picked from the menu.
        const recorded = await db.query.orders.findFirst({ where: eq(orders.leadId, lead.id), columns: { id: true } })
        if (recorded) {
          const done = await markOrderDelivered(recorded.id, { followups: true, actor: 'Discord' })
          return NextResponse.json({ type: 4, data: { content: done.ok ? `Deal DEAL-${lead.dealNumber} completed. Warranty starts ${done.already ? 'from the earlier delivery date' : 'today'}.` : `Deal DEAL-${lead.dealNumber} completed, but: ${done.error}`, flags: EPHEMERAL } })
        }
        if (!lead.productId) {
          return NextResponse.json({ type: 4, data: { content: 'Pick a product from the menu first.', flags: EPHEMERAL } })
        }
        const product = await db.query.products.findFirst({ where: eq(products.id, lead.productId) })
        if (!product) {
          return NextResponse.json({ type: 4, data: { content: 'Selected product not found.', flags: EPHEMERAL } })
        }
        const paidCents = effectivePrice(product.priceCents, lead)
        const orderId = await createOrderForLead(lead.id, { packageName: product.name, priceCents: paidCents, paymentMethod: lead.paymentMethod ?? null })
        // Completed means the account was handed over: record the delivery so
        // the warranty starts today and the order stops showing as owed.
        const delivered = await markOrderDelivered(orderId, { followups: true, actor: 'Discord' })
        const note = delivered.ok ? ' Warranty starts today.' : ` (${delivered.error})`
        return NextResponse.json({ type: 4, data: { content: `Deal DEAL-${lead.dealNumber} completed: ${product.name} (${formatCents(paidCents)}).${note}`, flags: EPHEMERAL } })
      }
      return NextResponse.json({ type: PONG })
    }

    if (!customId.startsWith('tag:')) {
      return NextResponse.json({ type: PONG })
    }
    // custom_id is "tag:<tag>:<ticketChannelId>" (panel lives in a staff channel,
    // so the ticket id is carried explicitly rather than inferred).
    const [, tagPart, ticketId] = customId.split(':')
    const tag = tagPart as TicketTag

    // Staff only — needs Manage Channels.
    const perms = BigInt(interaction.member?.permissions ?? '0')
    if ((perms & MANAGE_CHANNELS) !== MANAGE_CHANNELS) {
      return NextResponse.json({
        type: 4,
        data: { content: 'Staff only.', flags: EPHEMERAL },
      })
    }

    const channelId: string = ticketId || interaction.channel_id || interaction.channel?.id
    const who = interaction.member?.user?.username ?? 'staff'
    const result = await applyTicketTag(channelId, tag)

    return NextResponse.json({
      type: UPDATE_MESSAGE,
      data: {
        embeds: [
          {
            title: 'ShahACCS CRM: classify this ticket',
            description: `Tagged **${TAG_LABEL[tag]}** by ${who}${result.ok ? '' : ', no lead found for this ticket'}`,
            color: tag === 'purchase' ? 0x22c55e : 0xf59e0b,
          },
        ],
        components: [], // remove buttons once tagged
      },
    })
  }

  return NextResponse.json({ type: PONG })
}

const PROMO_LOCKED = new Set(['payment_received', 'fulfillment', 'completed', 'cancelled', 'refunded', 'disputed'])

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function applyPromoFromModal(interaction: any): Promise<NextResponse> {
  const reply = (content: string) => NextResponse.json({ type: 4, data: { content, flags: EPHEMERAL } })
  const channelId = String(interaction.data.custom_id).split(':')[2]
  const user = interaction.member?.user ?? interaction.user
  const typed = String(interaction.data?.components?.[0]?.components?.[0]?.value ?? '').trim()
  if (!typed) return reply('Type your code and try again.')
  const lead = await db.query.leads.findFirst({ where: eq(leads.discordChannelId, channelId) })
  if (!lead) return reply('This ticket is not set up yet. Please type your code in the chat and staff will apply it.')
  if (lead.discordUserId && user?.id !== lead.discordUserId) return reply('Only the buyer who opened this ticket can add a code.')
  if (lead.promoCodeUsed) return reply(`Code ${lead.promoCodeUsed} is already applied to this ticket.`)
  if (PROMO_LOCKED.has(lead.status)) return reply('This order is already paid or closed, so a code can no longer be added.')
  const coach = await db.query.coaches.findFirst({ where: sql`lower(${coaches.promoCode}) = lower(${typed})` })
  if (!coach?.promoCode) return reply(`"${typed.slice(0, 40)}" is not a valid code. Check the spelling, or type it in the chat and staff will check it.`)
  if (coach.discordUserId && coach.discordUserId === lead.discordUserId) return reply('You cannot use your own referral code.')

  // Only the first code wins, even if two submissions race.
  const [applied] = await db
    .update(leads)
    .set({ referralCode: coach.promoCode, promoCodeUsed: coach.promoCode, sourceCoachId: coach.id, source: 'affiliate' })
    .where(and(eq(leads.id, lead.id), sql`${leads.promoCodeUsed} is null`))
    .returning()
  if (!applied) return reply('A code is already applied to this ticket.')

  // Links and quotes made at the old price are no longer right.
  const hadLink = !!lead.paymentLink
  if (hadLink) await db.update(leads).set({ paymentLink: null, stripeSessionId: null }).where(eq(leads.id, lead.id))
  if (lead.paymentMethod === 'crypto') await cancelOpenQuotes(lead.id, 'replaced')
  if (coach.leadRole && interaction.guild_id) await assignMemberRole(interaction.guild_id, lead.discordUserId, coach.leadRole).catch(() => false)

  const product = lead.productId ? await db.query.products.findFirst({ where: eq(products.id, lead.productId) }) : null
  await postToChannel(channelId, {
    content:
      `🏷️ Promo code **${coach.promoCode}** applied: ${formatCents(PROMO_DISCOUNT_CENTS)} off.` +
      (hadLink || lead.paymentMethod === 'crypto' ? ' Pick your payment method again below to get the updated price.' : ''),
    allowed_mentions: { parse: [] },
  })
  if (product) await postPaymentPicker(channelId, product.name, priceLine(product.priceCents, applied))
  await postAdminNotify('🏷️ Promo code added', [`Deal: DEAL-${lead.dealNumber}`, `Customer: ${lead.discordUsername}`, `Code: ${coach.promoCode}`], 0x22c55e)
  return reply(`Done. ${coach.promoCode} is applied to your order.`)
}
