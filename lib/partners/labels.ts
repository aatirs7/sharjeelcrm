/** English labels for Partner Hub values (translated at render with t()). */
export function statusLabel(s: string): string {
  return (
    ({
      new: 'New',
      onboarding: 'Onboarding',
      active: 'Active',
      needs_attention: 'Needs attention',
      inactive: 'Inactive',
      contract_expired: 'Contract expired',
      paused: 'Paused',
      banned: 'Terminated',
    }) as Record<string, string>
  )[s] ?? s
}

export function tierLabel(s: string): string {
  return ({ affiliate: 'Affiliate', creator: 'Creator Partner', premium: 'Premium Partner', strategic: 'Strategic Partner' } as Record<string, string>)[s] ?? s
}

export const PLATFORM_LABELS: Record<string, string> = {
  tiktok: 'TikTok',
  instagram: 'Instagram',
  youtube: 'YouTube',
  x: 'X',
  facebook: 'Facebook',
  live: 'LIVE',
  other: 'Other',
}

export const CONTENT_STATUS: Record<string, string> = {
  submitted: 'Waiting for review',
  approved: 'Approved',
  rejected: 'Rejected',
  needs_correction: 'Needs a fix',
}

export const REWARD_STATUS: Record<string, string> = {
  eligible: 'Eligible',
  recommended: 'Recommended',
  approved: 'Approved',
  issued: 'Issued',
  redeemed: 'Redeemed',
  rejected: 'Rejected',
  expired: 'Expired',
}
