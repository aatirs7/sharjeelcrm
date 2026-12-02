'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Search, Sparkles, CornerDownLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/client'

export const ASK_EXAMPLES = [
  'Who is waiting for a replacement?',
  'Paid orders not delivered after 48 hours',
  'How many refund requests this month?',
  'Customers who opened 3+ tickets this month',
  'What sold best in the last 30 days?',
]

/** The one box for finding things and asking questions. Press / anywhere to focus it. */
export function AskBar({ initial = '', aiOn, size = 'lg', autoFocus }: { initial?: string; aiOn: boolean; size?: 'lg' | 'md'; autoFocus?: boolean }) {
  const router = useRouter()
  const [q, setQ] = useState(initial)
  const t = useT()
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (e.key === '/' && el && !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && !el.isContentEditable) {
        e.preventDefault()
        ref.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const go = (text: string) => {
    const v = text.trim()
    if (v) router.push(`/search?q=${encodeURIComponent(v)}`)
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        go(q)
      }}
      className={cn(
        'group relative flex items-center gap-3 rounded-2xl border bg-card shadow-sm ring-1 ring-foreground/[0.04] transition focus-within:border-primary/50 focus-within:ring-4 focus-within:ring-primary/10',
        size === 'lg' ? 'px-5 py-4' : 'px-4 py-3',
      )}
    >
      {aiOn ? <Sparkles className="size-5 shrink-0 text-primary" /> : <Search className="size-5 shrink-0 text-muted-foreground" />}
      <input
        ref={ref}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus={autoFocus}
        maxLength={500}
        placeholder={aiOn ? t('Ask anything, or find a deal, customer or code…') : t('Find a deal, customer, code, email or product…')}
        className={cn('min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/70', size === 'lg' ? 'text-lg' : 'text-base')}
      />
      <button
        type="submit"
        disabled={!q.trim()}
        className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition disabled:opacity-40"
      >
        {aiOn ? t('Ask') : t('Search')}
        <CornerDownLeft className="size-3.5" />
      </button>
      <kbd className="pointer-events-none absolute -top-2.5 right-4 hidden rounded border bg-background px-1.5 font-mono text-[10px] text-muted-foreground group-focus-within:hidden md:block">
        /
      </kbd>
    </form>
  )
}

export function ExampleChips({ aiOn }: { aiOn: boolean }) {
  const router = useRouter()
  const t = useT()
  if (!aiOn) return null
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {ASK_EXAMPLES.map((e) => (
        <button
          key={e}
          type="button"
          onClick={() => router.push(`/search?q=${encodeURIComponent(t(e))}`)}
          className="rounded-full border bg-card/50 px-3 py-1.5 text-xs text-muted-foreground transition hover:border-foreground/20 hover:text-foreground"
        >
          {t(e)}
        </button>
      ))}
    </div>
  )
}
