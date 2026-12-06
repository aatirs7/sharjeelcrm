'use client'

import { useRef, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { removeAgreementFile, uploadAgreementFile } from '@/lib/actions/partners'
import { useT } from '@/lib/i18n/client'

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/** The signed copy of a partner's agreement: download, replace or remove. Replacing keeps the old file in the version history. */
export function AgreementFile({ coachId, file }: { coachId: string; file: { id: string; name: string; size: number } | null }) {
  const t = useT()
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const [pending, start] = useTransition()

  const upload = (f: File) => {
    if (f.size > 3 * 1024 * 1024) {
      toast.error(t('Files can be up to 3 MB.'))
      return
    }
    const fd = new FormData()
    fd.set('file', f)
    start(async () => {
      const r = await uploadAgreementFile(coachId, fd)
      if (r.ok) toast.success(r.message ?? t('Uploaded.'))
      else toast.error(r.error)
      if (input.current) input.current.value = ''
      router.refresh()
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {file ? (
        <a className="underline" href={`/api/partners/files/${file.id}`}>
          {file.name} ({kb(file.size)})
        </a>
      ) : (
        <span className="text-muted-foreground">{t('No signed copy uploaded.')}</span>
      )}
      <input
        ref={input}
        type="file"
        className="hidden"
        accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) upload(f)
        }}
      />
      <Button size="sm" variant="outline" disabled={pending} onClick={() => input.current?.click()}>
        {pending ? t('Uploading…') : file ? t('Replace file') : t('Upload signed copy')}
      </Button>
      {file && (
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await removeAgreementFile(coachId)
              if (r.ok) toast.success(r.message ?? t('Removed.'))
              else toast.error(r.error)
              router.refresh()
            })
          }
        >
          {t('Remove')}
        </Button>
      )}
    </div>
  )
}
