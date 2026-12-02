'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { acceptMyAgreement, submitMyContent, updateMyLinks } from '@/lib/actions/partners'
import { useT } from '@/lib/i18n/client'
import type { PartnerSocials } from '@/lib/db/schema'

type R = { ok: boolean; error?: string; message?: string }
function useRun() {
  const router = useRouter()
  const [pending, start] = useTransition()
  return {
    pending,
    run: (fn: () => Promise<R>, after?: () => void) =>
      start(async () => {
        const r = await fn()
        if (r.ok) {
          toast.success(r.message ?? 'OK')
          after?.()
        } else toast.error(r.error ?? 'Error')
        router.refresh()
      }),
  }
}

export function SubmitContentForm() {
  const t = useT()
  const { pending, run } = useRun()
  const [url, setUrl] = useState('')
  const [date, setDate] = useState('')
  const [campaign, setCampaign] = useState('')
  return (
    <div className="space-y-2">
      <div className="text-sm font-medium">{t('Submit a video you posted')}</div>
      <div className="flex flex-wrap gap-2">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t('Link to the video (TikTok, Instagram, YouTube…)')} aria-label={t('Video link')} className="h-9 min-w-64 flex-1 rounded-md border bg-background px-2 text-sm" />
        <input type="date" value={date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} aria-label={t('Posted on')} className="h-9 rounded-md border bg-background px-2 text-sm" />
        <input value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder={t('Campaign (optional)')} aria-label={t('Campaign')} className="h-9 w-44 rounded-md border bg-background px-2 text-sm" />
        <Button size="sm" disabled={pending || !url.trim()} onClick={() => run(() => submitMyContent({ url, publishedOn: date || undefined, campaign: campaign || undefined }), () => (setUrl(''), setCampaign('')))}>
          {t('Submit')}
        </Button>
      </div>
    </div>
  )
}

export function AcceptAgreement() {
  const t = useT()
  const { pending, run } = useRun()
  const [ok, setOk] = useState(false)
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
        {t('I have read and agree to this partnership agreement')}
      </label>
      <Button size="sm" disabled={!ok || pending} onClick={() => run(() => acceptMyAgreement())}>
        {t('Accept agreement')}
      </Button>
    </div>
  )
}

const KEYS: (keyof PartnerSocials)[] = ['tiktok', 'instagram', 'youtube', 'x', 'facebook', 'discord', 'skool', 'website', 'linktree']
const LABEL: Record<string, string> = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', x: 'X / Twitter', facebook: 'Facebook', discord: 'Discord community', skool: 'Skool community', website: 'Website', linktree: 'Linktree / bio page' }

export function MyLinksForm({ initial }: { initial: PartnerSocials }) {
  const t = useT()
  const { pending, run } = useRun()
  const [v, setV] = useState<PartnerSocials>(initial)
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {KEYS.map((k) => (
          <label key={k} className="space-y-1 text-sm">
            <span>{t(LABEL[k])}</span>
            <input value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} placeholder="https://" className="h-9 w-full rounded-md border bg-background px-2 text-sm" />
          </label>
        ))}
      </div>
      <Button size="sm" disabled={pending} onClick={() => run(() => updateMyLinks(v))}>
        {t('Save my links')}
      </Button>
    </div>
  )
}
