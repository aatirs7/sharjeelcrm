'use client'

import Link from 'next/link'
import { useT } from '@/lib/i18n/client'
import { LIST_MAX, LIST_STEP } from '@/lib/list-limit'

/**
 * Centred "Show 100 more" link for long lists. Keeps every other search param
 * and bumps `limit`. Renders nothing once everything is on screen or the cap
 * is reached.
 */
export function ShowMore({
  path,
  params,
  limit,
  total,
}: {
  path: string
  params: Record<string, string | string[] | undefined>
  limit: number
  total: number
}) {
  const t = useT()
  if (total <= limit || limit >= LIST_MAX) return null
  const next = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (key === 'limit' || value == null) continue
    for (const v of Array.isArray(value) ? value : [value]) next.append(key, v)
  }
  const nextLimit = Math.min(LIST_MAX, limit + LIST_STEP)
  next.set('limit', String(nextLimit))
  const step = Math.min(LIST_STEP, total - limit, nextLimit - limit)
  return (
    <div className="flex justify-center">
      <Link
        href={`${path}?${next.toString()}`}
        scroll={false}
        className="rounded-xl border bg-card px-4 py-2 font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground hover:text-foreground"
      >
        {t('Show {count} more', { count: step })}
      </Link>
    </div>
  )
}
