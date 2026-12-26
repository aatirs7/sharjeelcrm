import { NextResponse } from 'next/server'
import { handleLavaEvent, verifyLavaSignature, type LavaEvent } from '@/lib/lava-webhook'

export const dynamic = 'force-dynamic'

/** Lava webhook (version 3). The signature is checked over the raw body before anything else. */
export async function POST(req: Request): Promise<NextResponse> {
  const raw = await req.text()
  const check = verifyLavaSignature(raw, req.headers.get('lava-signature'))
  if (!check.ok) {
    console.warn('[lava webhook] rejected:', check.reason)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }
  try {
    const event = JSON.parse(raw) as LavaEvent
    const result = await handleLavaEvent(event, Number(req.headers.get('lava-delivery-attempt')) || 1)
    console.log('[lava webhook]', event.eventType, result)
    // Anything but a 2xx makes Lava deliver it again.
    return NextResponse.json({ result }, { status: result === 'retry' ? 503 : 200 })
  } catch (e) {
    console.error('[lava webhook] failed:', e)
    return NextResponse.json({ error: 'Processing failed' }, { status: 500 })
  }
}
