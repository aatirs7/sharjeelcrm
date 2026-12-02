'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { reviewContent } from '@/lib/actions/partners'
import { useT } from '@/lib/i18n/client'
import { CONTENT_STATUS, PLATFORM_LABELS } from '@/lib/partners/labels'
import { cn } from '@/lib/utils'

export interface ReviewItem {
  id: string
  partnerId: string
  partner: string
  platform: string
  url: string
  publishedOn: string | null
  description: string | null
  campaign: string | null
  status: string
  feedback: string | null
  submittedAt: string
  submittedBy: string
}

const TONE: Record<string, string> = {
  submitted: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  approved: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  rejected: 'bg-red-500/12 text-red-700 dark:text-red-300',
  needs_correction: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
}

/** Partner video links waiting for review, then everything reviewed recently. */
export function ContentReview({ items, compact }: { items: ReviewItem[]; compact?: boolean }) {
  const t = useT()
  const router = useRouter()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [feedback, setFeedback] = useState('')
  const [pending, start] = useTransition()
  const waiting = items.filter((i) => i.status === 'submitted')
  const reviewed = items.filter((i) => i.status !== 'submitted').slice(0, compact ? 10 : 40)

  const decide = (ids: string[], decision: 'approved' | 'rejected' | 'needs_correction') =>
    start(async () => {
      if (decision !== 'approved' && !feedback.trim()) {
        toast.error(t('Add a short note so the partner knows what to fix.'))
        return
      }
      const r = await reviewContent(ids, decision, decision === 'approved' ? undefined : feedback)
      if (r.ok) {
        toast.success(r.message ?? t('Saved.'))
        setPicked(new Set())
        setFeedback('')
      } else toast.error(r.error)
      router.refresh()
    })

  const row = (i: ReviewItem, selectable: boolean) => (
    <div key={i.id} className="flex items-start gap-3 px-4 py-3">
      {selectable && (
        <input
          type="checkbox"
          className="mt-1"
          aria-label={t('Select')}
          checked={picked.has(i.id)}
          onChange={() =>
            setPicked((p) => {
              const n = new Set(p)
              if (n.has(i.id)) n.delete(i.id)
              else n.add(i.id)
              return n
            })
          }
        />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          {!compact && (
            <Link href={`/partners/${i.partnerId}`} className="font-medium hover:underline">
              {i.partner}
            </Link>
          )}
          <span className="text-xs text-muted-foreground">{PLATFORM_LABELS[i.platform] ?? i.platform}</span>
          {i.publishedOn && <span className="text-xs text-muted-foreground">{t('posted {date}', { date: i.publishedOn })}</span>}
          {i.submittedBy === 'staff' && <span className="text-xs text-muted-foreground">{t('added by staff')}</span>}
        </div>
        <a href={i.url} target="_blank" rel="noopener noreferrer nofollow" className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate text-sm text-primary hover:underline">
          <span className="truncate">{i.url}</span>
          <ExternalLink className="size-3 shrink-0" />
        </a>
        {(i.description || i.campaign) && (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {i.campaign ? `${i.campaign}: ` : ''}
            {i.description}
          </p>
        )}
        {i.feedback && <p className="mt-1 text-xs italic text-muted-foreground">{t('Note:')} {i.feedback}</p>}
      </div>
      <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs', TONE[i.status] ?? 'bg-muted')}>{t(CONTENT_STATUS[i.status] ?? i.status)}</span>
    </div>
  )

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <section className="space-y-2">
        <div className="text-center font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
          {'//'} {t('waiting for review')} ({waiting.length})
        </div>
        {waiting.length ? (
          <>
            <div className="flex flex-wrap items-center justify-center gap-2 rounded-lg border bg-background/90 px-3 py-2">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={picked.size === waiting.length && waiting.length > 0}
                  onChange={() => setPicked(picked.size === waiting.length ? new Set() : new Set(waiting.map((w) => w.id)))}
                />
                {t('All')}
              </label>
              <input
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder={t('Note to the partner (needed to reject or ask for a fix)')}
                aria-label={t('Note to the partner')}
                className="h-9 min-w-64 flex-1 rounded-md border bg-background px-3 text-sm"
              />
              <Button size="sm" disabled={!picked.size || pending} onClick={() => decide([...picked], 'approved')}>
                {t('Approve')}
              </Button>
              <Button size="sm" variant="outline" disabled={!picked.size || pending} onClick={() => decide([...picked], 'needs_correction')}>
                {t('Ask for a fix')}
              </Button>
              <Button size="sm" variant="outline" disabled={!picked.size || pending} onClick={() => decide([...picked], 'rejected')}>
                {t('Reject')}
              </Button>
            </div>
            <div className="divide-y rounded-xl border bg-card">{waiting.map((i) => row(i, true))}</div>
          </>
        ) : (
          <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">{t('No videos waiting for review.')}</p>
        )}
      </section>
      {reviewed.length > 0 && (
        <section className="space-y-2">
          <div className="text-center font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            {'//'} {t('recently reviewed')}
          </div>
          <div className="divide-y rounded-xl border bg-card">{reviewed.map((i) => row(i, false))}</div>
        </section>
      )}
    </div>
  )
}
