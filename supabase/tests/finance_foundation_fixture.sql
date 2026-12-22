-- Run in an isolated database or one rolled-back transaction. In the test
-- harness the source schema is replaced by a synthetic fixture schema.
create schema woodland_finance_test_source;
create table woodland_finance_test_source.staff_accounts(id uuid primary key, active boolean, role text);
create table woodland_finance_test_source.orders(id uuid primary key, status text, confirmed_at timestamptz, cancelled_at timestamptz, quoted_total_kes numeric, transport_agreement text, transport_amount_kes numeric, initial_payment_id uuid, ready_made_id uuid);
create table woodland_finance_test_source.ready_mades(id uuid primary key,status text,source text,selling_price_kes numeric);
create table woodland_finance_test_source.order_payments(id uuid primary key,order_id uuid,amount_kes numeric,verification_status text,paid_at timestamptz,payment_date timestamptz);
create table woodland_finance_test_source.live_receipt_test_orders(order_id uuid);
insert into woodland_finance_test_source.staff_accounts values
 ('00000000-0000-4000-8000-000000000001',true,'owner'),
 ('00000000-0000-4000-8000-000000000002',true,'sales'),
 ('00000000-0000-4000-8000-000000000003',true,'manager'),
 ('00000000-0000-4000-8000-000000000004',false,'owner');
insert into woodland_finance_test_source.ready_mades values
 ('00000000-0000-4000-8000-000000000101','Sold','dashboard',30000),
 ('00000000-0000-4000-8000-000000000102','Available','dashboard',20000),
 ('00000000-0000-4000-8000-000000000103','Reserved','dashboard',10000);
insert into woodland_finance_test_source.orders values
 ('00000000-0000-4000-8000-000000000011','confirmed','2026-01-05 08:00+03',null,50000,'client',1000,'00000000-0000-4000-8000-000000000021',null),
 ('00000000-0000-4000-8000-000000000012','Delivered','2026-01-06 08:00+03',null,30000,'free',0,'00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000101'),
 ('00000000-0000-4000-8000-000000000013','confirmed','2026-02-03 08:00+03',null,10000,'shared',1000,null,null),
 ('00000000-0000-4000-8000-000000000014','draft',null,null,50000,'free',0,null,null),
 ('00000000-0000-4000-8000-000000000015','cancelled','2026-01-02 08:00+03','2026-01-07 08:00+03',5000,'free',0,null,null),
 ('00000000-0000-4000-8000-000000000016','confirmed','2026-01-10 08:00+03',null,99999,'free',0,null,null);
insert into woodland_finance_test_source.live_receipt_test_orders values ('00000000-0000-4000-8000-000000000016');
insert into woodland_finance_test_source.order_payments values
 ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000011',20000,'verified','2026-01-06 08:00+03',null),
 ('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000011',10000,'verified','2026-01-31 21:00+00',null),
 ('00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000012',30000,'verified','2026-01-06 08:00+03',null),
 ('00000000-0000-4000-8000-000000000024','00000000-0000-4000-8000-000000000013',5000,'verified','2026-02-03 08:00+03',null),
 ('00000000-0000-4000-8000-000000000025','00000000-0000-4000-8000-000000000011',21000,'pending','2026-02-04 08:00+03',null),
 ('00000000-0000-4000-8000-000000000026','00000000-0000-4000-8000-000000000014',5000,'pending','2026-01-05 08:00+03',null),
 ('00000000-0000-4000-8000-000000000027','00000000-0000-4000-8000-000000000015',1000,'verified','2026-01-05 08:00+03',null),
 ('00000000-0000-4000-8000-000000000028','00000000-0000-4000-8000-000000000016',99999,'verified','2026-01-05 08:00+03',null);
