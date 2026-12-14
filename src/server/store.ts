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
export interface StoredDecisionCard {
  id: string
  tenantId: string
  tab: 'sales' | 'ops'
  kind: string
  title: string
  body: string | null
  action:
    | { type: 'send_message'; contactId: string; message: string }
    | { type: 'move_opportunity'; opportunityId: string; stageId: string; stageName?: string }
    | { type: 'none' }
  status: 'pending' | 'approved' | 'declined' | 'edit_requested' | 'done' | 'failed'
  editNote: string | null
  slot: string
  createdAt: string
  decidedAt: string | null
  decidedBy: string | null
  result: string | null
}

interface StoreShape {
  sentMessages: Record<string, string[]>
  dismissedCards: Record<string, string[]>
  decisionCards: Record<string, StoredDecisionCard[]>
}

const FILE = join(process.cwd(), '.data', 'sales-store.json')

function load(): StoreShape {
  try {
    if (existsSync(FILE)) {
      const parsed = JSON.parse(readFileSync(FILE, 'utf8')) as Partial<StoreShape>
      return {
        sentMessages: parsed.sentMessages ?? {},
        dismissedCards: parsed.dismissedCards ?? {},
        decisionCards: parsed.decisionCards ?? {},
      }
    }
  } catch {
    /* fall through to empty store */
  }
  return { sentMessages: {}, dismissedCards: {}, decisionCards: {} }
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

/* ------------------------------------------------------------------ */
/* Decision cards (the approvals view). Cards Monty files for the      */
/* client to approve, decline or send back with an edit note. In the   */
/* Studio deployment these live in sales_decision_cards (migration     */
/* 0002); here they ride in the same local store file.                 */
/* ------------------------------------------------------------------ */

export function listDecisionCards(tenantId: string): StoredDecisionCard[] {
  return [...(load().decisionCards[tenantId] ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export function getDecisionCard(tenantId: string, id: string): StoredDecisionCard | null {
  return load().decisionCards[tenantId]?.find((c) => c.id === id) ?? null
}

export function addDecisionCard(card: StoredDecisionCard) {
  const shape = load()
  shape.decisionCards[card.tenantId] = [...(shape.decisionCards[card.tenantId] ?? []), card]
  save(shape)
}

export function updateDecisionCard(
  tenantId: string,
  id: string,
  patch: Partial<StoredDecisionCard>,
): StoredDecisionCard {
  const shape = load()
  const list = shape.decisionCards[tenantId] ?? []
  const idx = list.findIndex((c) => c.id === id)
  if (idx < 0) throw new Error('That decision card no longer exists.')
  list[idx] = { ...list[idx], ...patch }
  shape.decisionCards[tenantId] = list
  save(shape)
  return list[idx]
}
