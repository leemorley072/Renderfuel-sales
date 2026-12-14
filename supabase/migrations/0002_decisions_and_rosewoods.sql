-- RenderFuel Sales: decision cards (approvals view) + Rosewoods tenant.
--
-- Decision cards are the approvals view from the 14 Dec 2026 spec: work
-- Monty prepares for the client, filed into two approval slots a day
-- (06:00 and 18:00 Europe/London), with an approve / decline / suggest-an-
-- edit loop. tab 'sales' = decisions out of the HighLevel sub-account;
-- tab 'ops' = decisions out of the Ops app (variations, close-down flags,
-- sign-offs), bridged into this table by Monty until Ops feeds it direct.

create table if not exists public.sales_decision_cards (
  id uuid primary key,
  tenant_id text not null references public.sales_tenants (id) on delete cascade,
  tab text not null check (tab in ('sales', 'ops')),
  kind text not null,
  title text not null,
  body text,
  action jsonb not null default '{"type":"none"}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined', 'edit_requested', 'done', 'failed')),
  edit_note text,
  slot timestamptz not null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by text,
  result text
);

create index if not exists sales_decision_cards_tenant_slot
  on public.sales_decision_cards (tenant_id, slot);

alter table public.sales_decision_cards enable row level security;

create policy "tenant members read own decision cards" on public.sales_decision_cards
  for select using (
    exists (
      select 1 from public.sales_tenant_users u
      where u.tenant_id = sales_decision_cards.tenant_id and u.user_id = auth.uid()
    )
  );

-- Tenant number two: Rosewoods Plastering Projects (Daniel Smith).
-- pilot_send_allowlist holds only the TEST contact until Lee approves
-- live sending for this tenant.
insert into public.sales_tenants (id, name, ghl_location_id, sales_pipeline_id, pilot_send_allowlist, stage_hints)
values (
  'rosewoods',
  'Rosewoods Plastering Projects',
  'fCAWTunQvRe3FoTWWPka',
  'huQeTOUjiPfR2T12VPEq',
  array['fJ9jUUZoqPGe1Dcpp8Vq'],
  '{
    "New Lead": "A fresh lead. Nothing chases it yet, it needs a first touch.",
    "Contacted": "We have reached out. The follow-up sequence keeps trying.",
    "Site Visit Booked": "Survey booked. The customer gets a reminder before the visit.",
    "Quote Sent": "Jobs moved here get their quote chased automatically until they reply.",
    "Quote Follow-Up": "The customer is talking. Keep the conversation moving.",
    "Won – Job Booked": "Won and booked in. Moving a job here starts the handover to operations.",
    "Lost": "Closed as lost. The long-term nurture keeps in touch."
  }'::jsonb
)
on conflict (id) do nothing;

-- Logins in production are Supabase Auth users (auth.users) linked to a
-- tenant through sales_tenant_users (migration 0001): Dan gets an invite
-- email and sets his own password; Lee's operator user carries role
-- 'agency' on every tenant he oversees. No passwords live in this repo.
