'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { savePartnerTask, setPartnerTaskStatus } from '@/lib/actions/partners'
import { useT } from '@/lib/i18n/client'
import { cn } from '@/lib/utils'

export interface TaskRow {
  id: string
  title: string
  description: string | null
  partnerId: string | null
  partner: string | null
  assignee: string | null
  assigneeRepId: string | null
  priority: string
  dueOn: string | null
  status: string
}

const STATUS = ['todo', 'in_progress', 'waiting', 'done'] as const
const STATUS_LABEL: Record<string, string> = { todo: 'To do', in_progress: 'In progress', waiting: 'Waiting', done: 'Done' }

/** Partner follow-up tasks: add one, move it along, see what's overdue. */
export function TaskBoard({
  tasks,
  partners,
  staff,
  fixedPartnerId,
}: {
  tasks: TaskRow[]
  partners: { id: string; name: string }[]
  staff: { id: string; name: string }[]
  fixedPartnerId?: string
}) {
  const t = useT()
  const router = useRouter()
  const [pending, start] = useTransition()
  const [form, setForm] = useState({ title: '', partnerId: fixedPartnerId ?? '', assigneeRepId: '', priority: 'normal', dueOn: '' })
  const today = new Date().toISOString().slice(0, 10)
  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, after?: () => void) =>
    start(async () => {
      const r = await fn()
      if (r.ok) {
        if (r.message) toast.success(r.message)
        after?.()
      } else toast.error(r.error ?? t('Something went wrong.'))
      router.refresh()
    })
  const open = tasks.filter((x) => x.status !== 'done')
  const doneList = tasks.filter((x) => x.status === 'done').slice(0, 10)
  const field = 'h-9 rounded-md border bg-background px-2 text-sm'

  return (
    <div className={cn('space-y-4', !fixedPartnerId && 'mx-auto max-w-4xl')}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          run(() => savePartnerTask({ ...form, coachId: form.partnerId || null }), () => setForm((f) => ({ ...f, title: '', dueOn: '' })))
        }}
        className="flex flex-wrap items-center justify-center gap-2 rounded-lg border bg-card p-3"
      >
        <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t('New task, e.g. Check bio link')} aria-label={t('Task')} className={`${field} min-w-56 flex-1`} />
        {!fixedPartnerId && (
          <select value={form.partnerId} onChange={(e) => setForm({ ...form, partnerId: e.target.value })} aria-label={t('Partner')} className={field}>
            <option value="">{t('No partner')}</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <select value={form.assigneeRepId} onChange={(e) => setForm({ ...form, assigneeRepId: e.target.value })} aria-label={t('Assigned to')} className={field}>
          <option value="">{t('Anyone')}</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} aria-label={t('Priority')} className={field}>
          <option value="low">{t('Low')}</option>
          <option value="normal">{t('Normal')}</option>
          <option value="high">{t('High')}</option>
        </select>
        <input type="date" value={form.dueOn} onChange={(e) => setForm({ ...form, dueOn: e.target.value })} aria-label={t('Due')} className={field} />
        <Button size="sm" disabled={pending || !form.title.trim()}>
          {t('Add')}
        </Button>
      </form>

      {open.length ? (
        <div className="divide-y rounded-xl border bg-card">
          {open.map((x) => {
            const overdue = !!x.dueOn && x.dueOn < today
            return (
              <div key={x.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className={cn('size-2 rounded-full', x.priority === 'high' ? 'bg-red-500' : x.priority === 'low' ? 'bg-muted-foreground/40' : 'bg-sky-500')} />
                <div className="min-w-48 flex-1">
                  <div className="font-medium">{x.title}</div>
                  <div className="text-xs text-muted-foreground">
                    {x.partner && !fixedPartnerId && (
                      <Link href={`/partners/${x.partnerId}`} className="hover:underline">
                        {x.partner}
                      </Link>
                    )}
                    {x.partner && !fixedPartnerId && ' · '}
                    {x.assignee ?? t('Anyone')}
                    {x.dueOn && <span className={cn(overdue && 'text-red-600')}> · {overdue ? t('overdue since {date}', { date: x.dueOn }) : t('due {date}', { date: x.dueOn })}</span>}
                  </div>
                </div>
                <select
                  value={x.status}
                  disabled={pending}
                  onChange={(e) => run(() => setPartnerTaskStatus(x.id, e.target.value as (typeof STATUS)[number]))}
                  aria-label={t('Status')}
                  className="h-8 rounded-md border bg-background px-2 text-sm"
                >
                  {STATUS.map((s) => (
                    <option key={s} value={s}>
                      {t(STATUS_LABEL[s])}
                    </option>
                  ))}
                </select>
              </div>
            )
          })}
        </div>
      ) : (
        <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">{t('No open tasks.')}</p>
      )}
      {doneList.length > 0 && (
        <details>
          <summary className="cursor-pointer text-center text-xs text-muted-foreground">{t('Recently done ({n})', { n: doneList.length })}</summary>
          <div className="mt-2 divide-y rounded-xl border bg-card opacity-70">
            {doneList.map((x) => (
              <div key={x.id} className="px-4 py-2 text-sm line-through">
                {x.title}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}
