'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { setFraudStatus } from '@/lib/actions/fraud'
import { actionErrorMessage } from '@/lib/action-error'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'

export function FraudActions({ id }: { id: string }) {
  const router = useRouter()
  const t = useT()
  const [pending, startTransition] = useTransition()
  const act = (status: 'reviewed' | 'dismissed') =>
    startTransition(async () => {
      try {
        await setFraudStatus(id, status)
        toast.success(status === 'reviewed' ? t('Marked as reviewed') : t('Flag dismissed'))
        router.refresh()
      } catch (e) {
        toast.error(
          actionErrorMessage(e, status === 'reviewed' ? t('Could not mark the flag as reviewed') : t('Could not dismiss the flag'))
        )
      }
    })
  return (
    <div className="flex items-center justify-end gap-2">
      <Button size="sm" variant="outline" disabled={pending} onClick={() => act('reviewed')}>
        {t('Mark reviewed')}
      </Button>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => act('dismissed')}>
        {t('Dismiss')}
      </Button>
    </div>
  )
}
