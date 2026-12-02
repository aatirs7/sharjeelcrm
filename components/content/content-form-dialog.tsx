'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createContent } from '@/lib/actions/content'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useT } from '@/lib/i18n/client'

export function ContentFormDialog({ coaches }: { coaches: { id: string; name: string }[] }) {
  const router = useRouter()
  const t = useT()
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const [coachId, setCoachId] = useState(coaches[0]?.id ?? '')
  const [video, setVideo] = useState('')
  const [views, setViews] = useState('')
  const [comments, setComments] = useState('')
  const [dms, setDms] = useState('')
  const [leads, setLeads] = useState('')
  const [tickets, setTickets] = useState('')
  const [buyers, setBuyers] = useState('')
  const [revenue, setRevenue] = useState('')

  function submit() {
    if (!coachId) return toast.error(t('Pick a coach'))
    startTransition(async () => {
      try {
        await createContent({
          coachId,
          videoLink: video || null,
          views,
          comments,
          dms,
          leadsGenerated: leads,
          ticketsOpened: tickets,
          buyers,
          revenueDollars: revenue,
        })
        toast.success(t('Content logged'))
        setOpen(false)
        setVideo('')
        router.refresh()
      } catch {
        toast.error(t('Could not save content'))
      }
    })
  }

  const num = (v: string, set: (s: string) => void, label: string, id: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" value={v} onChange={(e) => set(e.target.value)} />
    </div>
  )

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button>{t('Log content')}</Button>} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Log content')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>{t('Coach')}</Label>
            <Select value={coachId} onValueChange={(v) => setCoachId(v ?? '')}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {coaches.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ct-video">{t('Video link')}</Label>
            <Input id="ct-video" value={video} onChange={(e) => setVideo(e.target.value)} placeholder="https://tiktok.com/..." />
          </div>
          <div className="grid grid-cols-3 gap-3">
            {num(views, setViews, t('Views'), 'ct-views')}
            {num(comments, setComments, t('Comments'), 'ct-comments')}
            {num(dms, setDms, t('DMs'), 'ct-dms')}
          </div>
          <div className="grid grid-cols-3 gap-3">
            {num(leads, setLeads, t('Leads'), 'ct-leads')}
            {num(tickets, setTickets, t('Tickets'), 'ct-tickets')}
            {num(buyers, setBuyers, t('Buyers'), 'ct-buyers')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ct-rev">{t('Revenue ($)')}</Label>
            <Input id="ct-rev" type="number" value={revenue} onChange={(e) => setRevenue(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button onClick={submit} disabled={pending}>
            {pending ? t('Saving…') : t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
