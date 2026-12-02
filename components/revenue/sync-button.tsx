'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { syncStripeNow } from '@/lib/actions/sync'
import { actionErrorMessage } from '@/lib/action-error'
import { useT } from '@/lib/i18n/client'
import { Button } from '@/components/ui/button'

export function SyncStripeButton() {
  const router = useRouter()
  const t = useT()
  const [pending, startTransition] = useTransition()
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          try {
            const r = await syncStripeNow()
            if (r.error) toast.error(r.error)
            else toast.success(t('Synced: {created} new, {updated} updated', { created: r.created, updated: r.updated }))
            router.refresh()
          } catch (e) {
            toast.error(actionErrorMessage(e, t('Could not pull new payments from Stripe')))
          }
        })
      }
    >
      {pending ? t('Syncing…') : t('Sync from Stripe')}
    </Button>
  )
}
