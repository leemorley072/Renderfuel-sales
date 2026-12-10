import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { Check, GripVertical, MessagesSquare, X } from 'lucide-react'
import { useState } from 'react'
import { boardFn, meFn, moveOpportunityFn, type Opportunity } from '../server/functions'
import { daysInStage, money } from '../lib/format'

export const Route = createFileRoute('/pipeline')({
  beforeLoad: async () => {
    const me = await meFn()
    if (!me) throw redirect({ to: '/login' })
  },
  loader: async () => boardFn(),
  component: PipelinePage,
})

function PipelinePage() {
  const data = Route.useLoaderData()
  const [opps, setOpps] = useState<Opportunity[]>(data.opportunities)
  const [dragId, setDragId] = useState<string | null>(null)
  const [overStage, setOverStage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [movedNote, setMovedNote] = useState<string | null>(null)

  const wonStage = data.pipeline.stages.find((s) => s.name === 'Won / Handover')
  const lostStage = data.pipeline.stages.find((s) => s.name === 'Lost')

  async function move(opp: Opportunity, stageId: string, status?: string) {
    if (opp.pipelineStageId === stageId && !status) return
    const before = opps
    setOpps((list) => list.map((o) => (o.id === opp.id ? { ...o, pipelineStageId: stageId, status: status ?? o.status } : o)))
    setBusy(true)
    setError(null)
    setMovedNote(null)
    try {
      const { opportunity } = await moveOpportunityFn({
        data: { opportunityId: opp.id, stageId, status },
      })
      setOpps((list) => list.map((o) => (o.id === opp.id ? opportunity : o)))
      const stageName = data.pipeline.stages.find((s) => s.id === stageId)?.name ?? 'new stage'
      setMovedNote(
        `${opp.name} moved to ${stageName}. It has landed in HighLevel, so anything built on that stage has started.`,
      )
    } catch (err) {
      setOpps(before)
      setError(err instanceof Error ? err.message : 'The move did not go through. The job is back where it was.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <h1 className="text-xl font-bold">Pipeline</h1>
      <p className="mb-4 text-sm text-steel">
        Drag a job to a new stage and it lands in HighLevel straight away, which starts whatever is built on that
        stage. This board and HighLevel are the same jobs, never two copies.
      </p>
      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {movedNote && <p className="mb-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">{movedNote}</p>}

      <div className="flex gap-3 overflow-x-auto pb-4">
        {data.pipeline.stages.map((stage) => {
          const cards = opps.filter((o) => o.pipelineStageId === stage.id)
          return (
            <div
              key={stage.id}
              onDragOver={(e) => {
                e.preventDefault()
                setOverStage(stage.id)
              }}
              onDragLeave={() => setOverStage((s) => (s === stage.id ? null : s))}
              onDrop={(e) => {
                e.preventDefault()
                setOverStage(null)
                const opp = opps.find((o) => o.id === dragId)
                if (opp) move(opp, stage.id)
                setDragId(null)
              }}
              className={`flex w-64 shrink-0 flex-col rounded-xl border bg-white ${
                overStage === stage.id ? 'border-fuel ring-2 ring-fuel/30' : 'border-line'
              }`}
            >
              <div className="border-b border-line px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{stage.name}</span>
                  <span className="rounded-full bg-soft px-2 py-0.5 text-xs font-medium text-steel">{cards.length}</span>
                </div>
                {data.stageHints[stage.name] && (
                  <p className="mt-1 text-[11px] leading-snug text-steel">{data.stageHints[stage.name]}</p>
                )}
              </div>
              <div className="min-h-24 flex-1 space-y-2 p-2">
                {cards.map((opp) => (
                  <div
                    key={opp.id}
                    draggable={!busy}
                    onDragStart={() => setDragId(opp.id)}
                    onDragEnd={() => setDragId(null)}
                    className={`rounded-lg border border-line bg-soft p-3 ${dragId === opp.id ? 'opacity-50' : ''}`}
                  >
                    <div className="flex items-start gap-1.5">
                      <GripVertical size={14} className="mt-0.5 shrink-0 cursor-grab text-steel" />
                      <div className="min-w-0">
                        <div className="text-sm leading-snug font-medium">{opp.name}</div>
                        {opp.contactName && <div className="mt-0.5 truncate text-xs text-steel">{opp.contactName}</div>}
                        <div className="mt-1.5 flex items-center gap-2 text-xs">
                          <span className="font-semibold">{money(opp.monetaryValue)}</span>
                          <span className="text-steel">{daysInStage(opp.updatedAt)} in stage</span>
                          {opp.status !== 'open' && (
                            <span className="rounded bg-midnight/5 px-1.5 py-0.5 font-medium">{opp.status}</span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="mt-2.5 flex gap-1.5">
                      {wonStage && opp.pipelineStageId !== wonStage.id && (
                        <button
                          disabled={busy}
                          onClick={() => move(opp, wonStage.id)}
                          className="inline-flex items-center gap-1 rounded-md bg-green-600 px-2 py-1 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          <Check size={12} /> Won
                        </button>
                      )}
                      {lostStage && opp.pipelineStageId !== lostStage.id && (
                        <button
                          disabled={busy}
                          onClick={() => move(opp, lostStage.id, 'lost')}
                          className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-2 py-1 text-xs font-medium disabled:opacity-50"
                        >
                          <X size={12} /> Lost
                        </button>
                      )}
                      {opp.contactId && (
                        <Link
                          to="/messages"
                          search={{ contactId: opp.contactId }}
                          className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-2 py-1 text-xs font-medium"
                        >
                          <MessagesSquare size={12} /> Messages
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
                {cards.length === 0 && <p className="px-1 py-2 text-xs text-steel">No jobs here. Drag one in.</p>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
