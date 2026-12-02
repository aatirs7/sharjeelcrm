import Link from 'next/link'
import { BarChart3, LineChart, Wallet } from 'lucide-react'
import { hasCapability } from '@/lib/auth'
import { getT } from '@/lib/i18n/server'
import { cn } from '@/lib/utils'

const SECTIONS = [
  { href: '/revenue', label: 'Revenue', hint: 'Money in, by day and product', icon: LineChart, cap: 'financials' as const },
  { href: '/analytics', label: 'Analytics', hint: 'Trends, conversion and top products', icon: BarChart3, cap: 'financials' as const },
  { href: '/payouts', label: 'Payouts', hint: 'Pay coaches what they earned', icon: Wallet, cap: 'payouts' as const },
]

/** The Money page's three sections, as a toggle at the top of each. */
export async function MoneyTabs({ current }: { current: '/revenue' | '/analytics' | '/payouts' }) {
  const t = await getT()
  const allowed = (await Promise.all(SECTIONS.map(async (s) => ((await hasCapability(s.cap)) ? s : null)))).filter((s): s is (typeof SECTIONS)[number] => !!s)
  if (allowed.length < 2) return null
  return (
    <nav aria-label={t('Money')} className="flex justify-center">
      <div className="inline-flex gap-1 rounded-2xl border bg-muted/40 p-1">
        {allowed.map((s) => (
          <Link
            key={s.href}
            href={s.href}
            title={t(s.hint)}
            aria-current={s.href === current ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2 rounded-xl px-5 py-2 text-sm font-semibold transition',
              s.href === current ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-background hover:text-foreground',
            )}
          >
            <s.icon className="size-4" />
            {t(s.label)}
          </Link>
        ))}
      </div>
    </nav>
  )
}

