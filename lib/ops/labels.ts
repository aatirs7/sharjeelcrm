/** Plain labels for Operations, safe to import from client components. */
export const CATEGORIES = [
  'login_problem',
  'account_issue',
  'delivery',
  'replacement',
  'refund',
  'payment',
  'pre_sale',
  'how_to',
  'complaint',
  'other',
] as const
export const URGENCIES = ['low', 'normal', 'high', 'urgent'] as const

export const CATEGORY_LABELS: Record<(typeof CATEGORIES)[number], string> = {
  login_problem: 'Login problem',
  account_issue: 'Account issue',
  delivery: 'Waiting for delivery',
  replacement: 'Replacement request',
  refund: 'Refund request',
  payment: 'Payment',
  pre_sale: 'Question before buying',
  how_to: 'How-to question',
  complaint: 'Complaint',
  other: 'Other',
}
