'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { markDelivered } from '@/lib/actions/ops'
import { formatCents } from '@/lib/money'
import { useLang, useT } from '@/lib/i18n/client'

export interface TidyRow {
  orderId: string
  deal: string | null
  leadId: string | null
  customer: string | null
  product: string
  priceCents: number
  paidAt: string
  hasTicket: boolean
}

const day = (iso: string, lang: string) =>
  new Date(iso).toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/**
 * Orders paid before Operations started that were never marked delivered and
 * have no login hand-over in an open ticket (closed tickets, website orders).
 * There is no reliable delivery date for these, so each one needs a date
 * picked (or "same day as payment" chosen on purpose) before it is marked.
 */
export function TidyList({ rows }: { rows: TidyRow[] }) {
  const router = useRouter()
  const t = useT()
  const lang = useLang()
  const [dates, setDates] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const ready = Object.entries(dates).filter(([, d]) => d)

  const submit = () =>
    start(async () => {
      const r = await markDelivered(ready.map(([orderId, d]) => ({ orderId, at: `${d}T12:00:00.000Z` })))
      if (r.ok) {
        toast.success(r.message ?? t('Done'))
        setDates({})
      } else toast.error(r.error)
      router.refresh()
    })

  if (!rows.length) {
    return <p className="mx-auto max-w-xl rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">{t('No old paid deals left to tidy up.')}</p>
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <p className="text-center text-sm text-muted-foreground">
        {t(
          'Paid before Operations started and never marked delivered, and no login hand-over was found in a ticket (the ticket is closed, it was a website order, or the login went out another way). Pick the day each one was delivered (it sets the warranty), then save. Leave any that really were not delivered.',
        )}
      </p>
      <div className="sticky top-16 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background/90 px-3 py-2 backdrop-blur">
        <span className="text-sm text-muted-foreground">
          {t('Deals: {n}', { n: rows.length })} · {t('{n} with a date picked', { n: ready.length })}
        </span>
        <Button size="sm" disabled={!ready.length || pending} onClick={submit}>
          {pending ? t('Saving…') : ready.length ? t('Mark {n} delivered', { n: ready.length }) : t('Mark delivered')}
        </Button>
      </div>
      <div className="divide-y rounded-xl border bg-card">
        {rows.map((r) => {
          const paidDay = r.paidAt.slice(0, 10)
          return (
            <div key={r.orderId} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  {r.leadId ? (
                    <Link href={`/tickets/${r.leadId}`} className="font-medium hover:underline">
                      {r.deal}
                    </Link>
                  ) : (
                    <Link href={`/orders/${r.orderId}`} className="font-medium hover:underline">
                      {t('Website order')}
                    </Link>
                  )}
                  <span className="text-xs text-muted-foreground">{r.customer}</span>
                </span>
                <span className="block text-xs text-muted-foreground">
                  {r.product} · {formatCents(r.priceCents)} · {t('paid {date}', { date: day(r.paidAt, lang) })}
                  {!r.hasTicket && r.leadId ? ` · ${t('ticket closed')}` : ''}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <button
                  type="button"
                  className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground hover:text-foreground"
                  onClick={() => setDates((d) => ({ ...d, [r.orderId]: paidDay }))}
                >
                  {t('same day as paid')}
                </button>
                <input
                  type="date"
                  value={dates[r.orderId] ?? ''}
                  min={paidDay}
                  max={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => setDates((d) => ({ ...d, [r.orderId]: e.target.value }))}
                  className="h-8 rounded-md border bg-background px-2 text-sm"
                />
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
