import { NextResponse, type NextRequest } from 'next/server'
import { PIN_COOKIE } from '@/lib/pin'
import { parseSession } from '@/lib/session'
import { liveSession } from '@/lib/live-session'
import { effectiveCan, capabilityForPath, landingFor } from '@/lib/permissions'
import { getRoleOverrides } from '@/lib/settings'

/**
 * Auth gate.
 *  - /login, /coach/join and /api/* are exempt (public signup + self-auth APIs).
 *  - No valid session -> /login.
 *  - Coaches can only see /coach/*; anything else redirects them to /coach.
 *  - Admins see everything.
 * Server actions/pages additionally assert role (defense in depth) — the proxy
 * is the first gate, not the only one.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl

  if (
    pathname === '/login' ||
    pathname === '/coach/join' ||
    pathname === '/sw.js' ||
    pathname === '/manifest.webmanifest' ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/ref/') ||
    pathname.startsWith('/designs/') ||
    /\.(png|ico|svg|jpg|jpeg|webmanifest|txt|xml)$/.test(pathname)
  ) {
    return NextResponse.next()
  }

  const session = await liveSession(parseSession(request.cookies.get(PIN_COOKIE)?.value))
  if (!session) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`
    return NextResponse.redirect(url)
  }

  if (session.role === 'coach') {
    // Exactly /coach and below: '/coaches' (the admin list) also starts with '/coach'.
    if (!(pathname === '/coach' || pathname.startsWith('/coach/'))) {
      const url = request.nextUrl.clone()
      url.pathname = '/coach'
      url.search = ''
      return NextResponse.redirect(url)
    }
    return NextResponse.next()
  }

  // Staff (owner/admin/manager/worker): gate each path by capability. Only
  // admin/manager can carry owner-set revokes, so only they need the lookup.
  const cap = capabilityForPath(pathname)
  const overrides =
    session.role === 'admin' || session.role === 'manager' ? await getRoleOverrides() : null
  if (!effectiveCan(session.role, cap, overrides)) {
    const url = request.nextUrl.clone()
    url.pathname = landingFor(session.role)
    url.search = ''
    return NextResponse.redirect(url)
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
