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
 * Writes into the same local store the running app uses
 * (.data/sales-store.json). In the Studio deployment the same card is an
 * insert into sales_decision_cards (migration 0002) via the service role.
 * Run from the app root so the store path matches the server's.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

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

const FILE = join(process.cwd(), '.data', 'sales-store.json')
let shape = { sentMessages: {}, dismissedCards: {}, decisionCards: {} }
if (existsSync(FILE)) shape = { ...shape, ...JSON.parse(readFileSync(FILE, 'utf8')) }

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
shape.decisionCards[tenantId] = [...(shape.decisionCards[tenantId] ?? []), card]
mkdirSync(dirname(FILE), { recursive: true })
writeFileSync(FILE, JSON.stringify(shape, null, 2))
console.log(JSON.stringify(card, null, 2))
