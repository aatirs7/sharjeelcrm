'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { saveClaudeKey, saveOpsSettings } from '@/lib/actions/ops'
import type { OpsSettings } from '@/lib/settings'
import { useT } from '@/lib/i18n/client'

/**
 * A starting point built from what the shop's bot already tells buyers. Shown
 * only when nothing is saved, for the owner to correct before relying on it.
 */
const STARTER_POLICIES = `DELIVERY
- Login details are sent in the buyer's ticket within 24 to 48 hours of payment.
- If it has been more than 48 hours, apologise, say the team is chasing it now, and escalate.

WARRANTY (check and correct this)
- Every account has a 30 day warranty that starts the day the login details are sent.
- Covered: [write what is covered, for example the account being banned or locked without the buyer breaking the rules]
- Not covered: [write what is not covered, for example changing the email or phone before day 14, or skipping the warm-up]

REPLACEMENTS AND REFUNDS (fill in)
- When a covered problem happens inside the warranty: [replacement or refund? how long does it take?]
- Refunds: [when are they allowed, and how long do they take?]
- Never promise a refund or replacement without a manager agreeing.

ACCOUNT SET-UP ADVICE
- Warm the account up for [X] days before changing anything.
- Do not change the email, phone number or password for the first 14 days.

REFERRALS
- Anyone can earn $100 for every completed sale they refer, with their own referral link.

NEVER
- Never ask the buyer for their password or share logins outside their own ticket.
- Never promise TikTok Shop approval or earnings.`

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function OpsSettingsForm({ ops, keySaved, envKey }: { ops: OpsSettings; keySaved: boolean; envKey: boolean }) {
  const router = useRouter()
  const t = useT()
  const [pending, start] = useTransition()
  const [form, setForm] = useState({
    alertsEnabled: ops.alertsEnabled,
    replyHours: String(ops.replyHours),
    delayHours: String(ops.delayHours),
    remindHours: String(ops.remindHours),
    maxReminders: String(ops.maxReminders),
    approveRole: ops.approveRole,
    staff: ops.staffDiscordIds.join('\n'),
    alertChannelId: ops.alertChannelId,
    policies: ops.policies,
    awayEnabled: ops.awayEnabled,
    timezone: ops.timezone,
    openDays: ops.openDays,
    openTime: ops.openTime,
    closeTime: ops.closeTime,
    holidays: ops.holidays.join('\n'),
    awayMessage: ops.awayMessage,
    promoButton: ops.promoButton,
  })
  const [key, setKey] = useState('')
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }))

  const save = () =>
    start(async () => {
      const r = await saveOpsSettings({
        alertsEnabled: form.alertsEnabled,
        replyHours: Number(form.replyHours),
        delayHours: Number(form.delayHours),
        remindHours: Number(form.remindHours),
        maxReminders: Number(form.maxReminders),
        approveRole: form.approveRole,
        staffDiscordIds: form.staff.split(/[\s,]+/).filter(Boolean),
        alertChannelId: form.alertChannelId,
        policies: form.policies,
        awayEnabled: form.awayEnabled,
        timezone: form.timezone.trim(),
        openDays: form.openDays,
        openTime: form.openTime,
        closeTime: form.closeTime,
        holidays: form.holidays.split(/[\s,]+/).filter(Boolean),
        awayMessage: form.awayMessage,
        promoButton: form.promoButton,
      })
      if (r.ok) toast.success(r.message ?? t('Saved'))
      else toast.error(r.error)
      router.refresh()
    })

  const saveKey = (value: string | null) =>
    start(async () => {
      const r = await saveClaudeKey(value)
      if (r.ok) {
        toast.success(r.message ?? t('Saved'))
        setKey('')
      } else toast.error(r.error)
      router.refresh()
    })

  const field = 'h-9 rounded-md border bg-background px-2 text-sm'
  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-medium">{t('Alerts to Discord')}</div>
          <div className="text-muted-foreground">
            {t('Off: problems are only listed on the Operations page. On: staff get one message every few minutes when something new needs attention.')}
          </div>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.alertsEnabled} onChange={(e) => set('alertsEnabled', e.target.checked)} />
          {form.alertsEnabled ? t('On') : t('Off')}
        </label>
      </div>

      <div className="grid gap-4 border-t border-border/60 pt-4 sm:grid-cols-2">
        <label className="space-y-1">
          <div className="font-medium">{t('Customer waiting after')}</div>
          <div className="flex items-center gap-2">
            <input type="number" min={0.5} max={72} step={0.5} value={form.replyHours} onChange={(e) => set('replyHours', e.target.value)} className={`${field} w-24`} />
            <span className="text-muted-foreground">{t('hours without a staff reply')}</span>
          </div>
        </label>
        <label className="space-y-1">
          <div className="font-medium">{t('Order delayed after')}</div>
          <div className="flex items-center gap-2">
            <input type="number" min={1} max={336} value={form.delayHours} onChange={(e) => set('delayHours', e.target.value)} className={`${field} w-24`} />
            <span className="text-muted-foreground">{t('hours paid without delivery')}</span>
          </div>
        </label>
        <label className="space-y-1">
          <div className="font-medium">{t('Remind again every')}</div>
          <div className="flex items-center gap-2">
            <input type="number" min={1} max={168} value={form.remindHours} onChange={(e) => set('remindHours', e.target.value)} className={`${field} w-24`} />
            <span className="text-muted-foreground">{t('hours while nobody deals with it')}</span>
          </div>
        </label>
        <label className="space-y-1">
          <div className="font-medium">{t('Stop reminding after')}</div>
          <div className="flex items-center gap-2">
            <input type="number" min={0} max={20} value={form.maxReminders} onChange={(e) => set('maxReminders', e.target.value)} className={`${field} w-24`} />
            <span className="text-muted-foreground">{t('reminders')}</span>
          </div>
        </label>
        <label className="space-y-1">
          <div className="font-medium">{t('Who can send AI replies')}</div>
          <select value={form.approveRole} onChange={(e) => set('approveRole', e.target.value as OpsSettings['approveRole'])} className={field}>
            <option value="worker">{t('Everyone on staff')}</option>
            <option value="manager">{t('Managers and above')}</option>
            <option value="admin">{t('Admins and owner')}</option>
            <option value="owner">{t('Owner only')}</option>
          </select>
        </label>
        <label className="space-y-1">
          <div className="font-medium">{t('Alert channel ID')}</div>
          <input value={form.alertChannelId} onChange={(e) => set('alertChannelId', e.target.value)} placeholder={t('Blank: the admin notifications channel')} className={`${field} w-full`} />
        </label>
      </div>

      <label className="block space-y-1 border-t border-border/60 pt-4">
        <div className="font-medium">{t('Staff Discord user IDs')}</div>
        <div className="text-muted-foreground">
          {t("One per line. Messages from these people count as staff replies. Leave blank to treat anyone in a ticket who isn't the buyer as staff.")}
        </div>
        <Textarea value={form.staff} onChange={(e) => set('staff', e.target.value)} rows={3} className="font-mono text-xs" />
      </label>

      <div className="space-y-1 border-t border-border/60 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="font-medium">{t('Support policies (the AI must follow these)')}</div>
          {!form.policies.trim() && (
            <button type="button" className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground" onClick={() => set('policies', STARTER_POLICIES)}>
              {t('start from a draft')}
            </button>
          )}
        </div>
        <div className="text-muted-foreground">
          {t("Warranty, refunds, replacements, delivery times, set-up advice, and anything staff must never promise. When these don't cover a ticket, the AI asks for a manager instead of guessing.")}
        </div>
        <Textarea value={form.policies} onChange={(e) => set('policies', e.target.value)} rows={14} className="text-xs" />
      </div>

      <div className="space-y-3 border-t border-border/60 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-medium">{t('Away message')}</div>
            <div className="text-muted-foreground">
              {t('Posted once in a new ticket opened outside your business hours. During hours, nothing extra is posted.')}
            </div>
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.awayEnabled} onChange={(e) => set('awayEnabled', e.target.checked)} />
            {form.awayEnabled ? t('On') : t('Off')}
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1">
            <div className="font-medium">{t('Opens')}</div>
            <input type="time" value={form.openTime} onChange={(e) => set('openTime', e.target.value)} className={field} />
          </label>
          <label className="space-y-1">
            <div className="font-medium">{t('Closes')}</div>
            <input type="time" value={form.closeTime} onChange={(e) => set('closeTime', e.target.value)} className={field} />
          </label>
          <label className="space-y-1">
            <div className="font-medium">{t('Timezone')}</div>
            <input value={form.timezone} onChange={(e) => set('timezone', e.target.value)} placeholder="America/New_York" className={`${field} w-full`} />
          </label>
        </div>
        <div className="space-y-1">
          <div className="font-medium">{t('Open on')}</div>
          <div className="flex flex-wrap gap-3">
            {DAYS.map((d, i) => (
              <label key={d} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={form.openDays.includes(i)}
                  onChange={(e) => set('openDays', e.target.checked ? [...form.openDays, i] : form.openDays.filter((x) => x !== i))}
                />
                {t(d)}
              </label>
            ))}
          </div>
          <div className="text-muted-foreground">{t('If closing is earlier than opening (for example 6pm to 2am), the hours after midnight count as the day before.')}</div>
        </div>
        <label className="block space-y-1">
          <div className="font-medium">{t('Closed dates')}</div>
          <div className="text-muted-foreground">{t('Holidays, one per line as YYYY-MM-DD. Closed all day.')}</div>
          <Textarea value={form.holidays} onChange={(e) => set('holidays', e.target.value)} rows={2} className="font-mono text-xs" />
        </label>
        <label className="block space-y-1">
          <div className="font-medium">{t('Message')}</div>
          <Textarea value={form.awayMessage} onChange={(e) => set('awayMessage', e.target.value)} rows={4} className="text-xs" />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
        <div>
          <div className="font-medium">{t('Promo code button in tickets')}</div>
          <div className="text-muted-foreground">
            {t('New tickets get a "Have a promo code?" button. The buyer types their code, the discount is applied and the partner is credited.')}
          </div>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.promoButton} onChange={(e) => set('promoButton', e.target.checked)} />
          {form.promoButton ? t('On') : t('Off')}
        </label>
      </div>

      <Button onClick={save} disabled={pending}>
        {pending ? t('Saving…') : t('Save Operations settings')}
      </Button>

      <div className="space-y-2 border-t border-border/60 pt-4">
        <div className="font-medium">{t('Claude API key')}</div>
        <div className="text-muted-foreground">
          {envKey
            ? t('Set on the server. AI drafts and Ask the CRM are on.')
            : keySaved
              ? t('Saved (stored encrypted). AI drafts and Ask the CRM are on.')
              : t('Needed for AI drafts and Ask the CRM. Create one at console.anthropic.com (API keys), with billing on your account.')}
        </div>
        {!envKey && (
          <div className="flex flex-wrap gap-2">
            <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" className={`${field} min-w-64 flex-1`} />
            <Button variant="outline" disabled={pending || !key.trim()} onClick={() => saveKey(key)}>
              {t('Check and save key')}
            </Button>
            {keySaved && (
              <Button variant="ghost" disabled={pending} onClick={() => saveKey(null)}>
                {t('Remove')}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
