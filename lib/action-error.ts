/**
 * Turn an error thrown by a server action into toast text. A plain Error with
 * a short message (our own `throw new Error('...')`) is worth showing. In
 * production Next.js swaps thrown messages for a long generic one, which the
 * length cap rejects, so the caller's specific sentence is shown instead.
 */
export function actionErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    const msg = err.message.trim()
    if (msg && msg.length <= 140 && !msg.includes('\n')) return `${fallback}: ${msg}`
  }
  return fallback
}
