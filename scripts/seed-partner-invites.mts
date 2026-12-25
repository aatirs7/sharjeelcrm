/**
 * Once: tie the Discord invites Shahmir already made for partners to those
 * partners, so people who join through them count too. An invite is a
 * partner's when it gives that partner's own role. Only never-expiring ones.
 * Shows what it would do; --write saves it.
 */
import { db } from '@/lib/db'
import { coaches, partnerInvites } from '@/lib/db/schema'
import { dget } from '@/lib/discord'

const guild = process.env.GUILD_ID!
const all = await db.select({ id: coaches.id, name: coaches.name, code: coaches.promoCode, lead: coaches.leadRole, partner: coaches.partnerRole }).from(coaches)
const invites = await dget<{ code: string; uses: number; max_age: number; created_at: string; roles?: { id: string; name: string }[] }[]>(`/guilds/${guild}/invites`)
const rows: { code: string; coachId: string; createdAt: Date; forLink: boolean }[] = []
for (const i of invites) {
  if (!i.roles?.length || i.max_age !== 0) continue
  const owners = [...new Set(i.roles.flatMap((r) => all.filter((c) => c.lead === r.id || c.partner === r.id)).map((c) => c.id))]
  const names = i.roles.map((r) => r.name).join(', ')
  if (owners.length !== 1) {
    console.log('skipped', names, `${i.uses} uses`, owners.length ? 'more than one partner' : 'no partner has this role')
    continue
  }
  const c = all.find((x) => x.id === owners[0])!
  console.log('match  ', names, '->', c.name, c.code, `${i.uses} uses`)
  rows.push({ code: i.code, coachId: c.id, createdAt: new Date(i.created_at), forLink: false })
}
console.log(rows.length, 'invites for', new Set(rows.map((r) => r.coachId)).size, 'partners')
if (process.argv.includes('--write') && rows.length) {
  const done = await db.insert(partnerInvites).values(rows).onConflictDoNothing().returning({ code: partnerInvites.code })
  console.log('saved', done.length)
}
process.exit(0)
