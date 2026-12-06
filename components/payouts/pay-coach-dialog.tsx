'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { payoutCoach } from '@/lib/actions/payouts'
import { formatCents } from '@/lib/money'
import { useT } from '@/lib/i18n/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

export function PayCoachDialog({
  coachId,
  coachName,
  amountCents,
  count,
  adjustmentCents = 0,
  defaultMethod,
}: {
  coachId: string
  coachName: string
  amountCents: number
  count: number
  adjustmentCents?: number
  defaultMethod: string | null
}) {
  const router = useRouter()
  const t = useT()
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const [method, setMethod] = useState(defaultMethod ?? '')
  const [ref, setRef] = useState('')

  function submit() {
    startTransition(async () => {
      try {
        const id = await payoutCoach(coachId, { method, transactionRef: ref })
        if (id) {
          toast.success(t('Paid {amount} to {name}', { amount: formatCents(amountCents), name: coachName }))
          setOpen(false)
          router.refresh()
        } else {
          toast.error(t('Nothing to pay right now'))
        }
      } catch {
        toast.error(t('Could not record payout'))
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" disabled={amountCents <= 0}>
            {amountCents > 0 ? t('Pay {amount}', { amount: formatCents(amountCents) }) : t('Nothing due')}
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Pay out {name}', { name: coachName })}</DialogTitle>
          <DialogDescription>
            {adjustmentCents
              ? t('Pays {count} approved commissions plus {adj} in adjustments, {amount} in total, as one payout.', {
                  count,
                  adj: formatCents(adjustmentCents),
                  amount: formatCents(amountCents),
                })
              : t('Batches {count} approved commissions totalling {amount} into one paid payout.', {
                  count,
                  amount: formatCents(amountCents),
                })}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="po-method">{t('Method')}</Label>
            <Input id="po-method" value={method} onChange={(e) => setMethod(e.target.value)} placeholder="paypal" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="po-ref">{t('Transaction ref / proof')}</Label>
            <Input id="po-ref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder={t('txn id or proof url')} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button onClick={submit} disabled={pending || amountCents <= 0}>
            {pending ? t('Recording…') : t('Mark paid')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
