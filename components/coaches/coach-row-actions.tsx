'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { setCoachStatus, generateLoginCode } from '@/lib/actions/coaches'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { titleCase } from '@/lib/labels'
import { actionErrorMessage } from '@/lib/action-error'
import { useT } from '@/lib/i18n/client'

const STATUSES = ['active', 'paused', 'banned'] as const

export function CoachRowActions({
  coachId,
  status,
  hasCode,
}: {
  coachId: string
  status: string
  hasCode: boolean
}) {
  const router = useRouter()
  const t = useT()
  const [pending, startTransition] = useTransition()
  const [code, setCode] = useState<string | null>(null)
  const [confirmRotate, setConfirmRotate] = useState(false)

  function changeStatus(next: string | null) {
    if (!next || next === status) return
    startTransition(async () => {
      try {
        await setCoachStatus(coachId, next as (typeof STATUSES)[number])
        toast.success(t('Coach is now {status}', { status: t(titleCase(next)) }))
        router.refresh()
      } catch (e) {
        toast.error(actionErrorMessage(e, t('Could not change the coach status')))
      }
    })
  }

  function rotate() {
    startTransition(async () => {
      try {
        const c = await generateLoginCode(coachId)
        setCode(c)
        router.refresh()
      } catch (e) {
        toast.error(actionErrorMessage(e, t('Could not make a new login code')))
      }
    })
  }

  return (
    <div className="flex items-center justify-end gap-2">
      <Select
        items={STATUSES.map((s) => ({ value: s, label: t(titleCase(s)) }))}
        value={status}
        onValueChange={changeStatus}
        disabled={pending}
      >
        <SelectTrigger aria-label={t('Coach status')} className="h-8 w-[110px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STATUSES.map((s) => (
            <SelectItem key={s} value={s}>
              {t(titleCase(s))}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        size="sm"
        variant="outline"
        onClick={() => (hasCode ? setConfirmRotate(true) : rotate())}
        disabled={pending}
      >
        {hasCode ? t('New login code') : t('Login code')}
      </Button>

      <ConfirmDialog
        open={confirmRotate}
        onOpenChange={setConfirmRotate}
        description={t('Are you sure? Their current login stops working.')}
        confirmLabel={t('Make a new code')}
        destructive
        pending={pending}
        onConfirm={rotate}
      />

      <Dialog open={code != null} onOpenChange={(o) => !o && setCode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Login code')}</DialogTitle>
            <DialogDescription>
              {t(
                'Share this with the coach. It is shown only once and cannot be looked up later. If it gets lost, make a new one.'
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border bg-muted px-4 py-3 text-center font-mono text-xl tracking-[0.25em]">
            {code}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
