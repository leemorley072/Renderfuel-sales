import { randomUUID } from 'node:crypto'
import { moveOpportunity, sendReply } from './ghl'
import {
  addDecisionCard,
  getDecisionCard,
  listDecisionCards,
  recordDashboardSend,
  updateDecisionCard,
  type StoredDecisionCard,
} from './store'
import type { TenantConfig } from './tenants'

/**
 * Decision cards: the approvals view (spec, 14 Dec 2026).
 *
 * Monty prepares work for the client and files it here as a card. Cards
 * collect into two approval slots a day, 06:00 and 18:00 Europe/London;
 * the client opens the dashboard at those times and approves, declines or
 * suggests an edit. Approving a card with an executable action (send a
 * message, move a job) fires it straight away through HighLevel, under
 * the tenant's pilot send allowlist. Approving a decision-only card
 * records the decision for Monty to work. A decline is final: the card is
 * never re-presented. An edit suggestion sends the card back to Monty,
 * who redrafts it into the same slot if it is still open, else the next.
 *
 * Two tabs: "sales" cards come out of the HighLevel sub-account (quotes,
 * follow-ups, posts, bookings, price decisions); "ops" cards come out of
 * the Ops app (variations the lads flagged, close-down flags, sign-offs).
 * Until the Ops app feeds this store directly, Monty bridges Ops cards in
 * by hand, the same way he bridges HighLevel sub-accounts.
 */

export type DecisionCard = StoredDecisionCard

const TZ = 'Europe/London'

function tzOffsetMs(date: Date): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const parts: Record<string, string> = {}
  for (const p of dtf.formatToParts(date)) parts[p.type] = p.value
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  )
  return asUtc - Math.floor(date.getTime() / 1000) * 1000
}

/** UTC instant of a London wall-clock time on a given London date. */
function londonSlotUtc(year: number, month: number, day: number, hour: number): Date {
  const guess = Date.UTC(year, month - 1, day, hour, 0, 0)
  return new Date(guess - tzOffsetMs(new Date(guess)))
}

/** The next approval slot (06:00 or 18:00 London) strictly after `from`. */
export function nextSlot(from: Date = new Date()): Date {
  const dtf = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
  })
  const parts: Record<string, string> = {}
  for (const p of dtf.formatToParts(from)) parts[p.type] = p.value
  const y = Number(parts.year)
  const m = Number(parts.month)
  const d = Number(parts.day)
  const candidates = [
    londonSlotUtc(y, m, d, 6),
    londonSlotUtc(y, m, d, 18),
    londonSlotUtc(y, m, d + 1, 6),
  ]
  for (const c of candidates) if (c.getTime() > from.getTime()) return c
  return candidates[candidates.length - 1]
}

/** The slot a card filed now belongs to: the next 06:00 / 18:00. */
export function slotForNewCard(from: Date = new Date()): string {
  return nextSlot(from).toISOString()
}

export interface NewDecision {
  tab: 'sales' | 'ops'
  kind: string
  title: string
  body?: string | null
  action: StoredDecisionCard['action']
  slot?: string
}

export async function fileDecision(tenant: TenantConfig, input: NewDecision): Promise<DecisionCard> {
  const card: DecisionCard = {
    id: randomUUID(),
    tenantId: tenant.id,
    tab: input.tab,
    kind: input.kind,
    title: input.title,
    body: input.body ?? null,
    action: input.action,
    status: 'pending',
    editNote: null,
    slot: input.slot ?? slotForNewCard(),
    createdAt: new Date().toISOString(),
    decidedAt: null,
    decidedBy: null,
    result: null,
  }
  await addDecisionCard(card)
  return card
}

export interface DecisionsView {
  due: DecisionCard[]
  upcoming: DecisionCard[]
  decided: DecisionCard[]
  nextSlot: string
}

/**
 * What the approvals screen shows: cards whose slot has arrived and are
 * still waiting (due), cards filed for a later slot (upcoming), and
 * cards decided in the last 24 hours so the client can see outcomes.
 */
export async function listDecisions(tenant: TenantConfig): Promise<DecisionsView> {
  const now = Date.now()
  const all = await listDecisionCards(tenant.id)
  const waiting = all.filter((c) => c.status === 'pending' || c.status === 'edit_requested')
  return {
    due: waiting.filter((c) => new Date(c.slot).getTime() <= now),
    upcoming: waiting.filter((c) => new Date(c.slot).getTime() > now),
    decided: all.filter(
      (c) => c.decidedAt && now - new Date(c.decidedAt).getTime() < 24 * 60 * 60 * 1000,
    ),
    nextSlot: nextSlot().toISOString(),
  }
}

async function mustGet(tenant: TenantConfig, id: string): Promise<DecisionCard> {
  const card = await getDecisionCard(tenant.id, id)
  if (!card) throw new Error('That decision card no longer exists.')
  return card
}

/**
 * Approve a card. Executable actions fire through HighLevel immediately
 * (the pilot send allowlist still applies inside sendReply) and the card
 * is only marked done when HighLevel confirms. Decision-only cards are
 * marked approved for Monty to work.
 */
export async function approveDecision(
  tenant: TenantConfig,
  id: string,
  decidedBy: string,
): Promise<DecisionCard> {
  const card = await mustGet(tenant, id)
  if (card.status !== 'pending') throw new Error('That decision has already been dealt with.')
  const stamp = { decidedAt: new Date().toISOString(), decidedBy }
  try {
    if (card.action.type === 'send_message') {
      const sent = await sendReply(tenant, card.action.contactId, card.action.message)
      await recordDashboardSend(tenant.id, sent.messageId)
      return await updateDecisionCard(tenant.id, id, {
        ...stamp,
        status: 'done',
        result: 'Sent. You can see it in Messages.',
      })
    }
    if (card.action.type === 'move_opportunity') {
      const after = await moveOpportunity(tenant, card.action.opportunityId, card.action.stageId)
      return await updateDecisionCard(tenant.id, id, {
        ...stamp,
        status: 'done',
        result: `Done. The job now sits at ${card.action.stageName ?? 'the new stage'} (confirmed in HighLevel, stage ${after.pipelineStageId}).`,
      })
    }
    return await updateDecisionCard(tenant.id, id, {
      ...stamp,
      status: 'approved',
      result: 'Approved. Monty will action this and update you.',
    })
  } catch (err) {
    await updateDecisionCard(tenant.id, id, {
      ...stamp,
      status: 'failed',
      result: err instanceof Error ? err.message : 'The action failed.',
    })
    throw err
  }
}

/** Decline a card. Final: a declined card is never re-presented. */
export async function declineDecision(tenant: TenantConfig, id: string, decidedBy: string): Promise<DecisionCard> {
  const card = await mustGet(tenant, id)
  if (card.status !== 'pending') throw new Error('That decision has already been dealt with.')
  return await updateDecisionCard(tenant.id, id, {
    status: 'declined',
    decidedAt: new Date().toISOString(),
    decidedBy,
    result: 'Declined. This will not be actioned or shown again.',
  })
}

/** Send a card back to Monty with an edit suggestion. */
export async function requestDecisionEdit(
  tenant: TenantConfig,
  id: string,
  note: string,
  decidedBy: string,
): Promise<DecisionCard> {
  const card = await mustGet(tenant, id)
  if (card.status !== 'pending') throw new Error('That decision has already been dealt with.')
  if (!note.trim()) throw new Error('Say what you would like changed.')
  return await updateDecisionCard(tenant.id, id, {
    status: 'edit_requested',
    editNote: note.trim(),
    decidedBy,
    result: 'Sent back to Monty to redraft.',
  })
}

/**
 * Monty redrafts a card after an edit suggestion: new wording in, status
 * back to pending. The card keeps its slot if that slot is still open
 * (its time has arrived and it has not been superseded); a card whose
 * slot is still in the future keeps it too. Either way the slot does not
 * move backwards.
 */
export async function redraftDecision(
  tenant: TenantConfig,
  id: string,
  patch: { body?: string | null; message?: string },
): Promise<DecisionCard> {
  const card = await mustGet(tenant, id)
  if (card.status !== 'edit_requested') throw new Error('That card is not waiting on a redraft.')
  const action =
    card.action.type === 'send_message' && patch.message
      ? { ...card.action, message: patch.message }
      : card.action
  return await updateDecisionCard(tenant.id, id, {
    body: patch.body !== undefined ? patch.body : card.body,
    action,
    status: 'pending',
    editNote: null,
    result: null,
  })
}
