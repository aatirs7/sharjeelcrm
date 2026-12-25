import { CopyLine } from '@/components/partners/copy-link'
import { partnerLink } from '@/lib/partners/link-rules'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { desc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { coaches, leads, partnerAgreementVersions, partnerContent, partnerFiles, partnerNotes, partnerProfiles, partnerRewards, partnerTasks, reps } from '@/lib/db/schema'
import { attentionFor, nyMonth, partnerRows } from '@/lib/partners/core'
import { statusLabel, tierLabel, REWARD_STATUS } from '@/lib/partners/labels'
import { getT } from '@/lib/i18n/server'
import { hasCapability } from '@/lib/auth'
import { opsAiAvailable } from '@/lib/ops/assistant-access'
import { formatCents } from '@/lib/money'
import { fmtDate, fmtDateTime } from '@/lib/dates'
import { PageHeader, SectionLabel } from '@/components/page-header'
import { MetricCard } from '@/components/dashboard/metric-card'
import { ProfileForm } from '@/components/partners/profile-form'
import { ContentReview } from '@/components/partners/content-review'
import { TaskBoard } from '@/components/partners/task-board'
import { AccessButtons, AddContentForm, MessageDrafter, NoteForm } from '@/components/partners/partner-actions'
import { cn } from '@/lib/utils'
import { partnerTrend } from '@/lib/partners/trend'
import { agreementDocument } from '@/lib/partners/agreement'
import { AgreementFile } from '@/components/partners/agreement-file'

export const dynamic = 'force-dynamic'

export default async function PartnerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const t = await getT()
  const coach = await db.query.coaches.findFirst({ where: eq(coaches.id, id) })
  if (!coach) notFound()
  const month = nyMonth()
  const [rows, profile, content, notes, rewards, tasks, staffRows, recentDeals, canPay, aiOn, trend] = await Promise.all([
    partnerRows(month),
    db.query.partnerProfiles.findFirst({ where: eq(partnerProfiles.coachId, id) }),
    db.select().from(partnerContent).where(eq(partnerContent.coachId, id)).orderBy(desc(partnerContent.createdAt)).limit(60),
    db.select().from(partnerNotes).where(eq(partnerNotes.coachId, id)).orderBy(desc(partnerNotes.createdAt)).limit(50),
    db.select().from(partnerRewards).where(eq(partnerRewards.coachId, id)).orderBy(desc(partnerRewards.month)).limit(12),
    db.select().from(partnerTasks).where(eq(partnerTasks.coachId, id)).orderBy(partnerTasks.status, partnerTasks.dueOn),
    db.select({ id: reps.id, name: reps.displayName }).from(reps).where(eq(reps.active, true)),
    db.select().from(leads).where(eq(leads.sourceCoachId, id)).orderBy(desc(leads.createdAt)).limit(10),
    hasCapability('payouts'),
    opsAiAvailable(),
    partnerTrend(id),
  ])
  const [versions, files] = await Promise.all([
    db.select().from(partnerAgreementVersions).where(eq(partnerAgreementVersions.coachId, id)).orderBy(desc(partnerAgreementVersions.version)).limit(30),
    db
      .select({ id: partnerFiles.id, fileName: partnerFiles.fileName, sizeBytes: partnerFiles.sizeBytes, createdAt: partnerFiles.createdAt })
      .from(partnerFiles)
      .where(eq(partnerFiles.coachId, id)),
  ])
  const fileById = new Map(files.map((f) => [f.id, f]))
  const currentFile = profile?.agreementFileId ? fileById.get(profile.agreementFileId) ?? null : null
  const doc = agreementDocument(profile)
  const r = rows.find((x) => x.id === id)!
  const attention = attentionFor([r])
  const staff = staffRows.map((s) => ({ id: s.id, name: s.name ?? s.id }))
  const status = coach.status === 'active' ? r.hubStatus : coach.status
  const conversion = r.referralsAllTime ? Math.round((r.salesAllTime / r.referralsAllTime) * 100) : null

  return (
    <div className="space-y-8">
      <PageHeader
        back={{ href: '/partners', label: t('partner hub') }}
        marker={coach.promoCode ?? t('partner')}
        title={r.name}
        meta={[t(statusLabel(status)), t(tierLabel(r.tier)), r.hasLogin ? t('Can log in') : t('No login yet'), ...(canPay ? [`${formatCents(r.commissionPerSaleCents)} ${t('per sale')}`] : [])].join(' · ')}
        action={<AccessButtons coachId={id} access={coach.status} />}
      />

      {partnerLink(coach) && (
        <div className="mx-auto max-w-xl space-y-3 rounded-xl border bg-card p-4">
          <CopyLine label={t('Partner link')} value={partnerLink(coach)} copy={`https://${partnerLink(coach)}`} />
          <CopyLine label={t('Promo code')} value={coach.promoCode} />
          <p className="text-xs text-muted-foreground">{t('{n} link clicks', { n: coach.referralClicks })}</p>
        </div>
      )}

      {attention.length > 0 && (
        <div className="mx-auto max-w-3xl space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          {attention.map((a, i) => (
            <p key={i} className="text-sm">
              ● {t(a.detail, a.values)}
            </p>
          ))}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label={t('Sales this month')} value={r.salesThisMonth} sub={t('{n} all time', { n: r.salesAllTime })} />
        <MetricCard label={t('Referred tickets')} value={r.referralsAllTime} sub={conversion != null ? t('{n}% bought', { n: conversion }) : t('none yet')} />
        <MetricCard label={t('Videos this month')} value={r.requirement ? `${r.contentThisMonth}/${r.requirement}` : r.contentThisMonth} sub={r.contentPending ? t('{n} waiting for review', { n: r.contentPending }) : t('approved')} />
        {canPay ? (
          <MetricCard label={t('Ready to pay')} value={formatCents(r.readyCents)} sub={t('{hold} in hold · {paid} paid', { hold: formatCents(r.holdCents), paid: formatCents(r.paidCents) })} />
        ) : (
          <MetricCard label={t('Monthly reward')} value={r.rewardThisMonth ? t(REWARD_STATUS[r.rewardThisMonth] ?? r.rewardThisMonth) : t('None')} />
        )}
      </div>

      <section className="space-y-3">
        <SectionLabel>{t('last 6 months')}</SectionLabel>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {trend.map((m) => (
            <div key={m.month} className="rounded-lg border bg-card p-3 text-center text-xs">
              <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                {new Date(`${m.month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })}
              </div>
              <div className="mt-1 text-lg font-semibold tabular-nums">{m.sales}</div>
              <div className="text-muted-foreground">{t('sales')}</div>
              <div className="mt-1 text-muted-foreground">{t('{n} tickets', { n: m.tickets })} · {t('{n} videos', { n: m.videos })}</div>
              {canPay && <div className="mt-1 tabular-nums">{formatCents(m.commissionCents)}</div>}
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <div className="rounded-xl border bg-card p-5">
            <ProfileForm
              coachId={id}
              staff={staff}
              canEditCommission={canPay}
              initial={{
                fullName: profile?.fullName ?? '',
                email: profile?.email ?? '',
                country: profile?.country ?? '',
                businessName: profile?.businessName ?? '',
                category: profile?.category ?? '',
                hubStatus: profile?.hubStatus ?? 'active',
                partnerTier: profile?.partnerTier ?? 'affiliate',
                managerRepId: profile?.managerRepId ?? null,
                socials: profile?.socials ?? {},
                linkInBioStatus: profile?.linkInBioStatus ?? 'not_required',
                linkInBioSource: profile?.linkInBioSource ?? '',
                requirements: profile?.requirements ?? [],
                rewardEligible: profile?.rewardEligible ?? false,
                rewardTerms: profile?.rewardTerms ?? '',
                partnershipStart: profile?.partnershipStart ?? '',
                contractStart: profile?.contractStart ?? '',
                contractEnd: profile?.contractEnd ?? '',
                nextReview: profile?.nextReview ?? '',
                nextFollowUp: profile?.nextFollowUp ?? '',
                specialTerms: profile?.specialTerms ?? '',
                agreementText: profile?.agreementText ?? '',
                scheduleA: profile?.scheduleA ?? '',
                commissionDollars: coach.commissionCents != null ? (coach.commissionCents / 100).toString() : '',
              }}
            />
          </div>

          <section className="space-y-3">
            <SectionLabel>{t('videos')}</SectionLabel>
            <AddContentForm coachId={id} />
            <ContentReview
              compact
              items={content.map((c) => ({
                id: c.id,
                partnerId: c.coachId,
                partner: r.name,
                platform: c.platform,
                url: c.url,
                publishedOn: c.publishedOn,
                description: c.description,
                campaign: c.campaign,
                status: c.status,
                feedback: c.feedback,
                submittedAt: c.createdAt.toISOString(),
                submittedBy: c.submittedBy,
              }))}
            />
          </section>
        </div>

        <div className="space-y-6 lg:col-span-2">
          <section className="space-y-3 rounded-xl border bg-card p-5">
            <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{t('message this partner')}</div>
            <MessageDrafter coachId={id} aiOn={aiOn} />
          </section>

          <section className="space-y-3 rounded-xl border bg-card p-5">
            <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{t('notes and contact history')}</div>
            <NoteForm coachId={id} />
            <ol className="space-y-3 border-t pt-3">
              {notes.map((n) => (
                <li key={n.id} className="text-sm">
                  <div className="text-xs text-muted-foreground">
                    {fmtDateTime(n.createdAt)} · {n.author === 'partner' ? t('partner') : n.author} · {t(n.kind.charAt(0).toUpperCase() + n.kind.slice(1))}
                  </div>
                  <p className="whitespace-pre-wrap">{n.body}</p>
                </li>
              ))}
              {!notes.length && <li className="text-sm text-muted-foreground">{t('No notes yet.')}</li>}
            </ol>
            {(profile?.lastContactAt || profile?.nextFollowUp) && (
              <p className="text-xs text-muted-foreground">
                {profile?.lastContactAt && t('Last contact {date}', { date: fmtDate(profile.lastContactAt) })}
                {profile?.lastContactAt && profile?.nextFollowUp && ' · '}
                {profile?.nextFollowUp && t('Next follow-up {date}', { date: profile.nextFollowUp })}
              </p>
            )}
          </section>

          <section className="space-y-3">
            <SectionLabel>{t('tasks')}</SectionLabel>
            <TaskBoard
              fixedPartnerId={id}
              partners={[]}
              staff={staff}
              tasks={tasks.map((x) => ({
                id: x.id,
                title: x.title,
                description: x.description,
                partnerId: x.coachId,
                partner: r.name,
                assignee: staff.find((s) => s.id === x.assigneeRepId)?.name ?? null,
                assigneeRepId: x.assigneeRepId,
                priority: x.priority,
                dueOn: x.dueOn,
                status: x.status,
              }))}
            />
          </section>

          <section className="space-y-2 rounded-xl border bg-card p-5">
            <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">
              {t('agreement')}
              {profile?.agreementVersion ? ` · v${profile.agreementVersion}` : ''}
            </div>
            {profile?.agreementAcceptedAt ? (
              <p className="text-sm">
                {t('Accepted by the partner on {date}.', { date: fmtDateTime(profile.agreementAcceptedAt) })}
                {profile.agreementAcceptedText !== doc && <span className="block text-amber-600">{t('The text has changed since they accepted it.')}</span>}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">{doc ? t('Not accepted yet.') : t('No agreement written yet.')}</p>
            )}
            <AgreementFile coachId={id} file={currentFile ? { id: currentFile.id, name: currentFile.fileName, size: currentFile.sizeBytes } : null} />
            {versions.length > 0 && (
              <div className="space-y-1.5 border-t pt-3">
                <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{t('version history')}</div>
                {versions.map((ver) => {
                  const f = ver.fileId ? fileById.get(ver.fileId) : null
                  return (
                    <details key={ver.id} className="text-sm">
                      <summary className="cursor-pointer">
                        v{ver.version} · {fmtDateTime(ver.createdAt)} · {ver.createdBy}
                        {ver.changeNote ? <span className="text-muted-foreground"> · {ver.changeNote}</span> : null}
                      </summary>
                      <div className="mt-2 space-y-2 rounded-lg bg-muted/50 p-3 text-xs">
                        <p>
                          {t('Term')}: {ver.contractStart ? fmtDate(ver.contractStart) : '?'} {t('to')} {ver.contractEnd ? fmtDate(ver.contractEnd) : t('open ended')}
                        </p>
                        {f && (
                          <p>
                            {t('File')}:{' '}
                            <a className="underline" href={`/api/partners/files/${f.id}`}>
                              {f.fileName}
                            </a>
                          </p>
                        )}
                        {ver.specialTerms && <p className="whitespace-pre-wrap">{t('Special terms')}: {ver.specialTerms}</p>}
                        {ver.agreementText && <div className="max-h-48 overflow-y-auto whitespace-pre-wrap">{ver.agreementText}</div>}
                        {ver.scheduleA && (
                          <div className="max-h-48 overflow-y-auto whitespace-pre-wrap">
                            <span className="font-medium">{t('Schedule A')}</span>
                            {'\n'}
                            {ver.scheduleA}
                          </div>
                        )}
                      </div>
                    </details>
                  )
                })}
              </div>
            )}
          </section>

          <section className="space-y-2 rounded-xl border bg-card p-5">
            <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{t('monthly rewards')}</div>
            {rewards.length ? (
              rewards.map((w) => (
                <p key={w.id} className="text-sm">
                  {w.month}: {t(REWARD_STATUS[w.status] ?? w.status)}
                  {w.package ? ` · ${w.package}` : ''}
                  {w.approvedBy ? ` · ${w.approvedBy}` : ''}
                </p>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">{t('No rewards yet.')}</p>
            )}
          </section>

          <section className="space-y-2 rounded-xl border bg-card p-5">
            <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{t('latest referred tickets')}</div>
            {recentDeals.length ? (
              recentDeals.map((d) => (
                <Link key={d.id} href={`/tickets/${d.id}`} className="flex justify-between text-sm hover:underline">
                  <span>
                    DEAL-{d.dealNumber} · {d.discordUsername}
                  </span>
                  <span className={cn('text-muted-foreground', d.status === 'payment_received' || d.status === 'completed' ? 'text-emerald-600' : '')}>{t(d.status.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()))}</span>
                </Link>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">{t('No referred tickets yet.')}</p>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
