'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/client'
import {
  approveAndSend,
  escalateItem,
  markDelivered,
  regenerateDraft,
  resolveItem,
  snoozeItem,
  type ActionResult,
} from '@/lib/actions/ops'

const LIMIT = 1900

export function ItemActions(props: {
  itemId: string
  kind: string
  status: string
  draftText: string | null
  draftReason: string | null
  draftSources?: { id: string; title: string }[]
  draftNextStep: string | null
  draftEscalate: boolean
  draftStale: boolean
  needsReply: boolean | null
  aiError: string | null
  aiOn: boolean
  canReply: boolean
  basedOnMessageId: string | null
  orderId: string | null
  deliveredAtDefault: string | null
}) {
  const router = useRouter()
  const t = useT()
  const [text, setText] = useState(props.draftText ?? '')
  const [note, setNote] = useState('')
  const [showEscalate, setShowEscalate] = useState(false)
  const [deliveredOn, setDeliveredOn] = useState(props.deliveredAtDefault?.slice(0, 10) ?? '')
  const [pending, start] = useTransition()

  const run = (fn: () => Promise<ActionResult>, after?: (r: ActionResult) => void) =>
    start(async () => {
      const r = await fn()
      if (r.ok) toast.success(r.message ?? t('Done'))
      else toast.error(r.error)
      after?.(r)
      router.refresh()
    })

  const isWaiting = props.kind === 'customer_waiting'
  const over = text.length > LIMIT

  return (
    <div className="space-y-4 rounded-xl border bg-card p-4">
      {isWaiting && (
        <>
          <div className="flex items-baseline justify-between gap-2">
            <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{t('reply to the customer')}</div>
            {props.aiOn && (
              <button
                type="button"
                disabled={pending || !props.canReply}
                onClick={() => run(() => regenerateDraft(props.itemId))}
                className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground disabled:opacity-40"
              >
                {props.draftText ? t('regenerate ↻') : t('draft with ai ✦')}
              </button>
            )}
          </div>

          {props.draftStale && (
            <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              {t('The customer wrote again after this draft. Regenerate it or edit before sending.')}
            </p>
          )}
          {props.draftEscalate && (
            <p className="rounded-md border border-violet-500/30 bg-violet-500/5 px-3 py-2 text-xs">
              {t("The AI suggests a manager looks at this (money, a refund, or something the policies don't cover).")}
            </p>
          )}
          {props.needsReply === false && !props.draftText && (
            <p className="text-xs text-muted-foreground">{t('The AI thinks no reply is needed. Close it, or write a reply anyway.')}</p>
          )}
          {props.aiError && <p className="text-xs text-red-600 dark:text-red-400">{t('AI: {error}', { error: props.aiError })}</p>}
          {!props.aiOn && (
            <p className="text-xs text-muted-foreground">{t('AI drafts are off until a Claude API key is saved in Settings. You can still reply from here.')}</p>
          )}

          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            placeholder={props.canReply ? t('Write a reply, or use the AI draft…') : t('The customer is not waiting on a reply in this ticket.')}
            disabled={!props.canReply || pending}
            className="text-sm"
          />
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t('Sent in the ticket as the shop bot. Nobody is @mentioned.')}</span>
            <span className={cn(over && 'text-red-600')}>{text.length}/{LIMIT}</span>
          </div>
          {(props.draftReason || props.draftNextStep || !!props.draftSources?.length) && (
            <div className="space-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs">
              {props.draftReason && <p><span className="font-medium">{t('Why:')}</span> {props.draftReason}</p>}
              {!!props.draftSources?.length && (
                <p>
                  <span className="font-medium">{t('Based on:')}</span>{' '}
                  {props.draftSources.map((a, i) => (
                    <span key={a.id}>
                      {i > 0 && ', '}
                      <a href="/knowledge" className="underline underline-offset-2">{a.title}</a>
                    </span>
                  ))}
                </p>
              )}
              {props.draftNextStep && <p><span className="font-medium">{t('After sending:')}</span> {props.draftNextStep}</p>}
            </div>
          )}
          <Button
            className="w-full"
            disabled={pending || !props.canReply || !text.trim() || over || !props.basedOnMessageId}
            onClick={() => run(() => approveAndSend(props.itemId, text, props.basedOnMessageId!))}
          >
            {pending ? t('Working…') : props.draftText && text.trim() === props.draftText.trim() ? t('Approve & send') : t('Send reply')}
          </Button>
        </>
      )}

      {(props.kind === 'unmarked_delivery' || props.kind === 'delayed_order') && props.orderId && (
        <div className="space-y-2">
          <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{t('mark delivered')}</div>
          <p className="text-xs text-muted-foreground">
            {props.kind === 'unmarked_delivery'
              ? t('Login details were posted in the ticket on this date. Marking it delivered starts the warranty from then and closes the deal.')
              : t('Pick the day the account was handed over. The warranty starts from it.')}
          </p>
          <div className="flex gap-2">
            <input
              type="date"
              value={deliveredOn}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setDeliveredOn(e.target.value)}
              className="h-9 rounded-md border bg-background px-2 text-sm"
            />
            <Button
              disabled={pending || !deliveredOn}
              onClick={() =>
                run(() =>
                  markDelivered([
                    {
                      orderId: props.orderId!,
                      // Same day as the hand-over keeps its exact time.
                      at: props.deliveredAtDefault?.slice(0, 10) === deliveredOn ? props.deliveredAtDefault : `${deliveredOn}T12:00:00.000Z`,
                    },
                  ]),
                )
              }
            >
              {t('Mark delivered')}
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-t pt-3">
        {props.status !== 'escalated' && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => setShowEscalate((v) => !v)}>
            {t('Escalate to manager')}
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => snoozeItem(props.itemId, 24))}>
          {t('Snooze 1 day')}
        </Button>
        {isWaiting && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => resolveItem(props.itemId, 'no_reply'))}>
            {t('No reply needed')}
          </Button>
        )}
        {isWaiting && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => resolveItem(props.itemId, 'handled'))}>
            {t('Answered in Discord')}
          </Button>
        )}
        {props.kind === 'payment_problem' && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => resolveItem(props.itemId, 'payment_handled'))}>
            {t('Dealt with')}
          </Button>
        )}
        {props.kind === 'unmarked_delivery' && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => resolveItem(props.itemId, 'not_delivered'))}>
            {t('Not delivered yet')}
          </Button>
        )}
        {props.kind === 'delayed_order' && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => resolveItem(props.itemId, 'handled'))}>
            {t('Being handled')}
          </Button>
        )}
      </div>
      {showEscalate && (
        <div className="space-y-2">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder={t('What should the manager know? (optional)')} className="text-sm" />
          <Button size="sm" disabled={pending} onClick={() => run(() => escalateItem(props.itemId, note), (r) => r.ok && setShowEscalate(false))}>
            {t('Escalate')}
          </Button>
        </div>
      )}
    </div>
  )
}
