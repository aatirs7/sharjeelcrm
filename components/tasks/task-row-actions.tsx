'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { completeTask, reopenTask, snoozeTask } from '@/lib/actions/tasks'
import { actionErrorMessage } from '@/lib/action-error'
import { Button } from '@/components/ui/button'

export function TaskRowActions({ taskId, status }: { taskId: string; status: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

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
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => reopenTask(taskId), 'Task reopened', 'Could not reopen the task')}>
        Reopen
      </Button>
    )
  }

  return (
    <div className="flex justify-end gap-1">
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => snoozeTask(taskId, 1), 'Snoozed 1 day', 'Could not snooze the task')}>
        Snooze
      </Button>
      <Button size="sm" disabled={pending} onClick={() => run(() => completeTask(taskId), 'Task done', 'Could not mark the task done')}>
        Done
      </Button>
    </div>
  )
}
