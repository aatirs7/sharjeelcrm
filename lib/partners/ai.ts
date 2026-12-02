import Anthropic from '@anthropic-ai/sdk'
import { getAnthropicKey } from '../ops/secret'
import { cleanReply, DRAFT_MODEL } from '../ops/ai'
import { recordUsage } from '../ops/usage'

export const MESSAGE_KINDS = {
  content_reminder: 'A friendly reminder about their monthly content target',
  inactive: 'Check in with a partner who has gone quiet',
  payment_update: 'Tell them about their commission and payout',
  top_performer: 'Thank a high performer and suggest talking about better terms',
  welcome: 'Welcome a new partner and explain the next steps',
} as const
export type MessageKind = keyof typeof MESSAGE_KINDS

/**
 * Draft a short Discord/Instagram-style message to a partner. A person copies
 * and sends it; nothing is sent from here. Facts come from the CRM only.
 */
export async function draftPartnerMessage(kind: MessageKind, facts: string[]): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const key = await getAnthropicKey()
  if (!key) return { ok: false, error: 'Add a Claude API key in Settings first.' }
  const client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 40_000 })
  try {
    const res = await client.messages.create({
      model: DRAFT_MODEL,
      max_tokens: 1500,
      output_config: { effort: 'low' },
      system: `You write short direct messages from the ShahAccs team to one of their referral partners (coaches and creators who promote ShahAccs TikTok Shop accounts and earn commission per sale). Write in English, casual and warm, like a DM: 2 to 5 short sentences, no subject line, no sign-off name, no hashtags, no em dash character. Use only the facts given. Never promise money, terms or rewards that the facts don't state. Never mention internal tools or that you are an AI.`,
      messages: [{ role: 'user', content: `Purpose: ${MESSAGE_KINDS[kind]}\n\nFacts about this partner:\n${facts.join('\n')}` }],
    })
    await recordUsage('partner_message', res.model ?? DRAFT_MODEL, res.usage, res.stop_reason !== 'refusal')
    const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('\n')
    if (res.stop_reason === 'refusal' || !text.trim()) return { ok: false, error: 'Claude could not write this one. Try another type.' }
    return { ok: true, text: cleanReply(text) }
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return { ok: false, error: 'The Claude API key was rejected.' }
    return { ok: false, error: 'Could not reach Claude. Try again.' }
  }
}
