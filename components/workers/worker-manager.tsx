'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  createWorker,
  setWorkerActive,
  setWorkerRole,
  generateWorkerCode,
} from '@/lib/actions/workers'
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
import { ConfirmDialog } from '@/components/confirm-dialog'
import { actionErrorMessage } from '@/lib/action-error'
import { useT } from '@/lib/i18n/client'

const ROLE_ITEMS = [
  { value: 'worker', label: 'Worker' },
  { value: 'manager', label: 'Manager' },
  { value: 'admin', label: 'Admin' },
]

export function AddWorkerDialog() {
  const router = useRouter()
  const t = useT()
  const roleItems = ROLE_ITEMS.map((r) => ({ value: r.value, label: t(r.label) }))
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [discordId, setDiscordId] = useState('')
  const [role, setRole] = useState<'admin' | 'manager' | 'worker'>('worker')

  function submit() {
    if (!name.trim()) return toast.error(t('Name is required'))
    startTransition(async () => {
      try {
        await createWorker({ displayName: name, email: email || null, role, discordUserId: discordId || null })
        toast.success(t('Worker added'))
        setOpen(false)
        setName('')
        setEmail('')
        router.refresh()
      } catch (e) {
        toast.error(actionErrorMessage(e, t('Could not add the worker')))
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button>{t('Add worker')}</Button>} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('New worker')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="w-name">{t('Name')} *</Label>
            <Input id="w-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="w-email">{t('Email')}</Label>
            <Input id="w-email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="w-discord">{t('Discord user id (for Login with Discord)')}</Label>
            <Input id="w-discord" value={discordId} onChange={(e) => setDiscordId(e.target.value)} placeholder={t('optional')} />
          </div>
          <div className="space-y-1.5">
            <Label>{t('Role')}</Label>
            <Select
              items={roleItems}
              value={role}
              onValueChange={(v) => setRole((v ?? 'worker') as 'admin' | 'manager' | 'worker')}
            >
              <SelectTrigger aria-label={t('Role')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="worker">{t('Worker')}</SelectItem>
                <SelectItem value="manager">{t('Manager')}</SelectItem>
                <SelectItem value="admin">{t('Admin')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button onClick={submit} disabled={pending}>
            {pending ? t('Adding…') : t('Add worker')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function WorkerRowActions({
  id,
  active,
  role,
  isLocalAdmin,
  hasCode = true,
}: {
  id: string
  active: boolean
  role: string
  isLocalAdmin: boolean
  hasCode?: boolean
}) {
  const router = useRouter()
  const t = useT()
  const roleItems = ROLE_ITEMS.map((r) => ({ value: r.value, label: t(r.label) }))
  const [pending, startTransition] = useTransition()
  const [code, setCode] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'rotate' | 'disable' | null>(null)

  function toggleActive() {
    startTransition(async () => {
      try {
        await setWorkerActive(id, !active)
        toast.success(active ? t('Worker disabled') : t('Worker enabled'))
        router.refresh()
      } catch (e) {
        toast.error(actionErrorMessage(e, active ? t('Could not disable the worker') : t('Could not enable the worker')))
      }
    })
  }
  function changeRole(next: string | null) {
    if (!next || next === role) return
    startTransition(async () => {
      try {
        await setWorkerRole(id, next as 'admin' | 'manager' | 'worker')
        router.refresh()
      } catch (e) {
        toast.error(actionErrorMessage(e, t('Could not change the role')))
      }
    })
  }
  function rotate() {
    startTransition(async () => {
      try {
        setCode(await generateWorkerCode(id))
        router.refresh()
      } catch (e) {
        toast.error(actionErrorMessage(e, t('Could not make a new login code')))
      }
    })
  }

  if (isLocalAdmin) {
    return <span className="text-xs text-muted-foreground">{t('System admin')}</span>
  }

  return (
    <div className="flex items-center justify-end gap-2">
      <Select items={roleItems} value={role} onValueChange={changeRole} disabled={pending}>
        <SelectTrigger aria-label={t('Role')} className="h-8 w-[104px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {roleItems.map((r) => (
            <SelectItem key={r.value} value={r.value}>
              {r.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        size="sm"
        variant="outline"
        onClick={() => (hasCode ? setConfirm('rotate') : rotate())}
        disabled={pending}
      >
        {hasCode ? t('New login code') : t('Login code')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => (active ? setConfirm('disable') : toggleActive())}
        disabled={pending}
      >
        {active ? t('Disable') : t('Enable')}
      </Button>

      <ConfirmDialog
        open={confirm != null}
        onOpenChange={(o) => !o && setConfirm(null)}
        description={
          confirm === 'disable'
            ? t('Are you sure? Their current login stops working until you enable them again.')
            : t('Are you sure? Their current login stops working.')
        }
        confirmLabel={confirm === 'disable' ? t('Disable worker') : t('Make a new code')}
        destructive
        pending={pending}
        onConfirm={() => (confirm === 'disable' ? toggleActive() : rotate())}
      />

      <Dialog open={code != null} onOpenChange={(o) => !o && setCode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Login code')}</DialogTitle>
            <DialogDescription>
              {t(
                'Give this to the worker. They sign in with it at the login screen. It is shown only once and cannot be looked up later. If it gets lost, make a new one.'
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border bg-muted px-4 py-3 text-center font-mono text-xl tracking-[0.25em]">
            {code}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
