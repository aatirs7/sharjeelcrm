import { asc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { kbArticles } from '@/lib/db/schema'

export const KB_STATUSES = ['draft', 'approved', 'archived'] as const
export const KB_AUDIENCES = ['customer', 'internal'] as const
export type KbStatus = (typeof KB_STATUSES)[number]
export type KbAudience = (typeof KB_AUDIENCES)[number]

export interface KbForAi {
  id: string
  ref: string // short label the AI cites, e.g. K3
  category: string
  title: string
  body: string
  audience: string
}

/**
 * Approved articles only, oldest first so the prompt stays the same between
 * runs (keeps the prompt cache warm). Refs are stable for one prompt.
 */
export async function approvedArticles(): Promise<KbForAi[]> {
  const rows = await db
    .select({ id: kbArticles.id, category: kbArticles.category, title: kbArticles.title, body: kbArticles.body, audience: kbArticles.audience })
    .from(kbArticles)
    .where(eq(kbArticles.status, 'approved'))
    .orderBy(asc(kbArticles.createdAt), asc(kbArticles.id))
  return rows.map((r, i) => ({ ...r, ref: `K${i + 1}` }))
}

/** The knowledge block for the AI. Internal articles are marked so they guide staff, never get quoted. */
export function knowledgeBlock(articles: KbForAi[]): string {
  if (!articles.length) return ''
  return articles
    .map(
      (a) =>
        `<article ref="${a.ref}" category="${escapeAttr(a.category)}" audience="${a.audience}">\n<title>${a.title}</title>\n${a.body.trim()}\n</article>`,
    )
    .join('\n')
}

const escapeAttr = (s: string) => s.replace(/"/g, "'")

/** Turn the refs the AI cited into article ids, dropping anything not in the approved set. */
export function resolveSources(cited: string[], articles: KbForAi[]): string[] {
  const byRef = new Map(articles.map((a) => [a.ref.toUpperCase(), a.id]))
  return [...new Set(cited.map((c) => byRef.get(String(c).trim().toUpperCase())).filter((x): x is string => !!x))]
}
