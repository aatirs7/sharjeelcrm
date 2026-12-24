'use server'

import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { revalidatePath } from 'next/cache'
import { requireAdmin } from '../auth'
import { setSetting, type CryptoAddress, type CardPaymentLink } from '../settings'
import { setBotAvatar } from '../discord'
import { logAudit } from '../audit'
import { titleCase } from '../labels'
import { getT } from '../i18n/server'
import { blitzEnabled, createBlitzCheckout } from '../blitz'
import { crmBaseUrl } from '../app-url'
import { formatCents } from '../money'

export async function saveLeaderboardRewards(input: {
  first: number | string
  second: number | string
  third: number | string
}): Promise<void> {
  await requireAdmin()
  const cents = (v: number | string) => Math.max(0, Math.round((Number(v) || 0) * 100))
  const rewards = { first: cents(input.first), second: cents(input.second), third: cents(input.third) }
  await setSetting('leaderboardRewards', rewards)
  await logAudit({ action: 'settings.rewards', entity: 'settings', summary: 'Updated leaderboard rewards', meta: rewards })
  revalidatePath('/settings')
  revalidatePath('/leaderboard')
}

export async function saveRepeatCommission(mode: 'first_only' | 'every_purchase'): Promise<void> {
  await requireAdmin()
  await setSetting('repeatCommission', mode)
  await logAudit({ action: 'settings.repeat', entity: 'settings', summary: `Repeat-customer commission → ${titleCase(mode)}` })
  revalidatePath('/settings')
}

/**
 * Wallet addresses the Discord bot hands to buyers who choose to pay in
 * crypto. Blank rows are dropped; coin symbols are upper-cased.
 */
export async function saveCryptoAddresses(input: CryptoAddress[]): Promise<void> {
  await requireAdmin()
  const t = await getT()
  const clean: CryptoAddress[] = []
  for (const row of input.slice(0, 20)) {
    const coin = String(row.coin ?? '').trim().toUpperCase().slice(0, 12)
    const network = String(row.network ?? '').trim().slice(0, 40)
    const address = String(row.address ?? '').trim().slice(0, 200)
    if (!address) continue
    if (!coin) throw new Error(t('Each wallet needs a coin (e.g. BTC)'))
    clean.push({ coin, network, address })
  }
  await setSetting('cryptoAddresses', clean)
  await logAudit({
    action: 'settings.crypto',
    entity: 'settings',
    summary: `Updated crypto wallets (${clean.length} saved)`,
    meta: { coins: clean.map((c) => c.coin) },
  })
  revalidatePath('/settings')
}

const AVATAR_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif'])
const AVATAR_MAX_BYTES = 10 * 1024 * 1024

/**
 * Set the Discord bot's profile picture. With no file it applies the shipped
 * brand logo (public/bot-avatar.png); with a file (png / jpg / gif) it uses that.
 */
export async function applyBotAvatar(formData?: FormData): Promise<{ avatarUrl: string | null }> {
  await requireAdmin()
  const t = await getT()
  const file = formData?.get('avatar')
  let bytes: Uint8Array
  let mime: string
  let source: string
  if (file instanceof File && file.size > 0) {
    if (!AVATAR_MIMES.has(file.type)) throw new Error(t('Use a PNG, JPG or GIF image'))
    if (file.size > AVATAR_MAX_BYTES) throw new Error(t('Image must be under 10 MB'))
    bytes = new Uint8Array(await file.arrayBuffer())
    mime = file.type
    source = file.name
  } else {
    bytes = await readFile(path.join(process.cwd(), 'public', 'bot-avatar.png'))
    mime = 'image/png'
    source = 'brand logo'
  }
  const profile = await setBotAvatar(bytes, mime)
  await logAudit({
    action: 'settings.bot_avatar',
    entity: 'settings',
    summary: `Changed the Discord bot profile picture (${source})`,
  })
  revalidatePath('/settings')
  return { avatarUrl: profile.avatarUrl }
}

const MAX_CARD_LINKS = 100

/** Dollars typed the way people write them: 1100, $1,100, 1.1k. NaN if unreadable. */
function parseDollars(raw: number | string): number {
  if (typeof raw === 'number') return raw
  const m = String(raw ?? '').trim().toLowerCase().replace(/[$,\s]/g, '').match(/^(\d*\.?\d+)(k?)$/)
  if (!m) return NaN
  return Number(m[1]) * (m[2] ? 1000 : 1)
}

/**
 * Card payment links (Square, or any hosted checkout) the bot and website hand
 * to buyers, one per exact amount. Amounts come in as dollars.
 */
export async function saveCardPaymentLinks(
  input: { amount: number | string; url: string; label?: string }[],
): Promise<void> {
  await requireAdmin()
  const t = await getT()
  const clean: CardPaymentLink[] = []
  const seen = new Set<number>()
  for (const row of input.slice(0, MAX_CARD_LINKS)) {
    const url = String(row.url ?? '').trim()
    if (!url) continue
    if (!/^https:\/\/\S+$/.test(url)) throw new Error(t('Not a valid https link: {url}', { url: url.slice(0, 60) }))
    const amountCents = Math.round(parseDollars(row.amount) * 100)
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      throw new Error(t('Each link needs the amount it charges, in dollars (e.g. 599)'))
    }
    if (seen.has(amountCents)) throw new Error(t('Two links for the same amount ({amount})', { amount: `$${(amountCents / 100).toFixed(2)}` }))
    seen.add(amountCents)
    clean.push({ amountCents, url: url.slice(0, 500), label: String(row.label ?? '').trim().slice(0, 60) })
  }
  clean.sort((a, b) => a.amountCents - b.amountCents)
  await setSetting('cardPaymentLinks', clean)
  await logAudit({
    action: 'settings.card_links',
    entity: 'settings',
    summary: `Updated card payment links (${clean.length} saved)`,
    meta: { amounts: clean.map((c) => c.amountCents) },
  })
  revalidatePath('/settings')
}

/**
 * Admin: a one-off Blitz card checkout for any amount (e.g. the rest a buyer
 * still owes). Each call makes a fresh order. It is not tied to a ticket, so a
 * payment through it is confirmed by staff, the same as a shared card link.
 */
export async function createBlitzPaymentLink(input: { amount: number | string; note?: string }): Promise<{ url: string; amountCents: number }> {
  await requireAdmin()
  const t = await getT()
  if (!blitzEnabled()) throw new Error(t('Blitz is not switched on'))
  const amountCents = Math.round(parseDollars(input.amount) * 100)
  if (!Number.isFinite(amountCents) || amountCents < 100) {
    throw new Error(t('Enter the amount in dollars, at least $1 (e.g. 1100 or 1.1k)'))
  }
  if (amountCents > 5_000_000) throw new Error(t('That amount is too large for one link'))
  const ref = randomUUID()
  const bz = await createBlitzCheckout({
    leadId: ref,
    amountCents,
    returnUrl: `${crmBaseUrl()}/api/blitz/return/${ref}`,
  })
  const note = String(input.note ?? '').trim().slice(0, 120)
  await logAudit({
    action: 'blitz.link',
    entity: 'blitz',
    summary: `Made a Blitz payment link for ${formatCents(amountCents)}${note ? ` (${note})` : ''}`,
    meta: { amountCents, orderId: bz.orderId, url: bz.url, note },
  })
  return { url: bz.url, amountCents }
}
