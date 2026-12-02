'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { convertLeadToOrder } from '@/lib/actions/leads'
import { paymentMethod } from '@/lib/db/schema'
import { paymentMethodLabel } from '@/lib/labels'
import { useT } from '@/lib/i18n/client'
import type { Coach } from '@/lib/db/schema'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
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

export function ConvertToOrderDialog({
  leadId,
  coaches,
  defaultPackage,
  defaultPriceDollars,
  defaultMethod,
}: {
  leadId: string
  coaches: Coach[]
  defaultPackage: string
  defaultPriceDollars: string
  defaultMethod?: string | null
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const [pkg, setPkg] = useState(defaultPackage)
  const [price, setPrice] = useState(defaultPriceDollars)
  const [method, setMethod] = useState<string>(defaultMethod ?? 'paypal')
  const [coachId, setCoachId] = useState<string>('none')

  function submit() {
    if (!pkg.trim()) return toast.error(t('Package is required'))
    if (!price || Number(price) <= 0) return toast.error(t('Enter a valid price'))
    startTransition(async () => {
      try {
        // convertLeadToOrder redirects on success; a thrown redirect is expected.
        await convertLeadToOrder(leadId, {
          package: pkg,
          priceDollars: price,
          paymentMethod: method as (typeof paymentMethod.enumValues)[number],
          coachId: coachId === 'none' ? null : coachId,
        })
      } catch (err) {
        // Next's redirect throws a control-flow error we must not swallow as failure.
        if (err && typeof err === 'object' && 'digest' in err && String((err as { digest?: string }).digest).startsWith('NEXT_REDIRECT')) {
          return
        }
        toast.error(t('Could not convert lead'))
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button>{t('Convert to order')}</Button>} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Convert to order')}</DialogTitle>
          <DialogDescription>
            {t('Creates a paid order and marks the ticket paid. Money is computed automatically.')}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="pkg">{t('Package *')}</Label>
            <Input id="pkg" value={pkg} onChange={(e) => setPkg(e.target.value)} placeholder="Starter Shop" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="price">{t('Price ($) *')}</Label>
              <Input
                id="price"
                type="number"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="250"
              />
            </div>
            <div className="space-y-1.5">
              <Label>{t('Payment method')}</Label>
              <Select value={method} onValueChange={(v) => setMethod(v ?? 'paypal')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {paymentMethod.enumValues.map((m) => (
                    <SelectItem key={m} value={m}>
                      {t(paymentMethodLabel(m))}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>{t('Coach (optional)')}</Label>
            <Select value={coachId} onValueChange={(v) => setCoachId(v ?? 'none')}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{t('None')}</SelectItem>
                {coaches.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name} ({(Number(c.commissionRate) * 100).toFixed(0)}%)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button onClick={submit} disabled={pending}>
            {pending ? t('Converting…') : t('Create order')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
