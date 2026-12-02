import { desc, ne } from 'drizzle-orm'
import { db } from '@/lib/db'
import { fraudFlags } from '@/lib/db/schema'
import { titleCase } from '@/lib/labels'
import { fmtDateTime } from '@/lib/dates'
import { getLang } from '@/lib/i18n/server'
import { makeT } from '@/lib/i18n/core'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { PageHeader } from '@/components/page-header'
import { FraudActions } from '@/components/fraud/fraud-actions'

export const dynamic = 'force-dynamic'

const TYPE_LABEL: Record<string, string> = {
  self_referral: 'Self-referral',
  duplicate_id: 'Duplicate Discord id',
  rapid_referrals: 'Rapid referrals',
  repeat_refunder: 'Repeat refunder',
  attribution_churn: 'Attribution churn',
}

export default async function FraudPage() {
  const lang = await getLang()
  const t = makeT(lang)
  const open = await db
    .select()
    .from(fraudFlags)
    .where(ne(fraudFlags.status, 'dismissed'))
    .orderBy(desc(fraudFlags.createdAt))
    .limit(200)

  return (
    <div className="space-y-5">
      <PageHeader
        marker={t('fraud')}
        title={t('Fraud review')}
        meta={t('{count} open', { count: open.filter((f) => f.status === 'open').length })}
      />

      <p className="mx-auto max-w-2xl text-center text-sm text-muted-foreground">
        {t('Flags are warnings for review, never automatic bans. Updated daily.')}
      </p>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('When')}</TableHead>
              <TableHead>{t('Type')}</TableHead>
              <TableHead>{t('Detail')}</TableHead>
              <TableHead>{t('Status')}</TableHead>
              <TableHead className="text-right">{t('Action')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {open.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                  {t('Nothing flagged. All clear.')}
                </TableCell>
              </TableRow>
            )}
            {open.map((f) => (
              <TableRow key={f.id}>
                <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">{fmtDateTime(f.createdAt, lang)}</TableCell>
                <TableCell className="text-sm font-medium">{t(TYPE_LABEL[f.type] ?? titleCase(f.type))}</TableCell>
                <TableCell className="text-sm">{f.detail}</TableCell>
                <TableCell>
                  <span className={f.status === 'open' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}>
                    {t(titleCase(f.status))}
                  </span>
                </TableCell>
                <TableCell>{f.status === 'open' ? <FraudActions id={f.id} /> : null}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
