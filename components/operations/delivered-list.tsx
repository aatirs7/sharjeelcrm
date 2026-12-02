'use client'

import { useMemo, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { markDelivered } from '@/lib/actions/ops'
import { formatCents } from '@/lib/money'

export interface DeliveryRow {
  orderId: string
  itemId: string
  deal: string | null
  leadId: string | null
  customer: string | null
  channelId: string | null
  channelName: string | null
  product: string | null
  priceCents: number | null
  paidAt: string | null
  handoverAt: string
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/**
 * Paid deals where the login details were posted in the ticket but nobody
 * pressed Mark Completed. Ticking them records the delivery on the day the
 * details were posted, so the warranty dates are right.
 */
export function DeliveredList({ rows }: { rows: DeliveryRow[] }) {
  const router = useRouter()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [pending, start] = useTransition()
  const all = picked.size === rows.length && rows.length > 0
  const byId = useMemo(() => new Map(rows.map((r) => [r.orderId, r])), [rows])

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const submit = () =>
    start(async () => {
      const entries = [...picked].map((id) => ({ orderId: id, at: byId.get(id)!.handoverAt }))
      const r = await markDelivered(entries)
      if (r.ok) {
        toast.success(r.message ?? 'Done')
        setPicked(new Set())
      } else toast.error(r.error)
      router.refresh()
    })

  if (!rows.length) {
    return <p className="mx-auto max-w-xl rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">Every deal with login details sent is marked delivered.</p>
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <p className="text-center text-sm text-muted-foreground">
        These customers were sent their login details in the ticket, but the deal was never marked completed. Marking them delivered
        uses the date the details were sent, starts the warranty from that date and closes the deal. Open any you are unsure about first.
      </p>
      <div className="sticky top-16 md:top-36 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background/90 px-3 py-2 backdrop-blur">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={all} onChange={() => setPicked(all ? new Set() : new Set(rows.map((r) => r.orderId)))} />
          Select all ({rows.length})
        </label>
        <Button size="sm" disabled={!picked.size || pending} onClick={submit}>
          {pending ? 'Marking…' : `Mark ${picked.size || ''} delivered`}
        </Button>
      </div>
      <div className="divide-y rounded-xl border bg-card">
        {rows.map((r) => (
          <label key={r.orderId} className="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-muted/40">
            <input type="checkbox" checked={picked.has(r.orderId)} onChange={() => toggle(r.orderId)} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{r.deal ?? r.channelName}</span>
                <span className="text-xs text-muted-foreground">{r.customer}</span>
              </span>
              <span className="block text-xs text-muted-foreground">
                {r.product}
                {r.priceCents != null && ` · ${formatCents(r.priceCents)}`}
                {r.paidAt && ` · paid ${day(r.paidAt)}`}
              </span>
            </span>
            <span className="text-right">
              <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground">login sent</span>
              <span className="text-sm tabular-nums">{day(r.handoverAt)}</span>
            </span>
            <Link
              href={`/operations?item=${r.itemId}`}
              onClick={(e) => e.stopPropagation()}
              className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground"
            >
              open
            </Link>
          </label>
        ))}
      </div>
    </div>
  )
}
