import Link from 'next/link'
import { and, desc, eq, ilike, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import {
  leads,
  reps,
  products,
  leadStatus as leadStatusEnum,
  leadSource as leadSourceEnum,
  ticketType as ticketTypeEnum,
} from '@/lib/db/schema'
import { LeadStatusBadge, TicketTypeBadge } from '@/components/status-badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { LeadsFilters } from '@/components/leads/leads-filters'
import { LeadQuickAdd } from '@/components/leads/lead-quick-add'
import { TicketTypeTabs } from '@/components/tickets/type-tabs'
import { PageHeader } from '@/components/page-header'
import { ShowMore } from '@/components/show-more'
import { getSession } from '@/lib/auth'
import { fmtDateTime } from '@/lib/dates'
import { getLang, getT } from '@/lib/i18n/server'
import { parseLimit, showingMeta } from '@/lib/list-limit'

export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string
    rep?: string
    code?: string
    type?: string
    source?: string
    product?: string
    limit?: string
  }>
}) {
  const params = await searchParams
  const { status, rep, code, type, source, product } = params
  const limit = parseLimit(params.limit)
  const session = await getSession()
  const t = await getT()
  const lang = await getLang()
  const isWorker = session?.role === 'worker'

  const conditions = []
  if (status && leadStatusEnum.enumValues.includes(status as never)) {
    conditions.push(eq(leads.status, status as (typeof leadStatusEnum.enumValues)[number]))
  }
  if (type && ticketTypeEnum.enumValues.includes(type as never)) {
    conditions.push(eq(leads.ticketType, type as (typeof ticketTypeEnum.enumValues)[number]))
  }
  // Workers see only their own deals (spec §2/§45).
  if (isWorker && session?.repId) conditions.push(eq(leads.assignedRepId, session.repId))
  else if (rep) conditions.push(eq(leads.assignedRepId, rep))
  if (source && leadSourceEnum.enumValues.includes(source as never)) {
    conditions.push(eq(leads.source, source as (typeof leadSourceEnum.enumValues)[number]))
  }
  if (product) conditions.push(eq(leads.productId, product))
  if (code) conditions.push(ilike(leads.referralCode, `%${code}%`))

  const where = conditions.length ? and(...conditions) : undefined

  const [rows, [{ total }], repList, productList] = await Promise.all([
    db.query.leads.findMany({
      where,
      orderBy: [desc(leads.createdAt)],
      limit,
    }),
    db.select({ total: sql<number>`count(*)::int` }).from(leads).where(where),
    db.select().from(reps),
    db.select({ id: products.id, name: products.name }).from(products),
  ])

  return (
    <div className="space-y-5">
      <PageHeader
        marker={t('tickets')}
        title={t('Tickets')}
        meta={showingMeta(rows.length, total, t)}
        action={<LeadQuickAdd reps={repList} />}
      />

      <div className="flex justify-center">
        <TicketTypeTabs type={type ?? 'all'} />
      </div>

      <LeadsFilters
        reps={repList}
        status={status ?? 'all'}
        rep={rep ?? 'all'}
        code={code ?? ''}
        source={source ?? 'all'}
        product={product ?? 'all'}
        products={productList}
      />

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('Deal')}</TableHead>
              <TableHead>Discord</TableHead>
              <TableHead>{t('Type')}</TableHead>
              <TableHead>{t('Status')}</TableHead>
              <TableHead>{t('Code')}</TableHead>
              <TableHead>{t('Email')}</TableHead>
              <TableHead>{t('Interest')}</TableHead>
              <TableHead>{t('Created')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-muted-foreground py-8">
                  {t('No tickets match these filters.')}
                </TableCell>
              </TableRow>
            )}
            {rows.map((lead) => (
              <TableRow key={lead.id}>
                <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                  <Link href={`/tickets/${lead.id}`} className="block hover:underline">
                    DEAL-{lead.dealNumber}
                  </Link>
                </TableCell>
                <TableCell className="font-medium">
                  <Link href={`/tickets/${lead.id}`} className="block hover:underline">
                    {lead.discordUsername}
                  </Link>
                </TableCell>
                <TableCell>
                  {lead.ticketType ? (
                    <TicketTypeBadge type={lead.ticketType} />
                  ) : (
                    <span className="text-muted-foreground/60">{t('None')}</span>
                  )}
                </TableCell>
                <TableCell>
                  <Link href={`/tickets/${lead.id}`} className="block">
                    <LeadStatusBadge status={lead.status} />
                  </Link>
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {lead.referralCode ? (
                    <span className="rounded bg-muted px-1.5 py-0.5">{lead.referralCode}</span>
                  ) : (
                    <span className="text-muted-foreground/60">{t('None')}</span>
                  )}
                </TableCell>
                <TableCell className="max-w-[180px] truncate text-xs text-muted-foreground">
                  {lead.email ?? <span className="text-muted-foreground/60">{t('None')}</span>}
                </TableCell>
                <TableCell className="max-w-[240px] truncate text-muted-foreground">
                  {lead.interest ?? <span className="text-muted-foreground/60">{t('None')}</span>}
                </TableCell>
                <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                  {fmtDateTime(lead.createdAt, lang)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ShowMore path="/tickets" params={params} limit={limit} total={total} />
    </div>
  )
}
