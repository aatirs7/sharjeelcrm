'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { useT } from '@/lib/i18n/client'
import { completeTask, reopenTask, snoozeTask } from '@/lib/actions/tasks'
import { actionErrorMessage } from '@/lib/action-error'
import { Button } from '@/components/ui/button'

export function TaskRowActions({ taskId, status }: { taskId: string; status: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const t = useT()

  function run(fn: () => Promise<void>, msg: string, failed: string) {
    startTransition(async () => {
      try {
        await fn()
        toast.success(msg)
        router.refresh()
      } catch (e) {
        toast.error(actionErrorMessage(e, failed))
      }
    })
  }

  if (status === 'done') {
    return (
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => reopenTask(taskId), t('Task reopened'), t('Could not reopen the task'))}>
        {t('Reopen')}
      </Button>
    )
  }

  return (
    <div className="flex justify-end gap-1">
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => snoozeTask(taskId, 1), t('Snoozed 1 day'), t('Could not snooze the task'))}>
        {t('Snooze')}
      </Button>
      <Button size="sm" disabled={pending} onClick={() => run(() => completeTask(taskId), t('Task done'), t('Could not mark the task done'))}>
        {t('Done')}
      </Button>
    </div>
  )
}
