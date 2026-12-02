'use client'

import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { askTheCrm } from '@/lib/actions/ops'
import { useT } from '@/lib/i18n/client'

type State = { status: 'loading' } | { status: 'done'; ok: boolean; answer: string; lookups: string[] }

/** The AI's answer to a question, worked out from the CRM's own data. */
export function AiAnswer({ question }: { question: string }) {
  const [state, setState] = useState<State>({ status: 'loading' })
  const t = useT()

  useEffect(() => {
    let live = true
    askTheCrm(question)
      .then((r) => live && setState({ status: 'done', ok: r.ok, answer: r.answer, lookups: r.lookups }))
      .catch(() => live && setState({ status: 'done', ok: false, answer: t('Something went wrong. Try again.'), lookups: [] }))
    return () => {
      live = false
    }
  }, [question, t])

  return (
    <div className="relative overflow-hidden rounded-2xl border border-primary/25 bg-card p-5">
      <div className="pointer-events-none absolute -right-16 -top-16 size-48 rounded-full bg-primary/10 blur-3xl" aria-hidden />
      <div className="mb-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-primary">
        <Sparkles className="size-3.5" />
        {t('answer from your crm')}
      </div>
      {state.status === 'loading' ? (
        <div className="space-y-2" aria-busy>
          <div className="h-3.5 w-3/4 animate-pulse rounded bg-muted" />
          <div className="h-3.5 w-1/2 animate-pulse rounded bg-muted" />
          <div className="h-3.5 w-2/3 animate-pulse rounded bg-muted" />
          <p className="pt-1 text-xs text-muted-foreground">{t('Looking through deals, orders and tickets…')}</p>
        </div>
      ) : (
        <>
          <div className={state.ok ? 'whitespace-pre-wrap text-[15px] leading-relaxed' : 'text-sm text-red-600 dark:text-red-400'}>{state.answer}</div>
          {state.lookups.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {[...new Set(state.lookups)].map((l) => (
                <span key={l} className="rounded-[4px] bg-muted px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
                  {l}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
