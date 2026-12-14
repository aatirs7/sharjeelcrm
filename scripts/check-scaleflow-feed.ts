/**
 * Checks for the ScaleFlow feed (lib/feeds/scaleflow.ts) with the database
 * mocked: no connection is opened. Run: npm run check:feed
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildPage, checkAuth, decodeCursor, encodeCursor, feedStatus, handleFeed, parseQuery, type FeedLoader, type FeedQuery, type OrderRow, type PayoutRow } from '../lib/feeds/scaleflow'

const SECRET = 'test-secret-value'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function order(n: number, over: Partial<OrderRow> = {}): OrderRow {
  return {
    id: id(n),
    paidAt: new Date(Date.UTC(2026, 11, 1, 10, n)),
    createdAt: new Date(Date.UTC(2026, 11, 1, 9, n)),
    updatedAt: new Date(Date.UTC(2026, 11, 2, 0, 0, n, 123)),
    package: 'Starter Shop',
    priceCents: 25000 + n,
    paymentMethod: 'card',
    paymentStatus: 'paid',
    transactionId: `bz_${n}`,
    deliveryStatus: 'delivered',
    status: 'delivered',
    displayName: `Buyer ${n}`,
    isBlitz: true,
    ...over,
  }
}

/** In-memory loader that honours since, cursor and limit the way the SQL does. */
function memory(rows: OrderRow[], payouts: PayoutRow[] = []) {
  const calls = { orders: 0, payouts: 0, opened: 0 }
  const loader: FeedLoader = {
    async orders(q: FeedQuery) {
      calls.orders++
      const key = (r: OrderRow) => `${r.updatedAt.toISOString()}|${r.id}`
      return rows
        .filter((r) => !q.since || r.updatedAt >= q.since)
        .filter((r) => !q.cursor || key(r) > `${q.cursor.at}|${q.cursor.id}`)
        .sort((a, b) => (key(a) < key(b) ? -1 : 1))
        .slice(0, q.limit + 1)
    },
    async payouts() {
      calls.payouts++
      return payouts
    },
  }
  return { calls, open: async () => (calls.opened++, loader) }
}

const req = (qs = '', auth: string | null = `Bearer ${SECRET}`) =>
  new Request(`https://crm.test/api/feeds/scaleflow${qs}`, { headers: auth ? { authorization: auth } : {} })

describe('auth', () => {
  it('503 when the secret is not set, before touching the database', async () => {
    const m = memory([order(1)])
    const res = await handleFeed(req(), undefined, m.open)
    assert.equal(res.status, 503)
    assert.equal(m.calls.opened, 0)
  })
  it('401 on a missing or wrong bearer, before touching the database', async () => {
    const m = memory([order(1)])
    for (const h of [null, 'Bearer nope', `Bearer ${SECRET}x`, SECRET, `bearer ${SECRET}`]) {
      const res = await handleFeed(req('', h), SECRET, m.open)
      assert.equal(res.status, 401, String(h))
    }
    assert.equal(m.calls.opened, 0)
  })
  it('accepts the exact bearer', () => {
    assert.equal(checkAuth(`Bearer ${SECRET}`, SECRET), 'ok')
  })
})

describe('query', () => {
  it('caps limit at 500 and rejects junk', () => {
    const q = parseQuery(new URL('https://x/?limit=9999'))
    assert.ok(!('error' in q) && q.limit === 500)
    assert.ok('error' in parseQuery(new URL('https://x/?limit=0')))
    assert.ok('error' in parseQuery(new URL('https://x/?since=yesterday')))
    assert.ok('error' in parseQuery(new URL('https://x/?cursor=abc')))
  })
  it('cursor round trips', () => {
    const c = { at: '2026-12-02T00:00:01.123Z', id: id(7) }
    assert.deepEqual(decodeCursor(encodeCursor(c)), c)
  })
})

describe('status', () => {
  it('maps to ScaleFlow order statuses', () => {
    assert.equal(feedStatus('delivered', 'paid'), 'completed')
    assert.equal(feedStatus('awaiting_delivery', 'paid'), 'completed')
    assert.equal(feedStatus('closed', 'paid'), 'completed')
    assert.equal(feedStatus('paid', 'refunded'), 'refunded')
    assert.equal(feedStatus('refunded', 'paid'), 'refunded')
    assert.equal(feedStatus('paid', 'chargeback'), 'chargeback')
    assert.equal(feedStatus('refunded', 'chargeback'), 'chargeback')
    assert.equal(feedStatus('paid', 'failed'), 'cancelled')
    assert.equal(feedStatus('paid', 'pending'), 'pending_settlement')
  })
})

describe('page', () => {
  it('sends only the agreed fields', async () => {
    const m = memory([order(1, { paidAt: null }), order(2, { isBlitz: false, paymentMethod: 'crypto' })], [{ id: id(90), occurredAt: new Date('2026-12-05T12:00:00Z'), amountCents: 48000 }])
    const res = await handleFeed(req(), SECRET, m.open)
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.deepEqual(Object.keys(body).sort(), ['nextCursor', 'orders', 'payouts'])
    assert.deepEqual(Object.keys(body.orders[0]).sort(), ['amountCents', 'currency', 'customer', 'fulfillment', 'id', 'item', 'orderedAt', 'paymentMethod', 'paymentRef', 'status', 'updatedAt'])
    assert.deepEqual(Object.keys(body.payouts[0]).sort(), ['amountCents', 'currency', 'feeCents', 'id', 'settledAt'])
    assert.equal(body.orders[0].orderedAt, order(1).createdAt.toISOString(), 'no paidAt falls back to createdAt')
    assert.equal(body.orders[0].paymentMethod, 'blitz')
    assert.equal(body.orders[1].paymentMethod, 'crypto')
    assert.equal(body.payouts[0].feeCents, null)
    const text = JSON.stringify(body)
    for (const banned of ['supplier', 'profit', 'commission', 'coach', 'notes', 'email', 'discord', 'transcript']) assert.ok(!text.toLowerCase().includes(banned), banned)
  })
  it('pages through every order exactly once, payouts on the first page only', async () => {
    const rows = Array.from({ length: 7 }, (_, i) => order(i + 1))
    const m = memory(rows, [{ id: id(90), occurredAt: new Date(), amountCents: 1 }])
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const res = await handleFeed(req(`?limit=3${cursor ? `&cursor=${cursor}` : ''}`), SECRET, m.open)
      const body = await res.json()
      assert.equal(body.payouts.length, pages === 0 ? 1 : 0)
      seen.push(...body.orders.map((o: { id: string }) => o.id))
      cursor = body.nextCursor
      pages++
    } while (cursor && pages < 10)
    assert.equal(pages, 3)
    assert.deepEqual(seen, rows.map((r) => r.id))
  })
  it('since keeps only orders changed since then', async () => {
    const page = await buildPage({ since: order(5).updatedAt, cursor: null, limit: 500 }, await memory(Array.from({ length: 7 }, (_, i) => order(i + 1))).open())
    assert.deepEqual(page.orders.map((o) => o.id), [id(5), id(6), id(7)])
    assert.equal(page.nextCursor, null)
  })
  it('a blank display name is null, never another identifier', async () => {
    const page = await buildPage({ since: null, cursor: null, limit: 10 }, await memory([order(1, { displayName: '  ' }), order(2, { displayName: null })]).open())
    assert.deepEqual(page.orders.map((o) => o.customer), [null, null])
  })
})
