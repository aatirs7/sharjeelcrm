import Link from 'next/link'
import { and, asc, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { tasks, taskStatus as taskStatusEnum, taskType as taskTypeEnum } from '@/lib/db/schema'
import { titleCase } from '@/lib/labels'
import { cn } from '@/lib/utils'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { TaskRowActions } from '@/components/tasks/task-row-actions'
import { TasksFilters } from '@/components/tasks/tasks-filters'
import { PageHeader } from '@/components/page-header'
import { ShowMore } from '@/components/show-more'
import { fmtDateTime } from '@/lib/dates'
import { getLang } from '@/lib/i18n/server'
import { makeT, type Lang } from '@/lib/i18n/core'
import { parseLimit, showingMeta } from '@/lib/list-limit'

function dueLabel(dueAt: Date | string | null, open: boolean, lang: Lang) {
  if (!dueAt) return { text: '', overdue: false }
  const d = new Date(dueAt)
  const overdue = open && d.getTime() < Date.now()
  return { text: fmtDateTime(d, lang), overdue }
}

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; type?: string; limit?: string }>
}) {
  const params = await searchParams
  const lang = await getLang()
  const t = makeT(lang)
  const { status, type } = params
  const limit = parseLimit(params.limit)

  const conditions = []
  if (status && taskStatusEnum.enumValues.includes(status as never))
    conditions.push(eq(tasks.status, status as (typeof taskStatusEnum.enumValues)[number]))
  if (type && taskTypeEnum.enumValues.includes(type as never))
    conditions.push(eq(tasks.type, type as (typeof taskTypeEnum.enumValues)[number]))

  const where = conditions.length ? and(...conditions) : undefined

  const [rows, [{ total }]] = await Promise.all([
    db.query.tasks.findMany({
      where,
      orderBy: [asc(tasks.dueAt)],
      with: { lead: true, order: true, assignedRep: true },
      limit,
    }),
    db.select({ total: sql<number>`count(*)::int` }).from(tasks).where(where),
  ])

  return (
    <div className="space-y-5">
      <PageHeader marker={t('tasks')} title={t('Tasks')} meta={showingMeta(rows.length, total, t)} />

      <TasksFilters status={status ?? 'all'} type={type ?? 'all'} />

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('Task')}</TableHead>
              <TableHead>{t('Type')}</TableHead>
              <TableHead>{t('Due')}</TableHead>
              <TableHead>{t('Linked')}</TableHead>
              <TableHead>{t('Assigned')}</TableHead>
              <TableHead className="text-right">{t('Actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                  {t('No tasks match these filters.')}
                </TableCell>
              </TableRow>
            )}
            {rows.map((task) => {
              const due = dueLabel(task.dueAt, task.status === 'open', lang)
              return (
                <TableRow key={task.id} className={cn(task.status === 'done' && 'opacity-60')}>
                  <TableCell className="font-medium">{task.title}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {task.type ? t(titleCase(task.type)) : <span className="text-muted-foreground/60">{t('None')}</span>}
                  </TableCell>
                  <TableCell className={cn('text-sm', due.overdue && 'text-rose-600 dark:text-rose-400 font-medium')}>
                    {due.text || <span className="text-muted-foreground/60">{t('No due date')}</span>}
                    {due.overdue && ` · ${t('overdue')}`}
                    {task.status === 'snoozed' && ` · ${t('snoozed')}`}
                  </TableCell>
                  <TableCell className="text-sm">
                    {task.order ? (
                      <Link href={`/orders/${task.orderId}`} className="hover:underline">
                        {task.order.package}
                      </Link>
                    ) : task.lead ? (
                      <Link href={`/tickets/${task.leadId}`} className="hover:underline">
                        {task.lead.discordUsername}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground/60">{t('None')}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {task.assignedRep?.displayName ?? task.assignedRep?.email ?? t('Unassigned')}
                  </TableCell>
                  <TableCell>
                    <TaskRowActions taskId={task.id} status={task.status} />
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      <ShowMore path="/tasks" params={params} limit={limit} total={total} />
    </div>
  )
}
