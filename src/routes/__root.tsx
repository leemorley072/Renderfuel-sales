import { HeadContent, Link, Outlet, Scripts, createRootRoute, useRouterState } from '@tanstack/react-router'
import { CalendarCheck, LayoutDashboard, ListChecks, MessagesSquare, PhoneCall, LogOut } from 'lucide-react'
import type { ReactNode } from 'react'
import { logoutFn, meFn } from '../server/functions'
import appCss from '../styles.css?url'

export const Route = createRootRoute({
  loader: async () => {
    try {
      return { me: await meFn() }
    } catch {
      return { me: null }
    }
  },
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'RenderFuel Sales' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  shellComponent: RootDocument,
  component: RootLayout,
})

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}

const NAV = [
  { to: '/', label: 'Today', icon: LayoutDashboard },
  { to: '/decisions', label: 'Decisions', icon: ListChecks },
  { to: '/messages', label: 'Messages', icon: MessagesSquare },
  { to: '/pipeline', label: 'Pipeline', icon: CalendarCheck },
  { to: '/calls', label: 'Calls', icon: PhoneCall },
] as const

function RootLayout() {
  const { me } = Route.useLoaderData()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const isLogin = pathname === '/login'

  if (isLogin || !me) {
    return <Outlet />
  }

  return (
    <div className="min-h-screen bg-soft">
      <header className="bg-midnight text-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-baseline gap-3">
            <span className="text-lg font-extrabold tracking-tight">
              Render<span className="text-fuel">Fuel</span> <span className="font-semibold text-steel">Sales</span>
            </span>
            <span className="hidden text-sm text-steel sm:inline">{me.tenantName}</span>
            {me.role === 'agency' && (
              <span className="hidden rounded-full bg-white/10 px-2 py-0.5 text-xs text-steel sm:inline">
                RenderFuel operator view
              </span>
            )}
          </div>
          <button
            className="flex items-center gap-1.5 text-sm text-steel transition hover:text-white"
            onClick={async () => {
              await logoutFn()
              window.location.href = '/login'
            }}
          >
            <LogOut size={15} /> Sign out
          </button>
        </div>
        <nav className="border-t border-white/10">
          <div className="mx-auto flex max-w-7xl gap-1 px-2">
            {NAV.map(({ to, label, icon: Icon }) => {
              const active = to === '/' ? pathname === '/' : pathname.startsWith(to)
              return (
                <Link
                  key={to}
                  to={to}
                  className={`flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition ${
                    active ? 'border-fuel text-white' : 'border-transparent text-steel hover:text-white'
                  }`}
                >
                  <Icon size={16} /> {label}
                </Link>
              )
            })}
          </div>
        </nav>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">
        <Outlet />
      </main>
      <footer className="pb-8 text-center text-xs text-steel">Powered by RenderFuel</footer>
    </div>
  )
}
