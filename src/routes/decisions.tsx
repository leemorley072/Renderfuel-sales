import { createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { Check, Clock, Pencil, X } from 'lucide-react'
import { useState } from 'react'
import {
  approveDecisionFn,
  declineDecisionFn,
  decisionsFn,
  editDecisionFn,
  meFn,
  type DecisionViewCard,
} from '../server/functions'
import { when } from '../lib/format'

export const Route = createFileRoute('/decisions')({
  beforeLoad: async () => {
    const me = await meFn()
    if (!me) throw redirect({ to: '/login' })
  },
  loader: async () => decisionsFn(),
  component: DecisionsPage,
})

type Tab = 'sales' | 'ops'

function approveConsequence(card: DecisionViewCard): string {
  if (card.action.type === 'send_message') return 'Approving sends this message from your business number, straight away.'
  if (card.action.type === 'move_opportunity')
    return `Approving moves this job to ${card.action.stageName ?? 'the next stage'} and starts whatever follows from that.`
  return 'Approving tells the RenderFuel team to go ahead. They will update you once it is done.'
}

function DecisionsPage() {
  const data = Route.useLoaderData()
  const [tab, setTab] = useState<Tab>('sales')
  const due = data.due.filter((c) => c.tab === tab)
  const upcoming = data.upcoming.filter((c) => c.tab === tab)
  const decided = data.decided.filter((c) => c.tab === tab)
  const dueCount = (t: Tab) => data.due.filter((c) => c.tab === t).length

  return (
    <div>
      <h1 className="text-xl font-bold">Decisions</h1>
      <p className="mb-1 text-sm text-steel">
        Everything that needs your say, in one place. Nothing here goes out without your tap.
      </p>
      <p className="mb-5 flex items-center gap-1.5 text-sm text-steel">
        <Clock size={14} /> New decisions land at 06:00 and 18:00. Next batch: {when(data.nextSlot)}.
      </p>

      <div className="mb-5 flex gap-2">
        <TabButton
          active={tab === 'sales'}
          onClick={() => setTab('sales')}
          label="RenderFuel Sales decisions"
          count={dueCount('sales')}
        />
        <TabButton
          active={tab === 'ops'}
          onClick={() => setTab('ops')}
          label="RenderFuel Ops decisions"
          count={dueCount('ops')}
        />
      </div>

      {due.length === 0 && upcoming.length === 0 ? (
        <div className="rounded-xl border border-line bg-white p-6 text-sm text-steel">
          Nothing is waiting on you in this list. When the RenderFuel team prepares something that needs your
          decision, it lands here at 06:00 or 18:00.
        </div>
      ) : (
        <div className="space-y-3">
          {due.map((card) => (
            <DecisionCard key={card.id} card={card} />
          ))}
          {upcoming.map((card) => (
            <div key={card.id} className="rounded-xl border border-dashed border-line bg-white/60 p-4 opacity-80">
              <div className="mb-1 flex items-center justify-between gap-3">
                <span className="text-xs font-semibold tracking-wide text-steel uppercase">{card.kind}</span>
                <span className="text-xs text-steel">Lands {when(card.slot)}</span>
              </div>
              <div className="font-semibold">{card.title}</div>
              {card.body && <p className="mt-1 text-sm whitespace-pre-wrap text-midnight/70">{card.body}</p>}
            </div>
          ))}
        </div>
      )}

      {decided.length > 0 && (
        <>
          <h2 className="mt-8 mb-3 text-base font-semibold">Decided in the last day</h2>
          <div className="space-y-2">
            {decided.map((card) => (
              <div key={card.id} className="rounded-xl border border-line bg-white p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium">{card.title}</span>
                  <StatusBadge status={card.status} />
                </div>
                {card.result && <p className="mt-1 text-sm text-steel">{card.result}</p>}
                <p className="mt-1 text-xs text-steel">
                  {card.decidedBy} · {when(card.decidedAt)}
                </p>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function TabButton({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean
  onClick: () => void
  label: string
  count: number
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-lg px-3.5 py-2 text-sm font-medium transition ${
        active ? 'bg-midnight text-white' : 'border border-line bg-white text-midnight/70 hover:text-midnight'
      }`}
    >
      {label}
      {count > 0 && <span className="ml-2 rounded-full bg-fuel px-2 py-0.5 text-xs font-bold text-white">{count}</span>}
    </button>
  )
}

function StatusBadge({ status }: { status: DecisionViewCard['status'] }) {
  const styles: Record<string, string> = {
    done: 'bg-green-50 text-green-700',
    approved: 'bg-green-50 text-green-700',
    declined: 'bg-red-50 text-red-700',
    failed: 'bg-red-50 text-red-700',
    edit_requested: 'bg-amber-50 text-amber-700',
    pending: 'bg-soft text-steel',
  }
  const labels: Record<string, string> = {
    done: 'Done',
    approved: 'Approved',
    declined: 'Declined',
    failed: 'Failed',
    edit_requested: 'Edit sent back',
    pending: 'Waiting',
  }
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${styles[status] ?? styles.pending}`}>
      {labels[status] ?? status}
    </span>
  )
}

function DecisionCard({ card }: { card: DecisionViewCard }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState('')

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      router.invalidate()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <div className="mb-1 flex items-center justify-between gap-3">
        <span className="text-xs font-semibold tracking-wide text-steel uppercase">{card.kind}</span>
        <span className="text-xs text-steel">{when(card.createdAt)}</span>
      </div>
      <div className="font-semibold">{card.title}</div>
      {card.body && <p className="mt-1 mb-3 rounded-lg bg-soft px-3 py-2 text-sm whitespace-pre-wrap">{card.body}</p>}

      {card.status === 'edit_requested' ? (
        <p className="flex items-center gap-1.5 text-sm font-medium text-amber-700">
          <Pencil size={15} /> With Monty for a redraft. Your note: “{card.editNote}”
        </p>
      ) : (
        <>
          {editing ? (
            <div className="mb-2">
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                placeholder="What would you like changed?"
                className="mb-2 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-fuel"
              />
              <div className="flex gap-2">
                <button
                  disabled={busy || !note.trim()}
                  onClick={() => run(() => editDecisionFn({ data: { id: card.id, note: note.trim() } }))}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-fuel px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-fuel-dark disabled:opacity-50"
                >
                  <Pencil size={14} /> Send the edit back
                </button>
                <button
                  onClick={() => setEditing(false)}
                  className="rounded-lg border border-line px-3.5 py-2 text-sm"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                disabled={busy}
                onClick={() => run(() => approveDecisionFn({ data: { id: card.id } }))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-fuel px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-fuel-dark disabled:opacity-50"
              >
                <Check size={15} /> Approve
              </button>
              <button
                disabled={busy}
                onClick={() => setEditing(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3.5 py-2 text-sm"
              >
                <Pencil size={14} /> Suggest an edit
              </button>
              <button
                disabled={busy}
                onClick={() => run(() => declineDecisionFn({ data: { id: card.id } }))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3.5 py-2 text-sm text-midnight/70"
              >
                <X size={14} /> Decline
              </button>
            </div>
          )}
          <p className="mt-2 text-xs text-steel">{approveConsequence(card)}</p>
        </>
      )}
      {error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    </div>
  )
}
