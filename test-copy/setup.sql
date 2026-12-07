-- CODA TEST COPY: full database setup for a NEW, EMPTY Supabase project (never run on production).
-- Order: base schema, then the server-only tables, then the lockdown last.

-- ===== supabase-schema.sql =====
-- CODA schema — one table per storage prefix the app used to use
-- (coach: -> coaches, cet: -> cets, obs: -> observations, course: -> courses)
-- Run this once in the Supabase SQL editor for your new CODA project.

create table if not exists coaches (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists cets (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists courses (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists observations (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists admin_settings (
  id int primary key default 1,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- Completed Tasks: attendance/coursework tracking per coach, per course.
-- Same per-record pattern as the other tables above.
create table if not exists completed_tasks (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table completed_tasks enable row level security;
create policy "public read/write completed_tasks" on completed_tasks for all using (true) with check (true);

-- kv_settings: small singleton settings that used to live under single
-- window.storage keys (adminSettings, adminLockouts, closedCourseNumbers,
-- and the Lead-Admin session lock, adminSession). One row per key.
create table if not exists kv_settings (
  key text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table kv_settings enable row level security;
-- Admin PINs/lockouts are server-only (see supabase-migrations/2026-11-13-private-admin-settings.sql).
create policy "kv_settings open except admin keys" on kv_settings
  for all
  using (key not in ('adminSettings', 'adminLockouts', 'cetAccess', 'activityLog', 'activityLogApp'))
  with check (key not in ('adminSettings', 'adminLockouts', 'cetAccess', 'activityLog', 'activityLogApp'));

-- Trial users: named PIN access for your CET trial group.
-- You add/remove rows here any time — no redeploy needed.
create table if not exists trial_users (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  pin text not null,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

-- CET Assessment: FV's own assessment of a CET's coaching-conversation and
-- session-design practice (GRIP, SO CHANGE IT, Coaching Frameworks). Same
-- per-record pattern as observations/completed_tasks — CETs, assessors,
-- and courses reuse CODA's existing cets/courses tables rather than
-- duplicating them here.
create table if not exists cet_assessments (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table cet_assessments enable row level security;
create policy "public read/write cet_assessments" on cet_assessments for all using (true) with check (true);

-- RAPA — Risk Assessment Process App: three record types, sharing CODA's
-- existing CET list rather than a separate roster. "Executive Manager"
-- from the original tool maps to CODA's Master Admin.
create table if not exists rapa_assessments (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists rapa_incidents (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists rapa_proposals (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table rapa_assessments enable row level security;
alter table rapa_incidents enable row level security;
alter table rapa_proposals enable row level security;
create policy "public read/write rapa_assessments" on rapa_assessments for all using (true) with check (true);
create policy "public read/write rapa_incidents" on rapa_incidents for all using (true) with check (true);
create policy "public read/write rapa_proposals" on rapa_proposals for all using (true) with check (true);

-- Row Level Security: ON for every table with NO public policies. The browser
-- never touches the database; all access goes through the server (/api/data)
-- using the service-role key. See supabase-migrations/2026-12-06-lockdown-public-key.sql.
alter table coaches enable row level security;
alter table cets enable row level security;
alter table courses enable row level security;
alter table observations enable row level security;
alter table admin_settings enable row level security;
alter table trial_users enable row level security;

-- Example: add your trial users here, or do it via the Supabase Table Editor UI.
-- insert into trial_users (name, pin, is_admin) values
--   ('Craig Moore', '2468', true),
--   ('Jane Smith', '1357', false);

-- Table grants: server only. anon / authenticated get nothing.
do $$
declare t text;
begin
  foreach t in array array[
    'coaches','cets','courses','observations','admin_settings','completed_tasks',
    'kv_settings','trial_users','cet_assessments','rapa_assessments','rapa_incidents','rapa_proposals'
  ] loop
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

-- FIFA Mentoring (admin-only). Closed to anon: RLS on, no policy, no anon grant.
-- Only the server (service_role, /api/fifa/*) can touch it. See
-- supabase-migrations/2026-11-12-fifa-mentoring.sql for the full migration
-- (also creates the private 'fifa-mentoring' storage bucket).
create table if not exists public.fifa_mentees (
  owner text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (owner, id)
);
alter table public.fifa_mentees enable row level security;
revoke all on public.fifa_mentees from anon, authenticated;
grant select, insert, update, delete on public.fifa_mentees to service_role;

-- FIFA CE: private read-only share links for mentees.
-- Closed to anon: RLS on, no policy, no anon grant. Only the server (service_role) touches it.
create table if not exists public.fifa_mentee_shares (
  token text primary key,
  owner text not null,
  mentee_id text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_viewed_at timestamptz
);
create index if not exists fifa_mentee_shares_mentee_idx on public.fifa_mentee_shares (owner, mentee_id);
alter table public.fifa_mentee_shares enable row level security;
revoke all on public.fifa_mentee_shares from anon, authenticated;
grant select, insert, update, delete on public.fifa_mentee_shares to service_role;

-- ===== supabase-migrations/2026-11-12-fifa-mentoring.sql =====
-- FIFA Mentoring tracker (admin-only area). Safe to re-run.
-- Unlike CODA's other tables this one is NOT open to the anon key: RLS is on
-- with no policy and anon/authenticated have no grants, so only the server
-- (service_role, used by /api/fifa/*) can read or write it.
create table if not exists public.fifa_mentees (
  owner text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (owner, id)
);
alter table public.fifa_mentees enable row level security;
revoke all on public.fifa_mentees from anon, authenticated;
grant select, insert, update, delete on public.fifa_mentees to service_role;

-- Private storage bucket for the tracker page and the five FIFA toolkit PDFs
-- (uploaded by hand: tracker.html, meeting-1.pdf ... meeting-5.pdf).
insert into storage.buckets (id, name, public)
values ('fifa-mentoring', 'fifa-mentoring', false)
on conflict (id) do update set public = false;

notify pgrst, 'reload schema';

-- ===== supabase-migrations/2026-11-22-fifa-mentee-share.sql =====
-- FIFA CE: private read-only share links for mentees.
-- Closed to anon: RLS on, no policy, no anon grant. Only the server (service_role) touches it.
create table if not exists public.fifa_mentee_shares (
  token text primary key,
  owner text not null,
  mentee_id text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_viewed_at timestamptz
);
create index if not exists fifa_mentee_shares_mentee_idx on public.fifa_mentee_shares (owner, mentee_id);
alter table public.fifa_mentee_shares enable row level security;
revoke all on public.fifa_mentee_shares from anon, authenticated;
grant select, insert, update, delete on public.fifa_mentee_shares to service_role;

-- ===== supabase-migrations/2026-12-01-coach-idp-links.sql =====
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

-- ===== supabase-migrations/2026-12-04-coda-presence.sql =====
-- Who is signed in to CODA right now (for the Admin → Activity panel).
--
-- RUN THIS AFTER the matching code is deployed. Server-only: only the app's own
-- API routes (service_role) can read or write it; the public (anon) key cannot.
-- Until it runs, the "Online now" list shows a setup note and nothing else breaks.

create table if not exists public.coda_presence (
  name_key   text primary key,               -- lower-cased sign-in name
  who        text not null,
  role       text,                            -- master / lead / coordinator / course / fifa / cet
  first_seen timestamptz not null default now(),  -- start of this stretch of activity
  last_seen  timestamptz not null default now()
);

alter table public.coda_presence enable row level security;
revoke all on public.coda_presence from anon, authenticated;
grant select, insert, update, delete on public.coda_presence to service_role;

-- Check (as anon): should fail with a permission error
--   select * from public.coda_presence;

-- ===== supabase-migrations/2026-12-06-lockdown-public-key.sql =====
-- LOCKDOWN: the public (anon) key can no longer reach ANY table.
-- Run this ONLY AFTER the matching app version is deployed on Vercel
-- (the app now reads and writes through /api/data using the server key).
-- Running it before the deploy will make the old app stop loading data.

-- 1. Remove every open policy in the public schema.
do $$
declare r record;
begin
  for r in select schemaname, tablename, policyname from pg_policies where schemaname = 'public' loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

-- 2. Remove all privileges from the public roles; only service_role (server) keeps access.
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

-- 3. Row level security on everywhere, with no policies = deny by default for non-server roles.
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- 4. Legacy tables the app does not use. Kept (not dropped) so nothing is lost; now unreachable by the public key.
-- admin_settings, trial_users

-- Verify (both should return zero rows):
--   select * from pg_policies where schemaname = 'public';
--   select table_name, privilege_type from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public';
