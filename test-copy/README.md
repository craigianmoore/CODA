# CODA test copy (for a penetration test)

A separate, empty copy of CODA's database and website, loaded with invented data. Never use real coach data here.

## Rebuild (about 10 minutes)
1. Supabase: create a new project (Sydney). In the SQL editor, run `setup.sql` in full.
2. Seed the invented data, from the repo root (needs the new project's `service_role` key; do not paste it into chat or commit it):
   `NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<key> node test-copy/seed.mjs --confirm-host <ref>.supabase.co`
   This writes the test sign-ins to `test-copy/test-accounts.txt` (git-ignored). Running it again issues new PINs.
3. Vercel: import this repo as a new project (for example `coda-pentest`) with its own `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and a fresh random `CODA_SESSION_SECRET`. Leave out `RESEND_API_KEY`, `SUPPORT_ACCESS_KEY` and `CODA_SCOPE_OFF`.
4. Give the tester the site address, and send `test-accounts.txt` separately.
5. When testing ends, delete the Supabase and Vercel projects (Supabase first).

## Not yet seeded
The course library and the FIFA mentor area are empty.
