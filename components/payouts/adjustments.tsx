'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { addAdjustment, resolveReversal, voidAdjustment } from '@/lib/actions/adjustments'
import { useT } from '@/lib/i18n/client'

type R = { ok: true; message?: string } | { ok: false; error: string }

function useRun() {
  const router = useRouter()
  const [pending, start] = useTransition()
  const run = (fn: () => Promise<R>, after?: () => void) =>
    start(async () => {
      try {
        const r = await fn()
        if (r.ok) {
          if (r.message) toast.success(r.message)
          after?.()
        } else toast.error(r.error)
      } catch {
        toast.error('Something went wrong, try again.')
      }
      router.refresh()
    })
  return { pending, run }
}

const field = 'h-9 rounded-md border bg-background px-2 text-sm'

/** Add a bonus or deduction. It is added to the partner's next payout. */
export function AdjustmentForm({ partners }: { partners: { id: string; name: string }[] }) {
  const t = useT()
  const { pending, run } = useRun()
  const [coachId, setCoachId] = useState('')
  const [kind, setKind] = useState('bonus')
  const [dollars, setDollars] = useState('')
  const [reason, setReason] = useState('')
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-4">
      <select className={field} value={coachId} onChange={(e) => setCoachId(e.target.value)} aria-label={t('Partner')}>
        <option value="">{t('Partner')}</option>
        {partners.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <select className={field} value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('Type')}>
        <option value="bonus">{t('Bonus (+)')}</option>
        <option value="deduction">{t('Deduction (-)')}</option>
      </select>
      <input className={`${field} w-28`} inputMode="decimal" placeholder="$0.00" value={dollars} onChange={(e) => setDollars(e.target.value)} aria-label={t('Amount')} />
      <input className={`${field} min-w-56 flex-1`} maxLength={500} placeholder={t('Reason (staff only)')} value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button
        size="sm"
        disabled={pending || !coachId || !dollars || !reason.trim()}
        onClick={() =>
          run(
            () => addAdjustment({ coachId, kind, dollars, reason }),
            () => {
              setDollars('')
              setReason('')
            },
          )
        }
      >
        {t('Add adjustment')}
      </Button>
    </div>
  )
}

export function VoidAdjustment({ id }: { id: string }) {
  const t = useT()
  const { pending, run } = useRun()
  return (
    <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => voidAdjustment(id))}>
      {t('Remove')}
    </Button>
  )
}

/** Settle a paid commission whose sale was later refunded or disputed. */
export function ReversalActions({ commissionId }: { commissionId: string }) {
  const t = useT()
  const { pending, run } = useRun()
  const [note, setNote] = useState('')
  const go = (outcome: string) => run(() => resolveReversal(commissionId, outcome, note))
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1.5">
      <input className="h-7 rounded-md border bg-background px-2 text-xs" maxLength={500} placeholder={t('Note (optional)')} value={note} onChange={(e) => setNote(e.target.value)} />
      <Button size="sm" variant="outline" disabled={pending} onClick={() => go('deducted')}>
        {t('Take from next payout')}
      </Button>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => go('recovered')}>
        {t('They paid it back')}
      </Button>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => go('written_off')}>
        {t('Write off')}
      </Button>
    </span>
  )
}
