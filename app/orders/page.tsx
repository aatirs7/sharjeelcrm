import Link from 'next/link'
import { and, desc, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import {
  orders,
  orderStatus as orderStatusEnum,
  paymentStatus as paymentStatusEnum,
  deliveryStatus as deliveryStatusEnum,
} from '@/lib/db/schema'
import { formatCents } from '@/lib/money'
import { titleCase } from '@/lib/labels'
import { warrantyState } from '@/lib/warranty'
import { OrderStatusBadge, WarrantyBadge } from '@/components/status-badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { OrdersFilters } from '@/components/orders/orders-filters'
import { PageHeader } from '@/components/page-header'
import { ShowMore } from '@/components/show-more'
import { fmtDate } from '@/lib/dates'
import { getLang } from '@/lib/i18n/server'
import { makeT, type Lang, type TFn } from '@/lib/i18n/core'
import { parseLimit, showingMeta } from '@/lib/list-limit'

/** Where the post-sale vouch + referral DM stands for an order. */
function vouchLabel(
  o: { vouchDueAt: Date | null; vouchPostedAt: Date | null },
  t: TFn,
  lang: Lang
): { text: string; tone: string } {
  if (o.vouchPostedAt) return { text: t('Sent {date}', { date: fmtDate(o.vouchPostedAt, lang) }), tone: 'text-emerald-500' }
  if (o.vouchDueAt) return { text: t('Goes out {date}', { date: fmtDate(o.vouchDueAt, lang) }), tone: 'text-amber-500' }
  return { text: t('None'), tone: 'text-muted-foreground/60' }
}

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; payment?: string; delivery?: string; limit?: string }>
}) {
  const params = await searchParams
  const lang = await getLang()
  const t = makeT(lang)
  const { status, payment, delivery } = params
  const limit = parseLimit(params.limit)

  const conditions = []
  if (status && orderStatusEnum.enumValues.includes(status as never))
    conditions.push(eq(orders.status, status as (typeof orderStatusEnum.enumValues)[number]))
  if (payment && paymentStatusEnum.enumValues.includes(payment as never))
    conditions.push(eq(orders.paymentStatus, payment as (typeof paymentStatusEnum.enumValues)[number]))
  if (delivery && deliveryStatusEnum.enumValues.includes(delivery as never))
    conditions.push(eq(orders.deliveryStatus, delivery as (typeof deliveryStatusEnum.enumValues)[number]))

  const where = conditions.length ? and(...conditions) : undefined

  const [rows, [{ total }]] = await Promise.all([
    db.query.orders.findMany({
      where,
      orderBy: [desc(orders.createdAt)],
      with: { customer: true },
      limit,
    }),
    db.select({ total: sql<number>`count(*)::int` }).from(orders).where(where),
  ])

  return (
    <div className="space-y-5">
      <PageHeader marker={t('orders')} title={t('Orders')} meta={showingMeta(rows.length, total, t)} />

      <OrdersFilters status={status ?? 'all'} payment={payment ?? 'all'} delivery={delivery ?? 'all'} />

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('Date')}</TableHead>
              <TableHead>{t('Package')}</TableHead>
              <TableHead>{t('Customer')}</TableHead>
              <TableHead className="text-right">{t('Price')}</TableHead>
              <TableHead>{t('Payment')}</TableHead>
              <TableHead>{t('Status')}</TableHead>
              <TableHead>{t('Delivery')}</TableHead>
              <TableHead>{t('Warranty')}</TableHead>
              <TableHead>{t('Vouch DM')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-muted-foreground py-8">
                  {t('No orders match these filters.')}
                </TableCell>
              </TableRow>
            )}
            {rows.map((o) => {
              const wstate = warrantyState(o.warrantyEnd)
              const vouch = vouchLabel(o, t, lang)
              return (
                <TableRow key={o.id}>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {fmtDate(o.paidAt ?? o.createdAt, lang)}
                  </TableCell>
                  <TableCell className="font-medium">
                    <Link href={`/orders/${o.id}`} className="block hover:underline">
                      {o.package}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {o.customer?.discordUsername ?? <span className="text-muted-foreground/60">{t('None')}</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatCents(o.priceCents)}</TableCell>
                  <TableCell className="text-muted-foreground">{t(titleCase(o.paymentStatus))}</TableCell>
                  <TableCell>
                    <OrderStatusBadge status={o.status} />
                  </TableCell>
                  <TableCell className="text-muted-foreground">{t(titleCase(o.deliveryStatus))}</TableCell>
                  <TableCell>{wstate === 'none' ? <span className="text-muted-foreground/60">{t('None')}</span> : <WarrantyBadge state={wstate} />}</TableCell>
                  <TableCell className={`whitespace-nowrap text-sm ${vouch.tone}`}>{vouch.text}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      <ShowMore path="/orders" params={params} limit={limit} total={total} />
    </div>
  )
}
