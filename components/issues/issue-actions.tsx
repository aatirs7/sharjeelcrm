'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { useT } from '@/lib/i18n/client'
import { updateIssue, resolveIssue, reopenIssue } from '@/lib/actions/issues'
import { replacementStatus } from '@/lib/db/schema'
import { titleCase } from '@/lib/labels'
import { actionErrorMessage } from '@/lib/action-error'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export function IssueActions({
  issueId,
  replacementStatus: repl,
  resolved,
}: {
  issueId: string
  replacementStatus: string
  resolved: boolean
}) {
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

  return (
    <div className="flex items-center justify-end gap-2">
      <Select
        items={replacementStatus.enumValues.map((r) => ({ value: r, label: t(titleCase(r)) }))}
        value={repl}
        disabled={pending || resolved}
        onValueChange={(v) =>
          v &&
          run(
            () => updateIssue(issueId, { replacementStatus: v as (typeof replacementStatus.enumValues)[number] }),
            t('Replacement updated'),
            t('Could not change the replacement status')
          )
        }
      >
        <SelectTrigger aria-label={t('Replacement status')} className="w-[150px]" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {replacementStatus.enumValues.map((r) => (
            <SelectItem key={r} value={r}>
              {t(titleCase(r))}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {resolved ? (
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => reopenIssue(issueId), t('Issue reopened'), t('Could not reopen the issue'))}>
          {t('Reopen')}
        </Button>
      ) : (
        <Button size="sm" disabled={pending} onClick={() => run(() => resolveIssue(issueId), t('Issue resolved'), t('Could not resolve the issue'))}>
          {t('Resolve')}
        </Button>
      )}
    </div>
  )
}
