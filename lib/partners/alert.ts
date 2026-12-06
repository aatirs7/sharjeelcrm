import { crmBaseUrl } from '@/lib/app-url'
import { postAdminNotify } from '@/lib/discord-posts'
import { attentionFor, partnerRows, type AttentionKind } from './core'

const LABEL: Record<AttentionKind, string> = {
  payout_request: 'Payout requests waiting',
  ready_to_pay: 'Commission ready to pay 7+ days',
  content_review: 'Videos to review',
  reward_ready: 'Rewards ready to approve',
  contract_expired: 'Agreements ended',
  contract_ending: 'Agreements ending this week',
  contract_review: 'Agreement reviews due',
  follow_up_due: 'Follow-ups due',
  behind_on_content: 'Behind on monthly videos',
  no_content: 'No video in 14 days',
  link_missing: 'Our link missing from their bio',
  top_performer: 'Top performers',
}

const fill = (s: string, v?: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v?.[k] ?? ''))

/**
 * Spec E/notifications: the Partner Hub "needs attention" list, sent once a day
 * to the private staff channel so it doesn't only live on a screen. Silent when
 * nothing needs anyone. No money amounts, only what needs doing.
 */
export async function postPartnerAttention(): Promise<number> {
  const items = attentionFor(await partnerRows()).filter((a) => a.kind !== 'top_performer')
  if (!items.length) return 0
  const counts = new Map<AttentionKind, number>()
  for (const a of items) counts.set(a.kind, (counts.get(a.kind) ?? 0) + 1)
  const lines = [
    ...[...counts].map(([k, n]) => `${LABEL[k]}: ${n}`),
    '',
    'Most urgent:',
    ...items.slice(0, 8).map((a) => `- ${a.partner}: ${fill(a.detail, a.values)}`),
    '',
    `[Open the Partner Hub](${crmBaseUrl()}/partners)`,
  ]
  await postAdminNotify('🤝 Partners needing attention', lines, 0x8b5cf6)
  return items.length
}
