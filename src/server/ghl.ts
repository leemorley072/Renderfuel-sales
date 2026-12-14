import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { TenantConfig } from './tenants'

/**
 * HighLevel access for RenderFuel Sales.
 *
 * One interface, two transports:
 *  - "cli": pilot/dev transport on the RenderFuel VM. Shells out to the
 *    authenticated /opt/hatch/bin/ghl bridge (the same connection Monty
 *    uses day to day). This is how the pilot runs against live data here.
 *    It cannot work in AI Studio hosting.
 *  - "api": production transport. Calls the HighLevel REST API directly
 *    with a per-location Private Integration token held server-side.
 *    This is the transport the AI Studio deployment uses.
 *
 * HighLevel stays the only source of truth: every function reads or writes
 * GHL live. Nothing CRM-shaped is stored in the app.
 */

export interface GhlParams {
  path?: Record<string, string>
  query?: Record<string, string | number>
  body?: Record<string, unknown>
}

const API_BASE = 'https://services.leadconnectorhq.com'

/** operationId -> REST route, for the production transport. */
const API_ROUTES: Record<string, { method: string; path: string }> = {
  'get-pipelines': { method: 'GET', path: '/opportunities/pipelines' },
  'search-opportunity': { method: 'GET', path: '/opportunities/search' },
  'get-opportunity': { method: 'GET', path: '/opportunities/{id}' },
  'create-opportunity': { method: 'POST', path: '/opportunities/' },
  'update-opportunity': { method: 'PUT', path: '/opportunities/{id}' },
  'search-conversation': { method: 'GET', path: '/conversations/search' },
  'get-conversation': { method: 'GET', path: '/conversations/{conversationId}' },
  'get-messages': { method: 'GET', path: '/conversations/{conversationId}/messages' },
  'send-a-new-message': { method: 'POST', path: '/conversations/messages' },
  'get-call-logs': { method: 'GET', path: '/voice-ai/dashboard/call-logs' },
  getCallLog: { method: 'GET', path: '/voice-ai/dashboard/call-logs/{callId}' },
  'get-message-recording': {
    method: 'GET',
    path: '/conversations/messages/{messageId}/locations/{locationId}/recording',
  },
  'get-contact': { method: 'GET', path: '/contacts/{contactId}' },
}

function transportKind(): string {
  return (process.env.GHL_TRANSPORT || 'cli').toLowerCase()
}

function unwrapCli(stdout: string): unknown {
  const outer = JSON.parse(stdout)
  if (!outer.ok) throw new Error(`HighLevel bridge error: ${stdout.slice(0, 400)}`)
  const text = outer.result?.content?.[0]?.text
  if (!text) throw new Error('Empty response from HighLevel bridge')
  const inner = JSON.parse(text)
  if (inner.success === false) {
    const msg = inner.data?.message || inner.data?.error || 'HighLevel request failed'
    throw new Error(Array.isArray(msg) ? msg.join('; ') : String(msg))
  }
  return inner.data ?? inner
}

async function viaCli(
  locationId: string,
  operationId: string,
  params: GhlParams,
  idempotencyKey?: string,
): Promise<unknown> {
  const args = [
    'execute-operation',
    '--operation-id',
    operationId,
    '--location-id',
    locationId,
    '--params-json',
    JSON.stringify(params),
  ]
  if (idempotencyKey) args.push('--idempotency-key', idempotencyKey)
  const stdout = await new Promise<string>((resolve, reject) => {
    // The bridge is usually seconds but has taken 6+ minutes on a slow
    // send (14 Dec 2026); a short timeout kills calls whose outcome is
    // then unknown, so allow generous time.
    execFile('/opt/hatch/bin/ghl', args, { timeout: 600_000, maxBuffer: 16 * 1024 * 1024 }, (err, out, stderr) => {
      if (err) reject(new Error(`ghl ${operationId} failed: ${stderr || err.message}`))
      else resolve(out)
    })
  })
  return unwrapCli(stdout)
}

function tokenFor(locationId: string): string {
  const specific = process.env[`GHL_TOKEN_${locationId}`]
  const token = specific || process.env.GHL_API_TOKEN
  if (!token) {
    throw new Error(
      `No HighLevel API token configured for location ${locationId}. ` +
        'Create a Private Integration for the location and set GHL_TOKEN_<LOCATION_ID>.',
    )
  }
  return token
}

async function viaApi(
  locationId: string,
  operationId: string,
  params: GhlParams,
  idempotencyKey?: string,
): Promise<unknown> {
  const route = API_ROUTES[operationId]
  if (!route) throw new Error(`No REST route mapped for operation ${operationId}`)
  let path = route.path
  for (const [k, v] of Object.entries(params.path ?? {})) {
    path = path.replace(`{${k}}`, encodeURIComponent(v))
  }
  const qs = new URLSearchParams()
  qs.set('locationId', locationId)
  for (const [k, v] of Object.entries(params.query ?? {})) qs.set(k, String(v))
  const headers: Record<string, string> = {
    Authorization: `Bearer ${tokenFor(locationId)}`,
    Version: '2021-07-28',
    Accept: 'application/json',
  }
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
  const init: RequestInit = { method: route.method, headers }
  if (params.body && route.method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(params.body)
  }
  const res = await fetch(`${API_BASE}${path}?${qs.toString()}`, init)
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    throw new Error(`HighLevel ${operationId} failed (${res.status}): ${JSON.stringify(json).slice(0, 400)}`)
  }
  return json
}

export async function ghl(
  locationId: string,
  operationId: string,
  params: GhlParams = {},
  opts: { write?: boolean } = {},
): Promise<unknown> {
  const key = opts.write ? randomUUID() : undefined
  return transportKind() === 'api'
    ? viaApi(locationId, operationId, params, key)
    : viaCli(locationId, operationId, params, key)
}

/* ------------------------------------------------------------------ */
/* Typed service layer used by the screens                             */
/* ------------------------------------------------------------------ */

export interface Stage {
  id: string
  name: string
  position: number
}
export interface Pipeline {
  id: string
  name: string
  stages: Stage[]
}
export interface Opportunity {
  id: string
  name: string
  pipelineId: string
  pipelineStageId: string
  status: string
  monetaryValue: number
  contactId: string | null
  contactName: string | null
  createdAt: string | null
  updatedAt: string | null
}

function asRecord(v: unknown): Record<string, unknown> {
  return (v ?? {}) as Record<string, unknown>
}

export async function getSalesPipeline(tenant: TenantConfig): Promise<Pipeline> {
  const data = asRecord(await ghl(tenant.locationId, 'get-pipelines'))
  const pipelines = (data.pipelines ?? []) as Array<Record<string, unknown>>
  const p = pipelines.find((x) => x.id === tenant.salesPipelineId)
  if (!p) throw new Error(`Sales pipeline ${tenant.salesPipelineId} not found for tenant ${tenant.id}`)
  const stages = ((p.stages ?? []) as Array<Record<string, unknown>>)
    .map((s) => ({ id: String(s.id), name: String(s.name), position: Number(s.position ?? 0) }))
    .sort((a, b) => a.position - b.position)
  return { id: String(p.id), name: String(p.name), stages }
}

export async function listOpportunities(tenant: TenantConfig): Promise<Opportunity[]> {
  const data = asRecord(
    await ghl(tenant.locationId, 'search-opportunity', {
      query: { pipelineId: tenant.salesPipelineId, limit: 100 },
    }),
  )
  const opps = (data.opportunities ?? []) as Array<Record<string, unknown>>
  return opps.map((o) => {
    const contact = asRecord(o.contact)
    return {
      id: String(o.id),
      name: String(o.name ?? 'Untitled job'),
      pipelineId: String(o.pipelineId),
      pipelineStageId: String(o.pipelineStageId),
      status: String(o.status ?? 'open'),
      monetaryValue: Number(o.monetaryValue ?? 0),
      contactId: (o.contactId as string) ?? (contact.id as string) ?? null,
      contactName: (contact.name as string) ?? null,
      createdAt: (o.createdAt as string) ?? (o.dateAdded as string) ?? null,
      updatedAt: (o.updatedAt as string) ?? (o.dateUpdated as string) ?? null,
    }
  })
}

export async function getOpportunity(tenant: TenantConfig, id: string): Promise<Opportunity> {
  const data = asRecord(await ghl(tenant.locationId, 'get-opportunity', { path: { id } }))
  const o = asRecord(data.opportunity ?? data)
  const contact = asRecord(o.contact)
  return {
    id: String(o.id),
    name: String(o.name ?? 'Untitled job'),
    pipelineId: String(o.pipelineId),
    pipelineStageId: String(o.pipelineStageId),
    status: String(o.status ?? 'open'),
    monetaryValue: Number(o.monetaryValue ?? 0),
    contactId: (o.contactId as string) ?? (contact.id as string) ?? null,
    contactName: (contact.name as string) ?? null,
    createdAt: (o.createdAt as string) ?? null,
    updatedAt: (o.updatedAt as string) ?? null,
  }
}

/**
 * Move an opportunity to a new stage. Sends the FULL body (the update only
 * applies reliably that way) under a fresh idempotency key, then reads the
 * opportunity back and only reports success when GHL shows the new stage.
 * Landing in the new stage is what fires that stage's automations in GHL.
 */
export async function moveOpportunity(
  tenant: TenantConfig,
  opportunityId: string,
  targetStageId: string,
  targetStatus?: string,
): Promise<Opportunity> {
  const current = await getOpportunity(tenant, opportunityId)
  await ghl(
    tenant.locationId,
    'update-opportunity',
    {
      path: { id: opportunityId },
      body: {
        name: current.name,
        pipelineId: current.pipelineId,
        pipelineStageId: targetStageId,
        status: targetStatus ?? current.status,
        monetaryValue: current.monetaryValue,
      },
    },
    { write: true },
  )
  const after = await getOpportunity(tenant, opportunityId)
  if (after.pipelineStageId !== targetStageId) {
    throw new Error('HighLevel did not confirm the stage move. The job was left where it was.')
  }
  return after
}

export interface Conversation {
  id: string
  contactId: string | null
  contactName: string | null
  type: string | null
  lastMessageType: string | null
  lastMessageDirection: string | null
  lastMessageBody: string | null
  lastMessageDate: number | null
  unreadCount: number
}

export async function listConversations(
  tenant: TenantConfig,
  opts: { query?: string; lastMessageType?: string; contactId?: string; limit?: number } = {},
): Promise<Conversation[]> {
  const query: Record<string, string | number> = {
    limit: opts.limit ?? 100,
    sortBy: 'last_message_date',
    sort: 'desc',
  }
  if (opts.query) query.query = opts.query
  if (opts.lastMessageType) query.lastMessageType = opts.lastMessageType
  if (opts.contactId) query.contactId = opts.contactId
  const data = asRecord(await ghl(tenant.locationId, 'search-conversation', { query }))
  const convs = (data.conversations ?? []) as Array<Record<string, unknown>>
  return convs.map((c) => ({
    id: String(c.id),
    contactId: (c.contactId as string) ?? null,
    contactName: (c.contactName as string) ?? (asRecord(c.contact).name as string) ?? null,
    type: (c.type as string) ?? null,
    lastMessageType: (c.lastMessageType as string) ?? null,
    lastMessageDirection: (c.lastMessageDirection as string) ?? null,
    lastMessageBody: (c.lastMessageBody as string) ?? null,
    lastMessageDate: typeof c.lastMessageDate === 'number' ? c.lastMessageDate : null,
    unreadCount: Number(c.unreadCount ?? 0),
  }))
}

export interface Message {
  id: string
  type: number
  direction: string | null
  body: string | null
  source: string | null
  status: string | null
  dateAdded: string | null
  /** How it was sent: Dashboard | Automation | GHL | the raw GHL source. */
  origin: string
  channel: string
  isActivity: boolean
}

const TYPE_CHANNELS: Record<number, string> = {
  1: 'Call',
  2: 'Text',
  3: 'Email',
  4: 'WhatsApp',
  5: 'Facebook',
  6: 'Google',
  7: 'Instagram',
  27: 'Activity',
  28: 'Activity',
  29: 'Activity',
  30: 'Activity',
  31: 'Activity',
}

export function decorateMessage(raw: Record<string, unknown>, dashboardSentIds: Set<string>): Message {
  const id = String(raw.id)
  const type = Number(raw.type ?? 0)
  const source = (raw.source as string) ?? null
  let origin = 'GHL'
  if (dashboardSentIds.has(id)) origin = 'Dashboard'
  else if (source === 'workflow') origin = 'Automation'
  else if (source) origin = source === 'app' ? 'GHL' : source
  if (raw.direction === 'inbound') origin = 'Customer'
  return {
    id,
    type,
    direction: (raw.direction as string) ?? null,
    body: (raw.body as string) ?? null,
    source,
    status: (raw.status as string) ?? null,
    dateAdded: (raw.dateAdded as string) ?? null,
    origin,
    channel: TYPE_CHANNELS[type] ?? 'Message',
    isActivity: TYPE_CHANNELS[type] === 'Activity',
  }
}

export async function getThread(
  tenant: TenantConfig,
  conversationId: string,
  dashboardSentIds: Set<string>,
): Promise<Message[]> {
  const data = asRecord(
    await ghl(tenant.locationId, 'get-messages', {
      path: { conversationId },
      query: { limit: 100 },
    }),
  )
  const nested = asRecord(data.messages)
  const msgs = (Array.isArray(data.messages) ? data.messages : (nested.messages ?? [])) as Array<
    Record<string, unknown>
  >
  return msgs
    .map((m) => decorateMessage(m, dashboardSentIds))
    .sort((a, b) => String(a.dateAdded).localeCompare(String(b.dateAdded)))
}

/**
 * Send a reply through HighLevel. PILOT SAFETY: when the tenant carries a
 * pilotSendAllowlist, sends to any other contact are refused here, on the
 * server, before anything reaches HighLevel.
 */
export async function sendReply(
  tenant: TenantConfig,
  contactId: string,
  message: string,
): Promise<{ conversationId: string; messageId: string }> {
  if (tenant.pilotSendAllowlist && !tenant.pilotSendAllowlist.includes(contactId)) {
    throw new Error(
      'Pilot safety: sending is limited to the test contact while this tenant is in pilot. Nothing was sent.',
    )
  }
  const data = asRecord(
    await ghl(
      tenant.locationId,
      'send-a-new-message',
      { body: { type: 'SMS', contactId, message } },
      { write: true },
    ),
  )
  const conversationId = String(data.conversationId ?? '')
  const messageId = String(data.messageId ?? '')
  // Verify by read-back, never by the send call's own return: HighLevel
  // accepts the send (201) even when delivery then fails, for example
  // when the location has no working phone number (Rosewoods, 14 Dec
  // 2026: sends showed status "failed" in the thread). Poll the thread
  // briefly; a "failed" status means nothing reached the customer, so
  // the send is reported as failed, not sent.
  if (conversationId && messageId) {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 8_000))
      try {
        const thread = asRecord(
          await ghl(tenant.locationId, 'get-messages', {
            path: { conversationId },
            query: { limit: 50 },
          }),
        )
        const nested = asRecord(thread.messages)
        const msgs = (Array.isArray(thread.messages) ? thread.messages : (nested.messages ?? [])) as Array<
          Record<string, unknown>
        >
        const mine = msgs.find((m) => String(m.id) === messageId)
        if (mine) {
          if (String(mine.status ?? '') === 'failed') {
            throw new Error(
              'The message was not delivered. HighLevel shows it as failed in the thread, so nothing reached the customer. This account may not have a working phone number yet.',
            )
          }
          break
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('The message was not delivered')) throw err
        /* read-back hiccup: keep polling, the send itself already landed */
      }
    }
  }
  return { conversationId, messageId }
}

export interface CallLog {
  id: string
  agentId: string | null
  contactId: string | null
  fromNumber: string | null
  createdAt: string | null
  durationSeconds: number
  summary: string | null
  transcript: string | null
  messageId: string | null
  answeredBy: string
}

export async function listCalls(tenant: TenantConfig): Promise<CallLog[]> {
  const locationId = tenant.voiceLocationId ?? tenant.locationId
  const query: Record<string, string | number> = { page: 1, pageSize: 50 }
  if (tenant.voiceAgentId) query.agentId = tenant.voiceAgentId
  const data = asRecord(await ghl(locationId, 'get-call-logs', { query }))
  const logs = (data.callLogs ?? []) as Array<Record<string, unknown>>
  return logs
    .map((l) => ({
      id: String(l.id),
      agentId: (l.agentId as string) ?? null,
      contactId: (l.contactId as string) ?? null,
      fromNumber: (l.fromNumber as string) ?? null,
      createdAt: (l.createdAt as string) ?? null,
      durationSeconds: Number(l.duration ?? 0),
      summary: (l.summary as string) ?? null,
      transcript: (l.transcript as string) ?? null,
      messageId: (l.messageId as string) ?? null,
      answeredBy: l.agentId ? 'Phone agent' : 'Person',
    }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

/** Recording URL for a call's conversation message, when HighLevel has one. */
export async function getCallRecording(tenant: TenantConfig, messageId: string): Promise<string | null> {
  const locationId = tenant.voiceLocationId ?? tenant.locationId
  try {
    const data = asRecord(
      await ghl(locationId, 'get-message-recording', { path: { messageId, locationId } }),
    )
    const url = (data.url as string) ?? (data.recordingUrl as string) ?? null
    return url
  } catch {
    return null
  }
}
