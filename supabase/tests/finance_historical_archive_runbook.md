# Historical finance archive
- Schema migration 20261222101917 applied separately. Archive uses private RLS-protected tables, no public/anon/authenticated/service_role grants.
- Import source CSVs only through an authorized administrative operation. Never commit business source rows, customer identifiers, or reconciliation exports to Git.
- A batch is keyed by SHA-256 of the ordered source files. Rows use (source_digest, source_sheet, source_row). Insert once, then compare every stored row against the expected payload in the same transaction; abort on differences. Repeated imports of identical source are no-ops.
- Store original month labels as parsed month-start dates, preserve original date as text, retain missing amounts as null (never zero). Preserve exceptions. Customer names, phone numbers and contact lists are not copied to archive; candidates are not authoritative matches.
- Historical report returns only the latest source batch, separately from live reporting, including undated and anomalous month groups. It must not be added to live money received, balances, stock or profit. No receipt, order or payment record may be created by this import.
- Owner approval and evidence are required before linking an ambiguous source row or certifying historical totals. Existing live data is authoritative for operational records.
- Test: node supabase/tests/finance_routes_test.mjs and node supabase/tests/finance_ui_dom_test.mjs. Actual authenticated browser testing remains pending.
- Release: finance feature remains disabled. Do not publish the management Edge function or production dashboard without reviewing the change against the latest production branch and testing existing order/receipt paths.
