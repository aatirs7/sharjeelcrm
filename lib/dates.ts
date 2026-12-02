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
