import Link from 'next/link'
import { or, ilike, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { leads, customers, products, coaches } from '@/lib/db/schema'
import { assistantAvailable } from '@/lib/ops/assistant-access'
import { aiConfigured } from '@/lib/ops/ai'
import { AskBar, ExampleChips } from '@/components/search/ask-bar'
import { AiAnswer } from '@/components/search/ai-answer'
import { cn } from '@/lib/utils'
import { getT } from '@/lib/i18n/server'
import { titleCase } from '@/lib/labels'

export const dynamic = 'force-dynamic'

/** Questions go to the AI; names, codes and deal numbers are just looked up. */
function isQuestion(q: string): boolean {
  if (/\?\s*$/.test(q)) return true
  if (/^(who|what|which|how|when|where|why|show|list|find all|give|are|is|do|does|did|any|top|best|total|count)\b/i.test(q)) return true
  if (/^(кто|что|чем|какие|какой|какая|какое|каких|сколько|как|когда|где|почему|зачем|покажи|покажите|выведи|список|найди|найдите|есть ли|топ|лучшие|итого)(\s|$)/i.test(q.trim())) return true
  return q.trim().split(/\s+/).length >= 4
}

const STATUS_TONE: Record<string, string> = {
  completed: 'text-emerald-600 dark:text-emerald-400',
  payment_received: 'text-sky-600 dark:text-sky-400',
  refunded: 'text-red-600 dark:text-red-400',
  disputed: 'text-red-600 dark:text-red-400',
  cancelled: 'text-muted-foreground',
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams
  const t = await getT()
  const query = (q ?? '').trim().slice(0, 500)
  const aiOn = await assistantAvailable()
  const asking = !!query && aiOn && isQuestion(query)
  const like = `%${query}%`
  const dealNum = Number(query.replace(/^deal-?/i, ''))

  // Plain lookups run for short queries; long questions skip straight to the answer.
  const lookup = !!query && query.length <= 80
  const [dealRows, customerRows, productRows, coachRows] = lookup
    ? await Promise.all([
        db
          .select()
          .from(leads)
          .where(
            or(
              ilike(leads.discordUsername, like),
              ilike(leads.discordUserId, like),
              ilike(leads.referralCode, like),
              ilike(leads.promoCodeUsed, like),
              ilike(leads.email, like),
              Number.isFinite(dealNum) && dealNum > 0 ? eq(leads.dealNumber, dealNum) : undefined,
            ),
          )
          .limit(25),
        db.select().from(customers).where(ilike(customers.discordUsername, like)).limit(15),
        db.select().from(products).where(ilike(products.name, like)).limit(15),
        db.select().from(coaches).where(or(ilike(coaches.name, like), ilike(coaches.promoCode, like))).limit(15),
      ])
    : [[], [], [], []]
  const total = dealRows.length + customerRows.length + productRows.length + coachRows.length

  return (
    <div className={cn('mx-auto max-w-3xl space-y-8', !query && 'pt-[8vh]')}>
      <div className="space-y-3 text-center">
        <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">{'//'} {aiOn ? t('ask the crm') : t('search')}</div>
        {!query && (
          <>
            <h1 className="font-heading text-4xl font-semibold tracking-tight sm:text-5xl">
              {aiOn ? t('What do you want to know?') : t('Find anything')}
            </h1>
            <p className="mx-auto max-w-lg text-muted-foreground">
              {aiOn
                ? t('Ask about orders, tickets, refunds or customers and get an answer from your real data. Or type a deal number, username or promo code to jump straight to it.')
                : t('Deal numbers, Discord usernames, emails, promo codes and products.')}
            </p>
          </>
        )}
      </div>

      <AskBar initial={query} aiOn={aiOn} autoFocus={!query} />
      {!query && <ExampleChips aiOn={aiOn} />}
      {!query && !aiOn && !(await aiConfigured()) && (
        <p className="text-center text-xs text-muted-foreground">
          {t('Add a Claude API key under Settings, Operations to ask questions in plain English.')}
        </p>
      )}

      {asking && <AiAnswer key={query} question={query} />}

      {lookup && (total > 0 || !asking) && (
        <div className="space-y-5">
          {asking && <div className="text-center font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">{'//'} {t('matching records')}</div>}
          {total === 0 && <p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">{t('Nothing matches «{query}».', { query })}</p>}
          <Group title={t('Deals')} count={dealRows.length}>
            {dealRows.map((l) => (
              <Row
                key={l.id}
                href={`/tickets/${l.id}`}
                left={<><span className="font-mono text-xs text-muted-foreground">DEAL-{l.dealNumber}</span> {l.discordUsername}</>}
                right={<span className={STATUS_TONE[l.status] ?? 'text-muted-foreground'}>{t(titleCase(l.status))}</span>}
              />
            ))}
          </Group>
          <Group title={t('Customers')} count={customerRows.length}>
            {customerRows.map((c) => (
              <Row key={c.id} href={`/customers/${c.id}`} left={c.discordUsername} right={t('Orders: {n}', { n: c.totalOrders })} />
            ))}
          </Group>
          <Group title={t('Products')} count={productRows.length}>
            {productRows.map((p) => (
              <Row key={p.id} href="/products" left={p.name} right={p.active ? t('active') : t('inactive')} />
            ))}
          </Group>
          <Group title={t('Coaches')} count={coachRows.length}>
            {coachRows.map((c) => (
              <Row key={c.id} href="/coaches" left={c.name} right={c.promoCode ?? t('no code')} />
            ))}
          </Group>
        </div>
      )}
    </div>
  )
}

function Group({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (!count) return null
  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between px-1">
        <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">{title}</span>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{count}</span>
      </div>
      <div className="overflow-hidden rounded-xl border bg-card">{children}</div>
    </section>
  )
}

function Row({ href, left, right }: { href: string; left: React.ReactNode; right: React.ReactNode }) {
  return (
    <Link href={href} className="flex items-center justify-between gap-3 border-b border-border/50 px-4 py-3 text-sm transition-colors last:border-0 hover:bg-muted/40">
      <span className="font-medium">{left}</span>
      <span className="text-xs">{right}</span>
    </Link>
  )
}
