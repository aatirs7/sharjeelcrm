'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { setReward } from '@/lib/actions/partners'
import { useT } from '@/lib/i18n/client'
import { REWARD_STATUS } from '@/lib/partners/labels'

export interface RewardRow {
  partnerId: string
  partner: string
  target: number
  done: number
  status: string | null
  package: string | null
  approvedBy: string | null
}

/**
 * This month's free-package rewards. Only partners marked as reward-eligible
 * appear. Meeting the target makes a reward possible; a person approves it.
 * One reward per partner per month (the database refuses a second).
 */
export function RewardsBoard({ month, rows }: { month: string; rows: RewardRow[] }) {
  const t = useT()
  const router = useRouter()
  const [pkg, setPkg] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const act = (r: RewardRow, status: 'approved' | 'rejected' | 'issued' | 'redeemed') =>
    start(async () => {
      const res = await setReward(r.partnerId, month, status, { package: pkg[r.partnerId] ?? r.package ?? undefined })
      if (res.ok) toast.success(res.message ?? t('Saved.'))
      else toast.error(res.error)
      router.refresh()
    })

  if (!rows.length) {
    return (
      <p className="mx-auto max-w-xl rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
        {t('No partners get a monthly reward yet. Turn it on in a partner profile, with their content target.')}
      </p>
    )
  }
  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <p className="text-center text-sm text-muted-foreground">{t('Rewards for {month}. A partner becomes eligible once their approved videos reach their monthly target.', { month })}</p>
      <div className="divide-y rounded-xl border bg-card">
        {rows.map((r) => {
          const met = r.target > 0 && r.done >= r.target
          const pct = r.target ? Math.min(100, Math.round((r.done / r.target) * 100)) : 0
          return (
            <div key={r.partnerId} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-48 flex-1">
                <Link href={`/partners/${r.partnerId}`} className="font-medium hover:underline">
                  {r.partner}
                </Link>
                <div className="mt-1 flex items-center gap-2">
                  <div className="h-1.5 w-32 overflow-hidden rounded-full bg-muted">
                    <div className={met ? 'h-full bg-emerald-500' : 'h-full bg-primary'} style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-xs text-muted-foreground">{r.target ? t('{done} of {target} videos', { done: r.done, target: r.target }) : t('no target set')}</span>
                </div>
              </div>
              <span className="text-sm">{r.status ? t(REWARD_STATUS[r.status] ?? r.status) : met ? t('Eligible') : t('In progress')}</span>
              {(!r.status || r.status === 'eligible') && (
                <>
                  <input
                    value={pkg[r.partnerId] ?? r.package ?? ''}
                    onChange={(e) => setPkg((p) => ({ ...p, [r.partnerId]: e.target.value }))}
                    placeholder={t('Package, e.g. US 100k account')}
                    aria-label={t('Reward package')}
                    className="h-8 w-52 rounded-md border bg-background px-2 text-sm"
                  />
                  <Button size="sm" disabled={pending || !met} onClick={() => act(r, 'approved')} title={met ? '' : t('Target not reached yet')}>
                    {t('Approve')}
                  </Button>
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => act(r, 'rejected')}>
                    {t('Reject')}
                  </Button>
                </>
              )}
              {r.status === 'approved' && (
                <Button size="sm" variant="outline" disabled={pending} onClick={() => act(r, 'issued')}>
                  {t('Mark issued')}
                </Button>
              )}
              {r.status === 'issued' && (
                <Button size="sm" variant="outline" disabled={pending} onClick={() => act(r, 'redeemed')}>
                  {t('Mark redeemed')}
                </Button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
