import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { loginFn } from '../server/functions'

export const Route = createFileRoute('/login')({
  component: LoginPage,
})

function LoginPage() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <div className="flex min-h-screen items-center justify-center bg-midnight px-4">
      <form
        className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          try {
            await loginFn({ data: { email, password } })
            navigate({ to: '/' })
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Sign in failed')
          } finally {
            setBusy(false)
          }
        }}
      >
        <div className="mb-1 text-2xl font-extrabold tracking-tight text-midnight">
          Render<span className="text-fuel">Fuel</span> <span className="font-semibold text-steel">Sales</span>
        </div>
        <p className="mb-6 text-sm text-steel">Your jobs, messages and calls, without the clutter.</p>
        <label className="mb-4 block">
          <span className="mb-1 block text-sm font-medium">Email</span>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-lg border border-line px-3 py-2.5 outline-none focus:border-fuel"
            autoComplete="username"
          />
        </label>
        <label className="mb-5 block">
          <span className="mb-1 block text-sm font-medium">Password</span>
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-lg border border-line px-3 py-2.5 outline-none focus:border-fuel"
            autoComplete="current-password"
          />
        </label>
        {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-fuel py-2.5 font-semibold text-white transition hover:bg-fuel-dark disabled:opacity-60"
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="mt-6 text-center text-xs text-steel">Powered by RenderFuel</p>
      </form>
    </div>
  )
}
