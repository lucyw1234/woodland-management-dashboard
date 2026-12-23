#!/usr/bin/env bash
# Runs the finance SQL fixtures against an ISOLATED, disposable Postgres (never production).
# Every suite runs inside BEGIN ... ROLLBACK. Usage: DATABASE_URL=postgres://localhost/scratch ./run_finance_sql_tests.sh
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL to a disposable local database}"
here=$(cd "$(dirname "$0")" && pwd); mig="$here/../migrations"
migrations() { sed 's/woodland\./woodland_finance_test_source./g' "$mig/20261222094744_finance_foundation.sql"; cat "$mig/20261222101917_finance_historical_source_archive.sql"; sed 's/woodland\./woodland_finance_test_source./g' "$mig/20261223100000_finance_manager_access.sql"; }
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c "do \$\$begin create role anon; exception when duplicate_object then null; end\$\$; do \$\$begin create role authenticated; exception when duplicate_object then null; end\$\$; do \$\$begin create role service_role; exception when duplicate_object then null; end\$\$;"
{ echo "begin;"; cat "$here/finance_foundation_fixture.sql"; migrations; cat "$here/finance_foundation_assertions.sql"; echo "rollback;"; } | psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q
{ echo "begin;"; sed -n '1,/@@FINANCE_MIGRATIONS@@/p' "$here/finance_phase4_scenarios.sql"; migrations; sed -n '/@@FINANCE_MIGRATIONS@@/,$p' "$here/finance_phase4_scenarios.sql"; echo "rollback;"; } | psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q
test "$(psql "$DATABASE_URL" -Atc "select count(*) from pg_namespace where nspname like 'woodland_finance%'")" = 0 && echo "Rolled back cleanly: no finance schemas left"
