/** Page size for long lists: default 100, grows by 100, capped at 2000. */
export const LIST_STEP = 100
export const LIST_MAX = 2000

export function parseLimit(raw: string | string[] | undefined): number {
  const value = Number(Array.isArray(raw) ? raw[0] : raw)
  if (!Number.isFinite(value) || value <= 0) return LIST_STEP
  return Math.min(LIST_MAX, Math.max(LIST_STEP, Math.ceil(value / LIST_STEP) * LIST_STEP))
}

/** "Showing 100 of 1,431" */
export function showingMeta(shown: number, total: number): string {
  return `Showing ${shown.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}`
}
