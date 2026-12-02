import Link from 'next/link'
import { CATEGORY_LABELS } from '@/lib/ops/labels'
import { cn } from '@/lib/utils'
import { getT } from '@/lib/i18n/server'
import type { TFn } from '@/lib/i18n/core'

export interface ListItem {
  id: string
  kind: string
  status: string
  channelName: string | null
  deal: string | null
  customer: string | null
  since: string
  age: string
  urgency: string | null
  category: string | null
  summary: string | null
  needsReply: boolean | null
  probablyDone: boolean
  hasDraft: boolean
  baseline: boolean
  snoozedUntil: string | null
  product: string | null
}

const DOT: Record<string, string> = {
  urgent: 'bg-red-500',
  high: 'bg-orange-500',
  normal: 'bg-sky-500',
  low: 'bg-muted-foreground/40',
}

function headline(i: ListItem, t: TFn): string {
  if (i.kind === 'delayed_order') return `${t('Paid {age} ago, not delivered', { age: i.age })}${i.product ? ` · ${i.product}` : ''}`
  if (i.kind === 'payment_problem') return t(i.summary ?? 'Chargeback or refund on this order')
  if (i.summary) return i.summary
  if (i.probablyDone) return t('Customer acknowledged, probably no reply needed')
  return t('Customer waiting {age} for a reply', { age: i.age })
}

function Row({ i, selected, t }: { i: ListItem; selected: boolean; t: TFn }) {
  const known = i.category ? CATEGORY_LABELS[i.category as keyof typeof CATEGORY_LABELS] : undefined
  const label = i.category ? (known ? t(known) : i.category) : null
  const dot = i.kind === 'payment_problem' ? 'bg-red-500' : i.kind === 'delayed_order' ? 'bg-amber-500' : DOT[i.urgency ?? 'normal'] ?? DOT.normal
  return (
    <Link
      href={`/operations?item=${i.id}`}
      scroll={false}
      className={cn(
        'group flex items-start gap-3 rounded-lg border bg-card px-3.5 py-3 transition-colors hover:border-foreground/20',
        selected && 'border-primary/50 ring-1 ring-primary/30',
      )}
    >
      <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', dot)} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-medium">{i.channelName ?? i.deal ?? (i.product ? `${i.product}` : t('Order'))}</span>
          {i.customer && <span className="truncate text-xs text-muted-foreground">{i.customer}</span>}
          <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">{i.age}</span>
        </span>
        <span className="mt-0.5 block text-sm text-muted-foreground line-clamp-2">{headline(i, t)}</span>
        <span className="mt-1.5 flex flex-wrap gap-1.5">
          {i.status === 'escalated' && <Chip className="bg-violet-500/12 text-violet-700 dark:text-violet-300">{t('escalated')}</Chip>}
          {label && <Chip>{label}</Chip>}
          {i.hasDraft && <Chip className="bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">{t('reply drafted')}</Chip>}
          {i.baseline && <Chip className="opacity-70">{t('from before launch')}</Chip>}
          {i.status === 'snoozed' && i.snoozedUntil && <Chip>{t('snoozed')}</Chip>}
        </span>
      </span>
    </Link>
  )
}

function Chip({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('rounded-[4px] bg-muted px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground', className)}>
      {children}
    </span>
  )
}

export async function ItemList({
  title,
  items,
  selectedId,
  emptyText,
  collapsed,
}: {
  title: string
  items: ListItem[]
  selectedId: string | null
  emptyText?: string
  collapsed?: boolean
}) {
  if (!items.length && !emptyText) return null
  const t = await getT()
  const body = items.length ? (
    <div className="space-y-2">
      {items.map((i) => (
        <Row key={i.id} i={i} selected={i.id === selectedId} t={t} />
      ))}
    </div>
  ) : (
    <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">{emptyText}</p>
  )
  const heading = (
    <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
      {'//'} {title} <span className="tabular-nums">({items.length})</span>
    </span>
  )
  if (collapsed) {
    return (
      <details className="group space-y-2" open={items.some((i) => i.id === selectedId)}>
        <summary className="cursor-pointer list-none text-center marker:hidden">{heading}</summary>
        <div className="pt-2">{body}</div>
      </details>
    )
  }
  return (
    <section className="space-y-2">
      <div className="text-center">{heading}</div>
      {body}
    </section>
  )
}
