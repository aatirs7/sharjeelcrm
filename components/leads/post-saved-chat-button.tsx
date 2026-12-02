'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'
import { postSavedChatToTicket } from '@/lib/actions/transcripts'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'

export function PostSavedChatButton({ transcriptId, leadId }: { transcriptId: string; leadId: string }) {
  const [pending, start] = useTransition()
  const t = useT()
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          try {
            await postSavedChatToTicket(transcriptId, leadId)
            toast.success(t('Posted into the ticket'))
          } catch (e) {
            toast.error(e instanceof Error && e.message ? e.message : t('Could not post'))
          }
        })
      }
    >
      {pending ? t('Posting…') : t('Post into current ticket')}
    </Button>
  )
}
