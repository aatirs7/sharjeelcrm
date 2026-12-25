import { NextResponse, after } from 'next/server'
import { coachForSlug, ensurePartnerInvite, recordClick, MAIN_INVITE } from '@/lib/partners/links'
import { isPreviewBot, referrerHost } from '@/lib/partners/link-rules'

export const dynamic = 'force-dynamic'

/**
 * A partner's link. shahaccs.com/r/<handle> lands here, the visit is counted,
 * and the visitor goes on to that partner's own Discord invite, which is how
 * their sale is credited later (lib/partners/links.ts). Promo codes work as a
 * handle too, so links shared before keep working. It always ends in the shop's
 * Discord, whatever goes wrong.
 */
export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }): Promise<Response> {
  let dest = MAIN_INVITE
  try {
    const { code } = await params
    const coach = await coachForSlug(decodeURIComponent(code))
    if (coach && coach.status === 'active') {
      const agent = req.headers.get('user-agent')
      if (!isPreviewBot(agent)) {
        const country = req.headers.get('x-vercel-ip-country')
        const from = referrerHost(req.headers.get('referer'))
        after(() => recordClick(coach.id, country, from).catch((e) => console.error('[links] click not counted', e)))
      }
      dest = (await ensurePartnerInvite(coach.id)) ?? MAIN_INVITE
    }
  } catch (e) {
    console.error('[links] link failed, using the main invite', e)
  }
  const res = NextResponse.redirect(dest, 302)
  res.headers.set('Cache-Control', 'no-store')
  return res
}
