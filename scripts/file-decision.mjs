#!/usr/bin/env node
/**
 * File a decision card for a tenant (Monty's side of the approvals view).
 *
 * Usage:
 *   node scripts/file-decision.mjs --tenant rosewoods --tab sales \
 *     --kind "Follow-up message" --title "Chase the quote for ..." \
 *     --body "Draft message shown to the client" \
 *     --action '{"type":"send_message","contactId":"...","message":"..."}'
 *
 * Options:
 *   --tab sales|ops            (default sales)
 *   --kind <label>             card type label shown to the client
 *   --title <text>             required
 *   --body <text>              optional longer text (the draft wording)
 *   --action <json>            send_message | move_opportunity | none (default none)
 *   --slot <ISO timestamp>     approval slot; default = next 06:00/18:00 London
 *
 * Backend matches the app store (src/server/store.ts): when SUPABASE_URL
 * and SUPABASE_SERVICE_ROLE_KEY are set (in the environment or in a .env
 * file in the app root), the card is inserted into sales_decision_cards
 * (migration 0002) with the service role. Otherwise it is written into
 * the local pilot store (.data/sales-store.json). Run from the app root.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/* Minimal .env loader (keys already in the environment win), same as server.mjs. */
try {
  for (const line of readFileSync(join(process.cwd(), '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]
  }
} catch {
  /* no .env file - rely on the real environment */
}

const args = {}
const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i += 2) {
  const k = argv[i]
  if (!k.startsWith('--')) {
    console.error(`Unexpected argument: ${k}`)
    process.exit(2)
  }
  args[k.slice(2)] = argv[i + 1]
}

const tenantId = args.tenant
const tab = args.tab ?? 'sales'
const kind = args.kind ?? 'Decision'
const title = args.title
if (!tenantId || !title) {
  console.error('Required: --tenant and --title')
  process.exit(2)
}
if (tab !== 'sales' && tab !== 'ops') {
  console.error('--tab must be sales or ops')
  process.exit(2)
}
let action = { type: 'none' }
if (args.action) {
  try {
    action = JSON.parse(args.action)
  } catch {
    console.error('--action must be valid JSON')
    process.exit(2)
  }
}

/* Next 06:00 / 18:00 Europe/London slot, same rule as the server. */
function tzOffsetMs(date) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/London',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const parts = {}
  for (const p of dtf.formatToParts(date)) parts[p.type] = p.value
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second)
  return asUtc - Math.floor(date.getTime() / 1000) * 1000
}
function londonSlotUtc(y, m, d, h) {
  const guess = Date.UTC(y, m - 1, d, h, 0, 0)
  return new Date(guess - tzOffsetMs(new Date(guess)))
}
function nextSlot(from = new Date()) {
  const dtf = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const parts = {}
  for (const p of dtf.formatToParts(from)) parts[p.type] = p.value
  const y = +parts.year
  const m = +parts.month
  const d = +parts.day
  for (const c of [londonSlotUtc(y, m, d, 6), londonSlotUtc(y, m, d, 18), londonSlotUtc(y, m, d + 1, 6)]) {
    if (c.getTime() > from.getTime()) return c
  }
}

const card = {
  id: randomUUID(),
  tenantId,
  tab,
  kind,
  title,
  body: args.body ?? null,
  action,
  status: 'pending',
  editNote: null,
  slot: args.slot ?? nextSlot().toISOString(),
  createdAt: new Date().toISOString(),
  decidedAt: null,
  decidedBy: null,
  result: null,
}

const supabaseUrl = process.env.SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (supabaseUrl && serviceKey) {
  const row = {
    id: card.id,
    tenant_id: card.tenantId,
    tab: card.tab,
    kind: card.kind,
    title: card.title,
    body: card.body,
    action: card.action,
    status: card.status,
    edit_note: card.editNote,
    slot: card.slot,
    created_at: card.createdAt,
    decided_at: card.decidedAt,
    decided_by: card.decidedBy,
    result: card.result,
  }
  const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/rest/v1/sales_decision_cards`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      'content-type': 'application/json',
      prefer: 'return=representation',
    },
    body: JSON.stringify(row),
  })
  if (!res.ok) {
    console.error(`Supabase insert failed (${res.status}): ${await res.text()}`)
    process.exit(1)
  }
  console.log(JSON.stringify(card, null, 2))
} else {
  const FILE = join(process.cwd(), '.data', 'sales-store.json')
  let shape = { sentMessages: {}, dismissedCards: {}, decisionCards: {} }
  if (existsSync(FILE)) shape = { ...shape, ...JSON.parse(readFileSync(FILE, 'utf8')) }
  shape.decisionCards[tenantId] = [...(shape.decisionCards[tenantId] ?? []), card]
  mkdirSync(dirname(FILE), { recursive: true })
  writeFileSync(FILE, JSON.stringify(shape, null, 2))
  console.log(JSON.stringify(card, null, 2))
}
