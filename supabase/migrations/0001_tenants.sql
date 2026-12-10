-- RenderFuel Sales: tenant registry (production, Studio deployment).
--
-- Mirrors the Ops app pattern: one central app, one row per client tenant,
-- each tenant keyed by its HighLevel location ID. Adding a client is an
-- insert here plus a login - never a rebuild. The pilot build reads the
-- same shape from src/server/tenants.ts until Supabase Auth is wired in.

create table if not exists public.sales_tenants (
  id text primary key,                       -- short slug, e.g. 'hre'
  name text not null,                        -- business name shown in the app
  ghl_location_id text not null unique,      -- HighLevel sub-account ID
  sales_pipeline_id text not null,           -- pipeline shown on the board
  voice_location_id text,                    -- where Voice AI call logs live, if different
  voice_agent_id text,                       -- Voice AI agent to read call logs for
  pilot_send_allowlist text[] not null default '{}',
  stage_hints jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.sales_tenant_users (
  user_id uuid not null references auth.users (id) on delete cascade,
  tenant_id text not null references public.sales_tenants (id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'agency')),
  primary key (user_id, tenant_id)
);

-- App-local state (never CRM data): messages this dashboard sent, so they
-- can be labelled "Dashboard", and decision cards a user dismissed.
create table if not exists public.sales_sent_messages (
  tenant_id text not null references public.sales_tenants (id) on delete cascade,
  message_id text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, message_id)
);

create table if not exists public.sales_dismissed_cards (
  tenant_id text not null references public.sales_tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  card_key text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id, card_key)
);

alter table public.sales_tenants enable row level security;
alter table public.sales_tenant_users enable row level security;
alter table public.sales_sent_messages enable row level security;
alter table public.sales_dismissed_cards enable row level security;

-- Tenant members can read only their own tenant's rows. Agency role can
-- read every tenant. Writes happen through server functions using the
-- service role, as in the Ops app.
create policy "tenant members read own tenant" on public.sales_tenants
  for select using (
    exists (
      select 1 from public.sales_tenant_users u
      where u.tenant_id = sales_tenants.id and u.user_id = auth.uid()
    )
  );

create policy "tenant members read own sent messages" on public.sales_sent_messages
  for select using (
    exists (
      select 1 from public.sales_tenant_users u
      where u.tenant_id = sales_sent_messages.tenant_id and u.user_id = auth.uid()
    )
  );

create policy "tenant members read own dismissals" on public.sales_dismissed_cards
  for select using (user_id = auth.uid());

-- Tenant number one: House Rendering Experts.
insert into public.sales_tenants (id, name, ghl_location_id, sales_pipeline_id, voice_location_id, voice_agent_id, pilot_send_allowlist)
values (
  'hre',
  'House Rendering Experts',
  'ueQy8gO8cg2ov0yoYXAt',
  '2ffpVr4c5cgs6OY9dBu3',
  'FhBql8tyBKKAVka13a4z',
  '6b14c508b2a69661b74f6ce5',
  array['AYtdrQEYVH4q2yrJ2zvj']
)
on conflict (id) do nothing;
