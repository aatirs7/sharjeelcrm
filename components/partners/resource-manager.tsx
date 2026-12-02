'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { deleteResource, saveResource } from '@/lib/actions/partners'
import { useT } from '@/lib/i18n/client'

export interface ResourceRow {
  id: string
  title: string
  kind: string
  body: string | null
  url: string | null
  visible: boolean
  sortOrder: number
}

export const RESOURCE_KINDS: Record<string, string> = {
  script: 'Video script',
  hook: 'Hook',
  idea: 'Content idea',
  banner: 'Banner or image',
  testimonial: 'Testimonial',
  guideline: 'Posting guideline',
  faq: 'Partner FAQ',
  other: 'Other',
}

const EMPTY = { id: '', title: '', kind: 'script', body: '', url: '', visible: true, sortOrder: 0 }

/** The partner resource library: scripts, hooks, banners (as links), FAQs. */
export function ResourceManager({ items }: { items: ResourceRow[] }) {
  const t = useT()
  const router = useRouter()
  const [form, setForm] = useState(EMPTY)
  const [pending, start] = useTransition()
  const save = () =>
    start(async () => {
      const r = await saveResource({ ...form, id: form.id || undefined })
      if (r.ok) {
        toast.success(r.message ?? t('Saved.'))
        setForm(EMPTY)
      } else toast.error(r.error)
      router.refresh()
    })
  const remove = (id: string) =>
    start(async () => {
      const r = await deleteResource(id)
      if (r.ok) toast.success(r.message ?? t('Removed.'))
      else toast.error(r.error)
      router.refresh()
    })
  const field = 'h-9 rounded-md border bg-background px-2 text-sm'
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <p className="text-center text-sm text-muted-foreground">
        {t('What partners see in their resource library. Files are shared as links (Google Drive, Dropbox and so on).')}
      </p>
      <div className="space-y-2 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap gap-2">
          <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t('Title')} aria-label={t('Title')} className={`${field} min-w-56 flex-1`} />
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} aria-label={t('Type')} className={field}>
            {Object.entries(RESOURCE_KINDS).map(([k, v]) => (
              <option key={k} value={k}>
                {t(v)}
              </option>
            ))}
          </select>
          <input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder={t('Link (optional)')} aria-label={t('Link')} className={`${field} min-w-56 flex-1`} />
        </div>
        <Textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} rows={4} placeholder={t('Text, for example the script itself')} className="text-sm" />
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.visible} onChange={(e) => setForm({ ...form, visible: e.target.checked })} />
            {t('Visible to partners')}
          </label>
          <div className="flex gap-2">
            {form.id && (
              <Button size="sm" variant="ghost" onClick={() => setForm(EMPTY)}>
                {t('Cancel')}
              </Button>
            )}
            <Button size="sm" disabled={pending || !form.title.trim()} onClick={save}>
              {form.id ? t('Save changes') : t('Add to library')}
            </Button>
          </div>
        </div>
      </div>
      {items.length ? (
        <div className="divide-y rounded-xl border bg-card">
          {items.map((r) => (
            <div key={r.id} className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-medium">{r.title}</span>
                  <span className="text-xs text-muted-foreground">{t(RESOURCE_KINDS[r.kind] ?? r.kind)}</span>
                  {!r.visible && <span className="text-xs text-amber-600">{t('hidden')}</span>}
                </div>
                {r.body && <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm text-muted-foreground">{r.body}</p>}
                {r.url && (
                  <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-sm text-primary hover:underline">
                    {r.url}
                  </a>
                )}
              </div>
              <Button size="sm" variant="ghost" onClick={() => setForm({ ...r, body: r.body ?? '', url: r.url ?? '' })}>
                {t('Edit')}
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => remove(r.id)}>
                {t('Remove')}
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">{t('The library is empty. Add the first script or guideline above.')}</p>
      )}
    </div>
  )
}
