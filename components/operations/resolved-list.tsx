import Link from 'next/link'
import { desc, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { leads, opsItems } from '@/lib/db/schema'
import { getT } from '@/lib/i18n/server'
import { localAge } from './age'

const KIND: Record<string, string> = {
  customer_waiting: 'Customer waiting',
  delayed_order: 'Delayed order',
  payment_problem: 'Payment problem',
  unmarked_delivery: 'Delivery marked',
}

/** The last 60 things closed, and who closed them. */
export async function ResolvedList() {
  const t = await getT()
  const rows = await db.select().from(opsItems).where(eq(opsItems.status, 'resolved')).orderBy(desc(opsItems.resolvedAt)).limit(60)
  const leadIds = [...new Set(rows.map((r) => r.leadId).filter((x): x is string => !!x))]
  const leadRows = leadIds.length ? await db.select().from(leads).where(inArray(leads.id, leadIds)) : []
  const leadOf = new Map(leadRows.map((l) => [l.id, l]))
  const now = new Date().getTime()
  if (!rows.length) return <p className="mx-auto max-w-xl rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">{t('Nothing closed yet.')}</p>
  return (
    <div className="mx-auto max-w-3xl divide-y rounded-xl border bg-card">
      {rows.map((r) => {
        const lead = r.leadId ? leadOf.get(r.leadId) : undefined
        return (
          <Link key={r.id} href={`/operations?item=${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/40">
            <span className="min-w-0 flex-1">
              <span className="font-medium">{r.channelName ?? (lead ? `DEAL-${lead.dealNumber}` : t('Order'))}</span>
              <span className="ml-2 text-xs text-muted-foreground">{KIND[r.kind] ? t(KIND[r.kind]) : r.kind}</span>
              <span className="block text-xs text-muted-foreground">
                {r.resolution ? t(r.resolution) : ''} · {r.resolvedBy === 'system' ? t('automatically') : t('by {name}', { name: r.resolvedBy ?? '' })}
              </span>
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">{r.resolvedAt ? t('{age} ago', { age: localAge(now - r.resolvedAt.getTime(), t) }) : ''}</span>
          </Link>
        )
      })}
    </div>
  )
}
