'use server'

import { revalidatePath } from 'next/cache'
import { eq, inArray } from 'drizzle-orm'
import { db } from '../db'
import {
  coaches,
  partnerContent,
  partnerFiles,
  partnerNotes,
  partnerProfiles,
  partnerResources,
  partnerRewards,
  partnerTasks,
  type ContentRequirement,
  type PartnerSocials,
} from '../db/schema'
import { getCurrentCoachId, getCurrentRep, getSession, hasCapability, requireCapability } from '../auth'
import { logAudit } from '../audit'
import { getT } from '../i18n/server'
import { normaliseContentUrl, partnerRows, PLATFORMS } from '../partners/core'
import { REWARD_STATUS } from '../partners/labels'
import { draftPartnerMessage, MESSAGE_KINDS, type MessageKind } from '../partners/ai'
import { opsAiAvailable } from '../ops/assistant-access'
import { AGREEMENT_FILE_MAX, AGREEMENT_FILE_TYPES, agreementDocument, recordAgreementVersion } from '../partners/agreement'

/**
 * Partner Hub actions. Staff actions check the 'partners' capability here
 * (the page guard doesn't protect server actions). Partner actions take the
 * partner's id from their own session, never from the request, so one
 * partner can never touch another's data.
 */
export type Result = { ok: true; message?: string; id?: string } | { ok: false; error: string }

async function staff(): Promise<{ name: string } | null> {
  try {
    await requireCapability('partners')
  } catch {
    return null
  }
  const [rep, s] = await Promise.all([getCurrentRep(), getSession()])
  const name = s?.role === 'owner' && (!rep || rep.id === 'local_admin') ? 'Owner' : rep?.displayName || rep?.id || 'Staff'
  return { name }
}

const done = (id?: string) => {
  revalidatePath('/partners')
  if (id) revalidatePath(`/partners/${id}`)
  revalidatePath('/coach')
}

const clip = (v: unknown, n = 300) => (typeof v === 'string' ? v.trim().slice(0, n) || null : null)
const dateOrNull = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
const safeUrl = (v: unknown) => {
  const s = clip(v, 500)
  if (!s) return undefined
  try {
    const u = new URL(s.startsWith('http') ? s : `https://${s}`)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : undefined
  } catch {
    return undefined
  }
}

async function ensureProfile(coachId: string) {
  await db.insert(partnerProfiles).values({ coachId }).onConflictDoNothing()
}

async function note(coachId: string, kind: string, body: string, author: string) {
  await db.insert(partnerNotes).values({ coachId, kind, body: body.slice(0, 4000), author })
}

// ---------------------------------------------------------------- profile

const HUB_STATUSES = ['new', 'onboarding', 'active', 'needs_attention', 'inactive', 'contract_expired']
const TIERS = ['affiliate', 'creator', 'premium', 'strategic']
const CATEGORIES = ['coach', 'creator', 'affiliate', 'community', 'agency', 'other']
const LINK_STATUSES = ['verified', 'not_found', 'needs_review', 'not_required']

export interface ProfileInput {
  fullName?: string
  email?: string
  country?: string
  businessName?: string
  category?: string
  hubStatus?: string
  partnerTier?: string
  managerRepId?: string | null
  socials?: PartnerSocials
  linkInBioStatus?: string
  linkInBioSource?: string
  linkInBioCheckedNow?: boolean // "I checked it today"
  requirements?: ContentRequirement[]
  rewardEligible?: boolean
  rewardTerms?: string
  partnershipStart?: string
  contractStart?: string
  contractEnd?: string
  nextReview?: string
  nextFollowUp?: string
  specialTerms?: string
  agreementText?: string
  scheduleA?: string
  amendmentNote?: string // why the agreement changed, kept with the version
  commissionDollars?: string // per-sale commission, blank = default $100
}

export async function savePartnerProfile(coachId: string, input: ProfileInput): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  const coach = await db.query.coaches.findFirst({ where: eq(coaches.id, coachId) })
  if (!coach) return { ok: false, error: t('Partner not found.') }
  // Check the commission first so a bad amount never half-saves the profile.
  // Changing it needs payouts access: it decides what the shop pays out.
  const dollars = (input.commissionDollars ?? '').trim()
  const cents = dollars === '' ? null : Math.round(Number(dollars) * 100)
  if (cents !== null && (!Number.isFinite(cents) || cents < 0 || cents > 100_000)) return { ok: false, error: t('Commission must be between $0 and $1,000.') }
  const commissionChanged = cents !== (coach.commissionCents ?? null)
  if (commissionChanged && !(await hasCapability('payouts'))) return { ok: false, error: t('Only someone with payouts access can change the commission.') }
  await ensureProfile(coachId)
  const before = await db.query.partnerProfiles.findFirst({ where: eq(partnerProfiles.coachId, coachId) })

  const socials: PartnerSocials = {}
  for (const [k, v] of Object.entries(input.socials ?? {})) {
    const u = safeUrl(v)
    if (u) socials[k as keyof PartnerSocials] = u
  }
  const reqs = (input.requirements ?? [])
    .filter((r) => (PLATFORMS as readonly string[]).includes(r.platform) && Number(r.count) > 0)
    .map((r) => ({ platform: r.platform, count: Math.min(Math.round(Number(r.count)), 100) }))
  const values = {
    fullName: clip(input.fullName, 120),
    email: clip(input.email, 200),
    country: clip(input.country, 80),
    businessName: clip(input.businessName, 160),
    category: input.category && CATEGORIES.includes(input.category) ? input.category : null,
    hubStatus: input.hubStatus && HUB_STATUSES.includes(input.hubStatus) ? input.hubStatus : before?.hubStatus ?? 'active',
    partnerTier: input.partnerTier && TIERS.includes(input.partnerTier) ? input.partnerTier : before?.partnerTier ?? 'affiliate',
    managerRepId: input.managerRepId || null,
    socials,
    linkInBioStatus: input.linkInBioStatus && LINK_STATUSES.includes(input.linkInBioStatus) ? input.linkInBioStatus : before?.linkInBioStatus ?? 'not_required',
    // Any save that sets a link-in-bio status counts as a fresh check.
    // Only a real check moves the date: the status changed, or someone ticked "checked today".
    linkInBioCheckedAt:
      input.linkInBioStatus && LINK_STATUSES.includes(input.linkInBioStatus) && input.linkInBioStatus !== 'not_required' &&
      (input.linkInBioCheckedNow || input.linkInBioStatus !== before?.linkInBioStatus)
        ? new Date()
        : before?.linkInBioCheckedAt ?? null,
    linkInBioSource: clip(input.linkInBioSource, 300),
    requirements: reqs,
    rewardEligible: !!input.rewardEligible,
    rewardTerms: clip(input.rewardTerms, 1000),
    partnershipStart: dateOrNull(input.partnershipStart),
    contractStart: dateOrNull(input.contractStart),
    contractEnd: dateOrNull(input.contractEnd),
    nextReview: dateOrNull(input.nextReview),
    nextFollowUp: dateOrNull(input.nextFollowUp),
    specialTerms: clip(input.specialTerms, 2000),
    agreementText: clip(input.agreementText, 20000),
    scheduleA: clip(input.scheduleA, 10000),
  }
  await db.update(partnerProfiles).set(values).where(eq(partnerProfiles.coachId, coachId))

  // Commission per sale lives on the coach row (it drives real commissions).
  if (commissionChanged) {
    await db.update(coaches).set({ commissionCents: cents }).where(eq(coaches.id, coachId))
    await note(coachId, 'contract', `Commission per sale changed from ${coach.commissionCents == null ? '$100 (default)' : `$${(coach.commissionCents / 100).toFixed(2)}`} to ${cents == null ? '$100 (default)' : `$${(cents / 100).toFixed(2)}`}. Applies to new sales.`, who.name)
    await logAudit({ action: 'partner.commission', entity: 'coach', entityRef: coach.promoCode ?? coach.name, summary: `Commission per sale set to ${cents == null ? 'default' : `$${(cents / 100).toFixed(2)}`}` })
  }
  const version = await recordAgreementVersion(coachId, who.name, clip(input.amendmentNote, 500))
  if (version) {
    const why = clip(input.amendmentNote, 500)
    await note(coachId, 'contract', `Agreement saved as version ${version}${why ? `: ${why}` : '.'}`, who.name)
  }
  await logAudit({ action: 'partner.profile', entity: 'coach', entityRef: coach.promoCode ?? coach.name, summary: `Updated partner profile for ${coach.name}` })
  done(coachId)
  return { ok: true, message: t('Saved.') }
}

/** Pause, reactivate or end a partnership. This is what stops logins and new commissions. */
export async function setPartnerAccess(coachId: string, access: 'active' | 'paused' | 'banned'): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  // Same rule as the Coaches page: this decides who earns commission, so owner and admins only.
  if (!(await hasCapability('coaches'))) return { ok: false, error: t('Only the owner or an admin can pause or end a partnership.') }
  if (!['active', 'paused', 'banned'].includes(access)) return { ok: false, error: t('Unknown status.') }
  const coach = await db.query.coaches.findFirst({ where: eq(coaches.id, coachId) })
  if (!coach) return { ok: false, error: t('Partner not found.') }
  await db.update(coaches).set({ status: access }).where(eq(coaches.id, coachId))
  const label = access === 'active' ? 'reactivated' : access === 'paused' ? 'paused' : 'ended (terminated)'
  await note(coachId, 'contract', `Partnership ${label}.`, who.name)
  await logAudit({ action: 'partner.access', entity: 'coach', entityRef: coach.promoCode ?? coach.name, summary: `Partnership ${label}` })
  done(coachId)
  return { ok: true, message: t('Updated.') }
}

// ---------------------------------------------------------------- content

async function addContent(coachId: string, input: { url: string; platform?: string; publishedOn?: string; description?: string; campaign?: string; notes?: string }, by: 'partner' | 'staff', author: string): Promise<Result> {
  const t = await getT()
  const n = normaliseContentUrl(input.url ?? '')
  if (!n.ok) return { ok: false, error: t(n.error) }
  const platform = input.platform && (PLATFORMS as readonly string[]).includes(input.platform) ? input.platform : n.platform
  const [row] = await db
    .insert(partnerContent)
    .values({
      coachId,
      platform,
      url: n.url,
      urlKey: n.key,
      publishedOn: dateOrNull(input.publishedOn),
      description: clip(input.description, 1000),
      campaign: clip(input.campaign, 120),
      notes: clip(input.notes, 1000),
      submittedBy: by,
      status: by === 'staff' ? 'approved' : 'submitted',
      reviewedBy: by === 'staff' ? author : null,
      reviewedAt: by === 'staff' ? new Date() : null,
    })
    .onConflictDoNothing()
    .returning({ id: partnerContent.id })
  if (!row) {
    // The same link was sent back for correction: let it go back for review
    // instead of being refused as a duplicate.
    const existing = await db.query.partnerContent.findFirst({ where: eq(partnerContent.urlKey, n.key) })
    if (existing && existing.coachId === coachId && existing.status === 'needs_correction') {
      await db
        .update(partnerContent)
        .set({
          url: n.url,
          status: by === 'staff' ? 'approved' : 'submitted',
          publishedOn: dateOrNull(input.publishedOn) ?? existing.publishedOn,
          ...(input.campaign !== undefined ? { campaign: clip(input.campaign, 120) } : {}),
          reviewedBy: by === 'staff' ? author : null,
          reviewedAt: by === 'staff' ? new Date() : null,
        })
        .where(eq(partnerContent.id, existing.id))
      done(coachId)
      return { ok: true, message: t('Sent back for review.'), id: existing.id }
    }
    return { ok: false, error: t('This video has already been submitted.') }
  }
  done(coachId)
  return { ok: true, message: by === 'staff' ? t('Added and approved.') : t('Submitted. The team will review it.'), id: row.id }
}

/** A partner submits one of their own videos. */
export async function submitMyContent(input: { url: string; platform?: string; publishedOn?: string; description?: string; campaign?: string; notes?: string }): Promise<Result> {
  const t = await getT()
  const coachId = await getCurrentCoachId()
  if (!coachId) return { ok: false, error: t('Please sign in again.') }
  await ensureProfile(coachId)
  return addContent(coachId, input, 'partner', 'partner')
}

/** Staff log a video for a partner (counts as approved). */
export async function addPartnerContent(coachId: string, input: { url: string; platform?: string; publishedOn?: string; description?: string; campaign?: string }): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  await ensureProfile(coachId)
  return addContent(coachId, input, 'staff', who.name)
}

export async function reviewContent(ids: string[], decision: 'approved' | 'rejected' | 'needs_correction', feedback?: string): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  if (!ids.length || ids.length > 200) return { ok: false, error: t('Nothing selected.') }
  if (!['approved', 'rejected', 'needs_correction'].includes(decision)) return { ok: false, error: t('Unknown decision.') }
  const rows = await db
    .update(partnerContent)
    .set({ status: decision, feedback: clip(feedback, 1000), reviewedBy: who.name, reviewedAt: new Date() })
    .where(inArray(partnerContent.id, ids))
    .returning({ coachId: partnerContent.coachId })
  for (const c of new Set(rows.map((r) => r.coachId))) revalidatePath(`/partners/${c}`)
  done()
  return { ok: true, message: t('{n} updated.', { n: rows.length }) }
}

// ---------------------------------------------------------------- rewards

/** Which reward status can follow which. Nothing moves backwards once issued. */
const REWARD_NEXT: Record<string, string[]> = {
  none: ['recommended', 'approved', 'rejected'],
  eligible: ['recommended', 'approved', 'rejected'],
  recommended: ['approved', 'rejected'],
  approved: ['issued', 'rejected'],
  rejected: ['recommended', 'approved'],
  issued: ['redeemed'],
  redeemed: [],
  expired: [],
}

/**
 * Recommend, approve, reject, or move a monthly reward along. One reward per
 * partner per month. Managers can recommend; approving, issuing and rejecting
 * need payouts access (the owner or an admin). Approval is only possible once
 * the partner really met that month's target.
 */
export async function setReward(coachId: string, month: string, status: 'recommended' | 'approved' | 'rejected' | 'issued' | 'redeemed', details?: { package?: string; costDollars?: string; notes?: string }): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false, error: t('Unknown month.') }
  if (!['recommended', 'approved', 'rejected', 'issued', 'redeemed'].includes(status)) return { ok: false, error: t('Unknown status.') }
  if (status !== 'recommended' && !(await hasCapability('payouts'))) return { ok: false, error: t('A manager can recommend a reward. The owner or an admin approves it.') }
  const current = await db.query.partnerRewards.findFirst({ where: (r, { and }) => and(eq(r.coachId, coachId), eq(r.month, month)) })
  if (!(REWARD_NEXT[current?.status ?? 'none'] ?? []).includes(status)) return { ok: false, error: t('This reward is already {status}.', { status: t(REWARD_STATUS[current?.status ?? ''] ?? current?.status ?? '').toLowerCase() }) }
  if (status === 'approved' || status === 'recommended') {
    const row = (await partnerRows(month)).find((r) => r.id === coachId)
    if (!row) return { ok: false, error: t('Partner not found.') }
    if (!row.rewardEligible) return { ok: false, error: t('This partner is not set up for monthly rewards.') }
    if (!row.requirement || row.contentThisMonth < row.requirement) return { ok: false, error: t('Target not reached yet') }
  }
  const cost = details?.costDollars?.trim() ? Math.round(Number(details.costDollars) * 100) : null
  const now = new Date()
  const set = {
    status,
    ...(details?.package !== undefined ? { package: clip(details.package, 200) } : {}),
    ...(cost !== null && Number.isFinite(cost) ? { costCents: cost } : {}),
    ...(details?.notes !== undefined ? { notes: clip(details.notes, 1000) } : {}),
    ...(status === 'approved' ? { approvedBy: who.name, approvedAt: now } : {}),
    ...(status === 'issued' ? { issuedAt: now } : {}),
  }
  await db
    .insert(partnerRewards)
    .values({ coachId, month, ...set })
    .onConflictDoUpdate({ target: [partnerRewards.coachId, partnerRewards.month], set })
  await note(coachId, 'content', `Monthly reward for ${month}: ${status}${details?.package ? ` (${details.package})` : ''}.`, who.name)
  done(coachId)
  return { ok: true, message: t('Reward updated.') }
}

// ---------------------------------------------------------------- notes, tasks

export async function addPartnerNote(coachId: string, kind: string, body: string, nextFollowUp?: string): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  const text = body.trim()
  if (!text) return { ok: false, error: t('Write something first.') }
  const k = ['note', 'call', 'message', 'payment', 'content', 'contract'].includes(kind) ? kind : 'note'
  await ensureProfile(coachId)
  await note(coachId, k, text, who.name)
  await db
    .update(partnerProfiles)
    .set({ ...(k === 'call' || k === 'message' ? { lastContactAt: new Date() } : {}), ...(dateOrNull(nextFollowUp) ? { nextFollowUp: dateOrNull(nextFollowUp) } : {}) })
    .where(eq(partnerProfiles.coachId, coachId))
  done(coachId)
  return { ok: true, message: t('Saved.') }
}

export async function savePartnerTask(input: { id?: string; coachId?: string | null; title: string; description?: string; assigneeRepId?: string | null; priority?: string; dueOn?: string; status?: string }): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  const title = input.title?.trim().slice(0, 200)
  if (!title) return { ok: false, error: t('Give the task a title.') }
  const status = ['todo', 'in_progress', 'waiting', 'done'].includes(input.status ?? '') ? input.status! : 'todo'
  const values = {
    coachId: input.coachId || null,
    title,
    description: clip(input.description, 2000),
    assigneeRepId: input.assigneeRepId || null,
    priority: ['low', 'normal', 'high'].includes(input.priority ?? '') ? input.priority! : 'normal',
    dueOn: dateOrNull(input.dueOn),
    status,
    completedAt: status === 'done' ? new Date() : null,
  }
  if (input.id) await db.update(partnerTasks).set(values).where(eq(partnerTasks.id, input.id))
  else await db.insert(partnerTasks).values({ ...values, createdBy: who.name })
  done(input.coachId ?? undefined)
  return { ok: true, message: t('Saved.') }
}

export async function setPartnerTaskStatus(id: string, status: 'todo' | 'in_progress' | 'waiting' | 'done'): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  if (!['todo', 'in_progress', 'waiting', 'done'].includes(status)) return { ok: false, error: t('Unknown status.') }
  const [row] = await db
    .update(partnerTasks)
    .set({ status, completedAt: status === 'done' ? new Date() : null })
    .where(eq(partnerTasks.id, id))
    .returning({ coachId: partnerTasks.coachId })
  done(row?.coachId ?? undefined)
  return { ok: true }
}

// ---------------------------------------------------------------- resources

export async function saveResource(input: { id?: string; title: string; kind?: string; body?: string; url?: string; visible?: boolean; sortOrder?: number }): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  const title = input.title?.trim().slice(0, 200)
  if (!title) return { ok: false, error: t('Give it a title.') }
  const values = {
    title,
    kind: ['script', 'hook', 'idea', 'banner', 'testimonial', 'guideline', 'faq', 'other'].includes(input.kind ?? '') ? input.kind! : 'other',
    body: clip(input.body, 10000),
    url: input.url?.trim() ? safeUrl(input.url) ?? null : null,
    visible: input.visible ?? true,
    sortOrder: Number.isFinite(input.sortOrder) ? Number(input.sortOrder) : 0,
  }
  if (input.url?.trim() && !values.url) return { ok: false, error: t('That link is not valid.') }
  if (input.id) await db.update(partnerResources).set(values).where(eq(partnerResources.id, input.id))
  else await db.insert(partnerResources).values(values)
  done()
  return { ok: true, message: t('Saved.') }
}

export async function deleteResource(id: string): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  await db.delete(partnerResources).where(eq(partnerResources.id, id))
  done()
  return { ok: true, message: t('Removed.') }
}

// ---------------------------------------------------------------- partner self-service

/** A partner updates their own social links. */
export async function updateMyLinks(socials: PartnerSocials): Promise<Result> {
  const t = await getT()
  const coachId = await getCurrentCoachId()
  if (!coachId) return { ok: false, error: t('Please sign in again.') }
  await ensureProfile(coachId)
  const clean: PartnerSocials = {}
  for (const [k, v] of Object.entries(socials ?? {})) {
    if (!['tiktok', 'instagram', 'youtube', 'x', 'facebook', 'discord', 'skool', 'website', 'linktree'].includes(k)) continue
    const u = safeUrl(v)
    if (u) clean[k as keyof PartnerSocials] = u
  }
  await db.update(partnerProfiles).set({ socials: clean }).where(eq(partnerProfiles.coachId, coachId))
  await note(coachId, 'note', 'Partner updated their social links.', 'partner')
  done(coachId)
  return { ok: true, message: t('Saved.') }
}

/** A partner accepts their agreement: the exact text and the time are kept. */
export async function acceptMyAgreement(): Promise<Result> {
  const t = await getT()
  const coachId = await getCurrentCoachId()
  if (!coachId) return { ok: false, error: t('Please sign in again.') }
  const p = await db.query.partnerProfiles.findFirst({ where: eq(partnerProfiles.coachId, coachId) })
  const doc = agreementDocument(p)
  if (!doc) return { ok: false, error: t('There is no agreement to accept yet.') }
  await db
    .update(partnerProfiles)
    .set({ agreementAcceptedAt: new Date(), agreementAcceptedText: doc })
    .where(eq(partnerProfiles.coachId, coachId))
  await note(coachId, 'contract', `Partner accepted the agreement${p?.agreementVersion ? ` (version ${p.agreementVersion})` : ''}.`, 'partner')
  done(coachId)
  return { ok: true, message: t('Thanks, your acceptance is recorded.') }
}


/** Real file signatures, so a renamed file can't pass as a PDF. */
function sniff(b: Buffer): string | null {
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf'
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  return null
}

/** Attach the signed agreement (PDF, Word, PNG or JPG, up to 3 MB). Each upload becomes a new version. */
export async function uploadAgreementFile(coachId: string, formData: FormData): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  const coach = await db.query.coaches.findFirst({ where: eq(coaches.id, coachId) })
  if (!coach) return { ok: false, error: t('Partner not found.') }
  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: t('Choose a file first.') }
  if (file.size > AGREEMENT_FILE_MAX) return { ok: false, error: t('Files can be up to 3 MB.') }
  const bytes = Buffer.from(await file.arrayBuffer())
  const mime = sniff(bytes)
  if (!mime || !AGREEMENT_FILE_TYPES[mime]) return { ok: false, error: t('Upload a PDF, Word, PNG or JPG file.') }
  const ext = AGREEMENT_FILE_TYPES[mime]
  const base = (file.name || 'agreement').replace(/\.[^.]*$/, '').replace(/[^\w .()-]+/g, '').trim().slice(0, 80) || 'agreement'
  const note2 = clip(formData.get('note'), 500)
  await ensureProfile(coachId)
  const [row] = await db
    .insert(partnerFiles)
    .values({ coachId, fileName: `${base}.${ext}`, mimeType: mime, sizeBytes: bytes.length, dataB64: bytes.toString('base64'), uploadedBy: who.name })
    .returning({ id: partnerFiles.id, fileName: partnerFiles.fileName })
  await db.update(partnerProfiles).set({ agreementFileId: row.id }).where(eq(partnerProfiles.coachId, coachId))
  const version = await recordAgreementVersion(coachId, who.name, note2 ?? `File uploaded: ${row.fileName}`)
  await note(coachId, 'contract', `Agreement file uploaded: ${row.fileName}${version ? ` (version ${version})` : ''}.`, who.name)
  await logAudit({ action: 'partner.agreement_file', entity: 'coach', entityRef: coach.promoCode ?? coach.name, summary: `Uploaded agreement file ${row.fileName}` })
  done(coachId)
  return { ok: true, message: t('Uploaded.') }
}

/** Detach the agreement file. The file itself stays, linked from the version history. */
export async function removeAgreementFile(coachId: string): Promise<Result> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  const coach = await db.query.coaches.findFirst({ where: eq(coaches.id, coachId) })
  if (!coach) return { ok: false, error: t('Partner not found.') }
  await db.update(partnerProfiles).set({ agreementFileId: null }).where(eq(partnerProfiles.coachId, coachId))
  const version = await recordAgreementVersion(coachId, who.name, 'File removed')
  if (version) await note(coachId, 'contract', `Agreement file removed (version ${version}).`, who.name)
  done(coachId)
  return { ok: true, message: t('Removed.') }
}

// ---------------------------------------------------------------- AI message drafts

export async function draftMessageForPartner(coachId: string, kind: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const t = await getT()
  const who = await staff()
  if (!who) return { ok: false, error: t('You need Partner Hub access for that.') }
  if (!(await opsAiAvailable())) return { ok: false, error: t('AI drafts are not switched on yet.') }
  if (!(kind in MESSAGE_KINDS)) return { ok: false, error: t('Unknown message type.') }
  const rows = await partnerRows()
  const r = rows.find((x) => x.id === coachId)
  if (!r) return { ok: false, error: t('Partner not found.') }
  const canSeeMoney = await hasCapability('payouts')
  const facts = [
    `Name: ${r.name}`,
    `Promo code: ${r.promoCode ?? 'none'}`,
    canSeeMoney ? `Commission per sale: $${(r.commissionPerSaleCents / 100).toFixed(0)}` : '',
    `Sales this month: ${r.salesThisMonth}; all time: ${r.salesAllTime}`,
    r.requirement ? `Monthly content target: ${r.requirement}; approved this month: ${r.contentThisMonth}` : 'No monthly content target',
    // Money only for people allowed to see it (the draft is shown to them).
    canSeeMoney ? `Commission ready to pay: $${(r.readyCents / 100).toFixed(2)}; in the 7-day hold: $${(r.holdCents / 100).toFixed(2)}; paid so far: $${(r.paidCents / 100).toFixed(2)}` : 'Commission amounts: not shown to you, do not mention amounts',
    r.lastContentAt ? `Last video submitted: ${r.lastContentAt.toISOString().slice(0, 10)}` : 'No videos submitted yet',
    r.rewardEligible ? 'Gets a free monthly package when the content target is met (after approval)' : '',
  ].filter(Boolean)
  const res = await draftPartnerMessage(kind as MessageKind, facts)
  return res.ok ? res : { ok: false, error: t(res.error) }
}
