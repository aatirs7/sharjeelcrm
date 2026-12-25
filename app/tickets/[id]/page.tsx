import Link from 'next/link'
import { notFound } from 'next/navigation'
import { desc, eq, or } from 'drizzle-orm'
import { db } from '@/lib/db'
import { leads, orders, coaches, auditLogs, ticketTranscripts } from '@/lib/db/schema'
import { isAdmin as sessionIsAdmin } from '@/lib/auth'
import type { SavedMessage } from '@/lib/ticket-cleanup'
import { TicketTranscripts, type TranscriptView } from '@/components/leads/ticket-transcripts'
import { formatCents } from '@/lib/money'
import { titleCase, paymentMethodLabel } from '@/lib/labels'
import { LeadStatusBadge, OrderStatusBadge } from '@/components/status-badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { LeadStatusChanger } from '@/components/leads/lead-status-changer'
import { LeadNotes } from '@/components/leads/lead-notes'
import { LeadEmail } from '@/components/leads/lead-email'
import { BlitzLinkForm } from '@/components/leads/blitz-link-form'
import { blitzEnabled } from '@/lib/blitz'
import { ConvertToOrderDialog } from '@/components/leads/convert-to-order-dialog'
import { ClaimButton } from '@/components/workers/claim-button'
import { PageHeader } from '@/components/page-header'
import { fmtDate, fmtDateTime } from '@/lib/dates'
import { getLang, getT } from '@/lib/i18n/server'

async function NoneText() {
  const t = await getT()
  return <span className="text-muted-foreground/60">{t('None')}</span>
}

const NONE = <NoneText />

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{value ?? NONE}</span>
    </div>
  )
}

export default async function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const t = await getT()
  const lang = await getLang()

  const lead = await db.query.leads.findFirst({
    where: eq(leads.id, id),
    with: { assignedRep: true, sourceCoach: true },
  })
  if (!lead) notFound()

  const [linkedOrders, coachList, timeline] = await Promise.all([
    db.select().from(orders).where(eq(orders.leadId, id)).orderBy(desc(orders.createdAt)),
    db.select().from(coaches),
    db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityRef, `DEAL-${lead.dealNumber}`))
      .orderBy(desc(auditLogs.createdAt))
      .limit(50),
  ])

  const isWon = lead.status === 'completed'
  // A deal whose sale is already recorded must not offer "record sale" again
  // (it would ignore the price typed and close the deal undelivered).
  const recordedOrder = await db.query.orders.findFirst({ where: eq(orders.leadId, lead.id), columns: { id: true } })

  // Saved chats from closed tickets (this deal's and the same buyer's others).
  // Admin only: a chat can contain the login that was delivered.
  const admin = await sessionIsAdmin()
  const blitzOn = blitzEnabled()
  const transcripts: TranscriptView[] = admin
    ? (
        await db
          .select({
            id: ticketTranscripts.id,
            channelName: ticketTranscripts.channelName,
            leadId: ticketTranscripts.leadId,
            dealNumber: leads.dealNumber,
            messages: ticketTranscripts.messages,
            messageCount: ticketTranscripts.messageCount,
            closedAt: ticketTranscripts.closedAt,
          })
          .from(ticketTranscripts)
          .leftJoin(leads, eq(leads.id, ticketTranscripts.leadId))
          .where(
            lead.discordUserId
              ? or(eq(ticketTranscripts.leadId, id), eq(ticketTranscripts.buyerDiscordId, lead.discordUserId))
              : eq(ticketTranscripts.leadId, id)
          )
          .orderBy(desc(ticketTranscripts.closedAt))
          .limit(20)
      ).map((tr) => ({ ...tr, messages: (tr.messages as SavedMessage[]) ?? [] }))
    : []

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/tickets', label: t('Tickets') }}
        marker={`DEAL-${lead.dealNumber}`}
        title={lead.discordUsername}
        meta={
          <span className="inline-flex items-center gap-2">
            <LeadStatusBadge status={lead.status} />
            <span>{t('Opened {date}', { date: fmtDate(lead.createdAt, lang) })}</span>
          </span>
        }
        action={
          !isWon && !recordedOrder ? (
            <ConvertToOrderDialog
              leadId={lead.id}
              coaches={coachList}
              defaultPackage={lead.interest ?? ''}
              defaultPriceDollars={lead.budgetCents != null ? (lead.budgetCents / 100).toString() : ''}
              defaultMethod={lead.paymentMethod}
            />
          ) : undefined
        }
      />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Details')}</CardTitle>
          </CardHeader>
          <CardContent>
            <Field label={t('Source')} value={t(titleCase(lead.source))} />
            <Field
              label={t('Referral code')}
              value={
                lead.referralCode ? (
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                    {lead.referralCode}
                  </span>
                ) : (
                  NONE
                )
              }
            />
            <Field
              label={t('Coach')}
              value={
                lead.sourceCoach ? (
                  <span>
                    {lead.sourceCoach.name}
                    {lead.referralSource === 'link' ? (
                      <span className="ml-1 text-xs text-muted-foreground">{t('their link')}</span>
                    ) : null}
                    {lead.promoCodeUsed ? (
                      <span className="ml-1 font-mono text-xs text-muted-foreground">
                        {lead.promoCodeUsed}
                      </span>
                    ) : null}
                  </span>
                ) : (
                  <span className="text-muted-foreground">{t('No coach')}</span>
                )
              }
            />
            <Field
              label={t('Route')}
              value={
                lead.routeCategory ? (
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                    {lead.routeCategory}
                  </span>
                ) : (
                  NONE
                )
              }
            />
            <Field label={t('Interest')} value={lead.interest} />
            <Field
              label={t('Budget')}
              value={lead.budgetCents != null ? formatCents(lead.budgetCents) : NONE}
            />
            <Field
              label={t('Ticket')}
              value={
                lead.ticketLink ? (
                  <a href={lead.ticketLink} target="_blank" rel="noreferrer" className="underline">
                    {t('Open in Discord')}
                  </a>
                ) : (
                  NONE
                )
              }
            />
            <Field
              label={t('Assigned worker')}
              value={
                <span className="flex items-center gap-2">
                  {lead.assignedRep?.displayName ?? lead.assignedRep?.email ?? (
                    <span className="text-muted-foreground">{t('Nobody yet')}</span>
                  )}
                  <ClaimButton leadId={lead.id} assigned={lead.assignedRepId} />
                </span>
              }
            />
            <Field
              label={t('Payment')}
              value={
                lead.paymentMethod ? (
                  <span className="flex flex-col items-end gap-0.5">
                    <span>
                      {t(paymentMethodLabel(lead.paymentMethod))}
                      {lead.paymentLink ? (
                        <>
                          {' · '}
                          <a href={lead.paymentLink} target="_blank" rel="noreferrer" className="underline">
                            {t('checkout link')}
                          </a>
                        </>
                      ) : null}
                    </span>
                    {lead.paymentRef ? (
                      <span className="font-mono text-xs text-muted-foreground">{lead.paymentRef}</span>
                    ) : lead.paymentMethod === 'crypto' && lead.status === 'waiting_payment' ? (
                      <span className="text-xs text-muted-foreground">{t('Waiting for the transfer')}</span>
                    ) : null}
                  </span>
                ) : (
                  <span className="text-muted-foreground">{t('Not chosen yet')}</span>
                )
              }
            />
            <Field label={t('Created')} value={fmtDate(lead.createdAt, lang)} />
            <Separator className="my-3" />
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">{t('Email (for Stripe match)')}</div>
              <LeadEmail leadId={lead.id} email={lead.email ?? ''} />
            </div>
            {admin && blitzOn && !recordedOrder && !['payment_received', 'fulfillment', 'completed'].includes(lead.status) && (
              <>
                <Separator className="my-3" />
                <div className="space-y-2">
                  <div className="text-sm text-muted-foreground">{t('Blitz card link (any amount)')}</div>
                  <BlitzLinkForm
                    leadId={lead.id}
                    defaultDollars={lead.blitzAmountCents ? (lead.blitzAmountCents / 100).toString() : ''}
                  />
                </div>
              </>
            )}
            <Separator className="my-3" />
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">{t('Status')}</div>
              <LeadStatusChanger leadId={lead.id} status={lead.status} />
              {isWon && (
                <p className="text-xs text-muted-foreground">
                  {t('This sale is done and its order is saved below.')}
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('Notes')}</CardTitle>
            </CardHeader>
            <CardContent>
              <LeadNotes leadId={lead.id} notes={lead.notes ?? ''} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('Orders')}</CardTitle>
            </CardHeader>
            <CardContent>
              {linkedOrders.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('No orders yet.')}</p>
              ) : (
                <ul className="space-y-2">
                  {linkedOrders.map((o) => (
                    <li key={o.id} className="flex items-center justify-between gap-3 text-sm">
                      <Link href={`/orders/${o.id}`} className="hover:underline">
                        {o.package}
                      </Link>
                      <span className="flex items-center gap-2">
                        <span className="tabular-nums">{formatCents(o.priceCents)}</span>
                        <OrderStatusBadge status={o.status} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('Timeline')}</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="space-y-3">
                {timeline.map((e) => (
                  <li key={e.id} className="flex gap-3 text-sm">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
                    <div>
                      <p>{e.summary}</p>
                      <p className="text-xs text-muted-foreground">
                        {fmtDateTime(e.createdAt, lang)}
                        {e.actorRole ? ` · ${t(titleCase(e.actorRole))}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
                <li className="flex gap-3 text-sm">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/40" />
                  <div>
                    <p>{t('Deal created')}</p>
                    <p className="text-xs text-muted-foreground">
                      {fmtDateTime(lead.createdAt, lang)}
                    </p>
                  </div>
                </li>
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>

      {transcripts.length > 0 && <TicketTranscripts items={transcripts} currentLeadId={lead.id} hasOpenTicket={!!lead.discordChannelId} />}
    </div>
  )
}
