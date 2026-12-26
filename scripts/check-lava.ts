import assert from 'node:assert/strict'
import test from 'node:test'
import { createLavaInvoice, paidCents, toCents, type LavaPayment } from '../lib/lava'
import { judgeLava } from '../lib/lava-payments'

const pay = (amount: Partial<LavaPayment['amount']>, status = 'COMPLETED'): LavaPayment => ({ status, amount: { currency: 'USD', total: 599, feePayer: 'AUTHOR', ...amount } })
test('only a completed payment in dollars at our price counts', () => {
  assert.equal(judgeLava(pay({}), 59900), 'paid')
  assert.equal(judgeLava(pay({ original: 599, discount: 10, total: 589, fee: 47.12 }), 58900), 'paid')
  for (const s of ['NEW', 'PENDING', 'FAILED', 'CANCELLED', '']) assert.equal((judgeLava(pay({}, s), 59900) as { kind: string }).kind, 'unpaid')
  assert.deepEqual(judgeLava(pay({ total: 1 }), 59900), { kind: 'amount_mismatch', expected: 59900, got: 100 })
  assert.equal((judgeLava(pay({ currency: 'EUR' }), 59900) as { kind: string }).kind, 'amount_mismatch')
})
test('a fee the buyer pays on top is not part of the price, and cents do not drift', () => {
  assert.equal(paidCents(pay({ total: 646.92, fee: 47.92, feePayer: 'BUYER' })), 59900)
  assert.equal(toCents(589.1), 58910)
})
test('the request holds the buyer, the offer and the code, and an answer in another currency is refused', async () => {
  process.env.LAVA_API_KEY = ['test', 'only'].join('-')
  const real = globalThis.fetch
  let sent: Record<string, unknown> = {}
  const answer = (currency: string) => (globalThis.fetch = (async (_: string, i: RequestInit) => ((sent = JSON.parse(String(i.body))), Response.json({ id: 'x', paymentUrl: 'https://pay.example', amountTotal: { currency, amount: 589 } }))) as typeof fetch)
  try {
    answer('USD')
    const r = await createLavaInvoice({ email: 'a@example.test', offerId: 'o', promoCode: 'CODE', leadId: 'l', returnUrl: 'https://crm.example' })
    assert.deepEqual(r, { id: 'x', url: 'https://pay.example', totalCents: 58900 })
    assert.equal(sent.promoCode, 'CODE')
    answer('EUR')
    await assert.rejects(createLavaInvoice({ email: 'a@example.test', offerId: 'o', leadId: 'l', returnUrl: 'https://crm.example' }))
  } finally {
    globalThis.fetch = real
  }
})
