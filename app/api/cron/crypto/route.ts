import { NextResponse } from 'next/server'
import { runCryptoScan } from '@/lib/crypto/scan'
import { cryptoGate } from '@/lib/crypto/precheck'
import { cryptoAutoEnabled } from '@/lib/crypto/assets'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Every few minutes: check the shop's crypto wallets and confirm any payment
 * that exactly matches an order's quoted amount (lib/crypto/scan.ts). Vercel
 * Cron sends `Authorization: Bearer <CRON_SECRET>`; checked before any work.
 * The chains are asked first (lib/crypto/precheck.ts): the database is touched
 * only when a wallet just received something, or on the hourly full scan.
 */
export async function GET(req: Request): Promise<NextResponse> {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    if (cryptoAutoEnabled()) {
      const gate = await cryptoGate()
      if (!gate.run) return NextResponse.json({ enabled: true, skipped: true, reason: gate.reason, chains: gate.chains })
    }
    return NextResponse.json(await runCryptoScan())
  } catch (err) {
    console.error('[cron/crypto] scan failed', err)
    return NextResponse.json({ error: 'scan failed' }, { status: 500 })
  }
}
