begin;
do $qa$
declare owner_id uuid; sales_id uuid; c uuid; o uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); v text; r jsonb; blocked boolean; n int; paid numeric; balance numeric; ts text;
begin
select id into owner_id from woodland.staff_accounts where active and role='owner' limit 1;
insert into woodland.staff_accounts(email,display_name,role,active)
 values('qa-sales-'||gen_random_uuid()||'@example.invalid','QA SALES ROLLBACK','sales',true) returning id into sales_id;
insert into woodland.customers(full_name,phone) values('QA SALES ROLLBACK','+12025550199') returning id into c;
insert into woodland.orders(customer_id,external_order_id,status,sales_type,platform_source,served_by,showroom_product,payment_arrangement,transport_agreement,quoted_total_kes,operational_status,confirmed_at,confirmed_by,customer_updates_phone,customer_specifications)
 values(c,'QA-SALES-'||gen_random_uuid(),'confirmed','custom','walk_in',owner_id,'QA sofa','deposit','free',25000,'received',clock_timestamp(),owner_id,'12025550199','{"colour":"Blue"}') returning id,updated_at::text into o,v;
ts:=to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS')||'+00:00';
r:=woodland.showroom_ledger_payment(owner_id,o,jsonb_build_object('operation','record','id',p1,'amount',10000,'method','cash','purpose','deposit','paid_at',ts,'confirm_funds',true));
r:=woodland.showroom_ledger_payment(sales_id,o,jsonb_build_object('operation','record','id',p2,'amount',5000,'method','cash','purpose','partial','paid_at',ts,'confirm_funds',true));
select coalesce(sum(amount_kes),0) into paid from woodland.order_payments where order_id=o and verification_status='verified';
if paid<>15000 then raise exception 'Cumulative payment failed'; end if;
if not exists(select 1 from woodland.order_payments where id=p2 and recorded_by=sales_id and verified_by=sales_id) then raise exception 'Sales payment attribution failed'; end if;
-- The same request UUID is a retry, not a second payment.
r:=woodland.showroom_ledger_payment(sales_id,o,jsonb_build_object('operation','record','id',p2,'amount',5000,'method','cash','purpose','partial','paid_at',ts,'confirm_funds',true));
if (select count(*) from woodland.order_payments where order_id=o)<>2 then raise exception 'Duplicate payment'; end if;
blocked:=false;
begin perform woodland.showroom_ledger_payment(sales_id,o,jsonb_build_object('operation','record','id',gen_random_uuid(),'amount',10001,'method','cash','purpose','final','paid_at',ts,'confirm_funds',true)); exception when raise_exception then blocked:=true; end;
if not blocked then raise exception 'Overpayment accepted'; end if;
-- Exercise the exact narrowed API edit SQL without mutating any private real orders.
select updated_at::text into v from woodland.orders where id=o;
with changed as (
 update woodland.orders e set customer_specifications=e.customer_specifications||'{"colour":"Beige"}'::jsonb,updated_at=clock_timestamp()
 where e.id=o and e.updated_at::text=v and lower(e.status) not in ('cancelled','delivered') and e.operational_status is distinct from 'delivered'
 and exists(select 1 from woodland.staff_accounts where id=sales_id and active and role='sales')
 returning id
), audited as (insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
 select 'order',id,'sales_edit',sales_id,jsonb_build_object('fields',(select jsonb_agg(key) from jsonb_object_keys('{"colour":"Beige"}'::jsonb) key)) from changed returning entity_id)
select count(*) into n from changed join audited on changed.id=audited.entity_id;
if n<>1 or not exists(select 1 from woodland.orders where id=o and quoted_total_kes=25000 and operational_status='received' and served_by=owner_id and customer_specifications->>'colour'='Beige') then raise exception 'Restricted edit failed'; end if;
blocked:=false;
begin perform woodland.quick_showroom_status(sales_id,jsonb_build_object('id',o,'version',v,'stage','production')); exception when insufficient_privilege or raise_exception then blocked:=true; end;
if not blocked then raise exception 'Sales stage changed'; end if;
r:=woodland.showroom_ledger_payment(sales_id,o,jsonb_build_object('operation','record','id',p3,'amount',10000,'method','cash','purpose','final','paid_at',ts,'confirm_funds',true));
select coalesce(sum(amount_kes),0) into paid from woodland.order_payments where order_id=o and verification_status='verified';
if paid<>25000 then raise exception 'Final balance not zero'; end if;
if (select count(*) from woodland.customer_update_jobs where order_id=o and kind='receipt')<>3 then raise exception 'Expected 3 queued receipts'; end if;
end $qa$;
rollback;
select 'PASS: owner 10000 + sales 5000 + sales 10000, recorder attribution, duplicate protection, overpayment protection, restricted edit, no production change, three receipt jobs; rolled back' as outcome;
