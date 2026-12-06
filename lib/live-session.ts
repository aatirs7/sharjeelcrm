import { eq } from 'drizzle-orm'
import { db } from './db'
import { reps } from './db/schema'
import type { Session } from './session'

const STAFF = new Set(['admin', 'manager', 'worker'])

/**
 * The cookie says who someone was when they signed in. For staff (not the
 * owner) check the worker row on every request: a removed or deactivated
 * worker loses access at once, and a role change applies straight away
 * instead of when the 30-day cookie expires.
 */
export async function liveSession(session: Session | null): Promise<Session | null> {
  if (!session || !STAFF.has(session.role)) return session
  if (!session.repId) return null
  const rep = await db.query.reps.findFirst({ where: eq(reps.id, session.repId), columns: { active: true, role: true } })
  if (!rep || !rep.active) return null
  const role = STAFF.has(rep.role) ? (rep.role as Session['role']) : 'worker'
  return { ...session, role }
}
