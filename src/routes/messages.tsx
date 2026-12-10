import { createFileRoute, redirect, useNavigate, useRouter } from '@tanstack/react-router'
import { Search, Send } from 'lucide-react'
import { useEffect, useState } from 'react'
import { conversationsFn, meFn, replyFn, threadFn } from '../server/functions'
import { when } from '../lib/format'

interface MessagesSearch {
  conversation?: string
  contactId?: string
}

export const Route = createFileRoute('/messages')({
  validateSearch: (s: Record<string, unknown>): MessagesSearch => ({
    conversation: typeof s.conversation === 'string' ? s.conversation : undefined,
    contactId: typeof s.contactId === 'string' ? s.contactId : undefined,
  }),
  beforeLoad: async () => {
    const me = await meFn()
    if (!me) throw redirect({ to: '/login' })
  },
  loaderDeps: ({ search }) => ({ contactId: search.contactId }),
  loader: async ({ deps }) => conversationsFn({ data: { contactId: deps.contactId } }),
  component: MessagesPage,
})

const CHANNEL_FILTERS: Array<{ label: string; value?: string }> = [
  { label: 'All' },
  { label: 'Texts', value: 'TYPE_SMS' },
  { label: 'Calls', value: 'TYPE_CALL' },
  { label: 'Email', value: 'TYPE_EMAIL' },
  { label: 'WhatsApp', value: 'TYPE_WHATSAPP' },
  { label: 'Facebook', value: 'TYPE_FACEBOOK' },
  { label: 'Instagram', value: 'TYPE_INSTAGRAM' },
]

function MessagesPage() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState<string | undefined>(undefined)
  const [list, setList] = useState(data.conversations)
  const [selectedId, setSelectedId] = useState<string | null>(search.conversation ?? null)
  const [thread, setThread] = useState<Awaited<ReturnType<typeof threadFn>> | null>(null)
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    setList(data.conversations)
    if (!selectedId && data.conversations.length > 0) setSelectedId(data.conversations[0].id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.conversations])

  useEffect(() => {
    let live = true
    if (!selectedId) {
      setThread(null)
      return
    }
    threadFn({ data: { conversationId: selectedId } })
      .then((t) => live && setThread(t))
      .catch(() => live && setThread({ messages: [] }))
    return () => {
      live = false
    }
  }, [selectedId])

  async function applyFilters(nextQuery: string, nextChannel: string | undefined) {
    const res = await conversationsFn({ data: { query: nextQuery || undefined, lastMessageType: nextChannel } })
    setList(res.conversations)
    if (res.conversations.length > 0) setSelectedId(res.conversations[0].id)
  }

  const selected = list.find((c) => c.id === selectedId) ?? null
  const allowlist = data.pilotSendAllowlist
  const canSend = !!selected?.contactId && (!allowlist || allowlist.includes(selected.contactId))

  return (
    <div>
      <h1 className="text-xl font-bold">Messages</h1>
      <p className="mb-4 text-sm text-steel">
        Every message sent and received on your account, across every channel. Nothing is hidden: if the system sent
        it, it is here.
      </p>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search size={15} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-steel" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && applyFilters(query, channel)}
            placeholder="Search a name or number, then Enter"
            className="w-72 rounded-lg border border-line bg-white py-2 pr-3 pl-8 text-sm outline-none focus:border-fuel"
          />
        </div>
        {CHANNEL_FILTERS.map((f) => (
          <button
            key={f.label}
            onClick={() => {
              setChannel(f.value)
              applyFilters(query, f.value)
            }}
            className={`rounded-full px-3 py-1.5 text-sm ${
              channel === f.value ? 'bg-midnight text-white' : 'border border-line bg-white'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <div className="max-h-[70vh] overflow-y-auto rounded-xl border border-line bg-white">
          {list.length === 0 && <p className="p-4 text-sm text-steel">No conversations match.</p>}
          {list.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                setSelectedId(c.id)
                navigate({ to: '/messages', search: { conversation: c.id } })
              }}
              className={`block w-full border-b border-line px-4 py-3 text-left transition hover:bg-soft ${
                c.id === selectedId ? 'bg-soft' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{c.contactName ?? 'Unknown'}</span>
                <span className="shrink-0 text-xs text-steel">{when(c.lastMessageDate)}</span>
              </div>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="rounded bg-midnight/5 px-1.5 py-0.5 text-[11px] font-medium text-midnight/70">
                  {(c.lastMessageType ?? '').replace('TYPE_', '').replace('_', ' ') || 'Message'}
                </span>
                <span className="truncate text-sm text-steel">{c.lastMessageBody ?? ''}</span>
                {c.unreadCount > 0 && (
                  <span className="ml-auto shrink-0 rounded-full bg-fuel px-1.5 py-0.5 text-[11px] font-bold text-white">
                    {c.unreadCount}
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>

        <div className="flex max-h-[70vh] flex-col rounded-xl border border-line bg-white">
          {!selected ? (
            <p className="p-4 text-sm text-steel">Pick a conversation to read the full thread.</p>
          ) : (
            <>
              <div className="border-b border-line px-4 py-3">
                <div className="font-semibold">{selected.contactName ?? 'Unknown'}</div>
                <div className="text-xs text-steel">Full record, in and out, across every channel on this account.</div>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
                {!thread && <p className="text-sm text-steel">Loading the thread…</p>}
                {thread?.messages.map((m) =>
                  m.isActivity ? (
                    <div key={m.id} className="py-0.5 text-center text-xs text-steel">
                      {m.body} · {when(m.dateAdded)}
                    </div>
                  ) : (
                    <div key={m.id} className={`flex ${m.direction === 'inbound' ? 'justify-start' : 'justify-end'}`}>
                      <div
                        className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap ${
                          m.direction === 'inbound' ? 'bg-soft text-midnight' : 'bg-midnight text-white'
                        }`}
                      >
                        <div>{m.body || '(attachment)'}</div>
                        <div className={`mt-1 text-[11px] ${m.direction === 'inbound' ? 'text-steel' : 'text-steel'}`}>
                          {m.channel} · {m.origin} · {when(m.dateAdded)}
                          {m.status ? ` · ${m.status}` : ''}
                        </div>
                      </div>
                    </div>
                  ),
                )}
              </div>
              <div className="border-t border-line p-3">
                {notice && <p className="mb-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">{notice}</p>}
                {error && <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
                {!canSend && allowlist && (
                  <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    Pilot note: sending from the dashboard is switched on for the test contact only, so nothing can be
                    sent to a real customer from here yet.
                  </p>
                )}
                <div className="flex gap-2">
                  <textarea
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    rows={2}
                    placeholder={canSend ? 'Write a reply…' : 'Replying is off for this conversation in the pilot'}
                    disabled={!canSend}
                    className="flex-1 rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-fuel disabled:bg-soft"
                  />
                  <button
                    disabled={!canSend || busy || !reply.trim()}
                    onClick={async () => {
                      if (!selected?.contactId) return
                      setBusy(true)
                      setError(null)
                      setNotice(null)
                      try {
                        await replyFn({ data: { contactId: selected.contactId, message: reply.trim() } })
                        setReply('')
                        setNotice('Sent. It will show in the thread marked Dashboard.')
                        const t = await threadFn({ data: { conversationId: selected.id } })
                        setThread(t)
                        router.invalidate()
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Send failed')
                      } finally {
                        setBusy(false)
                      }
                    }}
                    className="inline-flex items-center gap-1.5 self-end rounded-lg bg-fuel px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-fuel-dark disabled:opacity-50"
                  >
                    <Send size={15} /> Send
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
