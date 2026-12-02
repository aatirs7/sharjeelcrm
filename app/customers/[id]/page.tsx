import Link from 'next/link'
import { notFound } from 'next/navigation'
import { desc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { customers, orders } from '@/lib/db/schema'
import { formatCents } from '@/lib/money'
import { warrantyState } from '@/lib/warranty'
import { OrderStatusBadge, WarrantyBadge, RiskStatusBadge } from '@/components/status-badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { CustomerRiskNotes } from '@/components/customers/customer-risk-notes'
import { PageHeader } from '@/components/page-header'
import { fmtDate } from '@/lib/dates'
import { getLang, getT } from '@/lib/i18n/server'

async function NoneText() {
  const t = await getT()
  return <span className="text-muted-foreground/60">{t('None')}</span>
}

const NONE = <NoneText />

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right tabular-nums">{value ?? NONE}</span>
    </div>
  )
}

export default async function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const t = await getT()
  const lang = await getLang()

  const customer = await db.query.customers.findFirst({ where: eq(customers.id, id) })
  if (!customer) notFound()

  const history = await db
    .select()
    .from(orders)
    .where(eq(orders.customerId, id))
    .orderBy(desc(orders.createdAt))

  const activeWarranties = history.filter((o) => {
    const s = warrantyState(o.warrantyEnd)
    return s === 'active' || s === 'expiring'
  }).length

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/customers', label: t('Customers') }}
        marker={t('customer')}
        title={
          <span className="inline-flex items-center gap-3">
            {customer.avatarUrl && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={customer.avatarUrl} alt="" className="size-9 rounded-full" />
            )}
            {customer.discordUsername}
          </span>
        }
        meta={
          <span className="inline-flex flex-wrap items-center justify-center gap-2">
            <RiskStatusBadge status={customer.riskStatus} />
            {customer.discordId && <span>{t('Discord ID {id}', { id: customer.discordId })}</span>}
          </span>
        }
      />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Summary')}</CardTitle>
          </CardHeader>
          <CardContent>
            <Row label={t('Display name')} value={customer.displayName} />
            <Row label={t('Total orders')} value={customer.totalOrders} />
            <Row label={t('Total spent')} value={formatCents(customer.totalSpentCents)} />
            <Row
              label={t('Last purchase')}
              value={customer.lastPurchaseAt ? fmtDate(customer.lastPurchaseAt, lang) : NONE}
            />
            <Row label={t('Active warranties')} value={activeWarranties} />
            <Row
              label={t('Refunds / disputes')}
              value={history.filter((o) => o.paymentStatus === 'refunded' || o.paymentStatus === 'chargeback').length}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Risk & notes')}</CardTitle>
          </CardHeader>
          <CardContent>
            <CustomerRiskNotes
              customerId={customer.id}
              risk={customer.riskStatus}
              notes={customer.notes ?? ''}
            />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('Order history')}</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">{t('Package')}</TableHead>
                <TableHead className="text-right">{t('Price')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead>{t('Warranty')}</TableHead>
                <TableHead className="pr-6">{t('Date')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground py-6">
                    {t('No orders.')}
                  </TableCell>
                </TableRow>
              )}
              {history.map((o) => {
                const wstate = warrantyState(o.warrantyEnd)
                return (
                  <TableRow key={o.id}>
                    <TableCell className="pl-6 font-medium">
                      <Link href={`/orders/${o.id}`} className="hover:underline">
                        {o.package}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatCents(o.priceCents)}</TableCell>
                    <TableCell>
                      <OrderStatusBadge status={o.status} />
                    </TableCell>
                    <TableCell>
                      {wstate === 'none' ? (
                        <span className="text-muted-foreground/60">{t('None')}</span>
                      ) : (
                        <WarrantyBadge state={wstate} />
                      )}
                    </TableCell>
                    <TableCell className="pr-6 text-muted-foreground">
                      {fmtDate(o.createdAt, lang)}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
