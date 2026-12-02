'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { replacementStatus } from '@/lib/db/schema'
import { titleCase } from '@/lib/labels'
import { useT } from '@/lib/i18n/client'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export function IssuesFilters({ replacement }: { replacement: string }) {
  const router = useRouter()
  const params = useSearchParams()
  const t = useT()

  function setParam(value: string) {
    const next = new URLSearchParams(params.toString())
    if (value === 'all') next.delete('replacement')
    else next.set('replacement', value)
    next.delete('limit')
    router.push(`/issues?${next.toString()}`)
  }

  const items = [
    { value: 'all', label: t('All replacement statuses') },
    ...replacementStatus.enumValues.map((r) => ({ value: r, label: t(titleCase(r)) })),
  ]

  return (
    <div className="flex justify-center">
      <Select items={items} value={replacement} onValueChange={(v) => setParam(v ?? 'all')}>
        <SelectTrigger aria-label={t('Filter by replacement status')} className="w-full sm:w-[220px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('All replacement statuses')}</SelectItem>
          {replacementStatus.enumValues.map((r) => (
            <SelectItem key={r} value={r}>
              {t(titleCase(r))}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
