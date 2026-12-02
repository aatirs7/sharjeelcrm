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
    <div className={cn('flex items-center gap-0.5 rounded-lg border bg-muted/40 p-0.5 text-xs font-semibold', pending && 'opacity-60')} role="group" aria-label="Language">
      {(['en', 'ru'] as const).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => pick(l)}
          aria-pressed={lang === l}
          className={cn('rounded-md px-2.5 py-1 transition-all', lang === l ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground/70 hover:bg-muted hover:text-foreground')}
        >
          {l === 'en' ? 'EN' : 'RU'}
        </button>
      ))}
    </div>
  )
}
