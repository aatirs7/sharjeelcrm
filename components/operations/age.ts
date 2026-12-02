import type { TFn } from '@/lib/i18n/core'

const HOUR = 60 * 60_000

/** Same buckets as ageText() in lib/ops/alerts, but in the reader's language. */
export function localAge(ms: number, t: TFn): string {
  const h = Math.floor(ms / HOUR)
  if (h < 1) return t('{n} min', { n: Math.max(1, Math.floor(ms / 60_000)) })
  if (h < 48) return t('{n}h', { n: h })
  return t('{n} days', { n: Math.floor(h / 24) })
}
