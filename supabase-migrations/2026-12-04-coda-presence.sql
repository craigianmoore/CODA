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
