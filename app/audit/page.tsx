import Link from 'next/link'
import { desc, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { auditLogs, leads } from '@/lib/db/schema'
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

export const dynamic = 'force-dynamic'

/** Plain-words names for the action codes the app writes. */
const ACTION_LABELS: Record<string, string> = {
  'deal.status': 'Deal status',
  'deal.claim': 'Deal claimed',
  'deal.delivered': 'Deal delivered',
  'deal.completed': 'Deal completed',
  'ticket.chat_restored': 'Ticket chat restored',
  'referral.change': 'Referral changed',
  'coach.status': 'Coach status',
  'coach.login_code': 'Coach login code',
  'worker.create': 'Worker added',
  'worker.role': 'Worker role',
  'worker.login_code': 'Worker login code',
  'commission.sweep': 'Commissions approved',
  'payout.paid': 'Payout sent',
  'payout_request.approve': 'Payout request approved',
  'payout_request.reject': 'Payout request rejected',
  'fraud.review': 'Fraud flag reviewed',
  'settings.rewards': 'Rewards settings',
  'settings.repeat': 'Repeat buyer settings',
  'settings.permissions': 'Permissions',
  'settings.ops_key': 'Operations key',
  'settings.ops': 'Operations settings',
  'settings.crypto': 'Crypto settings',
  'settings.card_links': 'Card link settings',
  'settings.bot_avatar': 'Bot picture',
  'ops.reply_sent': 'Reply sent',
  'blitz.withdrawal': 'Blitz withdrawal',
  'blitz.ledger_delete': 'Blitz entry deleted',
  'blitz.fee': 'Blitz fee',
  'blitz.balance_check': 'Blitz balance check',
}

function actionLabel(action: string): string {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action]
  const dot = action.indexOf('.')
  return titleCase(dot >= 0 ? action.slice(dot + 1) : action)
}

function dealNumberOf(ref: string | null): number | null {
  const m = ref?.match(/^DEAL-(\d+)$/)
  return m ? Number(m[1]) : null
}

export default async function AuditPage() {
  const lang = await getLang()
  const t = makeT(lang)
  const rows = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(300)

  // One lookup for every DEAL-xxxx ref on screen, so each can link to its ticket.
  const dealNumbers = [...new Set(rows.map((r) => dealNumberOf(r.entityRef)).filter((n): n is number => n != null))]
  const dealLeads = dealNumbers.length
    ? await db
        .select({ id: leads.id, dealNumber: leads.dealNumber })
        .from(leads)
        .where(inArray(leads.dealNumber, dealNumbers))
    : []
  const leadByDeal = new Map(dealLeads.map((l) => [l.dealNumber, l.id]))

  return (
    <div className="space-y-5">
      <PageHeader marker={t('audit')} title={t('Audit log')} meta={t('{count} recent events', { count: rows.length })} />

      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('When')}</TableHead>
              <TableHead>{t('Actor')}</TableHead>
              <TableHead>{t('Action')}</TableHead>
              <TableHead>{t('Ref')}</TableHead>
              <TableHead>{t('Summary')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                  {t('No audit events yet.')}
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => {
              const dealNumber = dealNumberOf(r.entityRef)
              const leadId = dealNumber != null ? leadByDeal.get(dealNumber) : undefined
              return (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                    {fmtDateTime(r.createdAt, lang)}
                  </TableCell>
                  <TableCell className="text-xs">{t(titleCase(r.actorRole ?? 'system'))}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs" title={r.action}>
                    {t(actionLabel(r.action))}
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                    {leadId ? (
                      <Link href={`/tickets/${leadId}`} className="hover:text-foreground hover:underline">
                        {r.entityRef}
                      </Link>
                    ) : (
                      r.entityRef ?? <span className="font-sans text-muted-foreground/60">{t('None')}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">{r.summary}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
