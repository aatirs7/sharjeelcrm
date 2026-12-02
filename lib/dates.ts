/**
 * Date display helpers. Every date the app shows is pinned to the shop's
 * timezone so server-rendered pages read the same no matter where they run.
 * Pass the person's language to get Russian month names.
 */

const TIME_ZONE = 'America/New_York'

type DateInput = Date | string | number | null | undefined
type DateLang = 'en' | 'ru'

function toDate(d: DateInput): Date | null {
  if (d == null || d === '') return null
  const date = d instanceof Date ? d : new Date(d)
  return Number.isNaN(date.getTime()) ? null : date
}

const DATE_OPTS: Intl.DateTimeFormatOptions = {
  timeZone: TIME_ZONE,
  month: 'short',
  day: 'numeric',
  year: 'numeric',
}

const DATE_TIME_OPTS: Intl.DateTimeFormatOptions = {
  ...DATE_OPTS,
  hour: 'numeric',
  minute: '2-digit',
}

const dateFmt = {
  en: new Intl.DateTimeFormat('en-US', DATE_OPTS),
  ru: new Intl.DateTimeFormat('ru-RU', DATE_OPTS),
}

const dateTimeFmt = {
  en: new Intl.DateTimeFormat('en-US', DATE_TIME_OPTS),
  ru: new Intl.DateTimeFormat('ru-RU', DATE_TIME_OPTS),
}

/** "Dec 1, 2026" (or "1 дек. 2026 г." in Russian). Empty string for a missing date. */
export function fmtDate(d: DateInput, lang: DateLang = 'en'): string {
  const date = toDate(d)
  return date ? dateFmt[lang].format(date) : ''
}

/** "Dec 1, 2026, 3:04 PM" (24-hour in Russian). Empty string for a missing date. */
export function fmtDateTime(d: DateInput, lang: DateLang = 'en'): string {
  const date = toDate(d)
  return date ? dateTimeFmt[lang].format(date) : ''
}

// ---------------------------------------------------------------------------
// Shop-day boundaries. The server runs in UTC, so "today" / "this week" /
// "this month" must be worked out in New York time, or evening sales land on
// the next day.

function nyParts(d: Date): { y: number; m: number; day: number; dow: number } {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' }).formatToParts(d)
  const get = (t: string) => p.find((x) => x.type === t)!.value
  const dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday')) // Monday = 0
  return { y: Number(get('year')), m: Number(get('month')), day: Number(get('day')), dow }
}

/** The UTC instant a New York calendar day starts (handles EST and EDT). */
export function nyMidnight(y: number, m: number, day: number): Date {
  for (const off of [5, 4]) {
    const t = new Date(Date.UTC(y, m - 1, day, off))
    const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hour: 'numeric', hour12: false }).format(t))
    if (h === 0 || h === 24) return t
  }
  return new Date(Date.UTC(y, m - 1, day, 5))
}

/** Start of today, this week (Monday) or this month, in New York time. */
export function nyStartOf(unit: 'day' | 'week' | 'month', now = new Date()): Date {
  const { y, m, day, dow } = nyParts(now)
  if (unit === 'month') return nyMidnight(y, m, 1)
  if (unit === 'day') return nyMidnight(y, m, day)
  // Date.UTC handles a day number below 1 by rolling back into the previous month.
  const back = new Date(Date.UTC(y, m - 1, day - dow))
  return nyMidnight(back.getUTCFullYear(), back.getUTCMonth() + 1, back.getUTCDate())
}
