'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Sparkles, Bot, ArrowRight, Languages, LayoutGrid, Radar, Search, MessageCircle, Handshake, Video } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { useT } from '@/lib/i18n/client'

// Bump this key when there is a new tour so it auto-shows again.
const SEEN_KEY = 'crm_whatsnew_v3'

type Step = {
  icon: React.ComponentType<{ className?: string }>
  title: string
  body: string
  href?: string
  cta?: string
  /** Only shown when that AI feature is switched on for this user. */
  ai?: 'chat' | 'drafts'
}

const STEPS: Step[] = [
  {
    icon: Sparkles,
    title: 'Welcome to ShahACCS CRM',
    body: 'Big update. New name, a cleaner menu, a Russian version, an Operations page that shows who is waiting, and a Partner Hub for your coaches and creators. Here is a quick tour.',
  },
  {
    icon: Languages,
    title: 'Russian language',
    body: 'Use the EN / RU switch at the top right. The whole CRM switches to Russian, and the highlighted button shows which language is on.',
  },
  {
    icon: LayoutGrid,
    title: 'A cleaner menu',
    body: 'The main pages are always visible at the top. Money, Partners and More open small menus with everything else, so nothing scrolls.',
  },
  {
    icon: Radar,
    title: 'Operations',
    body: 'One page for the day: customers waiting for a reply, paid orders not delivered yet, refunds and chargebacks, and anything that needs a manager. It checks your Discord tickets every 5 minutes.',
    href: '/operations',
    cta: 'Open Operations',
  },
  {
    icon: Bot,
    title: 'AI reply drafts',
    body: 'For each waiting customer the AI writes a reply using your rules from Settings. Nothing is sent until someone presses Approve & Send. You can edit, regenerate or escalate.',
    href: '/operations',
    cta: 'Open Operations',
    ai: 'drafts',
  },
  {
    icon: Search,
    title: 'Ask the CRM',
    body: 'Find any customer, deal or order in one search box. Type a name, Discord username, deal number or promo code.',
    href: '/search',
    cta: 'Open Ask',
  },
  {
    icon: MessageCircle,
    title: 'Ask questions in plain words',
    body: 'Press the chat button in the bottom corner on any page and ask, for example: how many sales this week, who is waiting for a reply, how much do I owe coaches. Answers come from your real data, in Russian or English.',
    ai: 'chat',
  },
  {
    icon: Handshake,
    title: 'Partner Hub',
    body: 'Every coach and creator in one place: status, tier, contract dates, video targets, monthly rewards, notes and tasks. The top of the page lists who needs attention today.',
    href: '/partners',
    cta: 'Open Partner Hub',
  },
  {
    icon: Video,
    title: 'Videos and monthly rewards',
    body: 'Track the videos each partner posts against their monthly target. Your team approves or rejects each link, duplicates are caught automatically, and partners who hit their target show up for a reward.',
    href: '/partners',
    cta: 'Open Partner Hub',
  },
]

export function WhatsNew({ role = 'admin', chatOn = false, draftsOn = false }: { role?: string; chatOn?: boolean; draftsOn?: boolean }) {
  const steps = STEPS.filter((s) => !s.ai || (s.ai === 'chat' ? chatOn : draftsOn))
  const pathname = usePathname()
  const t = useT()
  const [open, setOpen] = useState(false)
  const [i, setI] = useState(0)
  const [dontShow, setDontShow] = useState(true)

  // Auto-open for admins outside the login screen, unless it has been
  // permanently dismissed (localStorage) or already seen this session.
  useEffect(() => {
    if ((role !== 'admin' && role !== 'owner') || pathname === '/login') return
    try {
      if (!localStorage.getItem(SEEN_KEY) && !sessionStorage.getItem(SEEN_KEY)) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setOpen(true)
      }
    } catch {
      /* storage unavailable */
    }
  }, [role, pathname])

  // Let the nav button reopen the tour from the start.
  useEffect(() => {
    function reopen() {
      setI(0)
      setOpen(true)
    }
    window.addEventListener('open-whatsnew', reopen)
    return () => window.removeEventListener('open-whatsnew', reopen)
  }, [])

  function close() {
    setOpen(false)
    try {
      // "Don't show again" persists forever; otherwise just skip the rest of
      // this browser session so it can resurface on a later visit.
      if (dontShow) localStorage.setItem(SEEN_KEY, '1')
      else sessionStorage.setItem(SEEN_KEY, '1')
    } catch {
      /* ignore */
    }
  }

  if (role !== 'admin' && role !== 'owner') return null

  const step = steps[Math.min(i, steps.length - 1)]
  const Icon = step.icon
  const last = i === steps.length - 1

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <DialogContent className="w-[92vw] max-w-[720px] sm:max-w-[720px]">
        <div className="flex min-h-[360px] flex-col items-center justify-center gap-6 px-4 py-8 text-center sm:px-10 sm:py-12">
          <span className="grid size-20 place-items-center rounded-2xl bg-primary/10 text-primary">
            <Icon className="size-10" />
          </span>
          <div className="space-y-4">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">
              {t("what's new · {step} of {total}", { step: i + 1, total: steps.length })}
            </p>
            <h2 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
              {t(step.title)}
            </h2>
            <p className="mx-auto max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              {t(step.body)}
            </p>
          </div>

          {step.href && (
            <Link
              href={step.href}
              onClick={close}
              className="inline-flex items-center gap-2 text-base font-medium text-primary hover:underline"
            >
              {t(step.cta ?? 'Open page')}
              <ArrowRight className="size-4" />
            </Link>
          )}

          {/* progress dots */}
          <div className="flex items-center gap-2 pt-1">
            {steps.map((_, d) => (
              <button
                key={d}
                aria-label={t('Step {n}', { n: d + 1 })}
                onClick={() => setI(d)}
                className={cn(
                  'size-2 rounded-full transition-colors',
                  d === i ? 'bg-primary' : 'bg-muted-foreground/30 hover:bg-muted-foreground/60'
                )}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border/60 px-4 pt-4 sm:px-10">
          <label className="flex cursor-pointer items-center justify-center gap-2 text-sm text-muted-foreground select-none">
            <input
              type="checkbox"
              checked={dontShow}
              onChange={(e) => setDontShow(e.target.checked)}
              className="size-4 accent-[var(--primary)]"
            />
            {t("Don't show me this again")}
          </label>
          <div className="flex items-center justify-between gap-3">
            <Button variant="ghost" onClick={close}>
              {t('Skip')}
            </Button>
            <div className="flex items-center gap-2">
              {i > 0 && (
                <Button variant="outline" onClick={() => setI((v) => v - 1)}>
                  {t('Back')}
                </Button>
              )}
              {last ? (
                <Button onClick={close}>{t('Done')}</Button>
              ) : (
                <Button onClick={() => setI((v) => v + 1)}>{t('Next')}</Button>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
