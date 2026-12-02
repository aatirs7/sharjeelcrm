'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { addPartnerContent, addPartnerNote, draftMessageForPartner, setPartnerAccess } from '@/lib/actions/partners'
import { useT } from '@/lib/i18n/client'
import { PLATFORM_LABELS } from '@/lib/partners/labels'

type R = { ok: boolean; error?: string; message?: string }
function useRun() {
  const router = useRouter()
  const [pending, start] = useTransition()
  const run = (fn: () => Promise<R>, after?: () => void) =>
    start(async () => {
      const r = await fn()
      if (r.ok) {
        if (r.message) toast.success(r.message)
        after?.()
      } else toast.error(r.error ?? 'Error')
      router.refresh()
    })
  return { pending, run }
}

/** Pause, reactivate or end a partnership (this is what controls login and commissions). */
export function AccessButtons({ coachId, access }: { coachId: string; access: string }) {
  const t = useT()
  const { pending, run } = useRun()
  const [ask, setAsk] = useState<null | 'paused' | 'banned'>(null)
  if (access !== 'active') {
    return (
      <Button size="sm" disabled={pending} onClick={() => run(() => setPartnerAccess(coachId, 'active'))}>
        {t('Reactivate partnership')}
      </Button>
    )
  }
  return (
    <div className="flex gap-2">
      <Button size="sm" variant="outline" disabled={pending} onClick={() => setAsk('paused')}>
        {t('Pause')}
      </Button>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => setAsk('banned')}>
        {t('End partnership')}
      </Button>
      <ConfirmDialog
        open={ask !== null}
        onOpenChange={(o) => !o && setAsk(null)}
        title={ask === 'banned' ? t('End this partnership?') : t('Pause this partnership?')}
        description={
          ask === 'banned'
            ? t('They lose access and stop earning commission. Their history stays in the CRM. You can reactivate them later.')
            : t('They can no longer log in, and new sales on their code earn no commission until you reactivate them. Commission already earned is kept.')
        }
        confirmLabel={ask === 'banned' ? t('End partnership') : t('Pause')}
        destructive={ask === 'banned'}
        pending={pending}
        onConfirm={() => ask && run(() => setPartnerAccess(coachId, ask))}
      />
    </div>
  )
}

export function NoteForm({ coachId }: { coachId: string }) {
  const t = useT()
  const { pending, run } = useRun()
  const [kind, setKind] = useState('note')
  const [body, setBody] = useState('')
  const [follow, setFollow] = useState('')
  return (
    <div className="space-y-2">
      <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('What happened? A call, a message, an agreement…')} className="text-sm" />
      <div className="flex flex-wrap items-center gap-2">
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('Type')} className="h-8 rounded-md border bg-background px-2 text-sm">
          {['note', 'call', 'message', 'payment', 'content', 'contract'].map((k) => (
            <option key={k} value={k}>
              {t(k.charAt(0).toUpperCase() + k.slice(1))}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          {t('Follow up on')}
          <input type="date" value={follow} onChange={(e) => setFollow(e.target.value)} className="h-8 rounded-md border bg-background px-2 text-sm" />
        </label>
        <Button size="sm" className="ml-auto" disabled={pending || !body.trim()} onClick={() => run(() => addPartnerNote(coachId, kind, body, follow), () => (setBody(''), setFollow('')))}>
          {t('Save note')}
        </Button>
      </div>
    </div>
  )
}

export function AddContentForm({ coachId }: { coachId: string }) {
  const t = useT()
  const { pending, run } = useRun()
  const [url, setUrl] = useState('')
  const [platform, setPlatform] = useState('')
  const [date, setDate] = useState('')
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t('Video link')} aria-label={t('Video link')} className="h-9 min-w-56 flex-1 rounded-md border bg-background px-2 text-sm" />
      <select value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label={t('Platform')} className="h-9 rounded-md border bg-background px-2 text-sm">
        <option value="">{t('Detect from link')}</option>
        {Object.entries(PLATFORM_LABELS).map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </select>
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label={t('Posted on')} className="h-9 rounded-md border bg-background px-2 text-sm" />
      <Button size="sm" disabled={pending || !url.trim()} onClick={() => run(() => addPartnerContent(coachId, { url, platform: platform || undefined, publishedOn: date || undefined }), () => (setUrl(''), setDate('')))}>
        {t('Add video')}
      </Button>
    </div>
  )
}

const KINDS: Record<string, string> = {
  content_reminder: 'Content reminder',
  inactive: 'Check in (gone quiet)',
  payment_update: 'Payment update',
  top_performer: 'Thank a top performer',
  welcome: 'Welcome',
}

/** AI drafts a short message to the partner; staff copy it and send it themselves. */
export function MessageDrafter({ coachId, aiOn }: { coachId: string; aiOn: boolean }) {
  const t = useT()
  const [kind, setKind] = useState('content_reminder')
  const [text, setText] = useState('')
  const [pending, start] = useTransition()
  if (!aiOn) return <p className="text-sm text-muted-foreground">{t('AI message drafts are not switched on yet.')}</p>
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('Message type')} className="h-9 rounded-md border bg-background px-2 text-sm">
          {Object.entries(KINDS).map(([k, l]) => (
            <option key={k} value={k}>
              {t(l)}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await draftMessageForPartner(coachId, kind)
              if (r.ok) setText(r.text)
              else toast.error(r.error)
            })
          }
        >
          {pending ? t('Writing…') : t('Draft with AI')}
        </Button>
      </div>
      {text && (
        <>
          <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} className="text-sm" />
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              navigator.clipboard.writeText(text).then(() => toast.success(t('Copied. Paste it into Discord or Instagram.')))
            }}
          >
            <Copy className="size-3.5" /> {t('Copy')}
          </Button>
        </>
      )}
    </div>
  )
}
