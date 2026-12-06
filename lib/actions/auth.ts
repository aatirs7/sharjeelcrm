'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { and, eq, gte, lt, sql } from 'drizzle-orm'
import { db } from '../db'
import { coaches, loginFailures, reps } from '../db/schema'
import { isCorrectPin, PIN_COOKIE, PIN_MAX_AGE } from '../pin'
import { mintSession, hashLoginCode } from '../session'
import { landingFor, type Role } from '../permissions'
import { getT } from '../i18n/server'

export interface PinState {
  error?: string
}

function setSessionCookie(jar: Awaited<ReturnType<typeof cookies>>, token: string) {
  jar.set(PIN_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: PIN_MAX_AGE,
  })
}

/**
 * One login field, two credentials:
 *  - the admin PIN mints an admin session (sees everything);
 *  - a coach login code mints a coach session scoped to that coach.
 * Codes are matched by HMAC (never stored or compared in plaintext).
 */
export async function submitPin(_prev: PinState, formData: FormData): Promise<PinState> {
  const input = String(formData.get('pin') ?? '').trim()
  const next = String(formData.get('next') ?? '/')
  const t = await getT()
  if (!input) return { error: t('Enter your PIN or code.') }

  // Rate limit: a short PIN must not be guessable by trying them all.
  const ipKey = await clientKey()
  const [recent] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(loginFailures)
    .where(and(eq(loginFailures.ipKey, ipKey), gte(loginFailures.at, new Date(Date.now() - WINDOW_MS))))
  if ((recent?.n ?? 0) >= MAX_FAILURES) return { error: t('Too many wrong attempts. Try again in 15 minutes.') }

  const jar = await cookies()

  // Master PIN -> owner.
  if (isCorrectPin(input)) {
    setSessionCookie(jar, mintSession('owner', 'local_admin'))
    redirect(next.startsWith('/') && !next.startsWith('//') ? next : '/')
  }

  const codeHash = hashLoginCode(input)

  // Staff login code (owner/admin/manager/worker) — role comes from the rep row.
  const staff = await db.query.reps.findFirst({
    where: and(eq(reps.loginCodeHash, codeHash), eq(reps.active, true)),
  })
  if (staff) {
    const role = (staff.role as Role) ?? 'worker'
    setSessionCookie(jar, mintSession(role, staff.id))
    redirect(landingFor(role))
  }

  // Coach login code (HMAC lookup, active coaches only).
  const coach = await db.query.coaches.findFirst({
    where: and(eq(coaches.loginCodeHash, codeHash), eq(coaches.status, 'active')),
  })
  if (coach) {
    setSessionCookie(jar, mintSession('coach', coach.id))
    redirect('/coach')
  }

  await db.insert(loginFailures).values({ ipKey })
  await db.delete(loginFailures).where(lt(loginFailures.at, new Date(Date.now() - 86_400_000)))
  return { error: t('Incorrect PIN or code.') }
}

const MAX_FAILURES = 8
const WINDOW_MS = 15 * 60_000

/** The caller's IP as Vercel reports it (first hop of x-forwarded-for). */
async function clientKey(): Promise<string> {
  const h = await headers()
  return (h.get('x-real-ip') || h.get('x-forwarded-for')?.split(',')[0] || 'unknown').trim().slice(0, 64)
}

export async function signOut() {
  const jar = await cookies()
  jar.delete(PIN_COOKIE)
  redirect('/login')
}
