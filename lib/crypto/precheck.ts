import { assetFor, type Asset } from './assets'
import { bitcoinRecent, bscRecent, ethereumRecent, solanaRecent } from './chains'

/**
 * Should the 5-minute crypto cron run the full scan (lib/crypto/scan.ts)?
 * Asked of the public chain services only, so a quiet run never wakes the
 * database (Neon bills while it is awake).
 *
 *  - Every run in the first 5 minutes of the hour is a full scan. The hourly
 *    Discord poll wakes the database then anyway, so it costs no extra
 *    wake-up. It is the backstop: it reads every chain from its stored cursor
 *    or start date, so a payment any check below missed (or a run that never
 *    happened) is still recorded within the hour. It also expires old quotes
 *    and raises the "wallet not checked" alert.
 *  - Otherwise the full scan runs only if a wallet received something in the
 *    last few minutes.
 *  - With no usable wallet mirror the full scan runs every time, as before.
 *
 * Payments are claimed once per (chain, transaction, coin) by a unique index,
 * so scanning the same payment on several runs never records it twice.
 */
export const LOOKBACK_MS = 20 * 60_000 // four cron periods
const BTC_BLOCKS = 6 // about an hour of Bitcoin blocks

export interface Wallets {
  btc: string | null
  evm: string | null
  sol: string | null
  usdt: boolean
  eth: boolean
}

/** Which wallet each chain is scanned on, from a Settings-style wallet list. */
export function walletsFrom(list: { coin: string; address?: string | null }[]): Wallets {
  const by = (a: Asset) => list.find((w) => assetFor(w.coin) === a)?.address?.trim() || null
  const evm = by('USDT') ?? by('ETH')
  return { btc: by('BTC'), evm, sol: by('SOL'), usdt: !!by('USDT'), eth: !!by('ETH') }
}

export function sameWallets(a: Wallets, b: Wallets): boolean {
  return a.btc === b.btc && a.evm === b.evm && a.sol === b.sol && a.usdt === b.usdt && a.eth === b.eth
}

/**
 * The wallets from CRYPTO_WALLETS_MIRROR: a copy of Settings → Payments →
 * crypto wallets, as JSON [{ "coin": "BTC", "address": "..." }, ...]. Null when
 * unset or unreadable, which makes every run a full scan. The full scan
 * reports whether it still matches Settings (summary.walletMirror).
 */
export function mirroredWallets(): Wallets | null {
  const raw = process.env.CRYPTO_WALLETS_MIRROR?.trim()
  if (!raw) return null
  try {
    const list = JSON.parse(raw) as unknown
    if (!Array.isArray(list) || !list.length) return null
    const ok = list.every(
      (w) => w && typeof w === 'object' && typeof w.coin === 'string' && typeof w.address === 'string' && w.address.trim() && !/\s/.test(w.address.trim())
    )
    return ok ? walletsFrom(list as { coin: string; address: string }[]) : null
  } catch {
    return null
  }
}

export function isHourlySlot(now: Date): boolean {
  return now.getUTCMinutes() < 5
}

export type CryptoGate =
  | { run: true; reason: 'hourly' | 'no-mirror' | 'activity'; chains?: Record<string, boolean | 'error'> }
  | { run: false; reason: 'quiet'; chains: Record<string, boolean | 'error'> }

export async function cryptoGate(now = new Date()): Promise<CryptoGate> {
  if (isHourlySlot(now)) return { run: true, reason: 'hourly' }
  const w = mirroredWallets()
  if (!w) return { run: true, reason: 'no-mirror' }

  const checks: [string, () => Promise<boolean>][] = []
  if (w.btc) checks.push(['btc', () => bitcoinRecent(w.btc!, BTC_BLOCKS)])
  if (w.evm && (w.eth || w.usdt)) checks.push(['eth', () => ethereumRecent(w.evm!, new Date(now.getTime() - LOOKBACK_MS))])
  if (w.evm && w.usdt) checks.push(['bsc', () => bscRecent(w.evm!, LOOKBACK_MS)])
  if (w.sol) checks.push(['sol', () => solanaRecent(w.sol!, LOOKBACK_MS)])

  const chains: Record<string, boolean | 'error'> = {}
  await Promise.all(
    checks.map(async ([name, check]) => {
      try {
        chains[name] = await check()
      } catch {
        // A service that is down is left to the hourly scan, which records the
        // error and alerts staff if it lasts. Waking the database on every
        // failed check would undo the saving whenever a free node rate-limits.
        chains[name] = 'error'
      }
    })
  )
  return Object.values(chains).some((v) => v === true)
    ? { run: true, reason: 'activity', chains }
    : { run: false, reason: 'quiet', chains }
}
