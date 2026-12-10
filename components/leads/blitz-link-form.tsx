'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createBlitzLinkForLead } from '@/lib/actions/blitz'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/lib/i18n/client'

/** Admin: make a Blitz card link for this ticket at any amount, then copy it. */
export function BlitzLinkForm({ leadId, defaultDollars }: { leadId: string; defaultDollars: string }) {
  const router = useRouter()
  const t = useT()
  const [value, setValue] = useState(defaultDollars)
  const [url, setUrl] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const dollars = parseFloat(value.replace(/[$,\s]/g, ''))
  const valid = Number.isFinite(dollars) && dollars >= 1

  function make() {
    startTransition(async () => {
      try {
        const r = await createBlitzLinkForLead(leadId, Math.round(dollars * 100))
        if (!r.ok) {
          toast.error(r.error)
          return
        }
        setUrl(r.url)
        await navigator.clipboard?.writeText(r.url).catch(() => {})
        toast.success(t('Blitz link made and copied'))
        router.refresh()
      } catch {
        toast.error(t('Could not make the Blitz link'))
      }
    })
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
          <Input
            inputMode="decimal"
            value={value}
            onChange={(e) => {
              setValue(e.target.value)
              setUrl(null)
            }}
            placeholder="1100"
            className="pl-6"
          />
        </div>
        <Button size="sm" variant="outline" onClick={make} disabled={!valid || pending}>
          {pending ? t('Making…') : t('Make link')}
        </Button>
      </div>
      {url && (
        <div className="flex items-center gap-2 text-xs">
          <a href={url} target="_blank" rel="noreferrer" className="truncate underline">
            {url}
          </a>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-xs"
            onClick={() => navigator.clipboard?.writeText(url).then(() => toast.success(t('Copied')))}
          >
            {t('Copy')}
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {t('Send this link to the buyer. When they pay this exact amount, the sale is recorded automatically.')}
      </p>
    </div>
  )
}
