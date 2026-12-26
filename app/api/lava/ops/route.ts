import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { createLavaInvoice, getLavaPayment, lavaConfigured, listLavaProducts } from '@/lib/lava'
import { sweepLavaCheckouts } from '@/lib/lava-payments'
import { getSetting } from '@/lib/settings'

export const dynamic = 'force-dynamic'

/**
 * Ops endpoint for Lava (Bearer SQUARE_OPS_SECRET, same as the Square one):
 *   ?mode=products   what is on sale at Lava, with offer ids (proves the key works)
 *   ?mode=probe&offerId=...&promoCode=...   makes one unpaid payment page and
 *                    says what it asks for. Nobody is charged, no ticket is touched.
 *   ?mode=sweep      confirm any paid Lava checkouts now (same as the hourly poll)
 */
export async function GET(req: Request): Promise<NextResponse> {
  const secret = process.env.SQUARE_OPS_SECRET
  const a = Buffer.from(req.headers.get('authorization') ?? '')
  const b = Buffer.from(`Bearer ${secret}`)
  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const q = new URL(req.url).searchParams
    if (q.get('mode') === 'probe') {
      const r = await createLavaInvoice({ email: 'probe@shahaccs.com', offerId: q.get('offerId') ?? '', promoCode: q.get('promoCode'), leadId: 'probe', returnUrl: 'https://shahaccs.com' })
      return NextResponse.json({ ...r, payment: await getLavaPayment(r.id) })
    }
    if (q.get('mode') === 'sweep') return NextResponse.json(await sweepLavaCheckouts())
    return NextResponse.json({ configured: lavaConfigured(), setting: await getSetting('lava'), products: await listLavaProducts() })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) })
  }
}
