import { handleFeed } from '@/lib/feeds/scaleflow'

export const dynamic = 'force-dynamic'

/**
 * Read-only feed for the ScaleFlow CRM: sales and Blitz withdrawals, nothing else.
 * `Authorization: Bearer <SCALEFLOW_FEED_SECRET>`, checked in constant time before
 * the database module is even loaded. No secret set: 503. Wrong secret: 401.
 *   ?since=<ISO>   orders changed at or after this moment (refunds flow through)
 *   ?cursor=<...>  the previous page's nextCursor
 *   ?limit=<1-500> orders per page, default 200
 * Every withdrawal is sent on the first page (no cursor).
 */
export async function GET(req: Request): Promise<Response> {
  return handleFeed(req, process.env.SCALEFLOW_FEED_SECRET, async () => {
    const [{ db }, { feedLoader }] = await Promise.all([import('@/lib/db'), import('@/lib/feeds/scaleflow-query')])
    return feedLoader(db)
  })
}
