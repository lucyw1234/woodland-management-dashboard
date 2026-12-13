begin;
do $qa$
declare actor uuid; c uuid; o uuid; v text; r jsonb; rec woodland.orders%rowtype; blocked boolean;
begin
select id into actor from woodland.staff_accounts where active and role='manager' limit 1;
if actor is null then raise exception 'Missing test role'; end if;
insert into woodland.customers(full_name) values('QA frame ready rollback test') returning id into c;
insert into woodland.orders(customer_id,external_order_id,sales_type,platform_source,served_by,showroom_product,payment_arrangement,transport_agreement,quoted_total_kes,operational_status,fabric_required,frame_work_status,fabrication_status)
values(c,'QA-FRAME-'||gen_random_uuid(),'custom','walk_in',actor,'QA sofa','full','free',85000,'pending',true,'pending','pending') returning id,updated_at::text into o,v;
r:=woodland.quick_showroom_status(actor,jsonb_build_object('id',o,'version',v,'stage','production'));
v:=r->>'version';
select * into rec from woodland.orders where id=o;
if rec.operational_status<>'production' or rec.fabrication_status<>'pending' then raise exception 'Pending fabrication incorrect'; end if;
blocked:=false;
begin perform woodland.save_showroom_order_with_payment(actor,jsonb_build_object('id',o,'version','stale','operation','lifecycle','operational_status','production','frame_work_status','completed','fabrication_status','in_progress')); exception when raise_exception then blocked:=true; end;
if not blocked then raise exception 'Stale frame edit accepted'; end if;
r:=woodland.save_showroom_order_with_payment(actor,jsonb_build_object('id',o,'version',v,'operation','lifecycle','operational_status','production','frame_work_status','completed','fabrication_status','in_progress'));
v:=r->>'version';
select * into rec from woodland.orders where id=o;
if rec.operational_status<>'production' or rec.fabrication_status<>'in_progress' or rec.frame_work_status<>'completed' or rec.quoted_total_kes<>85000 or rec.fabric_bought or rec.customer_updates_phone is not null then raise exception 'Frames ready transition or preservation failed'; end if;
if not exists(select 1 from woodland.operations_change_audit where entity_id=o and operation='showroom_lifecycle' and details->>'frame_work_status'='completed') then raise exception 'No audited frame event'; end if;
blocked:=false;
begin perform woodland.quick_showroom_status(actor,jsonb_build_object('id',o,'version',v,'stage','delivered','delivery_confirmed',true)); exception when raise_exception then blocked:=true; end;
if not blocked then raise exception 'Early delivery accepted'; end if;
r:=woodland.quick_showroom_status(actor,jsonb_build_object('id',o,'version',v,'stage','ready'));v:=r->>'version';
r:=woodland.quick_showroom_status(actor,jsonb_build_object('id',o,'version',v,'stage','delivered','delivery_confirmed',true));
select * into rec from woodland.orders where id=o;
if rec.operational_status<>'delivered' or rec.fabrication_status<>'completed' or rec.frame_work_status<>'completed' then raise exception 'Delivery failed'; end if;
if exists(select 1 from woodland.order_payments where order_id=o) or exists(select 1 from woodland.customer_update_jobs where order_id=o) then raise exception 'Unexpected payments or customer messages'; end if;
end $qa$;
rollback;
select 'PASS: pending fabrication, frames ready, audit, stale version, delivery guard, no payment or customer message; rolled back' as outcome;
