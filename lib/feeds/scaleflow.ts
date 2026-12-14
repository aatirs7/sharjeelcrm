import { timingSafeEqual } from 'node:crypto'

/**
 * Read-only feed of sales and Blitz withdrawals for the ScaleFlow CRM
 * (GET /api/feeds/scaleflow). Pure: no database, so every rule here is
 * checked by scripts/check-scaleflow-feed.ts. The query lives in
 * lib/feeds/scaleflow-query.ts and is handed in.
 *
 * Only the fields below ever leave this CRM. Never supplier payouts, profit,
 * commission, coach data, notes, emails, Discord ids, credentials or transcripts.
 */

export const FEED_MAX_LIMIT = 500
export const FEED_DEFAULT_LIMIT = 200

/** ScaleFlow's order_status enum. */
export type FeedStatus = 'completed' | 'pending_settlement' | 'refunded' | 'chargeback' | 'cancelled'

export interface FeedOrder {
  id: string
  orderedAt: string
  customer: string | null
  item: string
  amountCents: number
  currency: 'USD'
  status: FeedStatus
  /** "blitz" for a sale confirmed through Blitz, else this CRM's method (card, crypto, paypal, ...) or null. */
  paymentMethod: string | null
  paymentRef: string | null
  fulfillment: string
  updatedAt: string
}

export interface FeedPayout {
  id: string
  settledAt: string
  amountCents: number
  /** The CRM only knows an estimated fee rate per sale, never the fee on a withdrawal. */
  feeCents: null
  currency: 'USD'
}

export interface FeedPage {
  orders: FeedOrder[]
  payouts: FeedPayout[]
  nextCursor: string | null
}

/** One row as the query returns it. Only these columns are read. */
export interface OrderRow {
  id: string
  paidAt: Date | null
  createdAt: Date
  updatedAt: Date
  package: string
  priceCents: number
  paymentMethod: string | null
  paymentStatus: string
  transactionId: string | null
  deliveryStatus: string
  status: string
  displayName: string | null
  isBlitz: boolean
}

export interface PayoutRow {
  id: string
  occurredAt: Date
  amountCents: number
}

export interface Cursor {
  /** updated_at truncated to milliseconds, ISO. */
  at: string
  id: string
}

export interface FeedQuery {
  since: Date | null
  cursor: Cursor | null
  limit: number
}

export interface FeedLoader {
  /** Up to `limit + 1` orders with updated_at >= since, after the cursor, oldest change first. */
  orders(q: FeedQuery): Promise<OrderRow[]>
  /** Every withdrawal. Small table, sent whole on the first page so edits and backdated rows are never missed. */
  payouts(): Promise<PayoutRow[]>
}

/** Bearer check in constant time. Missing secret is a 503, never an open door. */
export function checkAuth(header: string | null, secret: string | undefined): 'ok' | 'unconfigured' | 'unauthorized' {
  if (!secret) return 'unconfigured'
  const a = Buffer.from(header ?? '')
  const b = Buffer.from(`Bearer ${secret}`)
  return a.length === b.length && timingSafeEqual(a, b) ? 'ok' : 'unauthorized'
}

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url')
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function decodeCursor(raw: string): Cursor | null {
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<Cursor>
    if (typeof v.at !== 'string' || typeof v.id !== 'string' || !UUID.test(v.id)) return null
    if (Number.isNaN(new Date(v.at).getTime())) return null
    return { at: new Date(v.at).toISOString(), id: v.id }
  } catch {
    return null
  }
}

export function parseQuery(url: URL): FeedQuery | { error: string } {
  const p = url.searchParams
  let since: Date | null = null
  const rawSince = p.get('since')
  if (rawSince) {
    since = new Date(rawSince)
    if (Number.isNaN(since.getTime())) return { error: 'since must be an ISO date' }
  }
  let cursor: Cursor | null = null
  const rawCursor = p.get('cursor')
  if (rawCursor) {
    cursor = decodeCursor(rawCursor)
    if (!cursor) return { error: 'cursor is not valid' }
  }
  let limit = FEED_DEFAULT_LIMIT
  const rawLimit = p.get('limit')
  if (rawLimit) {
    limit = Number(rawLimit)
    if (!Number.isInteger(limit) || limit < 1) return { error: 'limit must be a whole number from 1 to 500' }
    limit = Math.min(limit, FEED_MAX_LIMIT)
  }
  return { since, cursor, limit }
}

/**
 * The same rule the CRM's Blitz totals use: a refund or chargeback on either
 * the order status or the payment status counts.
 */
export function feedStatus(status: string, paymentStatus: string): FeedStatus {
  if (status === 'chargeback' || paymentStatus === 'chargeback') return 'chargeback'
  if (status === 'refunded' || paymentStatus === 'refunded') return 'refunded'
  if (paymentStatus === 'failed') return 'cancelled'
  if (paymentStatus === 'pending') return 'pending_settlement'
  return 'completed'
}

/** Milliseconds only: the cursor and the SQL ordering both truncate to this. */
function msIso(d: Date): string {
  return new Date(Math.floor(d.getTime())).toISOString()
}

export function toFeedOrder(r: OrderRow): FeedOrder {
  return {
    id: r.id,
    orderedAt: (r.paidAt ?? r.createdAt).toISOString(),
    customer: r.displayName?.trim() || null,
    item: r.package,
    amountCents: r.priceCents,
    currency: 'USD',
    status: feedStatus(r.status, r.paymentStatus),
    paymentMethod: r.isBlitz ? 'blitz' : r.paymentMethod,
    paymentRef: r.transactionId,
    fulfillment: r.deliveryStatus,
    updatedAt: msIso(r.updatedAt),
  }
}

export function toFeedPayout(r: PayoutRow): FeedPayout {
  return { id: r.id, settledAt: r.occurredAt.toISOString(), amountCents: r.amountCents, feeCents: null, currency: 'USD' }
}

export async function buildPage(q: FeedQuery, load: FeedLoader): Promise<FeedPage> {
  const rows = await load.orders(q)
  const page = rows.slice(0, q.limit)
  const last = page[page.length - 1]
  const nextCursor = rows.length > q.limit && last ? encodeCursor({ at: msIso(last.updatedAt), id: last.id }) : null
  const payouts = q.cursor ? [] : (await load.payouts()).map(toFeedPayout)
  return { orders: page.map(toFeedOrder), payouts, nextCursor }
}

/** The whole request: auth first, before anything touches the database. */
export async function handleFeed(req: Request, secret: string | undefined, load: () => Promise<FeedLoader>): Promise<Response> {
  const auth = checkAuth(req.headers.get('authorization'), secret)
  if (auth === 'unconfigured') return Response.json({ error: 'Feed not configured' }, { status: 503 })
  if (auth === 'unauthorized') return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const q = parseQuery(new URL(req.url))
  if ('error' in q) return Response.json({ error: q.error }, { status: 400 })
  const page = await buildPage(q, await load())
  return Response.json(page, { headers: { 'Cache-Control': 'no-store' } })
}
