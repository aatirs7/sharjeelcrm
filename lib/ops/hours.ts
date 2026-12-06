import type { OpsSettings } from '@/lib/settings'

type Hours = Pick<OpsSettings, 'timezone' | 'openDays' | 'openTime' | 'closeTime' | 'holidays'>

const minutes = (hhmm: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h <= 24 && min < 60 ? h * 60 + min : null
}

/** Local date, weekday and minute of day in the shop's timezone. */
function local(at: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))
  return { date: `${get('year')}-${get('month')}-${get('day')}`, weekday, minute: Number(get('hour')) * 60 + Number(get('minute')) }
}

function previousDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/**
 * Is the team working at this moment? A window whose close is earlier than its
 * open (for example 18:00 to 02:00) runs past midnight: the hours after midnight
 * belong to the previous day's shift. A holiday closes that day's shift.
 * Bad settings count as open, so a typo never spams away messages.
 */
export function isOpen(h: Hours, at: Date = new Date()): boolean {
  const open = minutes(h.openTime)
  const close = minutes(h.closeTime)
  if (open === null || close === null || open === close) return true
  let now
  try {
    now = local(at, h.timezone)
  } catch {
    return true
  }
  const dayOpen = (weekday: number, date: string) => h.openDays.includes(weekday) && !h.holidays.includes(date)
  if (open < close) return dayOpen(now.weekday, now.date) && now.minute >= open && now.minute < close
  // Overnight shift.
  if (now.minute >= open) return dayOpen(now.weekday, now.date)
  if (now.minute < close) return dayOpen((now.weekday + 6) % 7, previousDay(now.date))
  return false
}
