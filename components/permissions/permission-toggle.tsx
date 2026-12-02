'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { toggleRoleCapability } from '@/lib/actions/permissions'
import type { Capability } from '@/lib/permissions'
import { titleCase } from '@/lib/labels'
import { actionErrorMessage } from '@/lib/action-error'
import { useT } from '@/lib/i18n/client'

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
  const t = useT()
  const [pending, startTransition] = useTransition()

  if (locked) {
    return <span className="text-xs text-muted-foreground/60">{t('Not available')}</span>
  }
  return (
    <input
      type="checkbox"
      checked={enabled}
      disabled={pending}
      aria-label={t('{capability} for {role}', { capability: t(titleCase(cap)), role: t(titleCase(role)) })}
      className="size-4 accent-[var(--primary)] disabled:opacity-50"
      onChange={(e) => {
        const next = e.target.checked
        startTransition(async () => {
          try {
            await toggleRoleCapability(role, cap, next)
            router.refresh()
          } catch (e) {
            toast.error(actionErrorMessage(
                e,
                t('Could not change {capability} for {role}', { capability: t(titleCase(cap)), role: t(titleCase(role)) })
              ))
          }
        })
      }}
    />
  )
}
