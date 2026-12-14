import { createHmac, timingSafeEqual } from 'node:crypto'
import { getRequest, setResponseHeader } from '@tanstack/react-start/server'
import { getTenant, type TenantConfig } from './tenants'

/**
 * Pilot login: per-user logins checked against env credentials, carried
 * in a signed cookie. Each login is locked to one tenant; a login with
 * role "agency" is Lee's operator login and sees its tenant exactly as
 * the client sees it. A login can be created in an invite-pending state
 * (DISABLED=1, no password): the account exists, but nobody can sign in
 * until the invite is sent and the password is set. In the Studio
 * deployment this is replaced by Supabase Auth with tenant-scoped users,
 * exactly like the Ops app; the route guards below stay the same shape
 * (a session resolves to a tenant, and every server function works only
 * inside that tenant).
 */
export interface Session {
  email: string
  tenantId: string
  role: 'owner' | 'agency'
}

const COOKIE = 'rfs_session'
const MAX_AGE = 60 * 60 * 24 * 14

function secret(): string {
  return process.env.SESSION_SECRET || 'dev-secret-change-me'
}

function sign(payload: string): string {
  return createHmac('sha256', secret()).update(payload).digest('base64url')
}

export function makeSessionCookie(email: string, tenantId: string, role: Session['role'] = 'owner'): string {
  const payload = Buffer.from(
    JSON.stringify({ email, tenantId, role, exp: Date.now() + MAX_AGE * 1000 }),
  ).toString('base64url')
  const value = `${payload}.${sign(payload)}`
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}`
}

export function clearSessionCookie(): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}

export function readSession(): Session | null {
  try {
    const cookie = getRequest().headers.get('cookie') ?? ''
    const match = cookie.split(';').map((s) => s.trim()).find((s) => s.startsWith(`${COOKIE}=`))
    if (!match) return null
    const value = match.slice(COOKIE.length + 1)
    const [payload, sig] = value.split('.')
    if (!payload || !sig) return null
    const expected = sign(payload)
    if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Session & { exp: number }
    if (parsed.exp < Date.now()) return null
    return { email: parsed.email, tenantId: parsed.tenantId, role: parsed.role === 'agency' ? 'agency' : 'owner' }
  } catch {
    return null
  }
}

export function requireTenant(): { session: Session; tenant: TenantConfig } {
  const session = readSession()
  if (!session) throw new Error('Not signed in')
  return { session, tenant: getTenant(session.tenantId) }
}

export function setCookieHeader(cookie: string) {
  setResponseHeader('set-cookie', cookie)
}

interface LoginUser {
  email: string
  password: string | null
  tenantId: string
  role: Session['role']
  disabled: boolean
}

/**
 * Login registry, from env. Numbered users:
 *   SALES_USER_<n>_EMAIL, SALES_USER_<n>_PASSWORD, SALES_USER_<n>_TENANT,
 *   SALES_USER_<n>_ROLE (owner|agency), SALES_USER_<n>_DISABLED (1 = the
 *   login exists but is invite-pending: no sign-in until the password is
 *   set when the invite goes out).
 * The legacy single pilot login (SALES_LOGIN_EMAIL / SALES_LOGIN_PASSWORD)
 * still works and belongs to tenant number one, HRE, as an agency login.
 * The tenant a login belongs to is fixed here, never chosen by the client.
 */
export function loginUsers(): LoginUser[] {
  const users: LoginUser[] = []
  for (let i = 1; i <= 32; i++) {
    const email = process.env[`SALES_USER_${i}_EMAIL`]
    if (!email) continue
    users.push({
      email,
      password: process.env[`SALES_USER_${i}_PASSWORD`] || null,
      tenantId: process.env[`SALES_USER_${i}_TENANT`] || 'hre',
      role: process.env[`SALES_USER_${i}_ROLE`] === 'agency' ? 'agency' : 'owner',
      disabled: process.env[`SALES_USER_${i}_DISABLED`] === '1',
    })
  }
  if (process.env.SALES_LOGIN_EMAIL && process.env.SALES_LOGIN_PASSWORD) {
    users.push({
      email: process.env.SALES_LOGIN_EMAIL,
      password: process.env.SALES_LOGIN_PASSWORD,
      tenantId: 'hre',
      role: 'agency',
      disabled: false,
    })
  }
  return users
}

export function checkCredentials(email: string, password: string): Session | null {
  const users = loginUsers()
  if (users.length === 0) throw new Error('No logins are configured on the server')
  const user = users.find((u) => u.email.trim().toLowerCase() === email.trim().toLowerCase())
  if (!user) return null
  if (user.disabled || !user.password) {
    throw new Error('This login is not active yet. It switches on when your invite is sent.')
  }
  const a = Buffer.from(password)
  const b = Buffer.from(user.password)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  return { email: user.email, tenantId: user.tenantId, role: user.role }
}
