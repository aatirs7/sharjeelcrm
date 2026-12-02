/**
 * Who is waiting on whom in a ticket. Pure functions only (no I/O), so the
 * rules can be checked against real chats before anything acts on them.
 *
 * Only these rules decide whether a customer is waiting. The AI may label a
 * ticket, but it can never hide a waiting customer: ticket text is written by
 * customers, and a failed or manipulated AI call must not make one disappear.
 */

export interface ConvMessage {
  id: string
  authorId: string
  bot: boolean
  at: Date
  text: string
  attachments: string[]
}

export interface ConvContext {
  /** The buyer: the ticket's member overwrite(s) plus the deal's Discord id. */
  customerIds: Set<string>
  /** Staff Discord ids from Settings. Empty means "anyone who isn't the customer". */
  staffIds: Set<string>
  /** Replies this CRM sent with Approve & Send (posted by the bot, but they are staff replies). */
  sentIds: Set<string>
}

export type Side = 'customer' | 'staff' | 'auto'

export interface ConvState {
  /** True when no customer could be identified; nothing is treated as answered. */
  customerUnknown: boolean
  lastSide: Side | null
  /** The customer's first message after the last staff reply, if they are waiting. */
  waitingSince: Date | null
  /** Ids of the customer's unanswered messages, oldest first. */
  waitingIds: string[]
  /** The unanswered messages are only "thanks" / "ok" style closings: no reply needed. */
  closingOnly: boolean
  /**
   * The unanswered messages read like an acknowledgement ("Ok I'll try that
   * tomorrow", "Nevermind it's been sorted"). Still listed, never alerted.
   */
  probablyDone: boolean
  lastCustomerId: string | null
  lastCustomerAt: Date | null
  lastStaffAt: Date | null
  /** First staff message that looks like an account hand-over (login details). */
  handover: { id: string; at: Date } | null
  customerMessageCount: number
  staffMessageCount: number
}

export function sideOf(m: ConvMessage, ctx: ConvContext): Side {
  if (ctx.sentIds.has(m.id)) return 'staff'
  if (m.bot) return 'auto'
  if (ctx.customerIds.has(m.authorId)) return 'customer'
  if (ctx.staffIds.size > 0 && !ctx.staffIds.has(m.authorId)) {
    // A non-staff human who isn't the buyer (a friend added to the ticket):
    // their questions still need an answer, so they count as the customer side.
    return 'customer'
  }
  return 'staff'
}

const CLOSING =
  /^(?:(?:thanks?|thank\s*(?:you|u)(?:\s*so\s*much)?|ty(?:sm)?|thx|tysm|ok(?:ay)?|k|alright|ai?ght|great|perfect|cool|nice|awesome|bet|got\s*it|appreciate\s*(?:it|you|u)|much\s*appreciated|will\s*do|sounds\s*good|np|no\s*problem|all\s*good|done|received|yes\s*thanks?|ok\s*thanks?|ok\s*ty)[\s!.,]*)+$/i
const EMOJI_ONLY = /^[\s\p{Extended_Pictographic}\p{Emoji_Modifier}‍️]+$/u

/** A short closing like "thanks!" or "👍" that needs no reply. */
export function isClosingMessage(text: string, attachments: string[]): boolean {
  if (attachments.length) return false
  const t = text.trim()
  if (!t) return false
  if (t.length > 40) return false
  return CLOSING.test(t) || EMOJI_ONLY.test(t)
}

const ACK_START =
  /^(?:ok(?:ay)?|k|alright|ai?ght|thanks?|thank\s*(?:you|u)|ty|thx|appreciate|got\s*it|bet|cool|great|perfect|nice|awesome|will\s*do|sounds\s*good|nevermind|never\s*mind|nvm|all\s*good|no\s*worries|understood|yes\s*thanks?)\b/i
const ACK_ANYWHERE = /\b(?:it'?s\s+(?:been\s+)?sorted|figured\s+it\s+out|got\s+in|works?\s+now|working\s+now|all\s+sorted|nevermind|never\s*mind)\b/i
const RESOLVED =
  /\b(?:it'?s\s+(?:been\s+)?sorted|all\s+sorted|figured\s+it\s+out|i\s+got\s+it|got\s+in|i'?m\s+in|works?\s+now|working\s+now|nevermind|never\s*mind|nvm)\b/i
const ASKS =/\?|\b(?:refund|money\s*back|scam|not\s+working|doesn'?t\s+work|didn'?t\s+work|can'?t|cannot|won'?t\s+let|error|banned|suspended|help|urgent|asap|still\s+waiting|where\s+is|when\s+will)\b/i

/**
 * An acknowledgement that probably needs no answer. Anything with a question,
 * a complaint word or an attachment is never treated as one.
 */
export function isAcknowledgement(text: string, attachments: string[]): boolean {
  if (attachments.length) return false
  const t = text.trim()
  if (!t || t.length > 200) return false
  if (isClosingMessage(t, attachments)) return true
  if (ASKS.test(t)) return false
  return ACK_START.test(t) || ACK_ANYWHERE.test(t)
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i
const SECRET_WORD = /\b(?:pass(?:word)?|pwd?|pw|passcode|2fa|otp|backup\s*codes?|recovery\s*codes?|login\s*details|credentials)\b/i
const LABELLED = /\b(?:user(?:name)?|login|e-?mail|acc(?:ount)?)\s*[:=-]\s*\S+/i
const LABELLED_SECRET = /\b(?:pass(?:word)?|pwd?|pw)\s*[:=-]\s*\S+/i

/**
 * True when a message looks like it hands over account login details. Used to
 * suggest (never set) "delivered", and to keep logins away from the AI.
 */
export function looksLikeHandover(text: string, attachments: string[] = []): boolean {
  if (LABELLED_SECRET.test(text)) return true
  if (EMAIL.test(text) && SECRET_WORD.test(text)) return true
  if (LABELLED.test(text) && SECRET_WORD.test(text)) return true
  // A text file posted alongside login words (some staff paste logins as a file).
  if (attachments.some((a) => /\.(txt|csv)$/i.test(a)) && SECRET_WORD.test(text)) return true
  return false
}

/** Messages must be oldest first. */
export function conversationState(messages: ConvMessage[], ctx: ConvContext): ConvState {
  const state: ConvState = {
    customerUnknown: ctx.customerIds.size === 0,
    lastSide: null,
    waitingSince: null,
    waitingIds: [],
    closingOnly: false,
    probablyDone: false,
    lastCustomerId: null,
    lastCustomerAt: null,
    lastStaffAt: null,
    handover: null,
    customerMessageCount: 0,
    staffMessageCount: 0,
  }
  let pending: ConvMessage[] = []
  for (const m of messages) {
    const side = sideOf(m, ctx)
    if (side === 'auto') continue
    state.lastSide = side
    if (side === 'customer') {
      state.customerMessageCount++
      state.lastCustomerId = m.id
      state.lastCustomerAt = m.at
      pending.push(m)
    } else {
      state.staffMessageCount++
      state.lastStaffAt = m.at
      pending = []
      if (!state.handover && looksLikeHandover(m.text, m.attachments)) state.handover = { id: m.id, at: m.at }
    }
  }
  if (pending.length) {
    state.waitingSince = pending[0].at
    state.waitingIds = pending.map((m) => m.id)
    state.closingOnly = pending.every((m) => isClosingMessage(m.text, m.attachments))
    const last = pending[pending.length - 1]
    state.probablyDone =
      state.closingOnly ||
      pending.every((m) => isAcknowledgement(m.text, m.attachments)) ||
      // "Nevermind, got it" after earlier questions: the customer sorted it.
      (!last.attachments.length && RESOLVED.test(last.text) && !ASKS.test(last.text))
  }
  return state
}
