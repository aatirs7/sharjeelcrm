/**
 * Lava (lava.top) card checkout. Plain REST, no SDK. Env (Vercel):
 *   LAVA_API_KEY   the shop's own key (sensitive)
 *
 * Every product sold through Lava has its own Lava product whose page says what
 * the buyer gets. Which CRM product uses which one is the `lava` setting. A
 * product without an entry there never gets a Lava link.
 */
const API = 'https://gate.lava.top'

export class LavaError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

export function lavaConfigured(): boolean {
  return !!process.env.LAVA_API_KEY?.trim()
}

/** 589.1 -> 58910. Lava sends amounts as decimal dollars. */
export const toCents = (n: number) => Math.round(n * 100)

async function lavaFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = process.env.LAVA_API_KEY?.trim()
  if (!key) throw new LavaError('LAVA_API_KEY is not set', 0)
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': key, ...(init.headers ?? {}) },
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  })
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
  if (!res.ok) throw new LavaError(`Lava ${res.status}: ${body.error ?? body.message ?? 'request failed'}`, res.status)
  return body as T
}

export interface LavaProduct {
  id: string
  title: string
  description: string
  type: string
  offers: { id: string; name: string; usdCents: number | null }[]
}

/** What is on sale at Lava, so an offer can be checked before it is used. */
export async function listLavaProducts(): Promise<LavaProduct[]> {
  type Raw = { type: string; data: { id: string; title?: string; description?: string; type?: string; offers?: { id: string; name?: string; prices?: { amount: number; currency: string }[] }[] } }
  const r = await lavaFetch<{ items?: Raw[] }>('/api/v2/products?feedVisibility=ALL')
  return (r.items ?? [])
    .filter((i) => Array.isArray(i.data?.offers))
    .map(({ data: d }) => ({
      id: d.id,
      title: d.title ?? '',
      description: d.description ?? '',
      type: d.type ?? '',
      offers: d.offers!.map((o) => {
        const usd = o.prices?.find((p) => p.currency === 'USD')
        return { id: o.id, name: o.name ?? '', usdCents: usd ? toCents(usd.amount) : null }
      }),
    }))
}

/** One Lava payment page for one ticket. Creating it charges nobody. */
export async function createLavaInvoice(input: { email: string; offerId: string; promoCode?: string | null; leadId: string; returnUrl: string }): Promise<{ id: string; url: string; totalCents: number }> {
  const r = await lavaFetch<{ id?: string; paymentUrl?: string; amountTotal?: { currency: string; amount: number } }>('/api/v3/invoice', {
    method: 'POST',
    body: JSON.stringify({
      email: input.email,
      offerId: input.offerId,
      currency: 'USD',
      ...(input.promoCode ? { promoCode: input.promoCode } : {}),
      clientUtm: { utm_source: 'crm', utm_content: input.leadId },
      successful_return_url: input.returnUrl,
      failure_return_url: input.returnUrl,
      cancel_return_url: input.returnUrl,
    }),
  })
  if (!r.id || !r.paymentUrl || r.amountTotal?.currency !== 'USD') throw new LavaError('Lava returned no payment page in dollars', 0)
  return { id: r.id, url: r.paymentUrl, totalCents: toCents(r.amountTotal.amount) }
}

export interface LavaPayment {
  status: string
  amount: { currency: string; original?: number; discount?: number; total: number; fee?: number; feePayer: string }
}
export const getLavaPayment = (id: string) => lavaFetch<LavaPayment>(`/api/v1/payment-intents/${encodeURIComponent(id)}`)

/** What the buyer paid for the product itself. A service fee the buyer paid on top is not part of the price. */
export function paidCents({ amount: a }: LavaPayment): number {
  return toCents(a.feePayer === 'BUYER' ? a.total - (a.fee ?? 0) : a.total)
}
