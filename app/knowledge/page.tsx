import { desc } from 'drizzle-orm'
import { db } from '@/lib/db'
import { kbArticles, kbArticleVersions } from '@/lib/db/schema'
import { hasCapability } from '@/lib/auth'
import { PageHeader, SectionLabel } from '@/components/page-header'
import { getT } from '@/lib/i18n/server'
import { KnowledgeBoard } from '@/components/knowledge/knowledge-board'

export const dynamic = 'force-dynamic'

export default async function KnowledgePage() {
  const [t, articles, versions, canApprove] = await Promise.all([
    getT(),
    db.select().from(kbArticles).orderBy(desc(kbArticles.updatedAt)),
    db
      .select({ articleId: kbArticleVersions.articleId, version: kbArticleVersions.version, title: kbArticleVersions.title, body: kbArticleVersions.body, status: kbArticleVersions.status, editedBy: kbArticleVersions.editedBy, at: kbArticleVersions.at })
      .from(kbArticleVersions)
      .orderBy(desc(kbArticleVersions.version)),
    hasCapability('settings'),
  ])
  const history: Record<string, { version: number; title: string; body: string; status: string; editedBy: string | null; at: string }[]> = {}
  for (const v of versions) (history[v.articleId] ??= []).push({ ...v, at: v.at.toISOString() })
  const approved = articles.filter((a) => a.status === 'approved').length

  return (
    <div className="space-y-8">
      <PageHeader marker={t('knowledge')} title={t('Knowledge base')} meta={t('{n} approved', { n: approved })} />
      <p className="mx-auto max-w-2xl text-center text-sm text-muted-foreground">
        {t('The answers the AI support is allowed to use. Only approved articles reach the AI, and every draft reply shows which articles it used. Internal articles guide staff replies but are never quoted to customers.')}
      </p>
      <SectionLabel>{t('articles')}</SectionLabel>
      <KnowledgeBoard
        canApprove={canApprove}
        articles={articles.map((a) => ({
          id: a.id,
          category: a.category,
          title: a.title,
          body: a.body,
          audience: a.audience,
          status: a.status,
          owner: a.owner,
          version: a.version,
          updatedBy: a.updatedBy,
          updatedAt: a.updatedAt.toISOString(),
        }))}
        history={history}
      />
    </div>
  )
}
