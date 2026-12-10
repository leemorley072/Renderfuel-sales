# RenderFuel Sales

The client-facing dashboard for RenderFuel clients. One central, multi-tenant
web app in the RenderFuel agency setup, alongside RenderFuel Ops. Clients see
their jobs, messages and calls and make decisions; they never have to go into
HighLevel. HighLevel stays the engine: it holds all the data and runs all the
automations. This app is a clear window on top of it that reads and writes
HighLevel live.

Spec: `~/workspace/your_files/renderfuel-sales-dashboard-spec.md` (Lee, 10 Dec 2026).

## Lee's two rules, and how the code keeps them

1. **Stage moves are triggers.** Dragging a job to a new stage calls
   `moveOpportunity` (src/server/ghl.ts), which updates the opportunity in
   HighLevel with the full body under a fresh idempotency key, then reads it
   back and only reports success when HighLevel shows the new stage. Landing
   in the stage is what fires that stage's automations in HighLevel. The app
   holds no automation logic of its own.
2. **Full eyes on communications.** The Messages screen lists every
   conversation on the tenant's account and every message in each thread,
   in and out, across channels, including messages workflows sent. Each
   message is labelled by how it was sent: Customer, Dashboard, Automation
   (HighLevel source "workflow"), or GHL. Dashboard-sent messages are tracked
   by ID in the app store because HighLevel reports API sends as source
   "app", the same as its own UI.

## Multi-tenant shape

- Tenants live in `src/server/tenants.ts` (pilot) and in Supabase in
  production (`supabase/migrations/0001_tenants.sql`), mirroring the Ops
  app's tenants table. Each tenant is keyed by its HighLevel location ID.
- Tenant number one is House Rendering Experts (location
  `ueQy8gO8cg2ov0yoYXAt`, pipeline C01 `2ffpVr4c5cgs6OY9dBu3`).
- A tenant can point its Voice AI call logs at a different location/agent
  (`voiceLocationId`, `voiceAgentId`) - HRE's qualifier agent lives in the
  RenderFuel location, so its call logs are read from there.
- Adding a client = one tenant row + one login + one Private Integration
  token for their location. Never a rebuild.
- Every server function resolves the tenant from the signed session and
  works only inside that tenant. A client can never reach another location.

## Screens

- **Today** - open jobs, pipeline value, new leads today, calls today, and
  the decisions inbox: reply cards for unread customer messages (Approve and
  send / Edit / Decline) and attention cards for jobs sat at Technical
  exception.
- **Messages** - every conversation, channel filters, full thread view with
  per-message origin labels, and a reply box that sends through HighLevel.
- **Pipeline** - the tenant's sales pipeline as a drag-and-drop board with
  Won / Lost / Messages buttons on each card and a plain hint under each
  stage explaining what a move triggers.
- **Calls** - Voice AI call logs for the tenant: caller, time, duration,
  answered by, summary, transcript, and a recording lookup.

## Pilot safety

While a tenant is in pilot, `pilotSendAllowlist` in its tenant config lists
the only contact IDs the server will send a message to. For HRE that is the
TEST contact only (`AYtdrQEYVH4q2yrJ2zvj`). The check happens server-side in
`sendReply` before anything reaches HighLevel, so no real customer can be
messaged from the pilot. Clear the allowlist per tenant when Lee approves
live sending for that tenant.

## Running the pilot on this VM

```bash
npm install
cp .env.example .env   # set SALES_LOGIN_PASSWORD and SESSION_SECRET
npm run build
npm run start          # http://localhost:4173
```

The pilot uses `GHL_TRANSPORT=cli`, which shells out to the authenticated
`/opt/hatch/bin/ghl` bridge on this VM. That is how it runs against live
data here; it cannot work in hosted deployment.

## Deployment (sales.renderfuel.co.uk) - what is left to do

These steps need the HighLevel browser / GoDaddy, so they sit with Lee and
the parent agent, not this repo:

1. Create a new AI Studio project "RenderFuel Sales" in the RenderFuel
   agency sub-account (alongside the "Git Bridge" Ops project) and connect
   it to this repository, the same GitHub sync pattern as Ops.
2. In HighLevel, create a Private Integration per tenant location with
   scopes: opportunities read/write, conversations read/write, contacts
   read, voice-ai dashboard read. Set the tokens as project secrets:
   `GHL_TOKEN_<LOCATION_ID>`. Set `GHL_TRANSPORT=api`,
   `SESSION_SECRET`, and the login env (until Supabase Auth replaces the
   pilot login, as in Ops).
3. Run `supabase/migrations/0001_tenants.sql` against the project's
   Supabase and move the tenant registry + app store into it.
4. DNS: add the `sales` subdomain at GoDaddy pointing at the Studio
   hosting (same pattern as `ops.renderfuel.co.uk` -> vibe.ludicrous.cloud)
   and attach the custom domain in the Studio project.
5. Test with the TEST contact/opportunity first, then clear the HRE
   allowlist when Lee says the pilot has proved itself.
