import Link from 'next/link'
import { Construction, Search, Sparkles, Mail, BarChart3 } from 'lucide-react'
import { getT } from '@/lib/i18n/server'

export const dynamic = 'force-dynamic'

/**
 * Partner outreach (the AI Partner Acquisition Engine spec). Shown in the
 * menu so the shop can see it is coming; nothing here works yet on purpose.
 */
export default async function OutreachPage() {
  const t = await getT()
  const coming = [
    { icon: Search, title: t('Find creators and coaches'), body: t('Daily search for TikTok Shop creators, coaches and communities that fit ShahAccs.') },
    { icon: Sparkles, title: t('AI research and scoring'), body: t('Each prospect researched and scored HOT, WARM or COLD, with the reason.') },
    { icon: Mail, title: t('Messages you approve'), body: t('Ready-to-send emails and DMs. Nothing goes out until you approve it.') },
    { icon: BarChart3, title: t('Results'), body: t('Who replied, who joined as a partner, and which sources work best.') },
  ]
  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center gap-8 pt-[6vh] text-center">
      <div className="relative">
        <span className="absolute inset-0 animate-ping rounded-3xl bg-amber-500/20" aria-hidden />
        <span className="relative grid size-20 place-items-center rounded-3xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
          <Construction className="size-10" />
        </span>
      </div>
      <div className="space-y-3">
        <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">{'//'} {t('outreach')}</div>
        <h1 className="font-heading text-4xl font-semibold tracking-tight sm:text-5xl">{t('Under construction')}</h1>
        <p className="mx-auto max-w-xl text-muted-foreground">{t('Partner outreach is being built. It will find new partners for you and help you reach them. You will be able to use it here when it is ready.')}</p>
      </div>
      <div className="grid w-full gap-3 text-left sm:grid-cols-2" aria-disabled>
        {coming.map((c) => (
          <div key={c.title} className="rounded-xl border border-dashed bg-card/60 p-4 opacity-80">
            <div className="flex items-center gap-2 font-medium">
              <c.icon className="size-4 text-muted-foreground" />
              {c.title}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{c.body}</p>
          </div>
        ))}
      </div>
      <Link href="/partners" className="text-sm font-medium text-primary hover:underline">
        {t('Go to the Partner Hub')} →
      </Link>
    </div>
  )
}
