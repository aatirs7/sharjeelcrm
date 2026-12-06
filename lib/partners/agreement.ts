import { desc, eq } from 'drizzle-orm'
import { db } from '../db'
import { partnerAgreementVersions, partnerProfiles } from '../db/schema'

/** File types staff can attach as the agreement copy. */
export const AGREEMENT_FILE_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
}
export const AGREEMENT_FILE_MAX = 3 * 1024 * 1024

type AgreementParts = { agreementText: string | null; scheduleA: string | null }

/** What the partner actually reads and accepts: the agreement, then Schedule A under it. */
export function agreementDocument(p: AgreementParts | null | undefined): string | null {
  if (!p?.agreementText) return null
  return p.scheduleA ? `${p.agreementText}\n\nSchedule A\n\n${p.scheduleA}` : p.agreementText
}

const FIELDS = ['agreementText', 'scheduleA', 'specialTerms', 'contractStart', 'contractEnd', 'fileId'] as const

/**
 * Snapshot the agreement if anything in it changed since the last version.
 * Versions are append-only, so the history shows exactly what was in force when.
 * Returns the new version number, or null when nothing changed.
 */
export async function recordAgreementVersion(coachId: string, by: string, changeNote?: string | null): Promise<number | null> {
  const p = await db.query.partnerProfiles.findFirst({ where: eq(partnerProfiles.coachId, coachId) })
  if (!p) return null
  const now = {
    agreementText: p.agreementText,
    scheduleA: p.scheduleA,
    specialTerms: p.specialTerms,
    contractStart: p.contractStart,
    contractEnd: p.contractEnd,
    fileId: p.agreementFileId,
  }
  const [last] = await db
    .select()
    .from(partnerAgreementVersions)
    .where(eq(partnerAgreementVersions.coachId, coachId))
    .orderBy(desc(partnerAgreementVersions.version))
    .limit(1)
  const changed = last ? FIELDS.some((k) => (last[k] ?? null) !== (now[k] ?? null)) : FIELDS.some((k) => now[k] != null)
  if (!changed) return null
  const version = (last?.version ?? 0) + 1
  const inserted = await db
    .insert(partnerAgreementVersions)
    .values({ coachId, version, ...now, changeNote: changeNote?.trim().slice(0, 500) || null, createdBy: by })
    .onConflictDoNothing()
    .returning({ version: partnerAgreementVersions.version })
  if (!inserted.length) return null // a save at the same moment already recorded it
  await db.update(partnerProfiles).set({ agreementVersion: version }).where(eq(partnerProfiles.coachId, coachId))
  return version
}
