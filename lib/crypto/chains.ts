import type { Asset } from './assets'

/**
 * Readers for payments into the shop's wallets, one per chain, using free
 * public services (no keys): mempool.space for Bitcoin, Routescan and a
 * public RPC for Ethereum, a public RPC for BSC, and Solana's public RPC.
 * Each returns only confirmed, successful, incoming payments at or after
 * `since`. Anything still unconfirmed is left for a later scan.
 */
export type Chain = 'btc' | 'eth' | 'bsc' | 'sol'

export interface Incoming {
  chain: Chain
  asset: Asset
  txHash: string // unique per payment; EVM token transfers append ":logIndex"
  units: bigint // base units; USDT always 6 decimals
  at: Date
}

export interface ScanResult {
  incoming: Incoming[]
  cursor: string | null
}

const USDT_ETH = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const USDT_BSC = '0x55d398326f99059ff775485246999027b3197955'
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const ETH_CONFIRMATIONS = 6
const BSC_CONFIRMATIONS = 15
const SOL_PER_RUN = 15

const ETH_RPC = () => process.env.ETH_RPC_URL || 'https://ethereum-rpc.publicnode.com'
const BSC_RPC = () => process.env.BSC_RPC_URL || 'https://bsc-rpc.publicnode.com'
const SOL_RPC = () => process.env.SOL_RPC_URL || 'https://api.mainnet-beta.solana.com'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000), cache: 'no-store' })
  if (!res.ok) throw new Error(`GET ${new URL(url).host} -> ${res.status}`)
  return res.json() as Promise<T>
}

async function rpc<T>(url: string, method: string, params: unknown[]): Promise<T> {
  let res: Response | null = null
  // Free public nodes rate-limit (429): back off and retry a couple of times.
  for (let attempt = 0; attempt < 4; attempt++) {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    })
    if (res.status !== 429) break
    const wait = Number(res.headers.get('retry-after')) * 1000 || 1500 * (attempt + 1)
    await sleep(Math.min(wait, 6000))
  }
  if (!res || !res.ok) throw new Error(`RPC ${new URL(url).host} ${method} -> ${res?.status}`)
  const j = (await res.json()) as { result?: T; error?: { message?: string } }
  if (j.error) throw new Error(`RPC ${method}: ${j.error.message ?? 'error'}`)
  return j.result as T
}

const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

// ---------------------------------------------------------------- Bitcoin

interface MempoolTx {
  txid: string
  status: { confirmed: boolean; block_time?: number }
  vin: { prevout?: { scriptpubkey_address?: string } | null }[]
  vout: { scriptpubkey_address?: string; value: number }[]
}

export async function scanBitcoin(address: string, since: Date): Promise<ScanResult> {
  const txs = await getJson<MempoolTx[]>(`https://mempool.space/api/address/${address}/txs`)
  const incoming: Incoming[] = []
  for (const t of txs) {
    if (!t.status.confirmed || !t.status.block_time) continue
    const at = new Date(t.status.block_time * 1000)
    if (at < since) continue
    // Spending from this wallet sends change back to it; that is not a payment.
    if (t.vin.some((v) => v.prevout?.scriptpubkey_address === address)) continue
    const sats = t.vout.filter((o) => o.scriptpubkey_address === address).reduce((s, o) => s + o.value, 0)
    if (sats > 0) incoming.push({ chain: 'btc', asset: 'BTC', txHash: t.txid, units: BigInt(sats), at })
  }
  return { incoming, cursor: null }
}

// ---------------------------------------------------------------- Ethereum

// Routescan's free Etherscan-compatible API (no key). Blockscout was used
// until 2026-12: its address endpoints started answering 500 for this wallet.
const ETH_EXPLORER = () => process.env.ETH_EXPLORER_API || 'https://api.routescan.io/v2/network/mainnet/evm/1/etherscan/api'

interface EsTx {
  hash: string
  to: string
  value: string
  timeStamp: string
  blockNumber: string
  isError?: string
  txreceipt_status?: string
}
interface EsInternal extends EsTx {
  traceId?: string
}
interface EsTokenTx extends EsTx {
  contractAddress: string
  tokenDecimal: string
}
interface RpcReceipt {
  status: string
  logs: { address: string; topics: string[]; data: string; logIndex: string }[]
}

/** One Etherscan-style account list. "No transactions found" is an empty list, not an error. */
async function esList<T>(action: string, address: string, extra = ''): Promise<T[]> {
  const j = await getJson<{ status: string; message: string; result: unknown }>(
    `${ETH_EXPLORER()}?module=account&action=${action}&address=${address}&sort=desc&page=1&offset=100${extra}`
  )
  if (!Array.isArray(j.result)) throw new Error(`ETH explorer ${action}: ${String(j.result ?? j.message).slice(0, 80)}`)
  return j.result as T[]
}

export async function scanEthereum(address: string, since: Date): Promise<ScanResult> {
  const head = parseInt(await rpc<string>(ETH_RPC(), 'eth_blockNumber', []), 16)
  const deep = (block: string) => head - Number(block) + 1 >= ETH_CONFIRMATIONS
  const fresh = (t: EsTx) => new Date(Number(t.timeStamp) * 1000) >= since && same(t.to, address) && deep(t.blockNumber)
  const [txs, transfers] = await Promise.all([
    esList<EsTx>('txlist', address),
    esList<EsTokenTx>('tokentx', address, `&contractaddress=${USDT_ETH}`),
  ])
  // ETH sent by a contract (some exchanges, smart wallets) shows up only in the
  // internal list. Optional: if that list fails, plain transfers and USDT are
  // still scanned, and staff can confirm a contract-sent payment with Mark Paid.
  let internals: EsInternal[] = []
  try {
    internals = await esList<EsInternal>('txlistinternal', address)
  } catch (err) {
    console.warn('[crypto] ETH internal transactions unavailable, skipped this run:', err instanceof Error ? err.message : err)
  }

  const incoming: Incoming[] = []
  for (const t of txs) {
    if (!fresh(t) || t.isError !== '0' || t.txreceipt_status === '0' || BigInt(t.value || '0') <= BigInt(0)) continue
    incoming.push({ chain: 'eth', asset: 'ETH', txHash: t.hash, units: BigInt(t.value), at: new Date(Number(t.timeStamp) * 1000) })
  }
  for (const t of internals) {
    if (!fresh(t) || t.isError !== '0' || BigInt(t.value || '0') <= BigInt(0)) continue
    incoming.push({ chain: 'eth', asset: 'ETH', txHash: `${t.hash}:i${t.traceId ?? '0'}`, units: BigInt(t.value), at: new Date(Number(t.timeStamp) * 1000) })
  }
  // The explorer gives no log index, and the payment key is "<tx>:<logIndex>",
  // so read the receipt for the exact Transfer log(s) into this wallet.
  const topicTo = '0x' + address.slice(2).toLowerCase().padStart(64, '0')
  const seen = new Set<string>()
  for (const t of transfers) {
    if (!fresh(t) || !same(t.contractAddress, USDT_ETH) || t.tokenDecimal !== '6' || seen.has(t.hash)) continue
    seen.add(t.hash)
    const receipt = await rpc<RpcReceipt | null>(ETH_RPC(), 'eth_getTransactionReceipt', [t.hash])
    if (!receipt || receipt.status !== '0x1') continue
    for (const l of receipt.logs) {
      if (!same(l.address, USDT_ETH) || l.topics[0] !== TRANSFER_TOPIC || l.topics[2]?.toLowerCase() !== topicTo) continue
      incoming.push({
        chain: 'eth',
        asset: 'USDT',
        txHash: `${t.hash}:${parseInt(l.logIndex, 16)}`,
        units: BigInt(l.data),
        at: new Date(Number(t.timeStamp) * 1000),
      })
    }
  }
  return { incoming, cursor: null }
}

// ---------------------------------------------------------------- BSC

interface RpcLog {
  transactionHash: string
  logIndex: string
  blockNumber: string
  data: string
}

/** USDT (BEP20, 18 decimals) into the wallet, scanned block range by block range. */
export async function scanBsc(address: string, cursor: string | null): Promise<ScanResult> {
  const head = parseInt(await rpc<string>(BSC_RPC(), 'eth_blockNumber', []), 16)
  const safe = head - BSC_CONFIRMATIONS
  // First run starts now: earlier transfers are history, never matched.
  if (!cursor) return { incoming: [], cursor: String(safe) }
  let from = Number(cursor) + 1
  const topicTo = '0x' + address.slice(2).toLowerCase().padStart(64, '0')
  const incoming: Incoming[] = []
  const blockTimes = new Map<string, Date>()
  const STEP = 2500
  let chunks = 0
  while (from <= safe && chunks < 8) {
    const to = Math.min(from + STEP - 1, safe)
    const logs = await rpc<RpcLog[]>(BSC_RPC(), 'eth_getLogs', [
      {
        fromBlock: '0x' + from.toString(16),
        toBlock: '0x' + to.toString(16),
        address: USDT_BSC,
        topics: [TRANSFER_TOPIC, null, topicTo],
      },
    ])
    for (const l of logs) {
      let at = blockTimes.get(l.blockNumber)
      if (!at) {
        const b = await rpc<{ timestamp: string }>(BSC_RPC(), 'eth_getBlockByNumber', [l.blockNumber, false])
        at = new Date(parseInt(b.timestamp, 16) * 1000)
        blockTimes.set(l.blockNumber, at)
      }
      const raw = BigInt(l.data)
      const scale = BigInt(10) ** BigInt(12) // 18 -> 6 decimals
      // An amount with dust below 6 decimals can't equal a quote; keep it whole-unit floored for the record.
      incoming.push({
        chain: 'bsc',
        asset: 'USDT',
        txHash: `${l.transactionHash}:${parseInt(l.logIndex, 16)}`,
        units: raw / scale,
        at,
      })
    }
    from = to + 1
    chunks++
  }
  return { incoming, cursor: String(from - 1) }
}

// ---------------------------------------------------------------- Solana

interface SolSig {
  signature: string
  err: unknown
}
interface SolTx {
  blockTime: number | null
  meta: { err: unknown; preBalances: number[]; postBalances: number[] } | null
  transaction: { message: { accountKeys: (string | { pubkey: string })[] } }
}

/** Native SOL into the wallet, newest signatures since the last scan. */
export async function scanSolana(address: string, cursor: string | null, since: Date): Promise<ScanResult> {
  const sigs = await rpc<SolSig[]>(SOL_RPC(), 'getSignaturesForAddress', [
    address,
    { limit: 100, commitment: 'finalized', ...(cursor ? { until: cursor } : {}) },
  ])
  if (!sigs.length) return { incoming: [], cursor }
  if (!cursor) return { incoming: [], cursor: sigs[0].signature } // first run starts now
  const incoming: Incoming[] = []
  // Oldest first, a limited number per run (the public node is rate-limited);
  // the cursor only moves past what was actually read, so nothing is skipped.
  let last = cursor
  for (const s of sigs.slice().reverse().slice(0, SOL_PER_RUN)) {
    if (s.err) {
      last = s.signature
      continue
    }
    const tx = await rpc<SolTx | null>(SOL_RPC(), 'getTransaction', [
      s.signature,
      { commitment: 'finalized', maxSupportedTransactionVersion: 0 },
    ])
    last = s.signature
    await sleep(400)
    if (!tx?.meta || tx.meta.err || !tx.blockTime) continue
    const at = new Date(tx.blockTime * 1000)
    if (at < since) continue
    const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey))
    const i = keys.indexOf(address)
    if (i <= 0) continue // not involved, or the wallet paid the fee (an outgoing transaction)
    const delta = tx.meta.postBalances[i] - tx.meta.preBalances[i]
    if (delta > 0) incoming.push({ chain: 'sol', asset: 'SOL', txHash: s.signature, units: BigInt(delta), at })
  }
  return { incoming, cursor: last }
}

// ------------------------------------------------ cheap "anything new?" checks
//
// Used by the cron gate (lib/crypto/precheck.ts) before the database is
// touched. Each one is a superset of what the matching scan above accepts in
// the window: it may say yes for something the scan then ignores (an
// outgoing transaction, one not yet deep enough), never no for a payment the
// scan would record. A "no" only delays a payment to the next hourly full
// scan, which still finds it through the stored cursors.

/** A transaction paying the wallet in one of the last `blocks` Bitcoin blocks, or still unconfirmed. */
export async function bitcoinRecent(address: string, blocks: number): Promise<boolean> {
  const [tip, txs] = await Promise.all([
    getJson<number>('https://mempool.space/api/blocks/tip/height'),
    getJson<(MempoolTx & { status: { block_height?: number } })[]>(`https://mempool.space/api/address/${address}/txs`),
  ])
  return txs.some((t) => {
    if (!t.vout.some((o) => o.scriptpubkey_address === address)) return false
    // Unconfirmed: it will confirm in a later block, so keep checking. Judged by
    // block height, not block time: miner timestamps can lag well behind.
    if (!t.status.confirmed || t.status.block_height == null) return true
    return t.status.block_height > tip - blocks
  })
}

/** ETH or USDT into the wallet at or after `since` (the same reader the scan uses). */
export async function ethereumRecent(address: string, since: Date): Promise<boolean> {
  return (await scanEthereum(address, since)).incoming.length > 0
}

/** Any USDT (BEP20) transfer into the wallet in the last `windowMs`, confirmed or not. */
export async function bscRecent(address: string, windowMs: number): Promise<boolean> {
  const head = parseInt(await rpc<string>(BSC_RPC(), 'eth_blockNumber', []), 16)
  // Size the block range from the measured block time rather than assuming one.
  const probe = 1000
  const [a, b] = await Promise.all([
    rpc<{ timestamp: string }>(BSC_RPC(), 'eth_getBlockByNumber', ['0x' + head.toString(16), false]),
    rpc<{ timestamp: string }>(BSC_RPC(), 'eth_getBlockByNumber', ['0x' + (head - probe).toString(16), false]),
  ])
  const msPerBlock = Math.max(100, ((parseInt(a.timestamp, 16) - parseInt(b.timestamp, 16)) * 1000) / probe)
  const span = Math.min(Math.ceil(windowMs / msPerBlock) + 1, 4 * 2500)
  const topicTo = '0x' + address.slice(2).toLowerCase().padStart(64, '0')
  for (let to = head; to > head - span; to -= 2500) {
    const from = Math.max(head - span + 1, to - 2499)
    const logs = await rpc<RpcLog[]>(BSC_RPC(), 'eth_getLogs', [
      { fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16), address: USDT_BSC, topics: [TRANSFER_TOPIC, null, topicTo] },
    ])
    if (logs.length) return true
  }
  return false
}

/** Any successful Solana transaction touching the wallet in the last `windowMs`. */
export async function solanaRecent(address: string, windowMs: number): Promise<boolean> {
  const sigs = await rpc<(SolSig & { blockTime?: number | null })[]>(SOL_RPC(), 'getSignaturesForAddress', [
    address,
    { limit: 20, commitment: 'confirmed' },
  ])
  const since = Date.now() - windowMs
  // No block time reported: can't rule it out, so count it.
  return sigs.some((s) => !s.err && (s.blockTime == null || s.blockTime * 1000 >= since))
}

export function explorerUrl(chain: Chain, txHash: string): string {
  const hash = txHash.split(':')[0]
  switch (chain) {
    case 'btc':
      return `https://mempool.space/tx/${hash}`
    case 'eth':
      return `https://etherscan.io/tx/${hash}`
    case 'bsc':
      return `https://bscscan.com/tx/${hash}`
    case 'sol':
      return `https://solscan.io/tx/${hash}`
  }
}
