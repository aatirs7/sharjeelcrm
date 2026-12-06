// Read-only Discord security audit (spec Project A). GET requests ONLY: it never
// changes anything. Prints a Markdown report of risky roles, bots, webhooks,
// AutoMod, verification settings, invites and recent audit-log events. Sections
// the bot has no permission for are reported as "not visible".
//
// Usage: node --env-file=.env.local discord-bot/security-audit.mjs > report.md

const API = 'https://discord.com/api/v10'
const TOKEN = process.env.DISCORD_BOT_TOKEN || process.env.BOT_TOKEN
const GUILD = process.env.DISCORD_GUILD_ID || process.env.GUILD_ID
if (!TOKEN || !GUILD) {
  console.error('Missing BOT_TOKEN / GUILD_ID')
  process.exit(1)
}

async function get(path) {
  for (let i = 0; i < 4; i++) {
    const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bot ${TOKEN}`, 'User-Agent': 'shahaccs-audit/1.0' } })
    if (res.status === 429) {
      const b = await res.json().catch(() => ({}))
      await new Promise((r) => setTimeout(r, Math.ceil((b.retry_after ?? 1) * 1000)))
      continue
    }
    if (!res.ok) return { error: res.status }
    return res.json()
  }
  return { error: 429 }
}

const P = {
  ADMINISTRATOR: 1n << 3n,
  MANAGE_GUILD: 1n << 5n,
  MANAGE_ROLES: 1n << 28n,
  MANAGE_WEBHOOKS: 1n << 29n,
  MANAGE_CHANNELS: 1n << 4n,
  BAN_MEMBERS: 1n << 2n,
  KICK_MEMBERS: 1n << 1n,
  MODERATE_MEMBERS: 1n << 40n,
  MENTION_EVERYONE: 1n << 17n,
  MANAGE_MESSAGES: 1n << 13n,
  VIEW_AUDIT_LOG: 1n << 7n,
  CREATE_INSTANT_INVITE: 1n << 0n,
  MANAGE_GUILD_EXPRESSIONS: 1n << 30n,
  SEND_MESSAGES: 1n << 11n,
  VIEW_CHANNEL: 1n << 10n,
  EMBED_LINKS: 1n << 14n,
  ATTACH_FILES: 1n << 15n,
}
const SENSITIVE = ['ADMINISTRATOR', 'MANAGE_GUILD', 'MANAGE_ROLES', 'MANAGE_WEBHOOKS', 'MANAGE_CHANNELS', 'BAN_MEMBERS', 'KICK_MEMBERS', 'MODERATE_MEMBERS', 'MENTION_EVERYONE', 'MANAGE_MESSAGES', 'VIEW_AUDIT_LOG']
const has = (perms, name) => (BigInt(perms) & P[name]) === P[name]
const list = (perms, names) => names.filter((n) => has(perms, n))

const VERIFY = ['None', 'Low (verified email)', 'Medium (registered 5+ min)', 'High (member 10+ min)', 'Highest (verified phone)']
const FILTER = ['Off', 'Members without roles', 'All members']
const AUDIT_ACTIONS = { 1: 'server updated', 10: 'channel created', 11: 'channel updated', 12: 'channel deleted', 13: 'channel permissions created', 14: 'channel permissions updated', 15: 'channel permissions deleted', 20: 'member kicked', 21: 'members pruned', 22: 'member banned', 23: 'member unbanned', 24: 'member updated', 25: 'member roles changed', 28: 'bot added', 30: 'role created', 31: 'role updated', 32: 'role deleted', 40: 'invite created', 42: 'invite deleted', 50: 'webhook created', 51: 'webhook updated', 52: 'webhook deleted', 72: 'messages deleted', 73: 'messages bulk deleted', 80: 'integration created', 82: 'integration deleted', 140: 'AutoMod rule created', 141: 'AutoMod rule updated', 143: 'AutoMod blocked a message' }
const WATCH = new Set([1, 13, 14, 25, 28, 30, 31, 32, 50, 51, 52, 80, 82, 140, 141])

const out = []
const line = (s = '') => out.push(s)

const guild = await get(`/guilds/${GUILD}?with_counts=true`)
const me = await get('/users/@me')
const roles = await get(`/guilds/${GUILD}/roles`)
const myMember = await get(`/guilds/${GUILD}/members/${me.id}`)
const channels = await get(`/guilds/${GUILD}/channels`)

line(`# Discord security audit: ${guild.name}`)
line(`Generated ${new Date().toISOString()} by a read-only script. Nothing was changed.`)
line()
line('## Server settings')
line(`- Members: ${guild.approximate_member_count ?? '?'} (online ${guild.approximate_presence_count ?? '?'})`)
line(`- Verification level: **${VERIFY[guild.verification_level] ?? guild.verification_level}**`)
line(`- 2FA required for moderator actions: **${guild.mfa_level === 1 ? 'yes' : 'no'}**`)
line(`- Explicit media filter: ${FILTER[guild.explicit_content_filter] ?? guild.explicit_content_filter}`)
line(`- Default notifications: ${guild.default_message_notifications === 0 ? 'all messages' : 'mentions only'}`)
line(`- Community features: ${(guild.features ?? []).join(', ') || 'none'}`)
line(`- Rules channel: ${guild.rules_channel_id ? `<#${guild.rules_channel_id}>` : 'none'}; system channel: ${guild.system_channel_id ?? 'none'}`)
line()

const myRoleIds = new Set(myMember.roles ?? [])
const myPerms = (roles ?? []).filter((r) => myRoleIds.has(r.id) || r.id === GUILD).reduce((a, r) => a | BigInt(r.permissions), 0n)
const myTop = Math.max(0, ...(roles ?? []).filter((r) => myRoleIds.has(r.id)).map((r) => r.position))
line('## What this bot can see')
line(`- Bot: ${me.username} (${me.id}), highest role position ${myTop} of ${Math.max(...roles.map((r) => r.position))}`)
line(`- Server permissions: ${list(myPerms.toString(), Object.keys(P)).join(', ') || 'none'}`)
line()

line('## Roles with sensitive permissions')
const sorted = [...roles].sort((a, b) => b.position - a.position)
for (const r of sorted) {
  const s = list(r.permissions, SENSITIVE)
  if (!s.length && r.id !== GUILD) continue
  const tag = r.managed ? ' (bot/integration role)' : ''
  line(`- **${r.id === GUILD ? '@everyone' : r.name}**${tag}, position ${r.position}: ${s.join(', ') || 'no sensitive permissions'}`)
}
const everyone = roles.find((r) => r.id === GUILD)
line()
line(`@everyone can: ${list(everyone.permissions, ['CREATE_INSTANT_INVITE', 'MENTION_EVERYONE', 'EMBED_LINKS', 'ATTACH_FILES', 'SEND_MESSAGES']).join(', ') || 'none of create invite / mention everyone / embed links / attach files / send'}`)
line()

line('## Members (bots, and humans with sensitive roles)')
let after = '0'
const members = []
for (let page = 0; page < 20; page++) {
  const batch = await get(`/guilds/${GUILD}/members?limit=1000&after=${after}`)
  if (!Array.isArray(batch)) {
    line(`- Member list not visible (HTTP ${batch.error}; needs the Server Members intent).`)
    break
  }
  members.push(...batch)
  if (batch.length < 1000) break
  after = batch[batch.length - 1].user.id
}
const roleById = new Map(roles.map((r) => [r.id, r]))
if (members.length) {
  const bots = members.filter((m) => m.user.bot)
  line(`- ${members.length} members read, ${bots.length} bots:`)
  for (const b of bots) {
    const p = (b.roles ?? []).map((id) => roleById.get(id)).filter(Boolean)
    const perms = p.reduce((a, r) => a | BigInt(r.permissions), BigInt(everyone.permissions))
    line(`  - ${b.user.username} (${b.user.id}), joined ${b.joined_at?.slice(0, 10)}: ${list(perms.toString(), SENSITIVE).join(', ') || 'no sensitive permissions'}`)
  }
  const risky = members.filter((m) => !m.user.bot && (m.roles ?? []).some((id) => list(roleById.get(id)?.permissions ?? '0', SENSITIVE).length))
  line(`- ${risky.length} people hold a role with sensitive permissions:`)
  for (const m of risky) {
    const rs = (m.roles ?? []).map((id) => roleById.get(id)).filter((r) => r && list(r.permissions, SENSITIVE).length)
    line(`  - ${m.user.global_name || m.user.username} (@${m.user.username}, ${m.user.id}), joined ${m.joined_at?.slice(0, 10)}: ${rs.map((r) => r.name).join(', ')}`)
  }
  const fresh = members.filter((m) => !m.user.bot && Date.now() - Date.parse(m.joined_at) < 7 * 86400000).length
  line(`- ${fresh} people joined in the last 7 days.`)
}
line()

line('## Webhooks')
const hooks = await get(`/guilds/${GUILD}/webhooks`)
if (!Array.isArray(hooks)) line(`- Not visible (HTTP ${hooks.error}; needs Manage Webhooks).`)
else if (!hooks.length) line('- None.')
else
  for (const h of hooks) {
    const ch = channels.find?.((c) => c.id === h.channel_id)
    line(`- "${h.name}" in #${ch?.name ?? h.channel_id}, created by ${h.user?.username ?? 'unknown'}${h.application_id ? `, app ${h.application_id}` : ''}`)
  }
line()

line('## Integrations')
const integ = await get(`/guilds/${GUILD}/integrations`)
if (!Array.isArray(integ)) line(`- Not visible (HTTP ${integ.error}; needs Manage Server).`)
else for (const i of integ) line(`- ${i.name} (${i.type})${i.account ? `, account ${i.account.name}` : ''}${i.enabled === false ? ', disabled' : ''}`)
line()

line('## AutoMod')
const rules = await get(`/guilds/${GUILD}/auto-moderation/rules`)
if (!Array.isArray(rules)) line(`- Not visible (HTTP ${rules.error}; needs Manage Server).`)
else if (!rules.length) line('- No AutoMod rules.')
else for (const r of rules) line(`- "${r.name}" (trigger ${r.trigger_type}, ${r.enabled ? 'on' : 'off'}), actions: ${r.actions.map((a) => a.type).join(', ')}`)
line()

line('## Invites')
const inv = await get(`/guilds/${GUILD}/invites`)
if (!Array.isArray(inv)) line(`- Not visible (HTTP ${inv.error}; needs Manage Server).`)
else {
  line(`- ${inv.length} active invites.`)
  for (const i of inv.sort((a, b) => b.uses - a.uses).slice(0, 15))
    line(`  - ${i.code} by ${i.inviter?.username ?? '?'} to #${i.channel?.name}: ${i.uses} uses, ${i.max_age ? `expires` : 'never expires'}`)
}
line()

line('## Channels where @everyone can post or use risky permissions')
if (Array.isArray(channels)) {
  const cats = new Map(channels.filter((c) => c.type === 4).map((c) => [c.id, c.name]))
  for (const c of channels.filter((c) => [0, 5, 15].includes(c.type) && !/^ticket-/.test(c.name))) {
    const ow = (c.permission_overwrites ?? []).find((o) => o.id === GUILD)
    let p = BigInt(everyone.permissions)
    if (ow) p = (p & ~BigInt(ow.deny)) | BigInt(ow.allow)
    const view = (p & P.VIEW_CHANNEL) === P.VIEW_CHANNEL
    if (!view) continue
    const risky = list(p.toString(), ['SEND_MESSAGES', 'EMBED_LINKS', 'ATTACH_FILES', 'MENTION_EVERYONE', 'CREATE_INSTANT_INVITE'])
    line(`- #${c.name} (${cats.get(c.parent_id) ?? 'no category'}): ${risky.join(', ') || 'read only'}${c.rate_limit_per_user ? `, slowmode ${c.rate_limit_per_user}s` : ''}`)
  }
}
line()

line('## Audit log (last 100 sensitive events)')
const log = await get(`/guilds/${GUILD}/audit-logs?limit=100`)
if (log.error) line(`- Not visible (HTTP ${log.error}; needs View Audit Log).`)
else {
  const users = new Map((log.users ?? []).map((u) => [u.id, u.username]))
  const ev = (log.audit_log_entries ?? []).filter((e) => WATCH.has(e.action_type))
  if (!ev.length) line('- None in the last 100 entries.')
  for (const e of ev) {
    const when = new Date(Number((BigInt(e.id) >> 22n) + 1420070400000n)).toISOString().slice(0, 16).replace('T', ' ')
    line(`- ${when} UTC: ${AUDIT_ACTIONS[e.action_type] ?? e.action_type} by ${users.get(e.user_id) ?? e.user_id}${e.target_id ? ` (target ${e.target_id})` : ''}`)
  }
}

console.log(out.join('\n'))
