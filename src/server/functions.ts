import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  getCallRecording,
  getSalesPipeline,
  getThread,
  listCalls,
  listConversations,
  listOpportunities,
  moveOpportunity,
  sendReply,
} from './ghl'
import {
  approveDecision,
  declineDecision,
  fileDecision,
  listDecisions,
  redraftDecision,
  requestDecisionEdit,
  type DecisionCard,
} from './decisions'
import { checkCredentials, clearSessionCookie, makeSessionCookie, readSession, requireTenant, setCookieHeader } from './session'

export type { CallLog, Opportunity } from './ghl'
import { dashboardSentIds, dismissCard, dismissedCardKeys, recordDashboardSend } from './store'
import { getTenant } from './tenants'

export const loginFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) => z.object({ email: z.string(), password: z.string() }).parse(d))
  .handler(async ({ data }) => {
    const session = checkCredentials(data.email, data.password)
    if (!session) throw new Error('Those details do not match. Check and try again.')
    setCookieHeader(makeSessionCookie(session.email, session.tenantId, session.role))
    return { tenantName: getTenant(session.tenantId).name }
  })

export const logoutFn = createServerFn({ method: 'POST' }).handler(async () => {
  setCookieHeader(clearSessionCookie())
  return { ok: true }
})

export const meFn = createServerFn({ method: 'GET' }).handler(async () => {
  const session = readSession()
  if (!session) return null
  const tenant = getTenant(session.tenantId)
  return { email: session.email, tenantId: tenant.id, tenantName: tenant.name, role: session.role }
})

/* ------------------------------------------------------------------ */
/* Decisions (approvals view): two tabs, Sales and Ops. See            */
/* src/server/decisions.ts for the model.                              */
/* ------------------------------------------------------------------ */

export type DecisionViewCard = DecisionCard

export const decisionsFn = createServerFn({ method: 'GET' }).handler(async () => {
  const { tenant } = requireTenant()
  const view = await listDecisions(tenant)
  return { ...view, tenantName: tenant.name }
})

export const approveDecisionFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) => z.object({ id: z.string() }).parse(d))
  .handler(async ({ data }) => {
    const { session, tenant } = requireTenant()
    const card = await approveDecision(tenant, data.id, session.email)
    return { card }
  })

export const declineDecisionFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) => z.object({ id: z.string() }).parse(d))
  .handler(async ({ data }) => {
    const { session, tenant } = requireTenant()
    const card = await declineDecision(tenant, data.id, session.email)
    return { card }
  })

export const editDecisionFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) => z.object({ id: z.string(), note: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const { session, tenant } = requireTenant()
    const card = await requestDecisionEdit(tenant, data.id, data.note, session.email)
    return { card }
  })

/** Operator only: Monty/Lee redraft a card after an edit suggestion. */
export const redraftDecisionFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) =>
    z.object({ id: z.string(), body: z.string().nullable().optional(), message: z.string().optional() }).parse(d),
  )
  .handler(async ({ data }) => {
    const { session, tenant } = requireTenant()
    if (session.role !== 'agency') throw new Error('Only the RenderFuel team can redraft a decision.')
    const card = await redraftDecision(tenant, data.id, { body: data.body, message: data.message })
    return { card }
  })

/** Operator only: file a new decision card for the client. */
export const fileDecisionFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) =>
    z
      .object({
        tab: z.enum(['sales', 'ops']),
        kind: z.string().min(1),
        title: z.string().min(1),
        body: z.string().nullable().optional(),
        action: z.union([
          z.object({ type: z.literal('send_message'), contactId: z.string(), message: z.string() }),
          z.object({
            type: z.literal('move_opportunity'),
            opportunityId: z.string(),
            stageId: z.string(),
            stageName: z.string().optional(),
          }),
          z.object({ type: z.literal('none') }),
        ]),
        slot: z.string().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { session, tenant } = requireTenant()
    if (session.role !== 'agency') throw new Error('Only the RenderFuel team can file a decision.')
    const card = await fileDecision(tenant, {
      tab: data.tab,
      kind: data.kind,
      title: data.title,
      body: data.body ?? null,
      action: data.action,
      slot: data.slot,
    })
    return { card }
  })

export interface InboxCard {
  key: string
  kind: 'reply' | 'attention'
  title: string
  body: string | null
  conversationId?: string
  contactId?: string | null
  opportunityId?: string
  when: string | null
}

function londonToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
}
function londonDay(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
}

export const todayFn = createServerFn({ method: 'GET' }).handler(async () => {
  const { tenant } = requireTenant()
  const [pipeline, opportunities, conversations, calls] = await Promise.all([
    getSalesPipeline(tenant),
    listOpportunities(tenant),
    listConversations(tenant, { limit: 100 }),
    listCalls(tenant).catch(() => []),
  ])
  const today = londonToday()
  const open = opportunities.filter((o) => o.status === 'open')
  const stats = {
    openJobs: open.length,
    pipelineValue: open.reduce((sum, o) => sum + (o.monetaryValue || 0), 0),
    newLeadsToday: opportunities.filter((o) => londonDay(o.createdAt) === today).length,
    waitingReplies: conversations.filter((c) => c.unreadCount > 0 && c.lastMessageDirection === 'inbound').length,
    callsToday: calls.filter((c) => londonDay(c.createdAt) === today).length,
  }

  const dismissed = await dismissedCardKeys(tenant.id)
  const cards: InboxCard[] = []
  for (const c of conversations) {
    if (c.unreadCount > 0 && c.lastMessageDirection === 'inbound') {
      const key = `reply:${c.id}:${c.lastMessageDate ?? ''}`
      if (!dismissed.has(key)) {
        cards.push({
          key,
          kind: 'reply',
          title: c.contactName ?? 'Customer',
          body: c.lastMessageBody,
          conversationId: c.id,
          contactId: c.contactId,
          when: c.lastMessageDate ? new Date(c.lastMessageDate).toISOString() : null,
        })
      }
    }
  }
  const exceptionStageIds = new Set(pipeline.stages.filter((s) => s.name === 'Technical exception').map((s) => s.id))
  for (const o of opportunities) {
    if (exceptionStageIds.has(o.pipelineStageId) && o.status === 'open') {
      const key = `attention:${o.id}:${o.updatedAt ?? ''}`
      if (!dismissed.has(key)) {
        cards.push({
          key,
          kind: 'attention',
          title: o.name,
          body: 'This job is sat at Technical exception and needs a human decision before it can move.',
          opportunityId: o.id,
          when: o.updatedAt,
        })
      }
    }
  }
  return { tenantName: tenant.name, stats, cards }
})

export const dismissCardFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) => z.object({ key: z.string() }).parse(d))
  .handler(async ({ data }) => {
    const { tenant } = requireTenant()
    await dismissCard(tenant.id, data.key)
    return { ok: true }
  })

export const boardFn = createServerFn({ method: 'GET' }).handler(async () => {
  const { tenant } = requireTenant()
  const [pipeline, opportunities] = await Promise.all([getSalesPipeline(tenant), listOpportunities(tenant)])
  return { pipeline, opportunities, stageHints: tenant.stageHints ?? {}, tenantName: tenant.name }
})

export const moveOpportunityFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) =>
    z.object({ opportunityId: z.string(), stageId: z.string(), status: z.string().optional() }).parse(d),
  )
  .handler(async ({ data }) => {
    const { tenant } = requireTenant()
    const updated = await moveOpportunity(tenant, data.opportunityId, data.stageId, data.status)
    return { opportunity: updated }
  })

export const conversationsFn = createServerFn({ method: 'GET' })
  .validator((d: unknown) =>
    z
      .object({
        query: z.string().optional(),
        lastMessageType: z.string().optional(),
        contactId: z.string().optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data }) => {
    const { tenant } = requireTenant()
    const conversations = await listConversations(tenant, {
      query: data.query || undefined,
      lastMessageType: data.lastMessageType || undefined,
      contactId: data.contactId || undefined,
      limit: 100,
    })
    return { conversations, pilotSendAllowlist: tenant.pilotSendAllowlist ?? null }
  })

export const threadFn = createServerFn({ method: 'GET' })
  .validator((d: unknown) => z.object({ conversationId: z.string() }).parse(d))
  .handler(async ({ data }) => {
    const { tenant } = requireTenant()
    const messages = await getThread(tenant, data.conversationId, await dashboardSentIds(tenant.id))
    return { messages }
  })

export const replyFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) => z.object({ contactId: z.string(), message: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const { tenant } = requireTenant()
    const result = await sendReply(tenant, data.contactId, data.message)
    await recordDashboardSend(tenant.id, result.messageId)
    return result
  })

export const callsFn = createServerFn({ method: 'GET' }).handler(async () => {
  const { tenant } = requireTenant()
  const calls = await listCalls(tenant)
  return { calls, tenantName: tenant.name }
})

export const recordingFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) => z.object({ messageId: z.string() }).parse(d))
  .handler(async ({ data }) => {
    const { tenant } = requireTenant()
    const url = await getCallRecording(tenant, data.messageId)
    return { url }
  })
