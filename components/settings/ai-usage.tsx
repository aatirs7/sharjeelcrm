import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { FEATURE_LABELS } from '@/lib/ops/usage'
import { getLang, getT } from '@/lib/i18n/server'

const money = (micros: number) => `$${(micros / 1_000_000).toFixed(micros < 10_000_000 ? 4 : 2)}`

/**
 * Claude usage by month (New York time) and feature, for billing. An
 * estimate from list prices: the Anthropic Console is the real bill.
 */
export async function AiUsage() {
  const [t, lang] = await Promise.all([getT(), getLang()])
  const rows = (
    await db.execute(sql`
      select to_char(date_trunc('month', at at time zone 'America/New_York'), 'YYYY-MM') as month,
             feature,
             count(*)::int as calls,
             sum(input_tokens + cache_write_tokens + cache_read_tokens)::int as input,
             sum(output_tokens)::int as output,
             sum(cost_micros)::bigint as micros
      from ai_usage
      group by 1, 2
      order by 1 desc, 2`)
  ).rows as { month: string; feature: string; calls: number; input: number; output: number; micros: string }[]
  const months = [...new Set(rows.map((r) => r.month))].slice(0, 3)
  if (!months.length) {
    return <p className="text-sm text-muted-foreground">{t('No AI usage yet. Every call to Claude is logged here once AI is in use.')}</p>
  }
  return (
    <div className="space-y-4 text-sm">
      {months.map((m) => {
        const list = rows.filter((r) => r.month === m)
        const billable = list.filter((r) => r.feature !== 'testing').reduce((s, r) => s + Number(r.micros), 0)
        const label = new Date(`${m}-15T12:00:00Z`).toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
        return (
          <div key={m} className="space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="font-medium">{label}</span>
              <span className="font-mono">
                {money(billable)} <span className="text-xs text-muted-foreground">{t('billable')}</span>
              </span>
            </div>
            <div className="divide-y rounded-lg border">
              {list.map((r) => (
                <div key={r.feature} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span>{FEATURE_LABELS[r.feature] ? t(FEATURE_LABELS[r.feature]) : r.feature}</span>
                  <span className="text-xs text-muted-foreground">
                    {t('calls: {calls} · {input}k in · {output}k out', { calls: r.calls.toLocaleString('en-US'), input: (r.input / 1000).toFixed(0), output: (r.output / 1000).toFixed(0) })}
                  </span>
                  <span className="font-mono">{money(Number(r.micros))}</span>
                </div>
              ))}
            </div>
          </div>
        )
      })}
      <p className="text-xs text-muted-foreground">
        {t('Estimated from list prices. The Anthropic Console usage page for this key is the exact figure. Testing runs are ours and not counted as billable.')}
      </p>
    </div>
  )
}
