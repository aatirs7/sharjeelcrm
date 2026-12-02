import { getSession } from '../auth'
import { aiConfigured } from './ai'

/** The developer's admin login, used to try the assistant before customers see it. */
const PREVIEW_REP = 'admin_aatir'

/**
 * Whether this person gets the CRM assistant (chat button and AI answers on
 * Ask). On for every staff login whenever a Claude key is set. Setting
 * ASSISTANT_ENABLED=false turns it off for everyone but the developer.
 */
export async function assistantAvailable(): Promise<boolean> {
  if (!(await aiConfigured())) return false
  return assistantVisible()
}

/**
 * Whether ticket labels and reply drafts run. The watcher (no signed-in person)
 * drafts only once OPS_AI_ENABLED=true, after the policies are written and the
 * drafts have been checked; until then only the developer can make drafts by hand.
 */
export function opsAiSwitchedOn(): boolean {
  return process.env.OPS_AI_ENABLED === 'true'
}

export async function opsAiAvailable(): Promise<boolean> {
  if (!(await aiConfigured())) return false
  if (opsAiSwitchedOn()) return true
  const s = await getSession()
  return s?.repId === PREVIEW_REP
}

/** Whether the assistant should appear at all for this person (key or not). */
export async function assistantVisible(): Promise<boolean> {
  if (process.env.ASSISTANT_ENABLED !== 'false') return true
  const s = await getSession()
  return s?.repId === PREVIEW_REP
}
