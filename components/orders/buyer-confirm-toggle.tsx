'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { useLang, useT } from '@/lib/i18n/client'
import { setBuyerConfirmed } from '@/lib/actions/orders'
import { fmtDate } from '@/lib/dates'
import { Button } from '@/components/ui/button'

export function BuyerConfirmToggle({
  orderId,
  confirmed,
  confirmedAt,
}: {
  orderId: string
  confirmed: boolean
  confirmedAt: Date | string | null
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const t = useT()
  const lang = useLang()

  function toggle() {
    startTransition(async () => {
      try {
        await setBuyerConfirmed(orderId, !confirmed)
        toast.success(!confirmed ? t('Buyer confirmed') : t('Confirmation cleared'))
        router.refresh()
      } catch {
        toast.error(t('Could not update confirmation'))
      }
    })
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <div className="text-sm">
        <span className="text-muted-foreground">{t('Buyer confirmed')}</span>{' '}
        <span className={confirmed ? 'text-emerald-600 dark:text-emerald-400' : ''}>
          {confirmed
            ? `${t('Yes')}${confirmedAt ? ` · ${fmtDate(confirmedAt, lang)}` : ''}`
            : t('No')}
        </span>
      </div>
      <Button size="sm" variant={confirmed ? 'outline' : 'default'} onClick={toggle} disabled={pending}>
        {confirmed ? t('Clear') : t('Mark confirmed')}
      </Button>
    </div>
  )
}
