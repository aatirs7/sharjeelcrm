/** Rules for partner links. No database, no Discord. Run: npm run check:links */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isPreviewBot, linkCounts, linkSlug, partnerLink, referrerHost, type LinkCase } from '../lib/partners/link-rules'
import { effectivePrice } from '../lib/pricing'

const at = (s: string) => new Date(s)
const base: LinkCase = {
  joinedAt: at('2027-01-01T00:00:00Z'),
  ticketAt: at('2027-01-02T00:00:00Z'),
  since: at('2026-12-25T17:00:00Z'),
  windowDays: 60,
  coach: { status: 'active', discordUserId: '1' },
  buyerId: '2',
}

describe('linkCounts', () => {
  it('credits a buyer who joined through a partner invite', () => assert.equal(linkCounts(base), true))
  it('not without a partner', () => assert.equal(linkCounts({ ...base, coach: null }), false))
  it('not for a paused or banned partner', () => {
    for (const status of ['paused', 'banned']) assert.equal(linkCounts({ ...base, coach: { ...base.coach!, status } }), false)
  })
  it('not for the partner themselves', () => assert.equal(linkCounts({ ...base, buyerId: '1' }), false))
  it('a partner whose Discord is unknown still counts', () => assert.equal(linkCounts({ ...base, coach: { status: 'active', discordUserId: null } }), true))
  it('not for members from before the start', () => {
    assert.equal(linkCounts({ ...base, joinedAt: at('2026-12-25T16:59:59Z'), ticketAt: at('2026-12-26T00:00:00Z') }), false)
    assert.equal(linkCounts({ ...base, joinedAt: base.since, ticketAt: at('2026-12-26T00:00:00Z') }), true)
  })
  it('not when Discord gives no join time', () => assert.equal(linkCounts({ ...base, joinedAt: null }), false))
  it('up to 60 days after joining', () => {
    assert.equal(linkCounts({ ...base, ticketAt: at('2027-03-02T00:00:00Z') }), true)
    assert.equal(linkCounts({ ...base, ticketAt: at('2027-03-02T00:00:01Z') }), false)
  })
})

describe('links', () => {
  it('uses the handle, in lowercase', () => assert.equal(partnerLink({ coachCode: 'chaseAA', promoCode: 'AA10' }), 'shahaccs.com/r/chaseaa'))
  it('keeps the dots and underscores existing handles have', () => {
    for (const h of ['ac.deals', 'mercer_house', 'daniel-14de']) assert.equal(linkSlug({ coachCode: h, promoCode: null }), h)
  })
  it('falls back to the promo code', () => assert.equal(linkSlug({ coachCode: null, promoCode: 'LUNA100' }), 'luna100'))
  it('no link from something that would break it', () => {
    for (const h of ['', 'a b', 'a/b', '../x']) assert.equal(linkSlug({ coachCode: h, promoCode: null }), null)
  })
})

describe('visits', () => {
  it('a link preview is not a visitor', () => {
    assert.equal(isPreviewBot('Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)'), true)
    assert.equal(isPreviewBot(null), true)
    assert.equal(isPreviewBot('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 musical_ly'), false)
  })
  it('keeps only the host a visitor came from', () => {
    assert.equal(referrerHost('https://www.tiktok.com/@someone/video/1?secret=1'), 'tiktok.com')
    assert.equal(referrerHost('nonsense'), null)
  })
})

it('a link alone gives no discount, a code does', () => {
  assert.equal(effectivePrice(59900, { promoCodeUsed: null }), 59900)
  assert.equal(effectivePrice(59900, { promoCodeUsed: 'AA10' }), 58900)
})
