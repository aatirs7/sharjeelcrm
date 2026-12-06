import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { partnerFiles } from '@/lib/db/schema'
import { getCurrentCoachId, hasCapability } from '@/lib/auth'

export const dynamic = 'force-dynamic'

/**
 * Download an agreement file. Staff with Partner Hub access can open any;
 * a partner can open only files on their own record.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ fileId: string }> }): Promise<Response> {
  const { fileId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) return new Response('Not found', { status: 404 })
  const [file] = await db.select().from(partnerFiles).where(eq(partnerFiles.id, fileId)).limit(1)
  if (!file) return new Response('Not found', { status: 404 })
  const allowed = (await hasCapability('partners')) || (await getCurrentCoachId()) === file.coachId
  if (!allowed) return new Response('Not found', { status: 404 })
  const bytes = Buffer.from(file.dataB64, 'base64')
  const name = file.fileName.replace(/[^\w .()-]+/g, '') || 'agreement'
  return new Response(bytes, {
    headers: {
      'Content-Type': file.mimeType,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `attachment; filename="${name}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  })
}
