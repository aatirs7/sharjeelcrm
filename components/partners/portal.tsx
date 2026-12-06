import { and, desc, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { partnerContent, partnerProfiles, partnerResources } from '@/lib/db/schema'
import { getT } from '@/lib/i18n/server'
import { contentMoment, creditedCount, monthRange, nyMonth, requirementTotal } from '@/lib/partners/core'
import { CONTENT_STATUS, PLATFORM_LABELS, REWARD_STATUS, tierLabel } from '@/lib/partners/labels'
import { RESOURCE_KINDS } from './resource-manager'
import { SectionLabel } from '@/components/page-header'
import { AcceptAgreement, MyLinksForm, SubmitContentForm } from './portal-forms'
import { cn } from '@/lib/utils'
import { agreementDocument } from '@/lib/partners/agreement'

/**
 * The partner's side of the Partner Hub, shown on their own dashboard
 * (/coach): monthly content progress and submissions, the resource library,
 * their agreement and their links. Everything is read for the signed-in
 * partner only (the caller passes their own id from the session).
 */
export async function PartnerPortal({ coachId }: { coachId: string }) {
  const t = await getT()
  const month = nyMonth()
  const { start, end } = monthRange(month)
  const [profile, content, resources, reward, byPlatform] = await Promise.all([
    db.query.partnerProfiles.findFirst({ where: eq(partnerProfiles.coachId, coachId) }),
    db.select().from(partnerContent).where(eq(partnerContent.coachId, coachId)).orderBy(desc(partnerContent.createdAt)).limit(30),
    db.select().from(partnerResources).where(eq(partnerResources.visible, true)).orderBy(partnerResources.sortOrder, partnerResources.createdAt),
    db.query.partnerRewards.findFirst({ where: (r, { and }) => and(eq(r.coachId, coachId), eq(r.month, month)) }),
    db
      .select({ platform: partnerContent.platform, n: sql<number>`count(*)::int` })
      .from(partnerContent)
      .where(and(eq(partnerContent.coachId, coachId), eq(partnerContent.status, 'approved'), sql`${contentMoment} >= ${start}`, sql`${contentMoment} < ${end}`))
      .groupBy(partnerContent.platform),
  ])
  const target = requirementTotal(profile?.requirements)
  const counts = Object.fromEntries(byPlatform.map((b) => [b.platform, b.n]))
  const approved = creditedCount(profile?.requirements, counts)
  const pct = target ? Math.min(100, Math.round((approved / target) * 100)) : 0

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <SectionLabel>{t('my content this month')}</SectionLabel>
        <div className="rounded-xl border bg-card p-5">
          {target ? (
            <>
              <div className="flex items-baseline justify-between">
                <span className="font-medium">{t('{done} of {target} videos approved', { done: approved, target })}</span>
                <span className="text-sm text-muted-foreground">{profile?.requirements.map((r) => `${Math.min(counts[r.platform] ?? 0, r.count)}/${r.count} ${PLATFORM_LABELS[r.platform] ?? r.platform}`).join(' · ')}</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                <div className={cn('h-full', approved >= target ? 'bg-emerald-500' : 'bg-primary')} style={{ width: `${pct}%` }} />
              </div>
              {profile?.rewardEligible && (
                <p className="mt-2 text-sm text-muted-foreground">
                  {reward ? t('Monthly reward: {status}', { status: t(REWARD_STATUS[reward.status] ?? reward.status) }) : approved >= target ? t('Target reached. The team will review your monthly reward.') : t('Reach your target to qualify for this month’s free package.')}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t('You have no monthly video target. Post whenever you like and send us the links.')}</p>
          )}
          <div className="mt-4 border-t pt-4">
            <SubmitContentForm />
          </div>
        </div>
        {content.length > 0 && (
          <div className="divide-y rounded-xl border bg-card">
            {content.map((c) => (
              <div key={c.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <a href={c.url} target="_blank" rel="noopener noreferrer" className="block truncate text-primary hover:underline">
                    {c.url}
                  </a>
                  <span className="text-xs text-muted-foreground">
                    {PLATFORM_LABELS[c.platform] ?? c.platform}
                    {c.publishedOn ? ` · ${c.publishedOn}` : ''}
                  </span>
                  {c.feedback && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{c.feedback}</p>}
                  {c.status === 'needs_correction' && <p className="mt-1 text-xs text-muted-foreground">{t('Fix it, then submit the same link again.')}</p>}
                </div>
                <span className="shrink-0 text-xs">{t(CONTENT_STATUS[c.status] ?? c.status)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {resources.length > 0 && (
        <section className="space-y-3">
          <SectionLabel>{t('resources')}</SectionLabel>
          <div className="grid gap-3 sm:grid-cols-2">
            {resources.map((r) => (
              <div key={r.id} className="rounded-xl border bg-card p-4">
                <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{t(RESOURCE_KINDS[r.kind] ?? r.kind)}</div>
                <div className="mt-1 font-medium">{r.title}</div>
                {r.body && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{r.body}</p>}
                {r.url && (
                  <a href={r.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm text-primary hover:underline">
                    {t('Open')} ↗
                  </a>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <SectionLabel>{t('my agreement')}</SectionLabel>
        <div className="space-y-3 rounded-xl border bg-card p-5 text-sm">
          <p>
            {t('Tier')}: <span className="font-medium">{t(tierLabel(profile?.partnerTier ?? 'affiliate'))}</span>
            {profile?.contractEnd ? ` · ${t('until {date}', { date: profile.contractEnd })}` : ''}
          </p>
          {profile?.agreementText ? (
            <>
              <div className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted/50 p-3">{profile.agreementText}</div>
              {profile.scheduleA && (
                <>
                  <p className="font-medium">{t('Schedule A')}</p>
                  <div className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted/50 p-3">{profile.scheduleA}</div>
                </>
              )}
              {profile.agreementFileId && (
                <a className="block underline" href={`/api/partners/files/${profile.agreementFileId}`}>
                  {t('Download the signed copy')}
                </a>
              )}
              {profile.agreementAcceptedAt && profile.agreementAcceptedText === agreementDocument(profile) ? (
                <p className="text-emerald-700 dark:text-emerald-300">{t('You accepted this agreement.')}</p>
              ) : (
                <AcceptAgreement />
              )}
            </>
          ) : (
            <p className="text-muted-foreground">{t('Your written agreement will appear here.')}</p>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <SectionLabel>{t('my links')}</SectionLabel>
        <div className="rounded-xl border bg-card p-5">
          <MyLinksForm initial={profile?.socials ?? {}} />
        </div>
      </section>
    </div>
  )
}
