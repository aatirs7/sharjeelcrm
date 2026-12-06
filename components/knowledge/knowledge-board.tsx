'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { saveArticle, setArticleStatus } from '@/lib/actions/knowledge'
import type { KbAudience, KbStatus } from '@/lib/ops/knowledge'
import { useT } from '@/lib/i18n/client'

interface Article {
  id: string
  category: string
  title: string
  body: string
  audience: string
  status: string
  owner: string | null
  version: number
  updatedBy: string | null
  updatedAt: string
}
type Version = { version: number; title: string; body: string; status: string; editedBy: string | null; at: string }

const EMPTY = { id: undefined as string | undefined, category: '', title: '', body: '', audience: 'customer' as KbAudience, status: 'draft' as KbStatus }
const FILTERS = ['draft', 'approved', 'archived'] as const

export function KnowledgeBoard({ articles, history, canApprove }: { articles: Article[]; history: Record<string, Version[]>; canApprove: boolean }) {
  const t = useT()
  const router = useRouter()
  const [pending, start] = useTransition()
  const [form, setForm] = useState<typeof EMPTY | null>(null)
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>(articles.some((a) => a.status === 'draft') ? 'draft' : 'approved')
  const [open, setOpen] = useState<string | null>(null)
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f, articles.filter((a) => a.status === f).length])), [articles])
  const shown = articles.filter((a) => a.status === filter)
  const field = 'h-9 rounded-md border bg-background px-2 text-sm'

  const save = () =>
    form &&
    start(async () => {
      const r = await saveArticle(form)
      if (r.ok) {
        toast.success(r.message ?? t('Saved.'))
        setForm(null)
      } else toast.error(r.error)
      router.refresh()
    })
  const status = (id: string, s: KbStatus) =>
    start(async () => {
      const r = await setArticleStatus(id, s)
      if (r.ok) toast.success(r.message ?? t('Saved.'))
      else toast.error(r.error)
      router.refresh()
    })

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-center gap-2">
        {FILTERS.map((f) => (
          <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} onClick={() => setFilter(f)}>
            {t(f)} ({counts[f]})
          </Button>
        ))}
        <Button size="sm" variant="secondary" onClick={() => setForm({ ...EMPTY })}>
          {t('New article')}
        </Button>
      </div>

      {form && (
        <Card>
          <CardContent className="space-y-3 py-5 text-sm">
            <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t('Question or title, e.g. How long does delivery take?')} className={`${field} w-full`} />
              <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder={t('Category, e.g. delivery')} className={`${field} w-44`} />
              <select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value as KbAudience })} className={field}>
                <option value="customer">{t('Customer facing')}</option>
                <option value="internal">{t('Internal only')}</option>
              </select>
            </div>
            <Textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} rows={8} placeholder={t('The answer, exactly as the team would give it. Only what is true and current.')} />
            <div className="flex flex-wrap items-center gap-2">
              {canApprove ? (
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as KbStatus })} className={field}>
                  <option value="draft">{t('Save as draft')}</option>
                  <option value="approved">{t('Save and approve')}</option>
                </select>
              ) : (
                <span className="text-muted-foreground">{t('Saved as a draft. The owner approves it before the AI can use it.')}</span>
              )}
              <Button onClick={save} disabled={pending}>
                {pending ? t('Saving…') : t('Save')}
              </Button>
              <Button variant="ghost" onClick={() => setForm(null)}>
                {t('Cancel')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {!shown.length && <p className="text-center text-sm text-muted-foreground">{t('Nothing here yet.')}</p>}
      <div className="space-y-3">
        {shown.map((a) => (
          <Card key={a.id}>
            <CardContent className="space-y-2 py-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-medium">{a.title}</div>
                  <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                    {a.category} · {a.audience === 'internal' ? t('internal only') : t('customer facing')} · v{a.version} · {a.updatedBy ?? a.owner ?? ''} · {new Date(a.updatedAt).toLocaleDateString()}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => setForm({ id: a.id, category: a.category, title: a.title, body: a.body, audience: a.audience as KbAudience, status: a.status as KbStatus })}>
                    {t('Edit')}
                  </Button>
                  {canApprove && a.status !== 'approved' && (
                    <Button size="sm" disabled={pending} onClick={() => status(a.id, 'approved')}>
                      {t('Approve')}
                    </Button>
                  )}
                  {canApprove && a.status !== 'archived' && (
                    <Button size="sm" variant="ghost" disabled={pending} onClick={() => status(a.id, 'archived')}>
                      {t('Archive')}
                    </Button>
                  )}
                  {canApprove && a.status === 'archived' && (
                    <Button size="sm" variant="ghost" disabled={pending} onClick={() => status(a.id, 'draft')}>
                      {t('Back to draft')}
                    </Button>
                  )}
                </div>
              </div>
              <p className="whitespace-pre-wrap text-muted-foreground">{a.body}</p>
              {!!history[a.id]?.length && (
                <div>
                  <button type="button" className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground" onClick={() => setOpen(open === a.id ? null : a.id)}>
                    {open === a.id ? t('hide history') : t('history ({n})', { n: history[a.id].length })}
                  </button>
                  {open === a.id && (
                    <div className="mt-2 space-y-2 border-l border-border/60 pl-3">
                      {history[a.id].map((v) => (
                        <div key={v.version}>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            v{v.version} · {t(v.status)} · {v.editedBy ?? ''} · {new Date(v.at).toLocaleString()}
                          </div>
                          <div className="font-medium">{v.title}</div>
                          <p className="whitespace-pre-wrap text-xs text-muted-foreground">{v.body}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}
