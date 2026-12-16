-- Use a synthetic draft rather than a real new order reference (no order number consumed).
-- These are the same save and initial payment functions that the New Order route calls.
begin;
do $qa$
declare actor uuid; c uuid; o uuid; failed_order uuid; v text; payload jsonb; r jsonb; paid numeric; rec woodland.orders%rowtype; amount numeric; confirmed boolean; method text; arrangement text; blocked boolean; case_index integer:=0;
begin
select id into actor from woodland.staff_accounts where active and role='owner' limit 1;
if actor is null then raise exception 'Missing owner role'; end if;
insert into woodland.customers(full_name) values('QA DEFERRED DEPOSIT ROLLBACK') returning id into c;

-- Valid partial/full, plus overpayment, unconfirmed funds and zero rejected.
for amount,confirmed,method,arrangement in select * from (values
 (22500::numeric,true,'mpesa','deposit'),
 (45000::numeric,true,'cash','full'),
 (45001::numeric,true,'cash','deposit'),
 (22500::numeric,false,'cash','deposit'),
 (0::numeric,true,'cash','deposit')
) as cases(amount,confirmed,method,arrangement) loop
  case_index:=case_index+1;
  insert into woodland.orders(customer_id,external_order_id,status,sales_type,platform_source,served_by,showroom_product,payment_arrangement,transport_agreement,quoted_total_kes,operational_status,customer_specifications)
  values(c,'QA-DEFERRED-'||gen_random_uuid(),'draft','deferred','walk_in',actor,'QA sofa',arrangement,'free',45000,'pending','{}')
  returning id,updated_at::text into o,v;
  payload:=jsonb_build_object('id',o,'operation','edit','version',v,'sales_type','deferred',
   'quoted_total_kes',45000,'initial_payment_kes',amount,'initial_method',method,
   'initial_reference',case when method='mpesa' then 'QA'||replace(gen_random_uuid()::text,'-','') else null end,
   'confirm_funds',confirmed,'payment_arrangement',arrangement,'operational_status','pending',
   'customer_updates_consent',false);
  if case_index<=2 then
    r:=woodland.save_showroom_order_with_payment(actor,payload);
    if r->>'payment_confirmed' is distinct from 'true' then raise exception 'Initial payment not confirmed'; end if;
    select coalesce(sum(amount_kes),0) into paid from woodland.order_payments where order_id=o and verification_status='verified';
    select * into rec from woodland.orders where id=o;
    if paid<>amount or rec.quoted_total_kes-paid<>45000-amount or rec.payment_arrangement<>arrangement or rec.operational_status<>'pending' or rec.status<>'confirmed' or rec.production_ready or rec.fabric_required or rec.delivery_date is not null then
      raise exception 'Deferred payment or hold state incorrect';
    end if;
    if not exists(select 1 from woodland.order_payments where order_id=o and purpose=case when amount=45000 then 'full' else 'deposit' end and recorded_by=actor and verification_status='verified') then raise exception 'Incorrect payment purpose or attribution'; end if;
    if case_index=1 then
      r:=woodland.showroom_ledger_payment(actor,o,jsonb_build_object('operation','record','id',gen_random_uuid(),'amount',22500,'method','cash','purpose','final','paid_at',clock_timestamp(),'confirm_funds',true));
      select coalesce(sum(amount_kes),0) into paid from woodland.order_payments where order_id=o and verification_status='verified';
      if paid<>45000 or r->>'balance'<>'0.00' and (r->>'balance')::numeric<>0 then raise exception 'Later payment did not clear balance'; end if;
      select * into rec from woodland.orders where id=o;
      if rec.operational_status<>'pending' or rec.production_ready then raise exception 'Settling balance released production'; end if;
      blocked:=false;
      begin
        perform woodland.save_showroom_order_with_payment(actor,jsonb_build_object('id',o,'operation','lifecycle','version',rec.updated_at::text,'operational_status','production'));
      exception when raise_exception then blocked:=true; end;
      if not blocked then raise exception 'Deferred order allowed production'; end if;
    end if;
    if exists(select 1 from woodland.customer_update_jobs where order_id=o and kind in ('production','reminder','delivered')) then raise exception 'Unexpected stage notification'; end if;
  else
    blocked:=false;
    begin perform woodland.save_showroom_order_with_payment(actor,payload); exception when raise_exception then blocked:=true; end;
    if not blocked or exists(select 1 from woodland.order_payments where order_id=o) then raise exception 'Invalid payment accepted (% %)',amount,confirmed; end if;
  end if;
end loop;
end $qa$;
rollback;
select 'PASS: half deposit and full payment; final payment clears balance; held production; overpayment, unconfirmed and zero blocked; rolled back' as outcome;
