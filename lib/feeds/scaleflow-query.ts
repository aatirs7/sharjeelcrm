import { and, eq, gte, sql, type SQL } from 'drizzle-orm'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { blitzLedger, customers, leads, orders } from '../db/schema'
import type * as schema from '../db/schema'
import type { FeedLoader, FeedQuery, OrderRow, PayoutRow } from './scaleflow'

/** Any Postgres drizzle handle with this schema: Neon in the app, PGlite in checks. */
type Db = PgDatabase<PgQueryResultHKT, typeof schema>

/**
 * The feed's two reads, with explicit column lists. A sale counts as Blitz when
 * its transaction id is the Blitz checkout stored on its ticket, the current one
 * or an earlier link the buyer paid instead (leads.blitz_prior_checkouts).
 */
export function feedLoader(db: Db): FeedLoader {
  const changed = sql`date_trunc('milliseconds', ${orders.updatedAt})`
  return {
    async orders(q: FeedQuery): Promise<OrderRow[]> {
      const where: SQL[] = []
      if (q.since) where.push(gte(orders.updatedAt, q.since))
      if (q.cursor) where.push(sql`(${changed}, ${orders.id}) > (${q.cursor.at}::timestamptz, ${q.cursor.id}::uuid)`)
      const rows = await db
        .select({
          id: orders.id,
          paidAt: orders.paidAt,
          createdAt: orders.createdAt,
          updatedAt: orders.updatedAt,
          package: orders.package,
          priceCents: orders.priceCents,
          paymentMethod: orders.paymentMethod,
          paymentStatus: orders.paymentStatus,
          transactionId: orders.transactionId,
          deliveryStatus: orders.deliveryStatus,
          status: orders.status,
          displayName: customers.displayName,
          isBlitz: sql<boolean>`coalesce(${orders.transactionId} = ${leads.blitzOrderId} or exists (select 1 from jsonb_array_elements(${leads.blitzPriorCheckouts}) p where p->>'id' = ${orders.transactionId}), false)`,
        })
        .from(orders)
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .leftJoin(leads, eq(leads.id, orders.leadId))
        .where(where.length ? and(...where) : undefined)
        .orderBy(changed, orders.id)
        .limit(q.limit + 1)
      return rows.map((r) => ({ ...r, isBlitz: r.isBlitz === true || (r.isBlitz as unknown) === 't' }))
    },
    async payouts(): Promise<PayoutRow[]> {
      return db
        .select({ id: blitzLedger.id, occurredAt: blitzLedger.occurredAt, amountCents: blitzLedger.amountCents })
        .from(blitzLedger)
        .where(eq(blitzLedger.kind, 'withdrawal'))
        .orderBy(blitzLedger.occurredAt, blitzLedger.id)
        .limit(5000)
    },
  }
}
