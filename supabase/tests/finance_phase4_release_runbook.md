# Woodland finance Phase 4: release checkpoint (Dec 22 2026)

## Done (cloud session, no production access)
- Branches unchanged: production `codex/woodland-winnie-dec19` = 5025b1e; finance = 3a4555b, a clean fast-forward of production (no conflicts).
- Live frontend at app.woodlandfurnitures.shop serves staff.js identical to 5025b1e (no finance code live).
- Flag: Edge Function secret `WOODLAND_FINANCE_FOUNDATION_ENABLED=true` (default off). Owner check runs before the flag in finance.ts and again in every SQL function.
- SQL: existing fixture + `finance_phase4_scenarios.sql` pass on isolated Postgres 16 in rolled-back transactions (`run_finance_sql_tests.sh`).
- Node: finance_routes_test and finance_ui_dom_test pass. Other suites give identical results on production and finance branches (pre-existing failures: Deno-only imports, missing test node_modules, sales_access/sales_showroom assertions not updated after the Dec 19 photo access change).
- No secrets or business data in the repo (only the public publishable key).
- Not done here: real Chrome / PWA run (no browser binary allowed in this environment), anything needing Supabase or Vercel credentials.

## Blockers before any production change
1. Newest database backup in "Woodland Production Backups - ENCRYPTED ONLY" is Dec 2 (storage Dec 19). Take a fresh encrypted DB dump and prove it decrypts and restores.
2. Production checks need Supabase CLI / Vercel access (run from Lucy's PC).

## Steps (from Lucy's PC, in order; stop on any failure)
1. Backup: run the existing encrypted backup tool for the database, decrypt/read back, upload to the Drive folder.
2. `supabase migration list --linked`: 20261222094744 and 20261222101917 shown as applied remotely. Do not reapply.
3. Read-only SQL: `select source_sheet,count(*) from woodland_finance.historical_source_rows group by 1` → sales 427, expenses 165, stock 42.
   `select count(*) from woodland_finance.cost_revisions` / `expenses` → expect 0 (no live entries yet).
   Check no grants: `select grantee,table_name from information_schema.role_table_grants where table_schema='woodland_finance'` → only postgres/owner.
4. `supabase functions download woodland-management` and diff against 5025b1e `supabase/functions/woodland-management/` (must match; otherwise merge the newer code first).
5. Record the current Vercel production deployment URL/ID (rollback target).
6. Fast-forward production branch to the finance branch head; deploy edge function with the flag still unset. Check as owner and as a sales login: sign-in, orders list, record nothing. `finance_foundation_enabled` must be false.
7. Deploy Vercel production from the same commit. Check domain, Finances tab hidden, existing tabs load, PWA opens.
8. `supabase secrets set WOODLAND_FINANCE_FOUNDATION_ENABLED=true` then redeploy the function. Owner: all six sections load (desktop Chrome, mobile Chrome, installed PWA). Sales login: no Finances tab, and a direct `fetch('/api/woodland?action=finance_monthly&month=2026-12-01')` with its token returns 403.
9. Watch function logs for 30 minutes. Do not record test costs or expenses in production.

## Rollback
- Fast kill switch: `supabase secrets set WOODLAND_FINANCE_FOUNDATION_ENABLED=false` (+ redeploy). Finance routes return 503 and the tab hides; nothing else changes.
- Edge function: redeploy `woodland-management` from 5025b1e.
- Frontend: promote the recorded previous Vercel production deployment (built from 5025b1e).
- Database: leave the private finance schema in place (additive, no triggers on live tables). Never drop it once real entries exist.
