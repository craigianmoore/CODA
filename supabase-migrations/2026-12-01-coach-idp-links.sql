-- Coach IDP links: a private link a coach can open (no sign-in) to fill in their own
-- Individual Development Plan. Their answers are kept here and then merged into the
-- coach's record in CODA by the app.
-- Closed to anon: RLS on, no policy, no anon grant. Only the server (service_role) touches it.
create table if not exists public.coach_idp_links (
  token text primary key,
  coach_id text not null,
  coach_name text not null default '',
  club text not null default '',
  level text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_viewed_at timestamptz,
  submitted_at timestamptz,
  submission jsonb
);
create index if not exists coach_idp_links_coach_idx on public.coach_idp_links (coach_id);
alter table public.coach_idp_links enable row level security;
revoke all on public.coach_idp_links from anon, authenticated;
grant select, insert, update, delete on public.coach_idp_links to service_role;
