import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { leads } from '@/lib/db/schema'
import { confirmLavaForLead } from '@/lib/lava-payments'

export const dynamic = 'force-dynamic'

/**
 * Where Lava sends a ticket buyer after checkout, paid or not.
 * Landing here proves nothing, so this only triggers the real check: the
 * stored payment for this lead must be COMPLETED at the exact amount (see
 * lib/lava-payments.ts). Then the buyer goes back to their Discord ticket.
 */
export async function GET(_req: Request, ctx: RouteContext<'/api/lava/return/[leadId]'>): Promise<NextResponse> {
  const { leadId } = await ctx.params
  const fallback = 'https://discord.com/channels/@me'
  if (!/^[0-9a-f-]{36}$/i.test(leadId)) return NextResponse.redirect(fallback)

  const lead = await db.query.leads.findFirst({
    where: eq(leads.id, leadId),
    columns: { id: true, ticketLink: true, discordChannelId: true },
  })
  if (!lead) return NextResponse.redirect(fallback)

  try {
    const r = await confirmLavaForLead(lead.id)
    console.log('[lava return]', lead.id, r.kind)
  } catch (e) {
    // The hourly sweep checks again, so the buyer is never stuck.
    console.error('[lava return] check failed:', e)
  }

  const guildId = process.env.GUILD_ID
  const ticket =
    lead.ticketLink ??
    (lead.discordChannelId && guildId ? `https://discord.com/channels/${guildId}/${lead.discordChannelId}` : null)
  return NextResponse.redirect(ticket ?? fallback)
}
