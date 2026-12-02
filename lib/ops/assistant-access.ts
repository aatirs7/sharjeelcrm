import { getSession } from '../auth'
import { aiConfigured } from './ai'

/** The developer's admin login, used to try the assistant before customers see it. */
const PREVIEW_REP = 'admin_aatir'

/**
 * Whether this person gets the CRM assistant (chat button and AI answers on
 * Ask). It needs a Claude key, and until ASSISTANT_ENABLED=true it is shown
 * only to the developer's login, so it can be tested before the shop sees it.
 */
export async function assistantAvailable(): Promise<boolean> {
  if (!(await aiConfigured())) return false
  if (process.env.ASSISTANT_ENABLED === 'true') return true
  const s = await getSession()
  return s?.repId === PREVIEW_REP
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
  if (process.env.ASSISTANT_ENABLED === 'true') return true
  const s = await getSession()
  return s?.repId === PREVIEW_REP
}
