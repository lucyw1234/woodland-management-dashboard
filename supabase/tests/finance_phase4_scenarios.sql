-- Phase 4 isolated scenarios. Synthetic IDs only. Whole file runs inside BEGIN ... ROLLBACK.
create schema woodland_finance_test_source;
create table woodland_finance_test_source.staff_accounts(id uuid primary key, active boolean, role text);
create table woodland_finance_test_source.orders(id uuid primary key, status text, confirmed_at timestamptz, cancelled_at timestamptz, quoted_total_kes numeric, transport_agreement text, transport_amount_kes numeric, initial_payment_id uuid, ready_made_id uuid);
create table woodland_finance_test_source.ready_mades(id uuid primary key,status text,source text,selling_price_kes numeric);
create table woodland_finance_test_source.order_payments(id uuid primary key,order_id uuid,amount_kes numeric,verification_status text,paid_at timestamptz,payment_date timestamptz);
create table woodland_finance_test_source.live_receipt_test_orders(order_id uuid);
insert into woodland_finance_test_source.staff_accounts values
 ('a0000000-0000-4000-8000-000000000001',true,'owner'),('a0000000-0000-4000-8000-000000000002',true,'sales'),('a0000000-0000-4000-8000-000000000003',true,'manager'),
 ('a0000000-0000-4000-8000-000000000004',true,'production'),('a0000000-0000-4000-8000-000000000005',false,'manager'),('a0000000-0000-4000-8000-000000000006',true,'accounts');
-- @@FINANCE_MIGRATIONS@@ (inserted by run_finance_sql_tests.sh)
create function pg_temp.eq(label text, got jsonb, key text, want numeric) returns void language plpgsql as $$
begin
  if want is null then
    if got->>key is not null then raise exception 'FAIL % : % expected NULL got %',label,key,got->>key; end if;
  elsif (got->>key) is null or (got->>key)::numeric<>want then raise exception 'FAIL % : % expected % got %',label,key,want,got->>key; end if;
  raise notice 'PASS % : % = %',label,key,coalesce(want::text,'NULL');
end $$;
do $$
declare o uuid:='a0000000-0000-4000-8000-000000000001'; S text:='woodland_finance_test_source';
  ex uuid:='b0000000-0000-4000-8000-000000000011'; r jsonb; n int;
begin
  -- 1. Lucy's example: price 45,000, cost 28,000, deposit 10,000 then 15,000 then 20,000 (March 2026, free transport)
  insert into woodland_finance_test_source.orders values ('b0000000-0000-4000-8000-000000000001','confirmed','2026-03-02 10:00+03',null,45000,'free',0,'b0000000-0000-4000-8000-0000000000a1',null);
  insert into woodland_finance_test_source.order_payments values ('b0000000-0000-4000-8000-0000000000a1','b0000000-0000-4000-8000-000000000001',10000,'verified','2026-03-02 10:05+03',null);
  perform woodland_finance.save_cost(o,'c0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000001',null,28000,'workshop quote');
  insert into woodland_finance_test_source.order_payments values ('b0000000-0000-4000-8000-0000000000a2','b0000000-0000-4000-8000-000000000001',15000,'verified','2026-03-10 12:00+03',null);
  r:=woodland_finance.monthly_report(o,'2026-03-01');
  perform pg_temp.eq('example after 2nd payment',r,'booked_gross_profit_kes',17000);
  perform pg_temp.eq('example after 2nd payment',r,'received_kes',25000);
  perform pg_temp.eq('example after 2nd payment',r,'current_known_outstanding_kes',20000);
  perform pg_temp.eq('example after 2nd payment',r,'initial_kes',10000);
  perform pg_temp.eq('example after 2nd payment',r,'subsequent_kes',15000);
  insert into woodland_finance_test_source.order_payments values ('b0000000-0000-4000-8000-0000000000a3','b0000000-0000-4000-8000-000000000001',20000,'verified','2026-03-20 12:00+03',null);
  r:=woodland_finance.monthly_report(o,'2026-03-01');
  perform pg_temp.eq('example after final payment',r,'current_known_outstanding_kes',0);
  perform pg_temp.eq('example after final payment',r,'received_kes',45000);
  perform pg_temp.eq('example profit unchanged by payments',r,'booked_gross_profit_kes',17000);
  perform pg_temp.eq('example no overpayment',r,'current_overpaid_kes',0);

  -- 2. Pending payment never counts as received; overpayment shown separately
  insert into woodland_finance_test_source.order_payments values ('b0000000-0000-4000-8000-0000000000a4','b0000000-0000-4000-8000-000000000001',500,'pending','2026-03-21 12:00+03',null);
  r:=woodland_finance.monthly_report(o,'2026-03-01');
  perform pg_temp.eq('pending excluded',r,'received_kes',45000);
  perform pg_temp.eq('pending shown separately',r,'current_pending_kes',500);

  -- 3. Cost correction appends a revision; profit uses latest; history kept
  perform woodland_finance.save_cost(o,'c0000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000001',null,29000,'timber price rose');
  r:=woodland_finance.monthly_report(o,'2026-03-01');
  perform pg_temp.eq('cost correction',r,'booked_gross_profit_kes',16000);
  select count(*) into n from woodland_finance.cost_revisions where order_id='b0000000-0000-4000-8000-000000000001';
  if n<>2 then raise exception 'FAIL cost history count %',n; end if; raise notice 'PASS cost history keeps 2 revisions';

  -- 4. Transport: client-paid and shared transport add to what customer owes, not to profit
  insert into woodland_finance_test_source.orders values
   ('b0000000-0000-4000-8000-000000000002','confirmed','2026-04-03 10:00+03',null,60000,'client',3000,'b0000000-0000-4000-8000-0000000000b1',null),
   ('b0000000-0000-4000-8000-000000000003','confirmed','2026-04-04 10:00+03',null,20000,'shared',2000,null,null);
  insert into woodland_finance_test_source.order_payments values ('b0000000-0000-4000-8000-0000000000b1','b0000000-0000-4000-8000-000000000002',63000,'verified','2026-04-03 10:05+03',null);
  perform woodland_finance.save_cost(o,'c0000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-000000000002',null,40000,'x');
  perform woodland_finance.save_cost(o,'c0000000-0000-4000-8000-000000000004','b0000000-0000-4000-8000-000000000003',null,12000,'x');
  r:=woodland_finance.monthly_report(o,'2026-04-01');
  perform pg_temp.eq('transport booked separately',r,'booked_sales_kes',80000);
  perform pg_temp.eq('transport booked separately',r,'known_booked_transport_kes',4000);
  perform pg_temp.eq('transport not in profit',r,'booked_gross_profit_kes',28000);
  perform pg_temp.eq('full payment incl transport received',r,'received_kes',63000);
  -- outstanding is all orders now: order 3 owes 20,000 + 1,000 half transport
  perform pg_temp.eq('outstanding incl shared transport',r,'current_known_outstanding_kes',21000);

  -- 5. Missing production cost: full profit NULL, never zero; known-cost profit shown separately
  insert into woodland_finance_test_source.orders values ('b0000000-0000-4000-8000-000000000004','confirmed','2026-04-10 10:00+03',null,30000,'free',0,null,null);
  r:=woodland_finance.monthly_report(o,'2026-04-01');
  perform pg_temp.eq('missing cost -> profit unknown',r,'booked_gross_profit_kes',null);
  perform pg_temp.eq('missing cost counted',r,'missing_order_cost_count',1);
  perform pg_temp.eq('known-cost profit only',r,'known_cost_bookings_profit_kes',28000);
  perform pg_temp.eq('profit after expenses unknown too',r,'profit_after_recorded_expenses_kes',null);
  -- explicit zero cost is a known value
  perform woodland_finance.save_cost(o,'c0000000-0000-4000-8000-000000000005','b0000000-0000-4000-8000-000000000004',null,0,'gifted');
  r:=woodland_finance.monthly_report(o,'2026-04-01');
  perform pg_temp.eq('explicit zero cost',r,'booked_gross_profit_kes',58000);

  -- 6. Unknown transport terms: excluded from outstanding, flagged
  insert into woodland_finance_test_source.orders values ('b0000000-0000-4000-8000-000000000005','confirmed','2026-04-11 10:00+03',null,10000,null,null,null,null);
  r:=woodland_finance.monthly_report(o,'2026-04-01');
  perform pg_temp.eq('unknown transport flagged',r,'incomplete_terms_count',1);
  perform pg_temp.eq('unknown transport not guessed (order 4 owes 30000)',r,'current_known_outstanding_kes',51000);
  delete from woodland_finance_test_source.orders where id='b0000000-0000-4000-8000-000000000005';

  -- 7. Ready-made sale: cost from stock item; sold item leaves stock snapshot; unsold stock profit kept apart
  insert into woodland_finance_test_source.ready_mades values ('b0000000-0000-4000-8000-0000000000c1','Sold','dashboard',35000),('b0000000-0000-4000-8000-0000000000c2','Available','dashboard',25000);
  perform woodland_finance.save_cost(o,'c0000000-0000-4000-8000-000000000006',null,'b0000000-0000-4000-8000-0000000000c1',21000,'stock build');
  perform woodland_finance.save_cost(o,'c0000000-0000-4000-8000-000000000007',null,'b0000000-0000-4000-8000-0000000000c2',15000,'stock build');
  insert into woodland_finance_test_source.orders values ('b0000000-0000-4000-8000-000000000006','confirmed','2026-05-02 10:00+03',null,35000,'free',0,'b0000000-0000-4000-8000-0000000000d1','b0000000-0000-4000-8000-0000000000c1');
  insert into woodland_finance_test_source.order_payments values ('b0000000-0000-4000-8000-0000000000d1','b0000000-0000-4000-8000-000000000006',35000,'verified','2026-05-02 10:05+03',null);
  r:=woodland_finance.monthly_report(o,'2026-05-01');
  perform pg_temp.eq('ready-made profit',r,'booked_gross_profit_kes',14000);
  perform pg_temp.eq('unsold stock count',r,'current_unsold_items',1);
  perform pg_temp.eq('unsold stock expected profit separate',r,'current_stock_expected_profit_kes',10000);
  begin perform woodland_finance.save_cost(o,gen_random_uuid(),'b0000000-0000-4000-8000-000000000006',null,1,'x'); raise exception 'FAIL order-level cost on ready-made order accepted'; exception when invalid_parameter_value then raise notice 'PASS ready-made order cost must go on stock item'; end;

  -- 8. Cancelled order: out of sales, profit and balances; its verified money reported as excluded
  insert into woodland_finance_test_source.orders values ('b0000000-0000-4000-8000-000000000007','cancelled','2026-05-05 10:00+03','2026-05-06 10:00+03',50000,'free',0,'b0000000-0000-4000-8000-0000000000e1',null);
  insert into woodland_finance_test_source.order_payments values ('b0000000-0000-4000-8000-0000000000e1','b0000000-0000-4000-8000-000000000007',5000,'verified','2026-05-05 10:05+03',null);
  r:=woodland_finance.monthly_report(o,'2026-05-01');
  perform pg_temp.eq('cancelled excluded from sales',r,'booked_sales_kes',35000);
  perform pg_temp.eq('cancelled excluded from received',r,'received_kes',35000);
  perform pg_temp.eq('cancelled money flagged',r,'excluded_verified_receipts_kes',5000);
  begin perform woodland_finance.save_cost(o,gen_random_uuid(),'b0000000-0000-4000-8000-000000000007',null,1,'x'); raise exception 'FAIL cost on cancelled order accepted'; exception when invalid_parameter_value then raise notice 'PASS cost on cancelled order rejected'; end;

  -- 9. Expenses, duplicate retry, correction (void keeps record), profit after expenses
  perform woodland_finance.record_expense(o,ex,'2026-03-15','Rent','Showroom rent',12000,'bank','INV-1');
  perform woodland_finance.record_expense(o,ex,'2026-03-15','Rent','Showroom rent',12000,'bank','INV-1');
  r:=woodland_finance.monthly_report(o,'2026-03-01');
  perform pg_temp.eq('duplicate expense retry saved once',r,'expense_count',1);
  perform pg_temp.eq('profit after expenses',r,'profit_after_recorded_expenses_kes',4000);
  begin perform woodland_finance.record_expense(o,ex,'2026-03-15','Rent','Showroom rent',13000,'bank','INV-1'); raise exception 'FAIL changed expense on same key accepted'; exception when unique_violation then raise notice 'PASS changed data on same key rejected'; end;
  perform woodland_finance.void_expense(o,ex,'Entered twice on paper');
  r:=woodland_finance.monthly_report(o,'2026-03-01');
  perform pg_temp.eq('voided expense removed from total',r,'recorded_expenses_kes',0);
  select count(*) into n from woodland_finance.expenses e join woodland_finance.expense_voids v on v.expense_id=e.id where e.id=ex;
  if n<>1 then raise exception 'FAIL void audit trail'; end if; raise notice 'PASS void keeps original and reason';
  begin perform woodland_finance.record_expense(o,gen_random_uuid(),((now() at time zone 'Africa/Nairobi')::date+1),'Rent','future',1,'cash',null); raise exception 'FAIL future expense accepted'; exception when invalid_parameter_value then raise notice 'PASS future-dated expense rejected'; end;

  -- 10. Double counting check: same materials recorded as production cost AND as an expense
  perform woodland_finance.record_expense(o,gen_random_uuid(),'2026-03-16','Materials','Timber for order 1',29000,'mpesa',null);
  r:=woodland_finance.monthly_report(o,'2026-03-01');
  raise notice 'INFO double-count probe: gross %, after expenses % (materials subtracted twice if also in production cost)',r->>'booked_gross_profit_kes',r->>'profit_after_recorded_expenses_kes';

  -- 11. Nairobi month boundary: 31 Mar 23:30 Nairobi is March; 1 Apr 00:30 Nairobi is April
  insert into woodland_finance_test_source.orders values ('b0000000-0000-4000-8000-000000000008','confirmed','2026-03-31 23:30+03',null,1000,'free',0,null,null),('b0000000-0000-4000-8000-000000000009','confirmed','2026-04-01 00:30+03',null,2000,'free',0,null,null);
  r:=woodland_finance.monthly_report(o,'2026-03-01');
  perform pg_temp.eq('month boundary March',r,'booked_sales_kes',46000);
  r:=woodland_finance.monthly_report(o,'2026-04-01');
  perform pg_temp.eq('month boundary April',r,'booked_sales_kes',112000);

  -- 12. Historical archive rows never touch live figures
  r:=woodland_finance.monthly_report(o,'2026-03-01');
  insert into woodland_finance.historical_import_batches values (repeat('a',64),'fixture');
  insert into woodland_finance.historical_source_rows values (repeat('a',64),'sales',2,'2026-03-01','2026-03-05','{"price":999999,"cost":1,"cash":999999,"balance":0}','{}'),
   (repeat('a',64),'expenses',2,'2026-03-01','2026-03-05','{"amount":88888}','{}');
  if woodland_finance.monthly_report(o,'2026-03-01')-'current_snapshot_at' <> r-'current_snapshot_at' then raise exception 'FAIL historical rows changed live report'; end if;
  raise notice 'PASS historical archive separate from live report';

  -- 13. Non-owners refused at SQL level; API roles have no grants on any finance table
  begin perform woodland_finance.monthly_report('a0000000-0000-4000-8000-000000000002','2026-03-01'); raise exception 'FAIL sales read report'; exception when insufficient_privilege then raise notice 'PASS sales refused'; end;
  begin perform woodland_finance.monthly_report('a0000000-0000-4000-8000-000000000003','2026-03-01'); raise exception 'FAIL manager read report'; exception when insufficient_privilege then raise notice 'PASS manager refused'; end;
  -- 14. Manager access: off by default, owner-only switch, audited; other roles stay refused
  begin perform woodland_finance.set_manager_access('a0000000-0000-4000-8000-000000000003',true,'self-approval'); raise exception 'FAIL manager enabled own access'; exception when insufficient_privilege then raise notice 'PASS manager cannot approve itself'; end;
  begin perform woodland_finance.set_manager_access('a0000000-0000-4000-8000-000000000002',true,'x'); raise exception 'FAIL sales enabled access'; exception when insufficient_privilege then raise notice 'PASS sales cannot change access'; end;
  begin perform woodland_finance.set_manager_access(o,true,'  '); raise exception 'FAIL empty approval note'; exception when invalid_parameter_value then raise notice 'PASS approval note required'; end;
  perform woodland_finance.set_manager_access(o,true,'Approved by owner for all managers');
  r:=woodland_finance.monthly_report('a0000000-0000-4000-8000-000000000003','2026-03-01');
  if r-'current_snapshot_at' <> woodland_finance.monthly_report(o,'2026-03-01')-'current_snapshot_at' then raise exception 'FAIL manager sees different figures'; end if; raise notice 'PASS approved manager reads same report as owner';
  perform woodland_finance.record_expense('a0000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-0000000000aa','2026-03-20','Rent','Manager test',1000,'cash',null);
  if (select actor_id from woodland_finance.expenses where id='b0000000-0000-4000-8000-0000000000aa')<>'a0000000-0000-4000-8000-000000000003' then raise exception 'FAIL expense actor'; end if; raise notice 'PASS manager expense records manager as actor';
  perform woodland_finance.void_expense('a0000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-0000000000aa','Manager correction');
  if (select actor_id from woodland_finance.expense_voids where expense_id='b0000000-0000-4000-8000-0000000000aa')<>'a0000000-0000-4000-8000-000000000003' then raise exception 'FAIL void actor'; end if; raise notice 'PASS manager void records manager as actor';
  begin perform woodland_finance.monthly_report('a0000000-0000-4000-8000-000000000002','2026-03-01'); raise exception 'FAIL sales after approval'; exception when insufficient_privilege then raise notice 'PASS sales still refused after manager approval'; end;
  begin perform woodland_finance.monthly_report('a0000000-0000-4000-8000-000000000004','2026-03-01'); raise exception 'FAIL fundi read report'; exception when insufficient_privilege then raise notice 'PASS production (fundi) refused'; end;
  begin perform woodland_finance.monthly_report('a0000000-0000-4000-8000-000000000006','2026-03-01'); raise exception 'FAIL accounts read report'; exception when insufficient_privilege then raise notice 'PASS accounts refused'; end;
  begin perform woodland_finance.monthly_report('a0000000-0000-4000-8000-000000000005','2026-03-01'); raise exception 'FAIL inactive manager'; exception when insufficient_privilege then raise notice 'PASS inactive manager refused'; end;
  perform woodland_finance.set_manager_access(o,false,'Turned off again');
  begin perform woodland_finance.monthly_report('a0000000-0000-4000-8000-000000000003','2026-03-01'); raise exception 'FAIL manager after revoke'; exception when insufficient_privilege then raise notice 'PASS manager refused after owner turns access off'; end;
  select count(*) into n from woodland_finance.access_policy_log where changed_by=o; if n<>2 then raise exception 'FAIL access log %',n; end if; raise notice 'PASS access changes logged with owner as actor';
  select count(*) into n from information_schema.role_table_grants where table_schema='woodland_finance' and grantee in ('anon','authenticated','service_role','PUBLIC');
  if n<>0 then raise exception 'FAIL API grants on finance tables %',n; end if; raise notice 'PASS no API grants on finance or historical tables';
  raise notice 'PHASE 4 SCENARIOS PASS';
end $$;
