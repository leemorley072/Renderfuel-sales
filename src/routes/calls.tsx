import { createFileRoute, redirect } from '@tanstack/react-router'
import { ChevronDown, ChevronUp, PhoneCall, Play } from 'lucide-react'
import { useState } from 'react'
import { callsFn, meFn, recordingFn, type CallLog } from '../server/functions'
import { duration, when } from '../lib/format'

export const Route = createFileRoute('/calls')({
  beforeLoad: async () => {
    const me = await meFn()
    if (!me) throw redirect({ to: '/login' })
  },
  loader: async () => callsFn(),
  component: CallsPage,
})

function CallsPage() {
  const data = Route.useLoaderData()
  return (
    <div>
      <h1 className="text-xl font-bold">Calls</h1>
      <p className="mb-4 text-sm text-steel">
        Every call the phone agent answered on your numbers, with the summary of what was said.
      </p>
      {data.calls.length === 0 ? (
        <div className="rounded-xl border border-line bg-white p-6 text-sm text-steel">
          No calls yet. When a call comes in on your number, it will show here with its summary.
        </div>
      ) : (
        <div className="space-y-3">
          {data.calls.map((call) => (
            <CallCard key={call.id} call={call} />
          ))}
        </div>
      )}
    </div>
  )
}

function CallCard({ call }: { call: CallLog }) {
  const [open, setOpen] = useState(false)
  const [recording, setRecording] = useState<string | null>(null)
  const [recordingNote, setRecordingNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="flex items-center gap-2 font-semibold">
          <PhoneCall size={16} className="text-fuel" /> {call.fromNumber ?? 'Unknown number'}
        </span>
        <span className="text-sm text-steel">{when(call.createdAt)}</span>
        <span className="text-sm text-steel">{duration(call.durationSeconds)}</span>
        <span className="rounded bg-midnight/5 px-2 py-0.5 text-xs font-medium">{call.answeredBy}</span>
        <button onClick={() => setOpen((v) => !v)} className="ml-auto inline-flex items-center gap-1 text-sm text-steel hover:text-midnight">
          {open ? (
            <>
              Hide <ChevronUp size={14} />
            </>
          ) : (
            <>
              Summary <ChevronDown size={14} />
            </>
          )}
        </button>
      </div>
      {call.summary && <p className="mt-2 line-clamp-2 text-sm text-midnight/80">{call.summary}</p>}
      {open && (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          {call.summary && (
            <div>
              <div className="mb-1 text-xs font-semibold tracking-wide text-steel uppercase">Summary</div>
              <p className="text-sm whitespace-pre-wrap">{call.summary}</p>
            </div>
          )}
          {call.transcript && (
            <div>
              <div className="mb-1 text-xs font-semibold tracking-wide text-steel uppercase">Transcript</div>
              <p className="max-h-64 overflow-y-auto rounded-lg bg-soft p-3 text-sm whitespace-pre-wrap">{call.transcript}</p>
            </div>
          )}
          {call.messageId && (
            <div>
              {!recording ? (
                <button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      const { url } = await recordingFn({ data: { messageId: call.messageId! } })
                      if (url) setRecording(url)
                      else setRecordingNote('No recording is available for this call.')
                    } catch {
                      setRecordingNote('No recording is available for this call.')
                    } finally {
                      setBusy(false)
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm disabled:opacity-50"
                >
                  <Play size={14} /> {busy ? 'Getting the recording…' : 'Play the recording'}
                </button>
              ) : (
                <audio controls src={recording} className="w-full max-w-md" />
              )}
              {recordingNote && <p className="mt-1 text-xs text-steel">{recordingNote}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
