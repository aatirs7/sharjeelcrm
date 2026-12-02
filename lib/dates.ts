/**
 * Date display helpers. Every date the app shows is pinned to the shop's
 * timezone so server-rendered pages read the same no matter where they run.
 */

const TIME_ZONE = 'America/New_York'

type DateInput = Date | string | number | null | undefined

function toDate(d: DateInput): Date | null {
  if (d == null || d === '') return null
  const date = d instanceof Date ? d : new Date(d)
  return Number.isNaN(date.getTime()) ? null : date
}

const dateFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

const dateTimeFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

/** "Dec 1, 2026". Empty string for a missing date. */
export function fmtDate(d: DateInput): string {
  const date = toDate(d)
  return date ? dateFmt.format(date) : ''
}

/** "Dec 1, 2026, 3:04 PM". Empty string for a missing date. */
export function fmtDateTime(d: DateInput): string {
  const date = toDate(d)
  return date ? dateTimeFmt.format(date) : ''
}
