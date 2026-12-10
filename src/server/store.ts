import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Small app-local store. This holds ONLY app state, never CRM data:
 *  - the IDs of messages this dashboard sent (so the Messages screen can
 *    label them "Dashboard" - HighLevel reports API sends as source "app",
 *    the same as sends from its own UI, so the IDs are the only way to tell)
 *  - decision cards the user has dismissed
 * In the Studio deployment this becomes two small Supabase tables, mirroring
 * how the Ops app stores its own state (see supabase/migrations).
 */
interface StoreShape {
  sentMessages: Record<string, string[]>
  dismissedCards: Record<string, string[]>
}

const FILE = join(process.cwd(), '.data', 'sales-store.json')

function load(): StoreShape {
  try {
    if (existsSync(FILE)) return JSON.parse(readFileSync(FILE, 'utf8')) as StoreShape
  } catch {
    /* fall through to empty store */
  }
  return { sentMessages: {}, dismissedCards: {} }
}

function save(shape: StoreShape) {
  mkdirSync(dirname(FILE), { recursive: true })
  writeFileSync(FILE, JSON.stringify(shape, null, 2))
}

export function dashboardSentIds(tenantId: string): Set<string> {
  return new Set(load().sentMessages[tenantId] ?? [])
}

export function recordDashboardSend(tenantId: string, messageId: string) {
  if (!messageId) return
  const shape = load()
  shape.sentMessages[tenantId] = [...(shape.sentMessages[tenantId] ?? []), messageId]
  save(shape)
}

export function dismissedCardKeys(tenantId: string): Set<string> {
  return new Set(load().dismissedCards[tenantId] ?? [])
}

export function dismissCard(tenantId: string, key: string) {
  const shape = load()
  shape.dismissedCards[tenantId] = [...(shape.dismissedCards[tenantId] ?? []), key]
  save(shape)
}
