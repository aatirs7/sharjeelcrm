'use client'

import { useEffect } from 'react'
import { Button } from '@/components/ui/button'

/** A page failed to load (usually a brief database or Discord hiccup). */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error)
  }, [error])
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-20 text-center">
      <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">{'//'} something went wrong</div>
      <h1 className="font-heading text-2xl font-semibold">This page didn&apos;t load</h1>
      <p className="text-sm text-muted-foreground">
        It&apos;s usually a short hiccup. Try again, and if it keeps happening let us know which page it was.
      </p>
      <Button onClick={reset}>Try again</Button>
      {error.digest && <p className="font-mono text-[10px] text-muted-foreground">ref {error.digest}</p>}
    </div>
  )
}
