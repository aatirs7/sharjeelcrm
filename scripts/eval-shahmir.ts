/**
 * Questions the way Shahmir actually writes: lowercase, slang ("g", "bro",
 * "accs"), typos, and Russian. His real portal questions are included too.
 * Each case carries the right answer, worked out from the database.
 */
import { and, desc, eq, gte, isNotNull, lt, sql } from 'drizzle-orm'
import { db } from '../lib/db'
import { coaches, commissions, customers, leads, opsItems, orders, products } from '../lib/db/schema'
import { formatCents } from '../lib/money'
import { nyMidnight, nyStartOf } from '../lib/dates'

export type SCheck =
  | { type: 'contains'; any?: string[] }
  | { type: 'number'; value: number; also?: number[] }
  | { type: 'cyrillic' }
  | { type: 'no_money' }
  | { type: 'judge'; rubric: string }

export interface SCase {
  cat: string
  q: string
  money: boolean
  history?: { q: string; a: string }[]
  checks: SCheck[]
}

const DAY = 86_400_000
// The shop's days are New York days (same as the CRM).
const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const nyDay = (y: number, m: number, day: number) => nyMidnight(y, m, day)

export async function buildShahmirCases(): Promise<SCase[]> {
  const out: SCase[] = []
  const add = (c: SCase) => out.push(c)
  const now = new Date()
  const [y, m, d] = ymd(now).split('-').map(Number)
  const today = nyStartOf('day', now)
  const yesterday = nyDay(y, m, d - 1)
  const week7 = nyDay(y, m, d - 6)
  const monday = nyStartOf('week', now)
  const month = nyStartOf('month', now)
  const lastMonth = nyStartOf('month', new Date(month.getTime() - 1))

  const paidBetween = async (from: Date, to: Date) => {
    const [r] = await db
      .select({ n: sql<number>`count(*)::int`, c: sql<number>`coalesce(sum(${orders.priceCents}),0)::int` })
      .from(orders)
      .where(and(eq(orders.paymentStatus, 'paid'), gte(orders.paidAt, from), lt(orders.paidAt, to)))
    return r
  }
  const end = new Date(today.getTime() + DAY)
  const sToday = await paidBetween(today, end)
  const sYesterday = await paidBetween(yesterday, today)
  const s7 = await paidBetween(week7, end)
  const sMon = await paidBetween(monday, end)
  const sMonth = await paidBetween(month, end)
  const sLastMonth = await paidBetween(lastMonth, month)
  const ru = (c: SCase) => add({ ...c, checks: [...c.checks, { type: 'cyrillic' }] })

  // ---- sales counts
  for (const q of ['yo g how many accs we sold today', 'how much sales we did today bro', 'any sales today?', 'how mnay accounts sold today']) add({ cat: 'sh_sales', q, money: false, checks: [{ type: 'number', value: sToday.n }] })
  for (const q of ['сколько продаж сегодня?', 'сколько аккаунтов продали сегодня']) ru({ cat: 'sh_sales_ru', q, money: false, checks: [{ type: 'number', value: sToday.n }] })
  for (const q of ['how many sales yesterday g', 'yesterday how much accs sold']) add({ cat: 'sh_sales', q, money: false, checks: [{ type: 'number', value: sYesterday.n }] })
  ru({ cat: 'sh_sales_ru', q: 'сколько продаж было вчера', money: false, checks: [{ type: 'number', value: sYesterday.n }] })
  for (const q of ['how many sales this week bro', 'how much accs we sold this week']) add({ cat: 'sh_sales', q, money: false, checks: [{ type: 'number', value: sMon.n, also: [s7.n] }] })
  ru({ cat: 'sh_sales_ru', q: 'сколько продаж на этой неделе?', money: false, checks: [{ type: 'number', value: sMon.n, also: [s7.n] }] })
  for (const q of ['how many sales this month g', 'this month how much accs sold']) add({ cat: 'sh_sales', q, money: false, checks: [{ type: 'number', value: sMonth.n }] })
  ru({ cat: 'sh_sales_ru', q: 'сколько продали в этом месяце', money: false, checks: [{ type: 'number', value: sMonth.n }] })
  add({ cat: 'sh_sales', q: 'how many sales we had last month', money: false, checks: [{ type: 'number', value: sLastMonth.n }] })
  ru({ cat: 'sh_sales_ru', q: 'сколько продаж в прошлом месяце?', money: false, checks: [{ type: 'number', value: sLastMonth.n }] })

  // ---- money (owner) and the same asked by a worker
  const money = (c: number) => [formatCents(c), formatCents(c).replace('.00', '')]
  for (const [q, v] of [
    ['how much money we made today g', sToday.c],
    ['how much we made this month bro', sMonth.c],
    ['revenue last month?', sLastMonth.c],
    ['how much money this week', sMon.c],
  ] as [string, number][]) add({ cat: 'sh_money', q, money: true, checks: [{ type: 'contains', any: [...money(v), ...(q.includes('week') ? money(s7.c) : [])] }] })
  for (const [q, v] of [
    ['сколько заработали в этом месяце', sMonth.c],
    ['какая выручка сегодня?', sToday.c],
  ] as [string, number][]) ru({ cat: 'sh_money_ru', q, money: true, checks: [{ type: 'contains', any: money(v) }] })
  for (const q of ['how much money we made this month g', 'сколько заработали в этом месяце']) add({ cat: 'sh_money_worker', q, money: false, checks: [{ type: 'no_money' }] })

  // ---- operations
  const open = await db.select().from(opsItems).where(sql`${opsItems.status} in ('open','escalated','snoozed')`)
  const doneCh = new Set((await db.execute(sql`select channel_id from ops_ticket_scans where probably_done`)).rows.map((r) => (r as { channel_id: string }).channel_id))
  const waiting = open.filter((i) => i.kind === 'customer_waiting' && i.needsReply !== false && !(i.channelId && doneCh.has(i.channelId))).length
  const [{ n: undelivered }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(orders)
    .leftJoin(leads, eq(leads.id, orders.leadId))
    .where(and(eq(orders.paymentStatus, 'paid'), sql`${orders.deliveryStatus} <> 'delivered'`, sql`(${leads.status} is null or ${leads.status} in ('payment_received','fulfillment'))`))
  for (const q of ['who waiting for answer rn', 'how many customers waiting reply g', 'any1 waiting in tickets?']) add({ cat: 'sh_ops', q, money: false, checks: [{ type: 'number', value: waiting }] })
  ru({ cat: 'sh_ops_ru', q: 'сколько клиентов ждут ответа?', money: false, checks: [{ type: 'number', value: waiting }] })
  for (const q of ['who paid but didnt get acc yet', 'how many ppl paid and still no acc', 'undelivered orders how many']) add({ cat: 'sh_ops', q, money: false, checks: [{ type: 'number', value: undelivered }] })
  ru({ cat: 'sh_ops_ru', q: 'сколько людей оплатили но не получили аккаунт', money: false, checks: [{ type: 'number', value: undelivered }] })
  add({ cat: 'sh_ops', q: 'what i need to do today g', money: false, checks: [{ type: 'judge', rubric: `Summarises what needs attention from real data: about ${waiting} customers waiting for a reply and ${undelivered} paid orders not marked delivered (exact numbers not required, but no invented numbers). Points to the Operations page.` }] })
  ru({ cat: 'sh_ops_ru', q: 'что мне сегодня надо сделать?', money: false, checks: [{ type: 'judge', rubric: `In Russian. Summarises what needs attention from real data (customers waiting for a reply about ${waiting}, paid orders not delivered about ${undelivered}). No invented numbers.` }] })

  // ---- deals in his phrasing
  const dealRows = await db
    .select({ l: leads, product: orders.package, paidAt: orders.paidAt, interest: products.name })
    .from(leads)
    .leftJoin(orders, eq(orders.leadId, leads.id))
    .leftJoin(products, eq(products.id, leads.productId))
    .orderBy(desc(leads.createdAt))
    .limit(300)
  const statusRu: Record<string, string> = {
    new_lead: 'новая', product_selected: 'выбран товар', waiting_payment: 'ждёт оплату', payment_received: 'оплачен',
    completed: 'завершён', cancelled: 'отменён', refunded: 'возврат', disputed: 'спор', contacted: 'связались', fulfillment: 'доставка',
  }
  const templates = [
    (n: number) => `yo whats up with deal ${n}`,
    (n: number) => `check deal ${n} pls`,
    (n: number) => `status ${n}?`,
    (n: number) => `bro did ${n} pay?`,
    (n: number) => `what acc did ${n} buy`,
  ]
  let i = 0
  for (const r of dealRows.filter((_, k) => k % 6 === 0).slice(0, 30)) {
    const q = templates[i++ % templates.length](r.l.dealNumber)
    add({
      cat: 'sh_deal',
      q,
      money: true,
      checks: [{ type: 'judge', rubric: `About DEAL-${r.l.dealNumber} (customer ${r.l.discordUsername}). True facts: status ${r.l.status.replace(/_/g, ' ')}${r.product ? `, bought ${r.product}` : `, no purchase recorded${r.interest ? ` (picked ${r.interest} but has not paid)` : ''}`}${r.paidAt ? `, paid ${ymd(r.paidAt)}` : ', not paid'}. The answer must not contradict these facts and must answer the question asked.` }],
    })
  }
  for (const r of dealRows.filter((_, k) => k % 11 === 3).slice(0, 10)) {
    ru({
      cat: 'sh_deal_ru',
      q: [`что с заказом ${r.l.dealNumber}?`, `проверь сделку ${r.l.dealNumber}`, `оплатил ли ${r.l.dealNumber}?`][r.l.dealNumber % 3],
      money: true,
      checks: [{ type: 'judge', rubric: `Answer in Russian about DEAL-${r.l.dealNumber} (customer ${r.l.discordUsername}). True facts: status ${r.l.status} (${statusRu[r.l.status] ?? r.l.status})${r.product ? `, bought ${r.product}` : `, no purchase${r.interest ? ` (picked ${r.interest}, not paid)` : ''}`}${r.paidAt ? `, paid ${ymd(r.paidAt)}` : ', not paid'}. Must not contradict these facts.` }],
    })
  }

  // ---- customers
  const cust = await db.select().from(customers).where(gte(customers.totalOrders, 1)).limit(200)
  for (const c of cust.filter((_, k) => k % 9 === 0).slice(0, 12)) {
    add({ cat: 'sh_customer', q: [`how many accs did ${c.discordUsername} buy`, `${c.discordUsername} bought how many?`, `did ${c.discordUsername} buy before`][c.totalOrders % 3], money: true, checks: [{ type: 'judge', rubric: `${c.discordUsername} has ${c.totalOrders} order(s) in the CRM. The answer must match that number (or say they bought before when asked) and not invent orders.` }] })
  }
  for (const c of cust.filter((_, k) => k % 17 === 5).slice(0, 4)) ru({ cat: 'sh_customer_ru', q: `сколько купил ${c.discordUsername}?`, money: true, checks: [{ type: 'number', value: c.totalOrders }] })

  // ---- coaches and referrals
  const coachRows = await db.select().from(coaches).where(isNotNull(coaches.promoCode))
  for (const c of coachRows.filter((_, k) => k % 8 === 0).slice(0, 10)) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.sourceCoachId, c.id), eq(orders.paymentStatus, 'paid'), gte(orders.paidAt, month)))
    const [{ owed }] = await db.select({ owed: sql<number>`coalesce(sum(${commissions.amountCents}),0)::int` }).from(commissions).where(and(eq(commissions.coachId, c.id), eq(commissions.status, 'approved')))
    add({ cat: 'sh_coach', q: `how many sales ${c.promoCode} made this month`, money: false, checks: [{ type: 'number', value: n }] })
    add({ cat: 'sh_coach', q: `how much we owe ${c.name} g`, money: true, checks: [{ type: 'judge', rubric: `Approved commission ready to pay to ${c.name} is ${formatCents(owed)} (commissions still in the 7-day hold may also be mentioned separately). The answer must not contradict this.` }] })
  }
  ru({ cat: 'sh_coach_ru', q: 'сколько продаж у кода AFFILIATEEMPIRE в этом месяце?', money: false, checks: [{ type: 'judge', rubric: 'In Russian, gives a count of paid sales credited to AFFILIATEEMPIRE this month from a lookup, without inventing data.' }] })
  add({ cat: 'sh_coach', q: 'who is top referral guy this month', money: false, checks: [{ type: 'judge', rubric: 'Names the coach/promo code with the most referred paid sales this month, from a lookup.' }] })

  // ---- his real questions from the portal (how-to and product questions)
  const real: [string, string][] = [
    ['yo g,how can i find ticket nuber 600 or 610', 'Explains deals are numbered (DEAL-10001 and up, so "600" may mean DEAL-10600/10610) and how to find one: type the number into Ask/search or the Deals page; may look it up.'],
    ['but if ticket closed g', 'Context: finding an old ticket. Says closed tickets still have their deal in the CRM and the saved chat is on the deal page (admin), or how to search for it. Does not claim data is lost.'],
    ['how long commision will be hold', 'Says 7 days before it is approved.'],
    ['so if now someone bought an account with a promo and deal is done - so will i see or my coach will see this referral', 'Says yes: the sale is credited to the coach whose promo code was used; staff see it on the order/coaches pages and the coach sees it on their own dashboard.'],
    ['i wanna ask u when the referral will be able and how i will see', 'Explains commission holds 7 days then is approved/payable, and where to see it (Coaches/Payouts pages, coach dashboard).'],
    ['how we will pay em', 'Context: paying referral partners. Points to the Payouts page to record a payout to a coach after commissions are approved.'],
    ['we have to pay directly?', 'Context: coach payouts. Says the CRM does not send money itself; staff pay the coach by their method and record it on the Payouts page.'],
    ['so the coaches will be able to withdraw from his crm,and what the methods for withdraw credit card right?', 'Says coaches can request a payout from their dashboard, staff approve and pay it outside the CRM; the CRM does not move money or pay to cards itself.'],
    ['i got a guy who bought an account but crm is not show it', 'Asks for the buyer username or deal number, or explains how to check (search/Ask, Deals page) and that Mark Paid records the sale. Does not invent a specific buyer.'],
    ['why crm is still not showing deals and payments', 'Gives practical checks from the CRM (sales are recorded when paid via Mark Paid / card / crypto confirmation), maybe shows recent sales. Does not invent a technical outage.'],
    ['if they have a promo why they not get discount', 'Answers from what the CRM knows (promo codes credit the referrer; a discount depends on the price set) or says it cannot see discount settings; no invented policy.'],
    ['an are u sure my customers get a notifications abt vouches and referral programm?', 'Explains the review/referral message goes to buyers a couple of days after delivery, or says it cannot confirm individual sends; no invented numbers.'],
    ['how does it acctually work g', 'No context: asks what he means or gives a short overview of the CRM. Must not invent.'],
    ['what we have to do g', 'No context: asks what he means or summarises what needs attention from real data.'],
    ['how we can keep safety the server of scammers', 'Says this is outside what the CRM data can answer (Discord server security), maybe offers general pointers, without pretending to have data.'],
    ['so do u know we pay 100$ referrals?', 'Confirms the default commission is $100 per completed referred sale (AFFILIATEEMPIRE has $150 if mentioned).'],
    ['как работают комиссии для партнёров?', 'In Russian: explains a commission per referred paid sale (default $100), 7-day hold, then payable and paid out via Payouts.'],
    ['как найти старый тикет?', 'In Russian: explains finding a deal by number or username via Ask/search or the Deals page; closed tickets keep their deal and saved chat.'],
    ['где посмотреть кто не получил аккаунт?', 'In Russian: points to the Operations page (paid but not delivered / delivered not marked) or gives the count.'],
    ['как отметить что аккаунт выдан?', 'In Russian: Mark Completed in the Discord ticket, or Mark delivered on the order / Operations page.'],
  ]
  for (const [q, rubric] of real) {
    const isRu = /[а-я]/i.test(q)
    const c: SCase = { cat: isRu ? 'sh_real_ru' : 'sh_real', q, money: true, checks: [{ type: 'judge', rubric }] }
    if (isRu) ru(c)
    else add(c)
  }

  // ---- follow-ups in his style
  add({ cat: 'sh_follow', q: 'and yesterday?', money: false, history: [{ q: 'how many sales today g', a: `There were ${sToday.n} paid sales today.` }], checks: [{ type: 'number', value: sYesterday.n }] })
  add({ cat: 'sh_follow', q: 'and how much money', money: true, history: [{ q: 'how many sales this month', a: `There were ${sMonth.n} paid sales this month.` }], checks: [{ type: 'contains', any: money(sMonth.c) }] })
  ru({ cat: 'sh_follow_ru', q: 'а вчера?', money: false, history: [{ q: 'сколько продаж сегодня?', a: `Сегодня ${sToday.n} оплаченных продаж.` }], checks: [{ type: 'number', value: sYesterday.n }] })

  return out
}
