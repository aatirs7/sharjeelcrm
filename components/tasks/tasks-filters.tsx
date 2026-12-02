'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { taskStatus, taskType } from '@/lib/db/schema'
import { titleCase } from '@/lib/labels'
import { useT } from '@/lib/i18n/client'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export function TasksFilters({ status, type }: { status: string; type: string }) {
  const router = useRouter()
  const params = useSearchParams()
  const t = useT()

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params.toString())
    if (value === 'all') next.delete(key)
    else next.set(key, value)
    next.delete('limit')
    router.push(`/tasks?${next.toString()}`)
  }

  const groups = [
    { key: 'status', value: status, label: t('All statuses'), aria: t('Filter by status'), options: taskStatus.enumValues },
    { key: 'type', value: type, label: t('All types'), aria: t('Filter by task type'), options: taskType.enumValues },
  ]

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-center">
      {groups.map((g) => (
        <Select
          key={g.key}
          items={[
            { value: 'all', label: g.label },
            ...g.options.map((o) => ({ value: o, label: t(titleCase(o)) })),
          ]}
          value={g.value}
          onValueChange={(v) => setParam(g.key, v ?? 'all')}
        >
          <SelectTrigger aria-label={g.aria} className="w-full sm:w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{g.label}</SelectItem>
            {g.options.map((o) => (
              <SelectItem key={o} value={o}>
                {t(titleCase(o))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ))}
    </div>
  )
}
