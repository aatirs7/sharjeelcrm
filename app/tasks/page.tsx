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
import { parseLimit, showingMeta } from '@/lib/list-limit'

function dueLabel(dueAt: Date | string | null, open: boolean) {
  if (!dueAt) return { text: '', overdue: false }
  const d = new Date(dueAt)
  const overdue = open && d.getTime() < Date.now()
  return { text: fmtDateTime(d), overdue }
}

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; type?: string; limit?: string }>
}) {
  const params = await searchParams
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
      <PageHeader marker="tasks" title="Tasks" meta={showingMeta(rows.length, total)} />

      <TasksFilters status={status ?? 'all'} type={type ?? 'all'} />

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Task</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Due</TableHead>
              <TableHead>Linked</TableHead>
              <TableHead>Assigned</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                  No tasks match these filters.
                </TableCell>
              </TableRow>
            )}
            {rows.map((t) => {
              const due = dueLabel(t.dueAt, t.status === 'open')
              return (
                <TableRow key={t.id} className={cn(t.status === 'done' && 'opacity-60')}>
                  <TableCell className="font-medium">{t.title}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {t.type ? titleCase(t.type) : <span className="text-muted-foreground/60">None</span>}
                  </TableCell>
                  <TableCell className={cn('text-sm', due.overdue && 'text-rose-600 dark:text-rose-400 font-medium')}>
                    {due.text || <span className="text-muted-foreground/60">No due date</span>}
                    {due.overdue && ' · overdue'}
                    {t.status === 'snoozed' && ' · snoozed'}
                  </TableCell>
                  <TableCell className="text-sm">
                    {t.order ? (
                      <Link href={`/orders/${t.orderId}`} className="hover:underline">
                        {t.order.package}
                      </Link>
                    ) : t.lead ? (
                      <Link href={`/tickets/${t.leadId}`} className="hover:underline">
                        {t.lead.discordUsername}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground/60">None</span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {t.assignedRep?.displayName ?? t.assignedRep?.email ?? 'Unassigned'}
                  </TableCell>
                  <TableCell>
                    <TaskRowActions taskId={t.id} status={t.status} />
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
