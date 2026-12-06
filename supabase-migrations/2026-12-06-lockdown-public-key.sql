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
