'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { leadStatus, leadSource } from '@/lib/db/schema'
import { titleCase } from '@/lib/labels'
import { useT } from '@/lib/i18n/client'
import type { Rep } from '@/lib/db/schema'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export function LeadsFilters({
  reps,
  status,
  rep,
  code,
  source = 'all',
  product = 'all',
  products = [],
}: {
  reps: Rep[]
  status: string
  rep: string
  code: string
  source?: string
  product?: string
  products?: { id: string; name: string }[]
}) {
  const router = useRouter()
  const t = useT()
  const params = useSearchParams()

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params.toString())
    if (value === 'all' || value === '') next.delete(key)
    else next.set(key, value)
    next.delete('limit')
    router.push(`/tickets?${next.toString()}`)
  }

  const statusItems = [
    { value: 'all', label: t('All statuses') },
    ...leadStatus.enumValues.map((s) => ({ value: s, label: t(titleCase(s)) })),
  ]
  const repItems = [
    { value: 'all', label: t('All workers') },
    ...reps.map((r) => ({ value: r.id, label: r.displayName ?? r.email ?? r.id })),
  ]
  const sourceItems = [
    { value: 'all', label: t('All sources') },
    ...leadSource.enumValues.map((s) => ({ value: s, label: t(titleCase(s)) })),
  ]
  const productItems = [
    { value: 'all', label: t('All products') },
    ...products.map((p) => ({ value: p.id, label: p.name })),
  ]

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-center">
      <Select items={statusItems} value={status} onValueChange={(v) => setParam('status', v ?? 'all')}>
        <SelectTrigger aria-label={t('Filter by status')} className="w-full sm:w-[180px]">
          <SelectValue placeholder={t('Status')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('All statuses')}</SelectItem>
          {leadStatus.enumValues.map((s) => (
            <SelectItem key={s} value={s}>
              {t(titleCase(s))}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select items={repItems} value={rep} onValueChange={(v) => setParam('rep', v ?? 'all')}>
        <SelectTrigger aria-label={t('Filter by worker')} className="w-full sm:w-[200px]">
          <SelectValue placeholder={t('Worker')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('All workers')}</SelectItem>
          {reps.map((r) => (
            <SelectItem key={r.id} value={r.id}>
              {r.displayName ?? r.email ?? r.id}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select items={sourceItems} value={source} onValueChange={(v) => setParam('source', v ?? 'all')}>
        <SelectTrigger aria-label={t('Filter by source')} className="w-full sm:w-[160px]">
          <SelectValue placeholder={t('Source')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('All sources')}</SelectItem>
          {leadSource.enumValues.map((s) => (
            <SelectItem key={s} value={s}>
              {t(titleCase(s))}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {products.length > 0 && (
        <Select items={productItems} value={product} onValueChange={(v) => setParam('product', v ?? 'all')}>
          <SelectTrigger aria-label={t('Filter by product')} className="w-full sm:w-[180px]">
            <SelectValue placeholder={t('Product')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('All products')}</SelectItem>
            {products.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <Input
        defaultValue={code}
        placeholder={t('Referral code')}
        aria-label={t('Filter by referral code')}
        className="w-full font-mono sm:w-[160px]"
        onKeyDown={(e) => {
          if (e.key === 'Enter') setParam('code', (e.target as HTMLInputElement).value.trim())
        }}
        onBlur={(e) => setParam('code', e.target.value.trim())}
      />
    </div>
  )
}
