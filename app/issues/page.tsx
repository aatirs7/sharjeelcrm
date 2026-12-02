import Link from 'next/link'
import { desc, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { issues, replacementStatus as replEnum } from '@/lib/db/schema'
import { titleCase } from '@/lib/labels'
import { cn } from '@/lib/utils'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { IssuesFilters } from '@/components/issues/issues-filters'
import { IssueActions } from '@/components/issues/issue-actions'
import { PageHeader } from '@/components/page-header'
import { ShowMore } from '@/components/show-more'
import { fmtDate } from '@/lib/dates'
import { getLang } from '@/lib/i18n/server'
import { makeT } from '@/lib/i18n/core'
import { parseLimit, showingMeta } from '@/lib/list-limit'

export const dynamic = 'force-dynamic'

export default async function IssuesPage({
  searchParams,
}: {
  searchParams: Promise<{ replacement?: string; open?: string; limit?: string }>
}) {
  const params = await searchParams
  const lang = await getLang()
  const t = makeT(lang)
  const { replacement } = params
  const limit = parseLimit(params.limit)

  const where =
    replacement && replEnum.enumValues.includes(replacement as never)
      ? eq(issues.replacementStatus, replacement as (typeof replEnum.enumValues)[number])
      : undefined

  const [rows, [{ total }]] = await Promise.all([
    db.query.issues.findMany({
      where,
      orderBy: [desc(issues.openedAt)],
      with: { order: { with: { customer: true } } },
      limit,
    }),
    db.select({ total: sql<number>`count(*)::int` }).from(issues).where(where),
  ])

  return (
    <div className="space-y-5">
      <PageHeader marker={t('issues')} title={t('Issues')} meta={showingMeta(rows.length, total, t)} />

      <IssuesFilters replacement={replacement ?? 'all'} />

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('Order')}</TableHead>
              <TableHead>{t('Type')}</TableHead>
              <TableHead>{t('Opened')}</TableHead>
              <TableHead>{t('In warranty')}</TableHead>
              <TableHead>{t('Replacement')}</TableHead>
              <TableHead className="text-right">{t('Actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                  {t('No issues match these filters.')}
                </TableCell>
              </TableRow>
            )}
            {rows.map((iss) => (
              <TableRow key={iss.id} className={cn(iss.resolvedAt && 'opacity-60')}>
                <TableCell className="font-medium">
                  <Link href={`/orders/${iss.orderId}`} className="hover:underline">
                    {iss.order?.package}
                  </Link>
                  <div className="text-xs text-muted-foreground">
                    {iss.order?.customer?.discordUsername}
                  </div>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {iss.issueType ? t(titleCase(iss.issueType)) : <span className="text-muted-foreground/60">{t('None')}</span>}
                </TableCell>
                <TableCell className="text-muted-foreground text-sm">
                  {fmtDate(iss.openedAt, lang)}
                </TableCell>
                <TableCell className="text-sm">
                  {iss.warrantyValidAtOpen == null ? (
                    <span className="text-muted-foreground/60">{t('Unknown')}</span>
                  ) : iss.warrantyValidAtOpen ? (
                    <span className="text-emerald-600 dark:text-emerald-400">{t('Valid')}</span>
                  ) : (
                    <span className="text-rose-600 dark:text-rose-400">{t('Expired')}</span>
                  )}
                </TableCell>
                <TableCell>
                  {iss.resolvedAt ? (
                    <span className="text-emerald-600 dark:text-emerald-400 text-sm">{t('Resolved')}</span>
                  ) : (
                    t(titleCase(iss.replacementStatus))
                  )}
                </TableCell>
                <TableCell>
                  <IssueActions
                    issueId={iss.id}
                    replacementStatus={iss.replacementStatus}
                    resolved={!!iss.resolvedAt}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ShowMore path="/issues" params={params} limit={limit} total={total} />
    </div>
  )
}
