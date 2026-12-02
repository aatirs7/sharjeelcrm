'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { useT } from '@/lib/i18n/client'
import { markDelivered } from '@/lib/actions/orders'
import { Button } from '@/components/ui/button'

export function MarkDeliveredButton({ orderId }: { orderId: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const t = useT()

  function run() {
    startTransition(async () => {
      try {
        await markDelivered(orderId)
        toast.success(t('Marked delivered. Warranty started.'))
        router.refresh()
      } catch {
        toast.error(t('Could not mark delivered'))
      }
    })
  }

  return (
    <Button onClick={run} disabled={pending} className="w-full">
      {pending ? t('Marking…') : t('Mark delivered')}
    </Button>
  )
}
