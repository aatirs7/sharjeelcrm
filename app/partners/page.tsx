import Link from 'next/link'
import { desc, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { partnerContent, partnerResources, partnerRewards, partnerTasks, reps } from '@/lib/db/schema'
import { statusLabel, tierLabel } from '@/lib/partners/labels'
import { attentionFor, monthProgress, nyMonth, partnerRows, type PartnerRow } from '@/lib/partners/core'
import { getT } from '@/lib/i18n/server'
import { formatCents } from '@/lib/money'
import { hasCapability } from '@/lib/auth'
import { PageHeader } from '@/components/page-header'
import { MetricCard } from '@/components/dashboard/metric-card'
import { ContentReview, type ReviewItem } from '@/components/partners/content-review'
import { RewardsBoard, type RewardRow } from '@/components/partners/rewards-board'
import { TaskBoard, type TaskRow } from '@/components/partners/task-board'
import { ResourceManager, type ResourceRow } from '@/components/partners/resource-manager'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

const TABS = ['partners', 'content', 'rewards', 'payments', 'tasks', 'resources'] as const
type Tab = (typeof TABS)[number]

const STATUS_TONE: Record<string, string> = {
  active: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  onboarding: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  new: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  needs_attention: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  inactive: 'bg-muted text-muted-foreground',
  contract_expired: 'bg-red-500/12 text-red-700 dark:text-red-300',
  paused: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  banned: 'bg-red-500/12 text-red-700 dark:text-red-300',
}

export default async function PartnerHubPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string; status?: string; tier?: string; month?: string }> }) {
  const sp = await searchParams
  const tab: Tab = (TABS as readonly string[]).includes(sp.tab ?? '') ? (sp.tab as Tab) : 'partners'
  const t = await getT()
  const month = nyMonth()
  const rows = await partnerRows(month)
  const attention = attentionFor(rows)
  const canPay = await hasCapability('payouts')
  const caps = (await Promise.all((['coaches', 'leaderboard', 'partners'] as const).map(async (c) => ((await hasCapability(c)) ? c : null)))).filter(Boolean) as string[]
  const { day, days } = monthProgress()
  // Rewards can be settled for this month and the two before it.
  const rewardMonths = [0, 1, 2].map((k) => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 - k, 15)); return d.toISOString().slice(0, 7) })
  const rewardMonth = rewardMonths.includes(sp.month ?? '') ? sp.month! : month

  const active = rows.filter((r) => r.accessStatus === 'active')
  const pendingContent = rows.reduce((s, r) => s + r.contentPending, 0)
  const ready = rows.reduce((s, r) => s + r.readyCents, 0)
  const requests = rows.filter((r) => r.payoutRequestPendingCents > 0)
  const sellingThisMonth = rows.filter((r) => r.salesThisMonth > 0).length
  const monthLabel = new Date(`${month}-15T12:00:00Z`).toLocaleDateString(t('en-US'), { month: 'long', year: 'numeric', timeZone: 'UTC' })

  return (
    <div className="space-y-6">
      <PageHeader
        marker={t('partner hub')}
        title={t('Partner Hub')}
        meta={t('{n} partners · {month}, day {day} of {days}', { n: rows.length, month: monthLabel, day, days })}
        action={canPay ? <a href="/api/export?type=partners" className="rounded-lg border px-3 py-1.5 text-sm font-medium hover:bg-muted">{t('Export CSV')}</a> : undefined}
      />

      <div className="flex flex-wrap items-center justify-center gap-2">
        {[
          { href: '/coaches', label: t('Coaches'), hint: t('Promo codes, logins, commission'), cap: 'coaches' as const },
          { href: '/content', label: t('Coach posts'), hint: t('Coach posts and how they performed'), cap: 'coaches' as const },
          { href: '/leaderboard', label: t('Leaderboard'), hint: t('Top coaches by buyers'), cap: 'leaderboard' as const },
          { href: '/outreach', label: t('Outreach'), hint: t('Find new partners. Under construction'), cap: 'partners' as const, soon: true },
        ]
          .filter((l) => caps.includes(l.cap))
          .map((l) => (
            <Link key={l.href} href={l.href} title={l.hint} className="group flex items-center gap-2 rounded-xl border bg-card px-4 py-2 text-sm font-medium transition hover:border-primary/40 hover:bg-primary/5">
              {l.label}
              {l.soon && <span className="rounded-full bg-amber-500/15 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">{t('soon')}</span>}
              <span className="text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary">→</span>
            </Link>
          ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <MetricCard label={t('Active partners')} value={active.length} sub={t('{n} with sales this month', { n: sellingThisMonth })} />
        <MetricCard label={t('Needs attention')} value={new Set(attention.map((a) => a.partnerId)).size} sub={t('{n} things to do', { n: attention.length })} />
        <MetricCard label={t('Videos to review')} value={pendingContent} sub={t('submitted by partners')} />
        <MetricCard label={t('Ready to pay')} value={canPay ? formatCents(ready) : '·'} sub={t('commission past the 7-day hold')} />
        <MetricCard label={t('Payout requests')} value={requests.length} sub={requests.length ? t('waiting for you') : t('none waiting')} />
      </div>

      <nav className="flex flex-wrap items-center justify-center gap-1 border-b border-border/60 pb-3">
        {TABS.map((k) => (
          <Link
            key={k}
            href={`/partners?tab=${k}`}
            className={cn('rounded-lg px-3 py-1.5 text-sm font-medium capitalize transition-colors', tab === k ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}
          >
            {t(k)}
            {k === 'content' && pendingContent > 0 && <span className="ml-1.5 rounded-full bg-primary/15 px-1.5 text-xs text-primary">{pendingContent}</span>}
          </Link>
        ))}
      </nav>

      {tab === 'partners' && <PartnersTab rows={rows} attention={attention} sp={sp} canPay={canPay} t={t} />}
      {tab === 'content' && <ContentReview items={await reviewItems(rows)} />}
      {tab === 'rewards' && <RewardsBoard month={rewardMonth} months={rewardMonths} canApprove={canPay} rows={await rewardRows(rewardMonth === month ? rows : await partnerRows(rewardMonth), rewardMonth)} />}
      {tab === 'payments' && <PaymentsTab rows={rows} canPay={canPay} t={t} />}
      {tab === 'tasks' && <TaskBoard tasks={await taskRows(rows)} partners={rows.map((r) => ({ id: r.id, name: r.name }))} staff={await staffList()} />}
      {tab === 'resources' && <ResourceManager items={await resourceRows()} />}
    </div>
  )
}

type T = Awaited<ReturnType<typeof getT>>

function PartnersTab({ rows, attention, sp, canPay, t }: { rows: PartnerRow[]; attention: ReturnType<typeof attentionFor>; sp: { q?: string; status?: string; tier?: string }; canPay: boolean; t: T }) {
  const q = (sp.q ?? '').toLowerCase().trim()
  const list = rows
    .filter((r) => !q || r.name.toLowerCase().includes(q) || (r.promoCode ?? '').toLowerCase().includes(q))
    .filter((r) => !sp.status || (sp.status === 'paused' || sp.status === 'banned' ? r.accessStatus === sp.status : r.hubStatus === sp.status && r.accessStatus === 'active'))
    .filter((r) => !sp.tier || r.tier === sp.tier)
    .sort((a, b) => b.salesThisMonth - a.salesThisMonth || b.salesAllTime - a.salesAllTime || a.name.localeCompare(b.name))
  const flagged = new Map<string, number>()
  for (const a of attention) flagged.set(a.partnerId, (flagged.get(a.partnerId) ?? 0) + 1)
  return (
    <div className="space-y-6">
      {attention.length > 0 && (
        <section className="mx-auto max-w-4xl space-y-2">
          <div className="text-center font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">{'//'} {t('needs attention')}</div>
          <div className="divide-y rounded-xl border bg-card">
            {attention.slice(0, 12).map((a, i) => (
              <Link key={i} href={`/partners/${a.partnerId}`} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-muted/40">
                <span className={cn('size-2 shrink-0 rounded-full', a.priority <= 2 ? 'bg-red-500' : a.priority <= 4 ? 'bg-amber-500' : 'bg-sky-500')} />
                <span className="font-medium">{a.partner}</span>
                <span className="text-muted-foreground">{t(a.detail, a.values)}</span>
              </Link>
            ))}
          </div>
          {attention.length > 12 && <p className="text-center text-xs text-muted-foreground">{t('and {n} more on the partner pages', { n: attention.length - 12 })}</p>}
        </section>
      )}

      <form className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-2" action="/partners">
        <input type="hidden" name="tab" value="partners" />
        <input name="q" defaultValue={sp.q ?? ''} placeholder={t('Search name or promo code…')} aria-label={t('Search partners')} className="h-9 w-64 rounded-md border bg-background px-3 text-sm" />
        <select name="status" defaultValue={sp.status ?? ''} aria-label={t('Status')} className="h-9 rounded-md border bg-background px-2 text-sm">
          <option value="">{t('All statuses')}</option>
          {['new', 'onboarding', 'active', 'needs_attention', 'inactive', 'contract_expired', 'paused', 'banned'].map((s) => (
            <option key={s} value={s}>
              {t(statusLabel(s))}
            </option>
          ))}
        </select>
        <select name="tier" defaultValue={sp.tier ?? ''} aria-label={t('Tier')} className="h-9 rounded-md border bg-background px-2 text-sm">
          <option value="">{t('All tiers')}</option>
          {['affiliate', 'creator', 'premium', 'strategic'].map((s) => (
            <option key={s} value={s}>
              {t(tierLabel(s))}
            </option>
          ))}
        </select>
        <button className="h-9 rounded-md border px-3 text-sm hover:bg-muted">{t('Filter')}</button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[860px] text-sm">
          <thead>
            <tr className="border-b text-left font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              <th className="px-4 py-3">{t('Partner')}</th>
              <th className="px-3 py-3">{t('Status')}</th>
              <th className="px-3 py-3">{t('Tier')}</th>
              <th className="px-3 py-3 text-right">{t('Sales (month)')}</th>
              <th className="px-3 py-3 text-right">{t('Sales (all)')}</th>
              <th className="px-3 py-3 text-right">{t('Videos')}</th>
              {canPay && <th className="px-3 py-3 text-right">{t('Ready to pay')}</th>}
              <th className="px-3 py-3 text-right">{t('Login')}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => {
              const status = r.accessStatus === 'active' ? r.hubStatus : r.accessStatus
              return (
                <tr key={r.id} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="px-4 py-3">
                    <Link href={`/partners/${r.id}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    <div className="font-mono text-xs text-muted-foreground">
                      {r.promoCode ?? t('no code')}
                      {canPay && r.commissionPerSaleCents !== 10000 && ` · ${formatCents(r.commissionPerSaleCents)}/${t('sale')}`}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <span className={cn('rounded-full px-2 py-0.5 text-xs', STATUS_TONE[status] ?? 'bg-muted')}>{t(statusLabel(status))}</span>
                    {flagged.get(r.id) ? <span className="ml-1.5 text-xs text-amber-600">● {flagged.get(r.id)}</span> : null}
                  </td>
                  <td className="px-3 py-3 text-muted-foreground">{t(tierLabel(r.tier))}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.salesThisMonth || <span className="text-muted-foreground">0</span>}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.salesAllTime}</td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {r.requirement > 0 ? `${r.contentThisMonth}/${r.requirement}` : <span className="text-muted-foreground">{r.contentThisMonth || t('None')}</span>}
                  </td>
                  {canPay && <td className="px-3 py-3 text-right tabular-nums">{r.readyCents ? formatCents(r.readyCents) : <span className="text-muted-foreground">$0</span>}</td>}
                  <td className="px-3 py-3 text-right text-xs text-muted-foreground">{r.hasLogin ? t('Can log in') : t('No login yet')}</td>
                </tr>
              )
            })}
            {!list.length && (
              <tr>
                <td colSpan={8} className="py-10 text-center text-muted-foreground">
                  {t('No partners match these filters.')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function PaymentsTab({ rows, canPay, t }: { rows: PartnerRow[]; canPay: boolean; t: T }) {
  if (!canPay) return <p className="mx-auto max-w-xl rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">{t('Only people with payout access can see payments.')}</p>
  const list = rows.filter((r) => r.readyCents || r.holdCents || r.payoutRequestPendingCents).sort((a, b) => b.payoutRequestPendingCents - a.payoutRequestPendingCents || b.readyCents - a.readyCents)
  const sum = (f: (r: PartnerRow) => number) => formatCents(rows.reduce((s, r) => s + f(r), 0))
  const now = new Date().getTime()
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label={t('In the 7-day hold')} value={sum((r) => r.holdCents)} sub={t('not payable yet')} />
        <MetricCard label={t('Ready to pay')} value={sum((r) => r.readyCents)} sub={t('approved, not paid')} />
        <MetricCard label={t('Paid to date')} value={sum((r) => r.paidCents)} sub={t('all partners')} />
      </div>
      <p className="text-center text-sm text-muted-foreground">
        {t('The CRM never sends money. Pay the partner your usual way, then record it on the Payouts page so their commissions show as paid.')}{' '}
        <Link href="/payouts" className="underline">
          {t('Open Payouts')}
        </Link>
      </p>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b text-left font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              <th className="px-4 py-3">{t('Partner')}</th>
              <th className="px-3 py-3 text-right">{t('Asked for')}</th>
              <th className="px-3 py-3 text-right">{t('Ready to pay')}</th>
              <th className="px-3 py-3 text-right">{t('Waiting since')}</th>
              <th className="px-3 py-3 text-right">{t('In hold')}</th>
              <th className="px-3 py-3 text-right">{t('Paid to date')}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => {
              const since = r.payoutRequestSince ?? r.readySince
              const daysWaiting = since ? Math.floor((now - since.getTime()) / 86_400_000) : null
              return (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="px-4 py-3">
                    <Link href={`/partners/${r.id}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    <div className="font-mono text-xs text-muted-foreground">{r.promoCode}</div>
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{r.payoutRequestPendingCents ? <span className="font-medium text-amber-600">{formatCents(r.payoutRequestPendingCents)}</span> : ''}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatCents(r.readyCents)}</td>
                  <td className={cn('px-3 py-3 text-right tabular-nums', daysWaiting != null && daysWaiting > 7 && 'text-red-600')}>{daysWaiting != null && r.readyCents ? t('{n} days', { n: daysWaiting }) : ''}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{formatCents(r.holdCents)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{formatCents(r.paidCents)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

async function reviewItems(rows: PartnerRow[]): Promise<ReviewItem[]> {
  const name = new Map(rows.map((r) => [r.id, r.name]))
  const items = await db.select().from(partnerContent).orderBy(desc(partnerContent.createdAt)).limit(200)
  return items.map((c) => ({
    id: c.id,
    partnerId: c.coachId,
    partner: name.get(c.coachId) ?? '',
    platform: c.platform,
    url: c.url,
    publishedOn: c.publishedOn,
    description: c.description,
    campaign: c.campaign,
    status: c.status,
    feedback: c.feedback,
    submittedAt: c.createdAt.toISOString(),
    submittedBy: c.submittedBy,
  }))
}

async function rewardRows(rows: PartnerRow[], month: string): Promise<RewardRow[]> {
  const rewards = await db.select().from(partnerRewards).where(eq(partnerRewards.month, month))
  const byCoach = new Map(rewards.map((r) => [r.coachId, r]))
  return rows
    .filter((r) => r.rewardEligible || byCoach.has(r.id))
    .map((r) => {
      const w = byCoach.get(r.id)
      return { partnerId: r.id, partner: r.name, target: r.requirement, done: r.contentThisMonth, status: w?.status ?? null, package: w?.package ?? null, approvedBy: w?.approvedBy ?? null }
    })
    .sort((a, b) => b.done / Math.max(1, b.target) - a.done / Math.max(1, a.target))
}

async function taskRows(rows: PartnerRow[]): Promise<TaskRow[]> {
  const name = new Map(rows.map((r) => [r.id, r.name]))
  const list = await db.select().from(partnerTasks).orderBy(partnerTasks.status, partnerTasks.dueOn).limit(300)
  const repIds = [...new Set(list.map((x) => x.assigneeRepId).filter((x): x is string => !!x))]
  const repRows = repIds.length ? await db.select({ id: reps.id, name: reps.displayName }).from(reps).where(inArray(reps.id, repIds)) : []
  const repName = new Map(repRows.map((r) => [r.id, r.name ?? r.id]))
  return list.map((x) => ({
    id: x.id,
    title: x.title,
    description: x.description,
    partnerId: x.coachId,
    partner: x.coachId ? name.get(x.coachId) ?? '' : null,
    assignee: x.assigneeRepId ? repName.get(x.assigneeRepId) ?? x.assigneeRepId : null,
    assigneeRepId: x.assigneeRepId,
    priority: x.priority,
    dueOn: x.dueOn,
    status: x.status,
  }))
}

async function staffList() {
  const rows = await db.select({ id: reps.id, name: reps.displayName }).from(reps).where(eq(reps.active, true))
  return rows.map((r) => ({ id: r.id, name: r.name ?? r.id }))
}

async function resourceRows(): Promise<ResourceRow[]> {
  const rows = await db.select().from(partnerResources).orderBy(partnerResources.sortOrder, partnerResources.createdAt)
  return rows.map((r) => ({ id: r.id, title: r.title, kind: r.kind, body: r.body, url: r.url, visible: r.visible, sortOrder: r.sortOrder }))
}

