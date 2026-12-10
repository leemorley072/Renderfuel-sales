import { createFileRoute, Link, redirect, useRouter } from '@tanstack/react-router'
import { AlertTriangle, ArrowRight, Check, Pencil, PhoneCall, PoundSterling, Reply, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { dismissCardFn, meFn, replyFn, todayFn, type InboxCard } from '../server/functions'
import { money, when } from '../lib/format'

export const Route = createFileRoute('/')({
  beforeLoad: async () => {
    const me = await meFn()
    if (!me) throw redirect({ to: '/login' })
  },
  loader: async () => todayFn(),
  component: TodayPage,
})

function TodayPage() {
  const data = Route.useLoaderData()
  const { stats, cards } = data
  return (
    <div>
      <h1 className="text-xl font-bold">Today at {data.tenantName}</h1>
      <p className="mb-5 text-sm text-steel">Everything that needs you is below. Everything else is already handled.</p>

      <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open jobs" value={String(stats.openJobs)} />
        <Stat label="Pipeline value" value={money(stats.pipelineValue)} icon={<PoundSterling size={16} />} />
        <Stat label="New leads today" value={String(stats.newLeadsToday)} />
        <Stat label="Calls today" value={String(stats.callsToday)} icon={<PhoneCall size={16} />} />
      </div>

      <h2 className="mb-3 text-base font-semibold">
        Decisions waiting {cards.length > 0 && <span className="text-fuel">({cards.length})</span>}
      </h2>
      {cards.length === 0 ? (
        <div className="rounded-xl border border-line bg-white p-6 text-sm text-steel">
          Nothing is waiting on you. New customer messages that need a reply will land here.
        </div>
      ) : (
        <div className="space-y-3">
          {cards.map((card) => (
            <DecisionCard key={card.key} card={card} />
          ))}
        </div>
      )}
    </div>
  )
}

function Stat({ label, value, icon }: { label: string; value: string; icon?: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <div className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-steel uppercase">
        {icon}
        {label}
      </div>
      <div className="mt-1 text-2xl font-bold">{value}</div>
    </div>
  )
}

function DecisionCard({ card }: { card: InboxCard }) {
  const router = useRouter()
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  if (card.kind === 'attention') {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
        <AlertTriangle className="mt-0.5 shrink-0 text-amber-500" size={18} />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{card.title}</div>
          <p className="text-sm text-midnight/70">{card.body}</p>
          <div className="mt-2 flex gap-2">
            <Link
              to="/pipeline"
              className="inline-flex items-center gap-1 rounded-lg bg-midnight px-3 py-1.5 text-sm font-medium text-white"
            >
              Open in pipeline <ArrowRight size={14} />
            </Link>
            <button
              className="rounded-lg border border-line bg-white px-3 py-1.5 text-sm"
              onClick={async () => {
                await dismissCardFn({ data: { key: card.key } })
                router.invalidate()
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    )
  }

  // Reply card
  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <div className="mb-1 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-semibold">
          <Reply size={16} className="text-fuel" /> {card.title}
        </div>
        <span className="text-xs text-steel">{when(card.when)}</span>
      </div>
      <p className="mb-3 rounded-lg bg-soft px-3 py-2 text-sm whitespace-pre-wrap">{card.body || '(no text)'}</p>
      {sent ? (
        <p className="flex items-center gap-1.5 text-sm font-medium text-green-700">
          <Check size={16} /> Reply sent. It is in Messages if you want to see it land.
        </p>
      ) : (
        <>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={() => setEditing(true)}
            rows={editing ? 4 : 2}
            placeholder="Type the reply…"
            className="mb-2 w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-fuel"
          />
          {error && <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              disabled={busy || !draft.trim()}
              onClick={async () => {
                if (!card.contactId) return
                setBusy(true)
                setError(null)
                try {
                  await replyFn({ data: { contactId: card.contactId, message: draft.trim() } })
                  setSent(true)
                  router.invalidate()
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Send failed')
                } finally {
                  setBusy(false)
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-fuel px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-fuel-dark disabled:opacity-50"
            >
              <Check size={15} /> Approve and send
            </button>
            <button
              onClick={() => setEditing((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3.5 py-2 text-sm"
            >
              <Pencil size={14} /> {editing ? 'Editing' : 'Edit'}
            </button>
            <button
              disabled={busy}
              onClick={async () => {
                await dismissCardFn({ data: { key: card.key } })
                router.invalidate()
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3.5 py-2 text-sm text-midnight/70"
            >
              <X size={14} /> Decline
            </button>
            {card.conversationId && (
              <Link
                to="/messages"
                search={{ conversation: card.conversationId }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-sm text-steel underline-offset-2 hover:underline"
              >
                See the full thread
              </Link>
            )}
          </div>
          <p className="mt-2 text-xs text-steel">Approving sends the reply as a text from your business number, straight away.</p>
        </>
      )}
    </div>
  )
}
