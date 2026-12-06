'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { savePartnerProfile, type ProfileInput } from '@/lib/actions/partners'
import { useT } from '@/lib/i18n/client'
import { PLATFORM_LABELS, statusLabel, tierLabel } from '@/lib/partners/labels'
import type { ContentRequirement, PartnerSocials } from '@/lib/db/schema'

const SOCIALS: (keyof PartnerSocials)[] = ['tiktok', 'instagram', 'youtube', 'x', 'facebook', 'discord', 'skool', 'website', 'linktree']
const SOCIAL_LABEL: Record<string, string> = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', x: 'X / Twitter', facebook: 'Facebook', discord: 'Discord community', skool: 'Skool community', website: 'Website', linktree: 'Linktree / bio page' }

export interface ProfileFormValues extends ProfileInput {
  socials: PartnerSocials
  requirements: ContentRequirement[]
}

/** Edit a partner's profile, terms and content target. */
export function ProfileForm({ coachId, initial, staff, canEditCommission }: { coachId: string; initial: ProfileFormValues; staff: { id: string; name: string }[]; canEditCommission: boolean }) {
  const t = useT()
  const router = useRouter()
  const [v, setV] = useState<ProfileFormValues>(initial)
  const [pending, start] = useTransition()
  const set = <K extends keyof ProfileFormValues>(k: K, val: ProfileFormValues[K]) => setV((x) => ({ ...x, [k]: val }))
  const save = () =>
    start(async () => {
      const r = await savePartnerProfile(coachId, canEditCommission ? v : { ...v, commissionDollars: initial.commissionDollars })
      if (r.ok) {
        toast.success(r.message ?? t('Saved.'))
        set('amendmentNote', '')
      }
      else toast.error(r.error)
      router.refresh()
    })
  const field = 'h-9 w-full rounded-md border bg-background px-2 text-sm'
  const label = 'space-y-1 text-sm'
  const head = 'font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground'
  const total = v.requirements.reduce((s, r) => s + (Number(r.count) || 0), 0)

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div className={head}>{t('details')}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>
            <span>{t('Full name')}</span>
            <input className={field} value={v.fullName ?? ''} onChange={(e) => set('fullName', e.target.value)} />
          </label>
          <label className={label}>
            <span>{t('Business name')}</span>
            <input className={field} value={v.businessName ?? ''} onChange={(e) => set('businessName', e.target.value)} />
          </label>
          <label className={label}>
            <span>{t('Email')}</span>
            <input className={field} type="email" value={v.email ?? ''} onChange={(e) => set('email', e.target.value)} />
          </label>
          <label className={label}>
            <span>{t('Country')}</span>
            <input className={field} value={v.country ?? ''} onChange={(e) => set('country', e.target.value)} />
          </label>
          <label className={label}>
            <span>{t('Category')}</span>
            <select className={field} value={v.category ?? ''} onChange={(e) => set('category', e.target.value)}>
              <option value="">{t('Not set')}</option>
              {['coach', 'creator', 'affiliate', 'community', 'agency', 'other'].map((c) => (
                <option key={c} value={c}>
                  {t(c.charAt(0).toUpperCase() + c.slice(1))}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            <span>{t('Partner manager')}</span>
            <select className={field} value={v.managerRepId ?? ''} onChange={(e) => set('managerRepId', e.target.value || null)}>
              <option value="">{t('Nobody yet')}</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            <span>{t('Stage')}</span>
            <select className={field} value={v.hubStatus ?? 'active'} onChange={(e) => set('hubStatus', e.target.value)}>
              {['new', 'onboarding', 'active', 'needs_attention', 'inactive', 'contract_expired'].map((s) => (
                <option key={s} value={s}>
                  {t(statusLabel(s))}
                </option>
              ))}
            </select>
            <span className="block text-xs text-muted-foreground">{t('For your tracking only. Pausing or ending access is done with the buttons at the top.')}</span>
          </label>
          <label className={label}>
            <span>{t('Partner tier')}</span>
            <select className={field} value={v.partnerTier ?? 'affiliate'} onChange={(e) => set('partnerTier', e.target.value)}>
              {['affiliate', 'creator', 'premium', 'strategic'].map((s) => (
                <option key={s} value={s}>
                  {t(tierLabel(s))}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section className="space-y-3">
        <div className={head}>{t('terms')}</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className={label}>
            <span>{t('Commission per sale ($)')}</span>
            <input className={field} inputMode="decimal" disabled={!canEditCommission} placeholder="100" value={v.commissionDollars ?? ''} onChange={(e) => set('commissionDollars', e.target.value)} />
            <span className="block text-xs text-muted-foreground">{t('Blank = default $100. Applies to new sales.')}</span>
          </label>
          <label className={label}>
            <span>{t('Partnership start')}</span>
            <input className={field} type="date" value={v.partnershipStart ?? ''} onChange={(e) => set('partnershipStart', e.target.value)} />
          </label>
          <label className={label}>
            <span>{t('Next review')}</span>
            <input className={field} type="date" value={v.nextReview ?? ''} onChange={(e) => set('nextReview', e.target.value)} title={t('Shows in needs attention from 7 days before. Move it forward after each review.')} />
          </label>
          <label className={label}>
            <span>{t('Agreement start')}</span>
            <input className={field} type="date" value={v.contractStart ?? ''} onChange={(e) => set('contractStart', e.target.value)} />
          </label>
          <label className={label}>
            <span>{t('Agreement end')}</span>
            <input className={field} type="date" value={v.contractEnd ?? ''} onChange={(e) => set('contractEnd', e.target.value)} />
          </label>
          <label className={label}>
            <span>{t('Next follow-up')}</span>
            <input className={field} type="date" value={v.nextFollowUp ?? ''} onChange={(e) => set('nextFollowUp', e.target.value)} />
          </label>
        </div>
        <label className={label}>
          <span>{t('Special terms')}</span>
          <Textarea rows={2} value={v.specialTerms ?? ''} onChange={(e) => set('specialTerms', e.target.value)} className="text-sm" />
        </label>
      </section>

      <section className="space-y-3">
        <div className={head}>{t('monthly content target')}</div>
        {v.requirements.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={100}
              aria-label={t('How many')}
              className="h-9 w-20 rounded-md border bg-background px-2 text-sm"
              value={r.count}
              onChange={(e) => set('requirements', v.requirements.map((x, j) => (j === i ? { ...x, count: Number(e.target.value) } : x)))}
            />
            <select
              aria-label={t('Platform')}
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={r.platform}
              onChange={(e) => set('requirements', v.requirements.map((x, j) => (j === i ? { ...x, platform: e.target.value } : x)))}
            >
              {Object.entries(PLATFORM_LABELS).map(([k, l]) => (
                <option key={k} value={k}>
                  {k === 'live' ? t('LIVE sessions') : t('{p} videos', { p: l })}
                </option>
              ))}
            </select>
            <span className="text-sm text-muted-foreground">{t('per month')}</span>
            <button type="button" aria-label={t('Remove')} className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => set('requirements', v.requirements.filter((_, j) => j !== i))}>
              <X className="size-4" />
            </button>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" onClick={() => set('requirements', [...v.requirements, { platform: 'tiktok', count: 5 }])}>
          <Plus className="size-3.5" /> {t('Add a requirement')}
        </Button>
        <p className="text-xs text-muted-foreground">{total ? t('{n} pieces of content a month in total.', { n: total }) : t('No content required. This partner is never flagged for content.')}</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!v.rewardEligible} onChange={(e) => set('rewardEligible', e.target.checked)} />
          {t('Gets a free monthly package when the target is met (after approval)')}
        </label>
        {v.rewardEligible && <Textarea rows={2} placeholder={t('Reward terms, e.g. one US 100k account per month for 8 approved TikToks')} value={v.rewardTerms ?? ''} onChange={(e) => set('rewardTerms', e.target.value)} className="text-sm" />}
      </section>

      <section className="space-y-3">
        <div className={head}>{t('social profiles')}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          {SOCIALS.map((k) => (
            <label key={k} className={label}>
              <span>{t(SOCIAL_LABEL[k])}</span>
              <input className={field} placeholder="https://" value={v.socials[k] ?? ''} onChange={(e) => set('socials', { ...v.socials, [k]: e.target.value })} />
            </label>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>
            <span>{t('Our link in their bio')}</span>
            <select className={field} value={v.linkInBioStatus ?? 'not_required'} onChange={(e) => set('linkInBioStatus', e.target.value)}>
              <option value="not_required">{t('Not required')}</option>
              <option value="verified">{t('Verified')}</option>
              <option value="needs_review">{t('Needs checking')}</option>
              <option value="not_found">{t('Not found')}</option>
            </select>
          </label>
          <label className={label}>
            <span>{t('Where it was checked')}</span>
            <input className={field} placeholder={t('e.g. TikTok bio')} value={v.linkInBioSource ?? ''} onChange={(e) => set('linkInBioSource', e.target.value)} />
          </label>
        </div>
        {(v.linkInBioStatus ?? 'not_required') !== 'not_required' && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!v.linkInBioCheckedNow} onChange={(e) => set('linkInBioCheckedNow', e.target.checked)} />
            {t('I checked their bio today')}
          </label>
        )}
      </section>

      <section className="space-y-2">
        <div className={head}>{t('partnership agreement')}</div>
        <p className="text-xs text-muted-foreground">{t('The partner reads and accepts this in their portal. The exact text and time they accept are kept.')}</p>
        <Textarea rows={8} value={v.agreementText ?? ''} onChange={(e) => set('agreementText', e.target.value)} className="text-sm" />
        <div className={head}>{t('schedule a')}</div>
        <p className="text-xs text-muted-foreground">{t('Commission, content and reward terms for this partner. Shown under the agreement and accepted with it.')}</p>
        <Textarea rows={5} value={v.scheduleA ?? ''} onChange={(e) => set('scheduleA', e.target.value)} className="text-sm" />
        <label className={label}>
          <span>{t('What changed (optional, kept with the version)')}</span>
          <input className={field} value={v.amendmentNote ?? ''} maxLength={500} onChange={(e) => set('amendmentNote', e.target.value)} placeholder={t('e.g. Commission raised to $150 from January')} />
        </label>
      </section>

      <Button onClick={save} disabled={pending}>
        {pending ? t('Saving…') : t('Save partner')}
      </Button>
    </div>
  )
}
