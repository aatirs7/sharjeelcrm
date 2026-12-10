'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { applyBotAvatar, createBlitzPaymentLink, saveCardPaymentLinks, saveCryptoAddresses, saveLeaderboardRewards, saveRepeatCommission } from '@/lib/actions/settings'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useT } from '@/lib/i18n/client'

export function RewardsForm({ first, second, third }: { first: number; second: number; third: number }) {
  const router = useRouter()
  const t = useT()
  const [pending, startTransition] = useTransition()
  const [a, setA] = useState((first / 100).toString())
  const [b, setB] = useState((second / 100).toString())
  const [c, setC] = useState((third / 100).toString())

  function save() {
    startTransition(async () => {
      try {
        await saveLeaderboardRewards({ first: a, second: b, third: c })
        toast.success(t('Rewards saved'))
        router.refresh()
      } catch {
        toast.error(t('Could not save'))
      }
    })
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-3">
        {[
          [t('1st place ($)'), a, setA],
          [t('2nd place ($)'), b, setB],
          [t('3rd place ($)'), c, setC],
        ].map(([label, val, set], i) => (
          <div key={i} className="space-y-1.5">
            <Label>{label as string}</Label>
            <Input
              type="number"
              value={val as string}
              onChange={(e) => (set as (s: string) => void)(e.target.value)}
            />
          </div>
        ))}
      </div>
      <Button onClick={save} disabled={pending}>
        {pending ? t('Saving…') : t('Save rewards')}
      </Button>
    </div>
  )
}

export function RepeatForm({ mode }: { mode: 'first_only' | 'every_purchase' }) {
  const router = useRouter()
  const t = useT()
  const [pending, startTransition] = useTransition()
  const [val, setVal] = useState(mode)

  function save(next: string | null) {
    const m = (next ?? 'first_only') as 'first_only' | 'every_purchase'
    setVal(m)
    startTransition(async () => {
      try {
        await saveRepeatCommission(m)
        toast.success(t('Saved'))
        router.refresh()
      } catch {
        toast.error(t('Could not save'))
      }
    })
  }

  return (
    <Select value={val} onValueChange={save} disabled={pending}>
      <SelectTrigger className="w-[260px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="first_only">{t('First purchase only')}</SelectItem>
        <SelectItem value="every_purchase">{t('Every purchase')}</SelectItem>
      </SelectContent>
    </Select>
  )
}

/**
 * Discord bot profile picture. One click applies the brand logo; the file
 * picker lets an admin swap in any other png / jpg / gif.
 */
export function BotAvatarForm({ botName }: { botName: string | null }) {
  const router = useRouter()
  const t = useT()
  const [pending, startTransition] = useTransition()
  const [file, setFile] = useState<File | null>(null)

  function apply() {
    startTransition(async () => {
      try {
        const fd = new FormData()
        if (file) fd.set('avatar', file)
        await applyBotAvatar(fd)
        toast.success(t('{name} profile picture updated', { name: botName ?? t('Bot') }))
        setFile(null)
        router.refresh()
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t('Could not change the picture'))
      }
    })
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="bot-avatar-file">{t('Or pick a different image')}</Label>
        <Input
          id="bot-avatar-file"
          type="file"
          accept="image/png,image/jpeg,image/gif"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </div>
      <Button onClick={apply} disabled={pending}>
        {pending ? t('Updating…') : file ? t('Use selected image') : t('Use the SA logo')}
      </Button>
    </div>
  )
}

type WalletRow = { coin: string; network: string; address: string }

/**
 * Crypto wallets the Discord bot posts when a buyer picks "Crypto" in their
 * ticket. Empty list = the buyer is told to wait for the owner's reply.
 */
export function CryptoWalletsForm({ wallets }: { wallets: WalletRow[] }) {
  const router = useRouter()
  const t = useT()
  const [pending, startTransition] = useTransition()
  const [rows, setRows] = useState<WalletRow[]>(
    wallets.length ? wallets : [{ coin: '', network: '', address: '' }]
  )

  function update(i: number, patch: Partial<WalletRow>) {
    setRows((r) => r.map((row, idx) => (idx === i ? { ...row, ...patch } : row)))
  }

  function save() {
    startTransition(async () => {
      try {
        await saveCryptoAddresses(rows)
        toast.success(t('Crypto wallets saved'))
        router.refresh()
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t('Could not save'))
      }
    })
  }

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {rows.map((row, i) => (
          <div key={i} className="grid grid-cols-[90px_130px_1fr_auto] items-end gap-2">
            <div className="space-y-1.5">
              {i === 0 && <Label>{t('Coin')}</Label>}
              <Input
                value={row.coin}
                placeholder="BTC"
                onChange={(e) => update(i, { coin: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              {i === 0 && <Label>{t('Network')}</Label>}
              <Input
                value={row.network}
                placeholder={t('optional')}
                onChange={(e) => update(i, { network: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              {i === 0 && <Label>{t('Address')}</Label>}
              <Input
                value={row.address}
                placeholder={t('wallet address')}
                className="font-mono text-xs"
                onChange={(e) => update(i, { address: e.target.value })}
              />
            </div>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => setRows((r) => (r.length === 1 ? [{ coin: '', network: '', address: '' }] : r.filter((_, idx) => idx !== i)))}
              aria-label={t('Remove wallet')}
            >
              ✕
            </Button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          type="button"
          onClick={() => setRows((r) => [...r, { coin: '', network: '', address: '' }])}
          disabled={rows.length >= 20}
        >
          {t('Add wallet')}
        </Button>
        <Button onClick={save} disabled={pending}>
          {pending ? t('Saving…') : t('Save wallets')}
        </Button>
      </div>
    </div>
  )
}

type CardLinkRow = { amount: string; label: string; url: string }

export function CardLinksForm({ links }: { links: { amountCents: number; label: string; url: string }[] }) {
  const router = useRouter()
  const t = useT()
  const [pending, startTransition] = useTransition()
  const empty: CardLinkRow = { amount: '', label: '', url: '' }
  const [rows, setRows] = useState<CardLinkRow[]>(
    links.length
      ? links.map((l) => ({ amount: (l.amountCents / 100).toString(), label: l.label, url: l.url }))
      : [empty]
  )

  function update(i: number, patch: Partial<CardLinkRow>) {
    setRows((r) => r.map((row, idx) => (idx === i ? { ...row, ...patch } : row)))
  }

  function save() {
    startTransition(async () => {
      try {
        await saveCardPaymentLinks(rows)
        toast.success(t('Card payment links saved'))
        router.refresh()
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t('Could not save'))
      }
    })
  }

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {rows.map((row, i) => (
          <div key={i} className="grid grid-cols-[90px_150px_1fr_auto] items-end gap-2">
            <div className="space-y-1.5">
              {i === 0 && <Label>{t('Amount ($)')}</Label>}
              <Input
                value={row.amount}
                inputMode="decimal"
                placeholder="599"
                onChange={(e) => update(i, { amount: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              {i === 0 && <Label>{t('Label')}</Label>}
              <Input
                value={row.label}
                placeholder="US 100k"
                onChange={(e) => update(i, { label: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              {i === 0 && <Label>{t('Payment link')}</Label>}
              <Input
                value={row.url}
                placeholder="https://square.link/u/..."
                className="font-mono text-xs"
                onChange={(e) => update(i, { url: e.target.value })}
              />
            </div>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => setRows((r) => (r.length === 1 ? [empty] : r.filter((_, idx) => idx !== i)))}
              aria-label={t('Remove link')}
            >
              ✕
            </Button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          type="button"
          onClick={() => setRows((r) => [...r, empty])}
          disabled={rows.length >= 100}
        >
          {t('Add link')}
        </Button>
        <Button onClick={save} disabled={pending}>
          {pending ? t('Saving…') : t('Save links')}
        </Button>
      </div>
    </div>
  )
}

export function BlitzLinkForm({ enabled }: { enabled: boolean }) {
  const t = useT()
  const [pending, startTransition] = useTransition()
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [made, setMade] = useState<{ url: string; amountCents: number } | null>(null)

  function make() {
    startTransition(async () => {
      try {
        const r = await createBlitzPaymentLink({ amount, note })
        setMade(r)
        toast.success(t('Payment link ready'))
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t('Could not make the link'))
      }
    })
  }

  async function copy() {
    if (!made) return
    try {
      await navigator.clipboard.writeText(made.url)
      toast.success(t('Link copied'))
    } catch {
      toast.error(t('Could not copy, select the link and copy it'))
    }
  }

  if (!enabled) {
    return <div className="text-muted-foreground">{t('Blitz is not switched on, so links cannot be made here.')}</div>
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[110px_1fr_auto] items-end gap-2">
        <div className="space-y-1.5">
          <Label>{t('Amount ($)')}</Label>
          <Input value={amount} inputMode="decimal" placeholder="1100" onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>{t('Note (optional)')}</Label>
          <Input value={note} placeholder="DEAL-123 balance" onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button onClick={make} disabled={pending || !amount.trim()}>
          {pending ? t('Making…') : t('Make link')}
        </Button>
      </div>
      {made && (
        <div className="flex items-center gap-2">
          <Input readOnly value={made.url} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          <Button variant="outline" type="button" onClick={copy}>
            {t('Copy')}
          </Button>
        </div>
      )}
    </div>
  )
}
