import Link from 'next/link'
import { desc, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { customers, riskStatus as riskEnum } from '@/lib/db/schema'
import { formatCents } from '@/lib/money'
import { RiskStatusBadge } from '@/components/status-badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { CustomersFilters } from '@/components/customers/customers-filters'
import { PageHeader } from '@/components/page-header'
import { ShowMore } from '@/components/show-more'
import { fmtDate } from '@/lib/dates'
import { getLang, getT } from '@/lib/i18n/server'
import { parseLimit, showingMeta } from '@/lib/list-limit'

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ risk?: string; limit?: string }>
}) {
  const params = await searchParams
  const { risk } = params
  const limit = parseLimit(params.limit)
  const t = await getT()
  const lang = await getLang()

  const where =
    risk && riskEnum.enumValues.includes(risk as never)
      ? eq(customers.riskStatus, risk as (typeof riskEnum.enumValues)[number])
      : undefined

  const [rows, [{ total }]] = await Promise.all([
    db.query.customers.findMany({
      where,
      orderBy: [desc(customers.totalSpentCents)],
      limit,
    }),
    db.select({ total: sql<number>`count(*)::int` }).from(customers).where(where),
  ])

  return (
    <div className="space-y-5">
      <PageHeader marker={t('customers')} title={t('Customers')} meta={showingMeta(rows.length, total, t)} />

      <CustomersFilters risk={risk ?? 'all'} />

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Discord</TableHead>
              <TableHead>{t('Name')}</TableHead>
              <TableHead className="text-right">{t('Orders')}</TableHead>
              <TableHead className="text-right">{t('Total spent')}</TableHead>
              <TableHead>{t('Last purchase')}</TableHead>
              <TableHead>{t('Risk')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                  {t('No customers.')}
                </TableCell>
              </TableRow>
            )}
            {rows.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="font-medium">
                  <Link href={`/customers/${c.id}`} className="block hover:underline">
                    {c.discordUsername}
                  </Link>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {c.displayName ?? <span className="text-muted-foreground/60">{t('None')}</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{c.totalOrders}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCents(c.totalSpentCents)}</TableCell>
                <TableCell className="text-muted-foreground">
                  {c.lastPurchaseAt ? fmtDate(c.lastPurchaseAt, lang) : <span className="text-muted-foreground/60">{t('None')}</span>}
                </TableCell>
                <TableCell>
                  <RiskStatusBadge status={c.riskStatus} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ShowMore path="/customers" params={params} limit={limit} total={total} />
    </div>
  )
}
