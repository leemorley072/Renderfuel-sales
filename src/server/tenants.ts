/**
 * Tenant registry.
 *
 * RenderFuel Sales is built ONCE, centrally, as a multi-tenant app (the same
 * pattern as the RenderFuel Ops app). Every client is a tenant keyed by its
 * HighLevel location ID. Adding a client means adding one tenant entry here
 * (in production this registry lives in Supabase, mirroring the Ops tenants
 * table - see supabase/migrations/0001_tenants.sql) plus a login for them.
 * It never means a rebuild.
 */
export interface TenantConfig {
  id: string
  name: string
  /** HighLevel location (sub-account) ID this tenant is locked to. */
  locationId: string
  /** The sales pipeline shown on the Pipeline screen. */
  salesPipelineId: string
  /**
   * Optional: where this tenant's Voice AI call logs live, when the phone
   * agent sits in a different location than the CRM data (HRE's qualifier
   * agent lives in the RenderFuel location). Leave unset to read call logs
   * from the tenant's own location.
   */
  voiceLocationId?: string
  voiceAgentId?: string
  /**
   * PILOT SAFETY: while a tenant is in pilot, message sends are only allowed
   * to these contact IDs. In the HRE pilot this holds only the TEST contact.
   * Remove the field (or empty it in production config) to lift the limit
   * once Lee approves live sending for that tenant.
   */
  pilotSendAllowlist?: string[]
  /** Plain line under each stage name explaining what a move triggers. */
  stageHints?: Record<string, string>
}

export const TENANTS: TenantConfig[] = [
  {
    id: 'hre',
    name: 'House Rendering Experts',
    locationId: 'ueQy8gO8cg2ov0yoYXAt',
    salesPipelineId: '2ffpVr4c5cgs6OY9dBu3', // C01 - Contractor Sales
    voiceLocationId: 'FhBql8tyBKKAVka13a4z', // qualifier agent lives in RenderFuel
    voiceAgentId: '6b14c508b2a69661b74f6ce5', // HRE Website Call Qualifier
    pilotSendAllowlist: ['AYtdrQEYVH4q2yrJ2zvj'], // TEST - Sales Dashboard Pilot contact only
    stageHints: {
      'New enquiry': 'A fresh lead. Nothing chases it yet, it needs a first touch.',
      'Contact attempted': 'We have reached out. The follow-up sequence keeps trying.',
      Qualified: 'Qualified for a survey. Next step is getting the survey booked.',
      'Remote assessment / Survey booked': 'Survey booked. The customer gets a reminder the day before.',
      'Survey in progress': 'The surveyor is on site or measuring up now.',
      'Survey complete / Quote draft': 'Survey done. The quote is being put together.',
      'Technical exception': 'Something needs a human decision before this can move.',
      'Ready to send': 'Quote is ready. Moving it on sends it to the customer.',
      'Quote sent': 'Jobs moved here get their quote chased automatically until they reply.',
      'Follow-up / Negotiation': 'The customer is talking. Keep the conversation moving.',
      Accepted: 'The customer has said yes. Next step is the deposit and handover.',
      'Deposit pending': 'Waiting on the deposit before the job is handed over.',
      'Won / Handover': 'Won. Moving a job here hands it over to operations.',
      Lost: 'Closed as lost. The long-term nurture keeps in touch.',
      'Deferred nurture': 'Not now. The nurture sequence checks back in later.',
    },
  },
  {
    id: 'rosewoods',
    name: 'Rosewoods Plastering Projects',
    locationId: 'fCAWTunQvRe3FoTWWPka',
    salesPipelineId: 'huQeTOUjiPfR2T12VPEq', // Residential Sales
    // PILOT: sends only to the TEST contact (Lee's own mobile) until Lee
    // approves live sending for Rosewoods.
    pilotSendAllowlist: ['fJ9jUUZoqPGe1Dcpp8Vq'], // TEST - Dan Dashboard Build contact only
    stageHints: {
      'New Lead': 'A fresh lead. Nothing chases it yet, it needs a first touch.',
      Contacted: 'We have reached out. The follow-up sequence keeps trying.',
      'Site Visit Booked': 'Survey booked. The customer gets a reminder before the visit.',
      'Quote Sent': 'Jobs moved here get their quote chased automatically until they reply.',
      'Quote Follow-Up': 'The customer is talking. Keep the conversation moving.',
      'Won – Job Booked': 'Won and booked in. Moving a job here starts the handover to operations.',
      Lost: 'Closed as lost. The long-term nurture keeps in touch.',
    },
  },
]

export function getTenant(id: string): TenantConfig {
  const t = TENANTS.find((x) => x.id === id)
  if (!t) throw new Error(`Unknown tenant: ${id}`)
  return t
}
