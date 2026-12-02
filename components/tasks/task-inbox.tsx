import Link from 'next/link'
import { and, asc, eq, isNull, or } from 'drizzle-orm'
import { db } from '@/lib/db'
import { tasks } from '@/lib/db/schema'
import { titleCase } from '@/lib/labels'
import { fmtDateTime } from '@/lib/dates'
import { getLang } from '@/lib/i18n/server'
import { makeT, type Lang, type TFn } from '@/lib/i18n/core'
import { cn } from '@/lib/utils'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { TaskRowActions } from '@/components/tasks/task-row-actions'

// Module-scope so the render body stays pure (react-hooks/purity).
function formatDue(dueAt: Date | string | null, t: TFn, lang: Lang) {
  if (!dueAt) return { text: t('No due date'), overdue: false }
  const d = new Date(dueAt)
  const overdue = d.getTime() < Date.now()
  const due = t('Due {date}', { date: fmtDateTime(d, lang) })
  const text = overdue ? `${due} · ${t('overdue')}` : due
  return { text, overdue }
}

/** Open tasks assigned to this rep (or unassigned), soonest due first. */
export async function TaskInbox({ repId }: { repId: string }) {
  const lang = await getLang()
  const t = makeT(lang)
  const rows = await db.query.tasks.findMany({
    where: and(
      eq(tasks.status, 'open'),
      or(eq(tasks.assignedRepId, repId), isNull(tasks.assignedRepId))
    ),
    orderBy: [asc(tasks.dueAt)],
    with: { lead: true, order: true },
  })

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-base">{t('Task inbox')}</CardTitle>
        <Link href="/tasks" className="text-sm text-muted-foreground hover:underline">
          {t('View all →')}
        </Link>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('Nothing open. Nice.')}</p>
        ) : (
          <ul className="divide-y">
            {rows.map((task) => {
              const { text: dueText, overdue } = formatDue(task.dueAt, t, lang)
              const href = task.orderId ? `/orders/${task.orderId}` : task.leadId ? `/tickets/${task.leadId}` : null
              return (
                <li key={task.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {href ? (
                        <Link href={href} className="font-medium truncate hover:underline">
                          {task.title}
                        </Link>
                      ) : (
                        <span className="font-medium truncate">{task.title}</span>
                      )}
                      <span className="text-xs text-muted-foreground shrink-0">
                        {task.type ? t(titleCase(task.type)) : ''}
                      </span>
                    </div>
                    <div
                      className={cn(
                        'text-xs',
                        overdue ? 'text-rose-600 dark:text-rose-400 font-medium' : 'text-muted-foreground'
                      )}
                    >
                      {dueText}
                    </div>
                  </div>
                  <TaskRowActions taskId={task.id} status={task.status} />
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
