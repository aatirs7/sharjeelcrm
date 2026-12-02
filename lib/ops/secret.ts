import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { getSetting, setSetting } from '../settings'

/**
 * The Claude API key for Operations. Entered once in Settings and stored
 * encrypted (AES-256-GCM, key derived from the app's server secret), so a copy
 * of the database alone does not reveal it. ANTHROPIC_API_KEY in the
 * environment, when set, wins.
 */
function key(): Buffer {
  const secret = process.env.APP_PIN_SECRET || process.env.CRON_SECRET
  if (!secret) throw new Error('No server secret to encrypt with')
  return createHash('sha256').update(`ops-anthropic-key:${secret}`).digest()
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64url')).join('.')
}

export function decryptSecret(packed: string): string | null {
  try {
    const [iv, tag, data] = packed.split('.').map((p) => Buffer.from(p, 'base64url'))
    const d = createDecipheriv('aes-256-gcm', key(), iv)
    d.setAuthTag(tag)
    return Buffer.concat([d.update(data), d.final()]).toString('utf8')
  } catch {
    return null // secret rotated or value damaged: treat as not set
  }
}

export async function getAnthropicKey(): Promise<string | null> {
  const env = process.env.ANTHROPIC_API_KEY?.trim()
  if (env) return env
  const stored = await getSetting('opsAnthropicKey')
  return stored ? decryptSecret(stored) : null
}

export async function saveAnthropicKey(plain: string | null): Promise<void> {
  await setSetting('opsAnthropicKey', plain ? encryptSecret(plain.trim()) : null)
}
