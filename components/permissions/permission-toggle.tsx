'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { toggleRoleCapability } from '@/lib/actions/permissions'
import type { Capability } from '@/lib/permissions'
import { titleCase } from '@/lib/labels'
import { actionErrorMessage } from '@/lib/action-error'

export function PermissionToggle({
  role,
  cap,
  enabled,
  locked,
}: {
  role: 'admin' | 'manager'
  cap: Capability
  enabled: boolean
  locked: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  if (locked) {
    return <span className="text-xs text-muted-foreground/60">Not available</span>
  }
  return (
    <input
      type="checkbox"
      checked={enabled}
      disabled={pending}
      aria-label={`${titleCase(cap)} for ${titleCase(role)}`}
      className="size-4 accent-[var(--primary)] disabled:opacity-50"
      onChange={(e) => {
        const next = e.target.checked
        startTransition(async () => {
          try {
            await toggleRoleCapability(role, cap, next)
            router.refresh()
          } catch (e) {
            toast.error(actionErrorMessage(e, `Could not change ${titleCase(cap)} for ${titleCase(role)}`))
          }
        })
      }}
    />
  )
}
