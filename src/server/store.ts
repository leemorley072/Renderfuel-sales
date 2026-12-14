import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * App-local store. This holds ONLY app state, never CRM data:
 *  - the IDs of messages this dashboard sent (so the Messages screen can
 *    label them "Dashboard" - HighLevel reports API sends as source "app",
 *    the same as sends from its own UI, so the IDs are the only way to tell)
 *  - decision cards (the approvals view) and the cards a user dismissed
 *
 * Production backend: Supabase, mirroring the Ops app. The tables are
 * created by supabase/migrations/0001_tenants.sql (sales_sent_messages,
 * sales_dismissed_cards) and 0002_decisions_and_rosewoods.sql
 * (sales_decision_cards). The server talks to them with the service role,
 * which is the Ops pattern: writes happen through server functions, and
 * the RLS policies in the migrations govern any direct client reads.
 * Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to switch the store to
 * Supabase.
 *
 * Pilot fallback: with no Supabase env set (the VM pilot), the store
 * keeps its original local JSON file so the pilot runs exactly as
 * before. Hosted deployments always set the Supabase env, so state there
 * survives restarts.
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

/**
 * Dismissals in the JSON store were per-tenant (every login on a tenant
 * sees the same dismissals). sales_dismissed_cards keys rows by user, so
 * to keep the behaviour identical the server records dismissals against
 * one shared system user. That user must exist in the project's
 * auth.users (a one-line insert in the Supabase dashboard SQL editor, or
 * create a user and set its id - see README, Deployment step 5).
 */
export const SYSTEM_USER_ID = '11111111-1111-4111-8111-111111111111'

/* ------------------------------------------------------------------ */
/* Supabase backend                                                    */
/* ------------------------------------------------------------------ */

let cachedClient: SupabaseClient | null | undefined

function supabase(): SupabaseClient | null {
  if (cachedClient !== undefined) return cachedClient
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  cachedClient =
    url && key
      ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
      : null
  return cachedClient
}

interface DecisionCardRow {
  id: string
  tenant_id: string
  tab: 'sales' | 'ops'
  kind: string
  title: string
  body: string | null
  action: StoredDecisionCard['action']
  status: StoredDecisionCard['status']
  edit_note: string | null
  slot: string
  created_at: string
  decided_at: string | null
  decided_by: string | null
  result: string | null
}

function iso(value: string): string {
  return new Date(value).toISOString()
}

function rowToCard(row: DecisionCardRow): StoredDecisionCard {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    tab: row.tab,
    kind: row.kind,
    title: row.title,
    body: row.body,
    action: row.action,
    status: row.status,
    editNote: row.edit_note,
    slot: iso(row.slot),
    createdAt: iso(row.created_at),
    decidedAt: row.decided_at ? iso(row.decided_at) : null,
    decidedBy: row.decided_by,
    result: row.result,
  }
}

function cardToRow(card: StoredDecisionCard): DecisionCardRow {
  return {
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
}

const CARD_COLUMNS =
  'id, tenant_id, tab, kind, title, body, action, status, edit_note, slot, created_at, decided_at, decided_by, result'

/* ------------------------------------------------------------------ */
/* Local JSON fallback (pilot on this VM, no Supabase env set)         */
/* ------------------------------------------------------------------ */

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

/* ------------------------------------------------------------------ */
/* Store API (async; identical behaviour on either backend)            */
/* ------------------------------------------------------------------ */

export async function dashboardSentIds(tenantId: string): Promise<Set<string>> {
  const db = supabase()
  if (db) {
    const { data, error } = await db
      .from('sales_sent_messages')
      .select('message_id')
      .eq('tenant_id', tenantId)
    if (error) throw new Error(error.message)
    return new Set((data ?? []).map((r) => r.message_id as string))
  }
  return new Set(load().sentMessages[tenantId] ?? [])
}

export async function recordDashboardSend(tenantId: string, messageId: string): Promise<void> {
  if (!messageId) return
  const db = supabase()
  if (db) {
    const { error } = await db
      .from('sales_sent_messages')
      .upsert({ tenant_id: tenantId, message_id: messageId }, { onConflict: 'tenant_id,message_id', ignoreDuplicates: true })
    if (error) throw new Error(error.message)
    return
  }
  const shape = load()
  shape.sentMessages[tenantId] = [...(shape.sentMessages[tenantId] ?? []), messageId]
  save(shape)
}

export async function dismissedCardKeys(tenantId: string): Promise<Set<string>> {
  const db = supabase()
  if (db) {
    const { data, error } = await db
      .from('sales_dismissed_cards')
      .select('card_key')
      .eq('tenant_id', tenantId)
      .eq('user_id', SYSTEM_USER_ID)
    if (error) throw new Error(error.message)
    return new Set((data ?? []).map((r) => r.card_key as string))
  }
  return new Set(load().dismissedCards[tenantId] ?? [])
}

export async function dismissCard(tenantId: string, key: string): Promise<void> {
  const db = supabase()
  if (db) {
    const { error } = await db
      .from('sales_dismissed_cards')
      .upsert(
        { tenant_id: tenantId, user_id: SYSTEM_USER_ID, card_key: key },
        { onConflict: 'tenant_id,user_id,card_key', ignoreDuplicates: true },
      )
    if (error) throw new Error(error.message)
    return
  }
  const shape = load()
  shape.dismissedCards[tenantId] = [...(shape.dismissedCards[tenantId] ?? []), key]
  save(shape)
}

/* ------------------------------------------------------------------ */
/* Decision cards (the approvals view). Cards Monty files for the      */
/* client to approve, decline or send back with an edit note. In       */
/* Supabase these live in sales_decision_cards (migration 0002).       */
/* ------------------------------------------------------------------ */

export async function listDecisionCards(tenantId: string): Promise<StoredDecisionCard[]> {
  const db = supabase()
  if (db) {
    const { data, error } = await db
      .from('sales_decision_cards')
      .select(CARD_COLUMNS)
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: true })
    if (error) throw new Error(error.message)
    return ((data ?? []) as unknown as DecisionCardRow[]).map(rowToCard)
  }
  return [...(load().decisionCards[tenantId] ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function getDecisionCard(tenantId: string, id: string): Promise<StoredDecisionCard | null> {
  const db = supabase()
  if (db) {
    const { data, error } = await db
      .from('sales_decision_cards')
      .select(CARD_COLUMNS)
      .eq('tenant_id', tenantId)
      .eq('id', id)
      .maybeSingle()
    if (error) throw new Error(error.message)
    return data ? rowToCard(data as unknown as DecisionCardRow) : null
  }
  return load().decisionCards[tenantId]?.find((c) => c.id === id) ?? null
}

export async function addDecisionCard(card: StoredDecisionCard): Promise<void> {
  const db = supabase()
  if (db) {
    const { error } = await db.from('sales_decision_cards').insert(cardToRow(card))
    if (error) throw new Error(error.message)
    return
  }
  const shape = load()
  shape.decisionCards[card.tenantId] = [...(shape.decisionCards[card.tenantId] ?? []), card]
  save(shape)
}

export async function updateDecisionCard(
  tenantId: string,
  id: string,
  patch: Partial<StoredDecisionCard>,
): Promise<StoredDecisionCard> {
  const db = supabase()
  if (db) {
    const full = cardToRow({ ...patch, tenantId, id } as StoredDecisionCard)
    const cols: Partial<DecisionCardRow> = {}
    if (patch.tab !== undefined) cols.tab = full.tab
    if (patch.kind !== undefined) cols.kind = full.kind
    if (patch.title !== undefined) cols.title = full.title
    if (patch.body !== undefined) cols.body = full.body
    if (patch.action !== undefined) cols.action = full.action
    if (patch.status !== undefined) cols.status = full.status
    if (patch.editNote !== undefined) cols.edit_note = full.edit_note
    if (patch.slot !== undefined) cols.slot = full.slot
    if (patch.decidedAt !== undefined) cols.decided_at = full.decided_at
    if (patch.decidedBy !== undefined) cols.decided_by = full.decided_by
    if (patch.result !== undefined) cols.result = full.result
    const { data, error } = await db
      .from('sales_decision_cards')
      .update(cols)
      .eq('tenant_id', tenantId)
      .eq('id', id)
      .select(CARD_COLUMNS)
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) throw new Error('That decision card no longer exists.')
    return rowToCard(data[0] as unknown as DecisionCardRow)
  }
  const shape = load()
  const list = shape.decisionCards[tenantId] ?? []
  const idx = list.findIndex((c) => c.id === id)
  if (idx < 0) throw new Error('That decision card no longer exists.')
  list[idx] = { ...list[idx], ...patch }
  shape.decisionCards[tenantId] = list
  save(shape)
  return list[idx]
}
