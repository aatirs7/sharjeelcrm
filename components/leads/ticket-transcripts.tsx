import Link from 'next/link'
import type { SavedMessage } from '@/lib/ticket-cleanup'
import { fmtDateTime } from '@/lib/dates'
import { getLang, getT } from '@/lib/i18n/server'
import { PostSavedChatButton } from '@/components/leads/post-saved-chat-button'

export interface TranscriptView {
  id: string
  channelName: string
  leadId: string | null
  dealNumber: number | null
  messages: SavedMessage[]
  messageCount: number
  closedAt: Date
}

/**
 * Chats saved from tickets the idle cleanup closed: this deal's own ticket plus
 * any other closed tickets from the same buyer. Admin only, since a chat can
 * hold the account login that was handed over.
 */
export async function TicketTranscripts({
  items,
  currentLeadId,
  hasOpenTicket,
}: {
  items: TranscriptView[]
  currentLeadId: string
  hasOpenTicket: boolean
}) {
  const t = await getT()
  const lang = await getLang()
  const when = (iso: string | Date) => fmtDateTime(iso, lang)
  return (
    <section className="space-y-3">
      <div className="text-center">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
          {t('saved ticket chats · admin only')}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('Closed tickets from this buyer. Anything sent in the ticket, including logins, is kept here.')}
        </p>
      </div>
      <div className="mx-auto max-w-3xl space-y-2">
        {items.map((tr) => (
          <details key={tr.id} className="rounded-xl border bg-card" open={items.length === 1}>
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <span className="font-medium">
                #{tr.channelName}
                {tr.dealNumber && tr.leadId !== currentLeadId && (
                  <>
                    {' · '}
                    <Link href={`/tickets/${tr.leadId}`} className="text-primary hover:underline">
                      DEAL-{tr.dealNumber}
                    </Link>
                  </>
                )}
                {tr.leadId === currentLeadId && <span className="text-muted-foreground"> · {t('this deal')}</span>}
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {t('{count} messages · closed {date}', { count: tr.messageCount, date: when(tr.closedAt) })}
              </span>
            </summary>
            {hasOpenTicket && tr.leadId !== currentLeadId && (
              <div className="flex justify-center border-t px-4 py-2">
                <PostSavedChatButton transcriptId={tr.id} leadId={currentLeadId} />
              </div>
            )}
            <ol className="space-y-3 border-t px-4 py-3">
              {tr.messages.map((m, i) => (
                <li key={i} className="text-sm">
                  <p className="text-xs text-muted-foreground">
                    <span className={m.bot ? '' : 'font-medium text-foreground'}>{m.author}</span>
                    {m.bot ? ` · ${t('bot')}` : ''} · {when(m.at)}
                  </p>
                  {m.content && <p className="mt-0.5 whitespace-pre-wrap break-words">{m.content}</p>}
                  {m.attachments.length > 0 && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {t(m.attachments.length > 1 ? 'Attachments (file not kept): {files}' : 'Attachment (file not kept): {files}', { files: m.attachments.join(', ') })}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </details>
        ))}
      </div>
    </section>
  )
}
