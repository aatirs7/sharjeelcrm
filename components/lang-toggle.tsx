'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { setLanguage } from '@/lib/actions/lang'
import { useLang } from '@/lib/i18n/client'
import { cn } from '@/lib/utils'

/** EN / RU switch in the header. */
export function LangToggle() {
  const lang = useLang()
  const router = useRouter()
  const [pending, start] = useTransition()
  const pick = (l: 'en' | 'ru') =>
    l !== lang &&
    start(async () => {
      await setLanguage(l)
      router.refresh()
    })
  return (
    <div className={cn('flex items-center rounded-md border p-0.5 font-mono text-[10px] uppercase tracking-[0.1em]', pending && 'opacity-60')} role="group" aria-label="Language">
      {(['en', 'ru'] as const).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => pick(l)}
          aria-pressed={lang === l}
          className={cn('rounded px-1.5 py-0.5 transition-colors', lang === l ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}
        >
          {l === 'en' ? 'EN' : 'RU'}
        </button>
      ))}
    </div>
  )
}
