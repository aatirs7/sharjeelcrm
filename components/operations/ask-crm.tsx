'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { askTheCrm } from '@/lib/actions/ops'

const EXAMPLES = [
  'Who is waiting for a replacement?',
  'Show all paid orders not delivered after 48 hours',
  'How many refund requests did we get this month?',
  'Which customers opened more than 2 tickets this month?',
  'What sold best in the last 30 days?',
]

interface Turn {
  q: string
  a: string
  ok: boolean
  lookups: string[]
}

/** Questions answered from the CRM's own data through fixed, read-only lookups. */
export function AskCrm({ aiOn }: { aiOn: boolean }) {
  const [q, setQ] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [pending, start] = useTransition()

  const ask = (question: string) => {
    const text = question.trim()
    if (!text || pending) return
    setQ('')
    start(async () => {
      const r = await askTheCrm(text)
      setTurns((t) => [{ q: text, a: r.answer, ok: r.ok, lookups: r.lookups }, ...t])
    })
  }

  if (!aiOn) {
    return (
      <p className="mx-auto max-w-xl rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
        Ask the CRM needs a Claude API key. The owner can add one under Settings, Operations.
      </p>
    )
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          ask(q)
        }}
        className="flex gap-2"
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Ask about orders, tickets, customers, refunds…"
          maxLength={500}
          className="h-10 flex-1 rounded-md border bg-background px-3 text-sm"
          autoFocus
        />
        <Button type="submit" disabled={pending || q.trim().length < 3}>
          {pending ? 'Looking…' : 'Ask'}
        </Button>
      </form>
      {!turns.length && !pending && (
        <div className="flex flex-wrap justify-center gap-2">
          {EXAMPLES.map((e) => (
            <button key={e} type="button" onClick={() => ask(e)} className="rounded-full border px-3 py-1 text-xs text-muted-foreground hover:text-foreground">
              {e}
            </button>
          ))}
        </div>
      )}
      {pending && <p className="text-center text-sm text-muted-foreground">Checking the CRM…</p>}
      <div className="space-y-3">
        {turns.map((t, i) => (
          <div key={i} className="rounded-xl border bg-card p-4">
            <div className="font-medium">{t.q}</div>
            <div className={t.ok ? 'mt-2 whitespace-pre-wrap text-sm' : 'mt-2 text-sm text-red-600 dark:text-red-400'}>{t.a}</div>
            {t.lookups.length > 0 && (
              <div className="mt-2 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
                from: {[...new Set(t.lookups)].join(' · ')}
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="text-center text-xs text-muted-foreground">
        Answers come only from the CRM&apos;s data. Supplier details aren&apos;t recorded yet, so questions about suppliers can&apos;t be answered.
      </p>
    </div>
  )
}
