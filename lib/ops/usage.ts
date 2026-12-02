import { db } from '../db'
import { aiUsage } from '../db/schema'

/**
 * Claude API usage, recorded per call so the shop's AI cost can be billed.
 * Prices are US dollars per million tokens (Anthropic list prices, Dec 2026).
 * Cache writes cost 1.25x input; cache reads are the listed read price.
 * This is an estimate: the Anthropic Console's usage page is the bill.
 */
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5 },
}

export type UsageFeature = 'triage' | 'draft' | 'assistant' | 'partner_message' | 'testing'

export interface RawUsage {
  input_tokens?: number | null
  output_tokens?: number | null
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
}

export function costMicros(model: string, u: RawUsage): number {
  const p = PRICES[model] ?? PRICES[Object.keys(PRICES).find((k) => model.startsWith(k)) ?? 'claude-sonnet-5-5']
  const input = u.input_tokens ?? 0
  const output = u.output_tokens ?? 0
  const write = u.cache_creation_input_tokens ?? 0
  const read = u.cache_read_input_tokens ?? 0
  // $ per million tokens x tokens = millionths of a dollar.
  return Math.round(input * p.input + output * p.output + write * p.input * 1.25 + read * p.cacheRead)
}

/** Record one call. Never throws: a logging failure must not break the feature. */
export async function recordUsage(feature: UsageFeature, model: string, u: RawUsage | null | undefined, ok = true): Promise<void> {
  if (!u) return
  // Local test scripts set AI_USAGE_FEATURE=testing so their calls are never billed.
  const tag: UsageFeature = process.env.AI_USAGE_FEATURE === 'testing' ? 'testing' : feature
  try {
    await db.insert(aiUsage).values({
      feature: tag,
      model,
      inputTokens: u.input_tokens ?? 0,
      outputTokens: u.output_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      cacheReadTokens: u.cache_read_input_tokens ?? 0,
      costMicros: costMicros(model, u),
      ok,
    })
  } catch (err) {
    console.error('[ai-usage] could not record', err)
  }
}

export const FEATURE_LABELS: Record<string, string> = {
  triage: 'Ticket sorting',
  draft: 'Reply drafts',
  assistant: 'Assistant and Ask',
  partner_message: 'Partner messages',
  testing: 'Testing (ours)',
}
