import { createHmac, timingSafeEqual } from 'node:crypto'
import { getRequest, setResponseHeader } from '@tanstack/react-start/server'
import { getTenant, type TenantConfig } from './tenants'

/**
 * Pilot login: one login per tenant, checked against env credentials,
 * carried in a signed cookie. In the Studio deployment this is replaced by
 * Supabase Auth with tenant-scoped users, exactly like the Ops app; the
 * route guards below stay the same shape (a session resolves to a tenant,
 * and every server function works only inside that tenant).
 */
export interface Session {
  email: string
  tenantId: string
}

const COOKIE = 'rfs_session'
const MAX_AGE = 60 * 60 * 24 * 14

function secret(): string {
  return process.env.SESSION_SECRET || 'dev-secret-change-me'
}

function sign(payload: string): string {
  return createHmac('sha256', secret()).update(payload).digest('base64url')
}

export function makeSessionCookie(email: string, tenantId: string): string {
  const payload = Buffer.from(JSON.stringify({ email, tenantId, exp: Date.now() + MAX_AGE * 1000 })).toString(
    'base64url',
  )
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
    return { email: parsed.email, tenantId: parsed.tenantId }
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

/**
 * Pilot credential check. The pilot has a single login (Lee / the HRE
 * team). Per-tenant logins arrive with Supabase Auth in the Studio build;
 * the tenant a login belongs to is fixed here, never chosen by the client.
 */
export function checkCredentials(email: string, password: string): Session | null {
  const expectedEmail = process.env.SALES_LOGIN_EMAIL || 'pilot@sales.renderfuel.co.uk'
  const expectedPassword = process.env.SALES_LOGIN_PASSWORD || ''
  if (!expectedPassword) throw new Error('SALES_LOGIN_PASSWORD is not set on the server')
  if (email.trim().toLowerCase() !== expectedEmail.toLowerCase()) return null
  const a = Buffer.from(password)
  const b = Buffer.from(expectedPassword)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  // Pilot login belongs to tenant number one: HRE.
  return { email: expectedEmail, tenantId: 'hre' }
}
