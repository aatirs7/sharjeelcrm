'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'

/** Something a partner shares (their link or code), with a button that copies it. */
export function CopyLine({ label, value, copy }: { label: string; value: string | null; copy?: string }) {
  const t = useT()
  const [done, setDone] = useState(false)
  async function onCopy() {
    try {
      await navigator.clipboard.writeText(copy ?? value ?? '')
      setDone(true)
      setTimeout(() => setDone(false), 1500)
    } catch {
      /* clipboard blocked; the text can still be selected by hand */
    }
  }
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <div className="min-w-0">
        <p className="text-muted-foreground">{label}</p>
        <p className="break-all font-mono">{value ?? t('None')}</p>
      </div>
      {value && (
        <Button type="button" variant="outline" className="min-h-11 shrink-0" onClick={onCopy} aria-label={`${t('Copy')} ${label}`}>
          {done ? t('Copied') : t('Copy')}
        </Button>
      )}
    </div>
  )
}
