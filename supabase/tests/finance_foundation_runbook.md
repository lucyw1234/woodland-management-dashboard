# Woodland finance foundation
Base: production release `5025b1e8364951bd14078a16429b18c7aec85a0c`. Keep production deployment pinned until release acceptance.
 
## Scope
- Private `woodland_finance` schema: append-only cost revisions, expense entries and audited void events.
- No cost columns or new triggers on existing orders, payments, customers, stock, receipts or notifications. No historical imports.
- Existing authenticated management edge server checks the active staff role; the finance router and SQL functions both require owner access. Direct anon/authenticated/service_role schema, table and function grants are revoked and RLS is enabled. Do not expose this schema via the Data API.
- `WOODLAND_FINANCE_FOUNDATION_ENABLED` defaults off. Do not enable the flag until migration and authenticated owner/non-owner end-to-end tests pass in an isolated environment. The management server connection must have the necessary private database privileges. Do not deploy from main, which is older.
 
## Report contract
- Monthly booked furniture sales use the confirmed order date, Nairobi calendar month. Transport charges are reported separately. Current cancellation state and latest confirmed cost revisions restate prior reports; these are management bookings, not formal revenue recognition or frozen historical accounts.
- Monthly collections use verified ledger payment date (paid_at then payment_date); first payment identified by initial_payment_id, later ones by different ID, missing ID unclassified. The three categories sum to eligible received_kes. Total verified cash-in also includes verified receipts on excluded/unconfirmed/cancelled orders, which must be reviewed separately; no refunds/disbursement ledger exists. Draft/pending or registered test payments never become eligible collections.
- Current outstanding balances and showroom stock are current snapshots, not historic month-end balances. Incomplete terms, overpayments, pending and missing costs have distinct fields. Available and Reserved stock values are separate from booked sales; never add potential stock profit to booked profit.
- For orders linked to ready-made items, use the stock cost; duplicate links suppress the calculated cost/profit until reconciled. Unknown cost is NULL, explicit zero is valid. Full gross profit is NULL until every included booking has known cost and selling price. Recorded expenses are not necessarily complete; profit after recorded expenses is an estimate, not cash flow.
- Historical Excel import, expense completeness closing control, supporting receipt upload and actual cash outflows/refunds remain future work. Do not import into the order ledger or send receipt/WhatsApp jobs during reconciliation.
- Expense corrections void rather than delete. Cost corrections append a new revision. Retrying the same request UUID with identical data yields the existing record; mismatches are rejected.
 
## API
All actions require verified active owner; authenticated actor comes from existing management server, never from the payload. POSTs require JSON. UUID request_id remains stable on retry.
- GET finance_monthly&month=YYYY-MM-01
- GET finance_cost_orders&page=0; finance_cost_stock&page=0
- GET finance_cost_history&kind=order|stock&target=UUID&page=0
- GET finance_expenses&month=YYYY-MM-01&page=0
- POST finance_save_cost {request_id,order_id OR ready_made_id,amount_kes,note}
- POST finance_record_expense {request_id,expense_date,category,description,amount_kes,payment_method,reference?}
- POST finance_void_expense {expense_id,reason}
 
## Tests
SQL test fixtures deliberately contain fake IDs and amounts only. Run using a privileged database connection in a transaction that ALWAYS rolls back:
1. BEGIN; set local lock_timeout='3s'; set local statement_timeout='20s';
2. Run finance_foundation_fixture.sql.
3. Run migration text with exact `woodland.` references replaced by `woodland_finance_test_source.` (not the finance schema name).
4. Run finance_foundation_assertions.sql.
5. ROLLBACK; verify both test schemas are absent. Do not run against an existing installed finance schema.
6. Separately run the unmodified migration in a new rollback transaction and reconcile real read-only report totals to verified payments. No actual customer rows are written.
7. `node supabase/tests/finance_routes_test.mjs` (Node 24 for native TS).
 
## Release
Migration already applied to production Supabase as version 20261222094744 (private schema only). Do not reapply it there. The migration filename matches the recorded version. On other environments apply once through approved migration tooling; confirm exact migration history and no direct grants. Run advisors and verify frontend/API regression and auth in the staging environment. Do not deploy the edge function alone or enable the flag until this gate passes. Existing production code can keep running without the finance schema. Do not drop the finance schema as rollback if any real finance entries exist; disable the feature and retain records.
