'use client'

import { RichAnswer, type AnswerLinks } from './rich-answer'
import { useEffect, useRef, useState, useTransition } from 'react'
import { usePathname } from 'next/navigation'
import { ArrowUp, Bot, RotateCcw, X } from 'lucide-react'
import { askTheCrm } from '@/lib/actions/ops'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/client'

interface Turn {
  q: string
  a: string
  ok: boolean
  lookups: string[]
  links?: AnswerLinks
}

const STORE = 'crm_assistant_chat_v1'
const STARTERS = [
  'What needs my attention today?',
  'Who is waiting for a replacement?',
  'How many sales this week?',
  'Which deals are paid but not delivered?',
  'How do I pay a coach?',
]

/**
 * The CRM assistant: a small chat button on every staff page. Answers come
 * from the CRM's own data through fixed read-only lookups (lib/ops/ask.ts).
 * The conversation is kept for this browser tab, so it survives page changes.
 */
export function AssistantWidget({ aiOn }: { aiOn: boolean }) {
  const pathname = usePathname()
  const tr = useT()
  const [open, setOpen] = useState(false)
  const [turns, setTurns] = useState<Turn[]>([])
  const [q, setQ] = useState('')
  const [asking, setAsking] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(STORE)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setTurns(JSON.parse(saved) as Turn[])
    } catch {
      /* ignore a damaged saved chat */
    }
  }, [])
  useEffect(() => {
    try {
      sessionStorage.setItem(STORE, JSON.stringify(turns.slice(-20)))
    } catch {
      /* storage full or blocked */
    }
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [turns, asking])
  useEffect(() => {
    if (open) inputRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (pathname === '/login') return null

  const send = (text: string) => {
    const question = text.trim()
    if (!question || pending) return
    setQ('')
    setAsking(question)
    start(async () => {
      try {
        const r = await askTheCrm(question, turns.slice(-6).map((t) => ({ q: t.q, a: t.a })))
        setTurns((t) => [...t, { q: question, a: r.answer, ok: r.ok, lookups: r.lookups, links: r.links }])
      } catch {
        setTurns((t) => [...t, { q: question, a: tr('Something went wrong. Try again.'), ok: false, lookups: [] }])
      } finally {
        setAsking(null)
      }
    })
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? tr('Close the assistant') : tr('Ask the CRM assistant')}
        className={cn(
          'fixed bottom-5 right-5 z-50 grid size-13 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/30 ring-4 ring-background transition hover:scale-105 active:scale-95',
          open && 'rotate-90',
        )}
      >
        {open ? <X className="size-5" /> : <Bot className="size-6" />}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={tr('CRM assistant')}
          className="fixed bottom-22 right-5 z-50 flex h-[min(36rem,calc(100dvh-8rem))] w-[min(25rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-2xl animate-in fade-in-0 slide-in-from-bottom-3"
        >
          <div className="flex items-center gap-3 border-b px-4 py-3">
            <span className="grid size-8 place-items-center rounded-full bg-primary/15 text-primary">
              <Bot className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{tr('CRM assistant')}</div>
              <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{tr('answers from your live data')}</div>
            </div>
            {turns.length > 0 && (
              <button
                type="button"
                onClick={() => setTurns([])}
                aria-label={tr('Start a new chat')}
                title={tr('New chat')}
                className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <RotateCcw className="size-4" />
              </button>
            )}
          </div>

          <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {!aiOn ? (
              <p className="pt-8 text-center text-sm text-muted-foreground">
                {tr('The assistant needs a Claude API key. The owner can add one under Settings, Operations.')}
              </p>
            ) : turns.length === 0 && !asking ? (
              <div className="space-y-3 pt-2">
                <p className="text-sm text-muted-foreground">
                  {tr('Ask me anything about your deals, orders, tickets, customers, coaches or payouts. I only answer from what is in the CRM.')}
                </p>
                <div className="flex flex-col gap-1.5">
                  {STARTERS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => send(tr(s))}
                      className="rounded-lg border bg-card/60 px-3 py-2 text-left text-sm transition hover:border-foreground/20"
                    >
                      {tr(s)}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {turns.map((t, i) => (
                  <div key={i} className="space-y-2">
                    <Bubble side="me">{t.q}</Bubble>
                    <Bubble side="bot" error={!t.ok}>
                      {t.ok ? <RichAnswer text={t.a} links={t.links} /> : t.a}
                      {t.lookups.length > 0 && (
                        <span className="mt-2 block font-mono text-[9px] uppercase tracking-[0.1em] text-muted-foreground">
                          {tr('from')} {[...new Set(t.lookups)].join(' · ')}
                        </span>
                      )}
                    </Bubble>
                  </div>
                ))}
                {asking && (
                  <div className="space-y-2">
                    <Bubble side="me">{asking}</Bubble>
                    <Bubble side="bot">
                      <span className="inline-flex gap-1" aria-label={tr('Thinking')}>
                        <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.3s]" />
                        <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.15s]" />
                        <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground" />
                      </span>
                    </Bubble>
                  </div>
                )}
              </>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              send(q)
            }}
            className="flex items-end gap-2 border-t p-3"
          >
            <textarea
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send(q)
                }
              }}
              rows={1}
              maxLength={500}
              disabled={!aiOn}
              placeholder={aiOn ? tr('Ask a question…') : tr('Not set up yet')}
              aria-label={tr('Your question')}
              className="max-h-28 min-h-10 flex-1 resize-none rounded-xl border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary/50"
            />
            <button
              type="submit"
              disabled={!aiOn || pending || q.trim().length < 2}
              aria-label={tr('Send')}
              className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground transition disabled:opacity-40"
            >
              <ArrowUp className="size-4" />
            </button>
          </form>
        </div>
      )}
    </>
  )
}

function Bubble({ side, error, children }: { side: 'me' | 'bot'; error?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn('flex', side === 'me' ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed',
          side === 'me' ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md bg-muted',
          error && 'text-red-600 dark:text-red-400',
        )}
      >
        {children}
      </div>
    </div>
  )
}
