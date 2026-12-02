import { looksLikeHandover } from './conversation'

/**
 * What the AI (and the Operations page preview) may see of a ticket message.
 *
 * A message that looks like it carries login details is replaced whole, not
 * token by token: a half-masked login is still a login. Emails, phone numbers
 * and links with tokens in them are masked in everything else.
 */
export const HIDDEN_LOGIN = '[account login details hidden]'

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const PHONE = /\+?\d[\d\s().-]{7,}\d/g
const URL_RE = /https?:\/\/[^\s<>]+/gi
const LONG_TOKEN = /\b[A-Za-z0-9_-]{24,}\b/g

export function redactMessage(text: string, attachments: string[] = []): string {
  if (looksLikeHandover(text, attachments)) return HIDDEN_LOGIN
  return text
    .replace(URL_RE, (u) => {
      try {
        const url = new URL(u)
        // Links with a query or a long path often carry codes or tokens.
        return url.search || url.pathname.length > 30 ? `[link to ${url.hostname}]` : u
      } catch {
        return '[link]'
      }
    })
    .replace(EMAIL, '[email]')
    .replace(PHONE, '[phone]')
    .replace(LONG_TOKEN, '[code]')
}
