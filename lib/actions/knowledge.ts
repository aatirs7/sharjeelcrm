'use server'

import { revalidatePath } from 'next/cache'
import { eq, sql } from 'drizzle-orm'
import { db } from '../db'
import { kbArticles, kbArticleVersions } from '../db/schema'
import { hasCapability, requireCapability } from '../auth'
import { logAudit } from '../audit'
import { getT } from '../i18n/server'
import { KB_AUDIENCES, KB_STATUSES, type KbAudience, type KbStatus } from '../ops/knowledge'

type Result = { ok: true; message?: string; id?: string } | { ok: false; error: string }

export interface ArticleInput {
  id?: string
  category: string
  title: string
  body: string
  audience: KbAudience
  status: KbStatus
}

// Passwords, codes and long digit runs never belong in an article the AI reads.
const SENSITIVE = /(password|passcode|pwd)\s*[:=]\s*\S+|\b\d{6}\b(?!\s*(followers|views|k\b))|\b\d{12,}\b/i

/**
 * Anyone on staff can write and edit drafts. Approving, archiving, or editing an
 * approved article needs the Settings permission (the owner, by default), and
 * an edit by anyone else sends an approved article back to draft.
 * Every save keeps the previous text in kb_article_versions.
 */
export async function saveArticle(input: ArticleInput): Promise<Result> {
  const t = await getT()
  let rep
  try {
    rep = await requireCapability('deals')
  } catch {
    return { ok: false, error: t('Not allowed.') }
  }
  const canApprove = await hasCapability('settings')
  const title = input.title.trim().slice(0, 200)
  const body = input.body.trim().slice(0, 20_000)
  const category = (input.category.trim() || 'general').toLowerCase().slice(0, 60)
  const audience: KbAudience = KB_AUDIENCES.includes(input.audience) ? input.audience : 'customer'
  let status: KbStatus = KB_STATUSES.includes(input.status) ? input.status : 'draft'
  if (!title || !body) return { ok: false, error: t('Add a title and the answer.') }
  if (SENSITIVE.test(body)) return { ok: false, error: t('This looks like it contains a password or code. Remove it before saving.') }
  if (status !== 'draft' && !canApprove) status = 'draft'
  const who = rep.displayName ?? rep.id

  if (!input.id) {
    const [row] = await db
      .insert(kbArticles)
      .values({ category, title, body, audience, status, owner: who, updatedBy: who })
      .returning({ id: kbArticles.id })
    await logAudit({ action: 'kb.create', entity: 'kb_article', entityRef: title, summary: `Added knowledge article "${title}" (${status})` })
    revalidatePath('/knowledge')
    return { ok: true, id: row.id, message: status === 'approved' ? t('Saved and approved.') : t('Saved as a draft.') }
  }

  const cur = await db.query.kbArticles.findFirst({ where: eq(kbArticles.id, input.id) })
  if (!cur) return { ok: false, error: t('Article not found.') }
  if (cur.status !== 'draft' && !canApprove && input.status !== 'draft') status = 'draft'
  await db.insert(kbArticleVersions).values({
    articleId: cur.id,
    version: cur.version,
    category: cur.category,
    title: cur.title,
    body: cur.body,
    audience: cur.audience,
    status: cur.status,
    editedBy: cur.updatedBy,
  })
  await db
    .update(kbArticles)
    .set({ category, title, body, audience, status, updatedBy: who, version: sql`${kbArticles.version} + 1` })
    .where(eq(kbArticles.id, cur.id))
  await logAudit({ action: 'kb.update', entity: 'kb_article', entityRef: title, summary: `Edited knowledge article "${title}" (${status})` })
  revalidatePath('/knowledge')
  return { ok: true, id: cur.id, message: t('Saved.') }
}

export async function setArticleStatus(id: string, status: KbStatus): Promise<Result> {
  const t = await getT()
  let rep
  try {
    rep = await requireCapability('settings')
  } catch {
    return { ok: false, error: t('Only the owner can approve or archive articles.') }
  }
  if (!KB_STATUSES.includes(status)) return { ok: false, error: t('Unknown status.') }
  const cur = await db.query.kbArticles.findFirst({ where: eq(kbArticles.id, id) })
  if (!cur) return { ok: false, error: t('Article not found.') }
  if (cur.status === status) return { ok: true }
  await db.insert(kbArticleVersions).values({
    articleId: cur.id,
    version: cur.version,
    category: cur.category,
    title: cur.title,
    body: cur.body,
    audience: cur.audience,
    status: cur.status,
    editedBy: cur.updatedBy,
  })
  await db
    .update(kbArticles)
    .set({ status, updatedBy: rep.displayName ?? rep.id, version: sql`${kbArticles.version} + 1` })
    .where(eq(kbArticles.id, id))
  await logAudit({ action: `kb.${status}`, entity: 'kb_article', entityRef: cur.title, summary: `Knowledge article "${cur.title}" set to ${status}` })
  revalidatePath('/knowledge')
  return { ok: true, message: t('Saved.') }
}
