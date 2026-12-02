'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { leadStatus, leadSource } from '@/lib/db/schema'
import { titleCase } from '@/lib/labels'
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
  const params = useSearchParams()

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params.toString())
    if (value === 'all' || value === '') next.delete(key)
    else next.set(key, value)
    next.delete('limit')
    router.push(`/tickets?${next.toString()}`)
  }

  const statusItems = [
    { value: 'all', label: 'All statuses' },
    ...leadStatus.enumValues.map((s) => ({ value: s, label: titleCase(s) })),
  ]
  const repItems = [
    { value: 'all', label: 'All workers' },
    ...reps.map((r) => ({ value: r.id, label: r.displayName ?? r.email ?? r.id })),
  ]
  const sourceItems = [
    { value: 'all', label: 'All sources' },
    ...leadSource.enumValues.map((s) => ({ value: s, label: titleCase(s) })),
  ]
  const productItems = [
    { value: 'all', label: 'All products' },
    ...products.map((p) => ({ value: p.id, label: p.name })),
  ]

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-center">
      <Select items={statusItems} value={status} onValueChange={(v) => setParam('status', v ?? 'all')}>
        <SelectTrigger aria-label="Filter by status" className="w-full sm:w-[180px]">
          <SelectValue placeholder="Status" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All statuses</SelectItem>
          {leadStatus.enumValues.map((s) => (
            <SelectItem key={s} value={s}>
              {titleCase(s)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select items={repItems} value={rep} onValueChange={(v) => setParam('rep', v ?? 'all')}>
        <SelectTrigger aria-label="Filter by worker" className="w-full sm:w-[200px]">
          <SelectValue placeholder="Worker" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All workers</SelectItem>
          {reps.map((r) => (
            <SelectItem key={r.id} value={r.id}>
              {r.displayName ?? r.email ?? r.id}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select items={sourceItems} value={source} onValueChange={(v) => setParam('source', v ?? 'all')}>
        <SelectTrigger aria-label="Filter by source" className="w-full sm:w-[160px]">
          <SelectValue placeholder="Source" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All sources</SelectItem>
          {leadSource.enumValues.map((s) => (
            <SelectItem key={s} value={s}>
              {titleCase(s)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {products.length > 0 && (
        <Select items={productItems} value={product} onValueChange={(v) => setParam('product', v ?? 'all')}>
          <SelectTrigger aria-label="Filter by product" className="w-full sm:w-[180px]">
            <SelectValue placeholder="Product" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All products</SelectItem>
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
        placeholder="Referral code"
        aria-label="Filter by referral code"
        className="w-full font-mono sm:w-[160px]"
        onKeyDown={(e) => {
          if (e.key === 'Enter') setParam('code', (e.target as HTMLInputElement).value.trim())
        }}
        onBlur={(e) => setParam('code', e.target.value.trim())}
      />
    </div>
  )
}
