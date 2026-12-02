import Link from 'next/link'
import { notFound } from 'next/navigation'
import { desc, eq, or } from 'drizzle-orm'
import { db } from '@/lib/db'
import { orders, issues, coaches, inventoryItems } from '@/lib/db/schema'
import { isAdmin } from '@/lib/auth'
import { formatCents, commissionExceedsProfit, SUPPLIER_PCT, SERVICE_PCT, PROFIT_PCT } from '@/lib/money'
import { titleCase } from '@/lib/labels'
import { warrantyState, daysUntil } from '@/lib/warranty'
import { OrderStatusBadge, WarrantyBadge } from '@/components/status-badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { OrderPaymentForm } from '@/components/orders/order-payment-form'
import { MarkDeliveredButton } from '@/components/orders/mark-delivered-button'
import { OrderProofForm } from '@/components/orders/order-proof-form'
import { BuyerConfirmToggle } from '@/components/orders/buyer-confirm-toggle'
import { OrderStatusChanger } from '@/components/orders/order-status-changer'
import { ReportIssueDialog } from '@/components/issues/report-issue-dialog'
import { AssignCoachControl } from '@/components/orders/assign-coach-control'
import { InventoryAttach } from '@/components/inventory/inventory-attach'
import { PageHeader } from '@/components/page-header'
import { fmtDate as formatDate } from '@/lib/dates'
import { getLang } from '@/lib/i18n/server'
import { makeT } from '@/lib/i18n/core'

function Row({ label, value, none }: { label: string; value: React.ReactNode; none: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right tabular-nums">{value ?? none}</span>
    </div>
  )
}

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const lang = await getLang()
  const t = makeT(lang)
  const NONE = <span className="text-muted-foreground/60">{t('None')}</span>
  const fmtDate = (d: Date | string | null | undefined): React.ReactNode => (d ? formatDate(d, lang) : NONE)

  const order = await db.query.orders.findFirst({
    where: eq(orders.id, id),
    with: { customer: true, sourceCoach: true, lead: true },
  })
  if (!order) notFound()

  const [orderIssues, admin, coachList, inv] = await Promise.all([
    db.select().from(issues).where(eq(issues.orderId, id)).orderBy(desc(issues.openedAt)),
    isAdmin(),
    db.select({ id: coaches.id, name: coaches.name, promoCode: coaches.promoCode }).from(coaches),
    db
      .select({ id: inventoryItems.id, label: inventoryItems.label, status: inventoryItems.status, orderId: inventoryItems.orderId })
      .from(inventoryItems)
      .where(or(eq(inventoryItems.orderId, id), eq(inventoryItems.status, 'available'))),
  ])
  const attachedInv = inv.filter((i) => i.orderId === id).map((i) => ({ id: i.id, label: i.label }))
  const availableInv = inv.filter((i) => i.status === 'available' && !i.orderId).map((i) => ({ id: i.id, label: i.label }))

  const wstate = warrantyState(order.warrantyEnd)
  const isDelivered = order.deliveryStatus === 'delivered'

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/orders', label: t('Orders') }}
        marker={t('order')}
        title={order.package}
        meta={
          <span className="inline-flex flex-wrap items-center justify-center gap-2">
            <OrderStatusBadge status={order.status} />
            <span>{formatCents(order.priceCents)}</span>
            <span>{order.paidAt ? t('Paid {date}', { date: formatDate(order.paidAt, lang) }) : t('Not paid yet')}</span>
            {order.lead && (
              <Link href={`/tickets/${order.leadId}`} className="hover:text-foreground hover:underline">
                DEAL-{order.lead.dealNumber}
              </Link>
            )}
          </span>
        }
      />

      <div className="flex flex-wrap justify-center gap-4 text-sm text-muted-foreground">
        <span>
          {t('Customer:')}{' '}
          <Link href={`/customers/${order.customerId}`} className="text-foreground hover:underline">
            {order.customer?.discordUsername}
          </Link>
        </span>
        {admin ? (
          <span className="flex items-center gap-2">
            {t('Coach:')}
            <AssignCoachControl orderId={order.id} coachId={order.sourceCoachId} coaches={coachList} />
          </span>
        ) : (
          order.sourceCoach && <span>{t('Coach:')} {order.sourceCoach.name}</span>
        )}
        {order.lead && (
          <span>
            {t('Origin ticket:')}{' '}
            <Link href={`/tickets/${order.leadId}`} className="text-foreground hover:underline">
              {order.lead.discordUsername}
            </Link>
          </span>
        )}
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        {admin && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('Financials')}</CardTitle>
            </CardHeader>
            <CardContent>
              <Row none={NONE} label={t('Price')} value={formatCents(order.priceCents)} />
              <Row none={NONE} label={t('Supplier payout ({pct})', { pct: SUPPLIER_PCT })} value={formatCents(order.supplierPayoutCents)} />
              <Row none={NONE} label={t('Service ({pct})', { pct: SERVICE_PCT })} value={formatCents(order.serviceFeeCents ?? 0)} />
              <Row none={NONE} label={t('Profit ({pct})', { pct: PROFIT_PCT })} value={formatCents(order.profitCents)} />
              <Row none={NONE} label={t('Commission')} value={formatCents(order.commissionCents)} />
              <Row none={NONE} label={t('Net profit')} value={formatCents(order.netProfitCents ?? 0)} />
              {commissionExceedsProfit(order) && (
                <p className="mt-2 rounded-md bg-rose-100 px-2 py-1.5 text-xs text-rose-800 dark:bg-rose-950 dark:text-rose-300">
                  {t('Commission is higher than profit, so this sale loses money.')}
                </p>
              )}
            </CardContent>
          </Card>
        )}

        {admin && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('Inventory')}</CardTitle>
            </CardHeader>
            <CardContent>
              <InventoryAttach orderId={order.id} attached={attachedInv} available={availableInv} />
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Payment')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Row none={NONE} label={t('Paid at')} value={fmtDate(order.paidAt)} />
            <OrderPaymentForm
              orderId={order.id}
              paymentMethod={order.paymentMethod}
              paymentStatus={order.paymentStatus}
              transactionId={order.transactionId ?? ''}
              paymentLink={order.paymentLink ?? ''}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Fulfillment')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Row none={NONE} label={t('Delivery status')} value={t(titleCase(order.deliveryStatus))} />
            <Row none={NONE} label={t('Delivered at')} value={fmtDate(order.deliveredAt)} />
            {!isDelivered && <MarkDeliveredButton orderId={order.id} />}
            <OrderProofForm orderId={order.id} proofUrl={order.deliveryProofUrl ?? ''} />
            <BuyerConfirmToggle
              orderId={order.id}
              confirmed={order.buyerConfirmed}
              confirmedAt={order.buyerConfirmedAt}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Warranty')}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between py-1.5 text-sm">
              <span className="text-muted-foreground">{t('State')}</span>
              {wstate === 'none' ? (
                <span className="text-muted-foreground">{t('Not delivered')}</span>
              ) : (
                <span className="flex items-center gap-2">
                  <WarrantyBadge state={wstate} />
                  {wstate !== 'expired' && (
                    <span className="text-xs text-muted-foreground">
                      {t('{days}d left', { days: daysUntil(order.warrantyEnd) ?? 0 })}
                    </span>
                  )}
                </span>
              )}
            </div>
            <Row none={NONE} label={t('Warranty days')} value={order.warrantyDays} />
            <Row none={NONE} label={t('Start')} value={fmtDate(order.warrantyStart)} />
            <Row none={NONE} label={t('End')} value={fmtDate(order.warrantyEnd)} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Status')}</CardTitle>
          </CardHeader>
          <CardContent>
            <OrderStatusChanger orderId={order.id} status={order.status} />
            <p className="mt-2 text-xs text-muted-foreground">
              {t('Use "Mark delivered" under Fulfillment once the buyer has it. That also starts the warranty.')}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle className="text-base">{t('Issues')}</CardTitle>
            <ReportIssueDialog orderId={order.id} />
          </CardHeader>
          <CardContent>
            {orderIssues.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('No issues.')}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {orderIssues.map((iss) => (
                  <li key={iss.id} className="flex items-center justify-between gap-3">
                    <Link href="/issues" className="hover:underline">
                      {iss.issueType ? t(titleCase(iss.issueType)) : t('Issue')}
                    </Link>
                    <span className="text-muted-foreground">
                      {iss.resolvedAt ? t('Resolved') : t(titleCase(iss.replacementStatus))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
