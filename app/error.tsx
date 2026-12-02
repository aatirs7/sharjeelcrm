'use client'

import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'

/** A page failed to load (usually a brief database or Discord hiccup). */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useT()
  useEffect(() => {
    console.error(error)
  }, [error])
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-20 text-center">
      <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">{'//'} {t('something went wrong')}</div>
      <h1 className="font-heading text-2xl font-semibold">{t("This page didn't load")}</h1>
      <p className="text-sm text-muted-foreground">
        {t("It's usually a short hiccup. Try again, and if it keeps happening let us know which page it was.")}
      </p>
      <Button onClick={reset}>{t('Try again')}</Button>
      {error.digest && <p className="font-mono text-[10px] text-muted-foreground">{t('ref {digest}', { digest: error.digest })}</p>}
    </div>
  )
}
