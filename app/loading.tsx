'use client'

import { useT } from '@/lib/i18n/client'

/** Shown while a page's data loads, instead of the old page sitting there. */
export default function Loading() {
  const t = useT()
  return (
    <div className="space-y-6" aria-busy="true" aria-label={t('Loading')}>
      <div className="flex flex-col items-center gap-3 border-b border-border/60 pb-6">
        <div className="h-3 w-24 animate-pulse rounded bg-muted" />
        <div className="h-8 w-56 animate-pulse rounded bg-muted" />
        <div className="h-3 w-40 animate-pulse rounded bg-muted" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl border bg-card" />
        ))}
      </div>
      <div className="space-y-2">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-14 animate-pulse rounded-lg border bg-card" />
        ))}
      </div>
    </div>
  )
}
