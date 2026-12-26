import { eq } from 'drizzle-orm'
import { db } from './db'
import { settings } from './db/schema'
import type { RoleOverrides } from './permissions'

/**
 * Configurable business rules (spec §17/§30/§40). Stored one row per key with a
 * JSON value; defaults below apply until an admin overrides them.
 */
export interface AppSettings {
  // Monthly leaderboard rewards, in cents, for ranks 1/2/3.
  leaderboardRewards: { first: number; second: number; third: number }
  // Repeat-customer commission: 'first_only' pays the coach on the customer's
  // first completed purchase only; 'every_purchase' pays on every one.
  repeatCommission: 'first_only' | 'every_purchase'
  // Per-role capability revokes (§40). Owner is never revoked.
  roleOverrides: RoleOverrides
  // Wallets the bot posts when a buyer picks "Crypto" in their ticket. With
  // none saved the buyer is told to wait for the owner's reply instead.
  cryptoAddresses: CryptoAddress[]
  // Card payment links (e.g. Square) the bot and the website hand to a buyer,
  // matched on the exact amount due (so a promo price can have its own link).
  // With no link for an amount, staff are pinged to send one by hand.
  cardPaymentLinks: CardPaymentLink[]
  // Blitz's fee per card sale, in basis points (290 = 2.90%). Blitz doesn't
  // report fees to other apps, so the CRM uses this to estimate the balance
  // between balance checks. 0 means "not set" (balance shown before fees).
  blitzFeeBps: number
  // Lava as card checkout (lib/lava-payments.ts). Off, or without an entry for a
  // product, nothing changes for it. promoCode is the Lava code worth the promo discount.
  lava: { on: boolean; promoCode: string | null; offers: LavaOffer[] }
  // Operations watcher (lib/ops/*): time limits, alerts and the AI's rules.
  ops: OpsSettings
  // The Claude API key for Operations, encrypted (lib/ops/secret.ts). Never
  // sent to the browser; ANTHROPIC_API_KEY in the environment wins over it.
  opsAnthropicKey: string | null
}

export interface OpsSettings {
  // Alerts go out only once switched on (the watcher runs silently before).
  alertsEnabled: boolean
  // A customer is "waiting" after this many hours without a staff reply.
  replyHours: number
  // A paid order not delivered after this many hours is "delayed".
  delayHours: number
  // An alert repeats this often while nobody deals with it, at most maxReminders times.
  remindHours: number
  maxReminders: number
  // Discord ids of staff. Empty: anyone in a ticket who isn't the buyer.
  staffDiscordIds: string[]
  // Lowest role allowed to send AI replies: 'owner' | 'admin' | 'manager' | 'worker'.
  approveRole: 'owner' | 'admin' | 'manager' | 'worker'
  // The written support rules the AI must follow.
  policies: string
  // Discord channel for alerts; empty uses the admin notify channel.
  alertChannelId: string
  // When the watcher first ran. Anything older is shown but never alerted.
  baselineAt: string | null
  // Away message (spec C1): posted once in a new ticket opened outside business
  // hours. Off until switched on in Settings.
  awayEnabled: boolean
  timezone: string // IANA, e.g. America/New_York
  openDays: number[] // 0 = Sunday ... 6 = Saturday
  openTime: string // HH:MM, local to timezone
  closeTime: string // HH:MM; earlier than openTime means the window runs past midnight
  holidays: string[] // YYYY-MM-DD, closed all day
  awayMessage: string
  // "Have a promo code?" button in new tickets (spec B1). Off until switched on.
  promoButton: boolean
}

/** The Lava product whose page describes exactly what this CRM product is. */
export interface LavaOffer {
  productId: string
  offerId: string
  title: string
}

export interface CardPaymentLink {
  amountCents: number
  url: string
  label: string // e.g. "US 100k" or "US 100k, promo price"
}

export interface CryptoAddress {
  coin: string // e.g. BTC, ETH, USDT
  network: string // e.g. Bitcoin, ERC-20, TRC-20 — optional
  address: string
}

export const DEFAULT_SETTINGS: AppSettings = {
  leaderboardRewards: { first: 0, second: 0, third: 0 },
  repeatCommission: 'first_only',
  roleOverrides: { admin: [], manager: [] },
  cryptoAddresses: [],
  cardPaymentLinks: [],
  blitzFeeBps: 0,
  lava: { on: false, promoCode: null, offers: [] },
  ops: {
    alertsEnabled: false,
    replyHours: 2,
    delayHours: 48,
    remindHours: 24,
    maxReminders: 5,
    staffDiscordIds: [],
    approveRole: 'manager',
    policies: '',
    alertChannelId: '',
    baselineAt: null,
    awayEnabled: false,
    timezone: 'America/New_York',
    openDays: [0, 1, 2, 3, 4, 5, 6],
    openTime: '10:00',
    closeTime: '22:00',
    holidays: [],
    awayMessage:
      "Hey! Thanks for contacting ShahAccs. Your ticket has been received. Our support team is currently offline and will respond as soon as we're available. Please keep all communication inside this official ticket. Thank you for your patience.",
    promoButton: false,
  },
  opsAnthropicKey: null,
}

export async function getSettings(): Promise<AppSettings> {
  const rows = await db.select().from(settings)
  const map = new Map(rows.map((r) => [r.key, r.value]))
  return {
    leaderboardRewards:
      (map.get('leaderboardRewards') as AppSettings['leaderboardRewards']) ??
      DEFAULT_SETTINGS.leaderboardRewards,
    repeatCommission:
      (map.get('repeatCommission') as AppSettings['repeatCommission']) ??
      DEFAULT_SETTINGS.repeatCommission,
    roleOverrides:
      (map.get('roleOverrides') as AppSettings['roleOverrides']) ?? DEFAULT_SETTINGS.roleOverrides,
    cryptoAddresses:
      (map.get('cryptoAddresses') as AppSettings['cryptoAddresses']) ?? DEFAULT_SETTINGS.cryptoAddresses,
    cardPaymentLinks:
      (map.get('cardPaymentLinks') as AppSettings['cardPaymentLinks']) ?? DEFAULT_SETTINGS.cardPaymentLinks,
    blitzFeeBps: (map.get('blitzFeeBps') as AppSettings['blitzFeeBps']) ?? DEFAULT_SETTINGS.blitzFeeBps,
    lava: (map.get('lava') as AppSettings['lava']) ?? DEFAULT_SETTINGS.lava,
    ops: { ...DEFAULT_SETTINGS.ops, ...((map.get('ops') as Partial<OpsSettings>) ?? {}) },
    // Never hand the stored key to callers that render settings.
    opsAnthropicKey: map.get('opsAnthropicKey') ? '(saved)' : null,
  }
}

/** Just the role overrides (used by the proxy + capability checks). */
export async function getRoleOverrides(): Promise<RoleOverrides> {
  const [row] = await db.select().from(settings).where(eq(settings.key, 'roleOverrides'))
  return (row?.value as RoleOverrides) ?? DEFAULT_SETTINGS.roleOverrides
}

export async function getSetting<K extends keyof AppSettings>(key: K): Promise<AppSettings[K]> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key))
  if (key === 'ops') {
    // Merge so a setting saved before a field existed still gets its default.
    return { ...DEFAULT_SETTINGS.ops, ...((row?.value as Partial<OpsSettings>) ?? {}) } as AppSettings[K]
  }
  return (row?.value as AppSettings[K]) ?? DEFAULT_SETTINGS[key]
}

export async function setSetting<K extends keyof AppSettings>(
  key: K,
  value: AppSettings[K]
): Promise<void> {
  await db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } })
}

/** The saved card payment link for exactly this amount, if there is one. */
export async function cardLinkFor(amountCents: number): Promise<CardPaymentLink | null> {
  const links = await getSetting('cardPaymentLinks')
  return links.find((l) => l.amountCents === amountCents) ?? null
}
