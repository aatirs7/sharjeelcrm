'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { claimDeal } from '@/lib/actions/workers'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'

export function ClaimButton({ leadId, assigned }: { leadId: string; assigned: string | null }) {
  const router = useRouter()
  const t = useT()
  const [pending, startTransition] = useTransition()

  function claim() {
    startTransition(async () => {
      try {
        await claimDeal(leadId)
        toast.success(t('Deal claimed'))
        router.refresh()
      } catch {
        toast.error(t('Could not claim'))
      }
    })
  }

  return (
    <Button size="sm" variant={assigned ? 'ghost' : 'outline'} onClick={claim} disabled={pending}>
      {assigned ? t('Reassign to me') : t('Claim')}
    </Button>
  )
}
