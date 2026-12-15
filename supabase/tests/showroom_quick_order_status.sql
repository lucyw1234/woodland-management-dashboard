begin;
do $qa$
declare
  actor uuid; manager uuid; c uuid; o uuid; v text; r jsonb; p uuid:=gen_random_uuid(); stage text; blocked boolean; rec woodland.orders%rowtype;
begin
  select id into actor from woodland.staff_accounts where active and role='owner' limit 1;
  select id into manager from woodland.staff_accounts where active and role='manager' limit 1;
  if actor is null or manager is null then raise exception 'Missing test roles'; end if;
  insert into woodland.customers(full_name) values('QA status transition fixture') returning id into c;
  insert into woodland.orders(customer_id,external_order_id,sales_type,platform_source,served_by,showroom_product,payment_arrangement,transport_agreement,quoted_total_kes,operational_status,fabric_required,frame_work_status)
    values(c,'QA-STATUS-'||gen_random_uuid(),'custom','walk_in',manager,'QA sofa','full','free',85000,'pending',true,'pending') returning id,updated_at::text into o,v;
  blocked:=false;
  begin perform woodland.quick_showroom_status(gen_random_uuid(),jsonb_build_object('id',o,'version',v,'stage','production')); exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'Unauthorized access'; end if;
  blocked:=false;
  begin perform woodland.quick_showroom_status(manager,jsonb_build_object('id',o,'version',v,'stage','delivered','delivery_confirmed',true)); exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'Early delivery allowed'; end if;
  foreach stage in array array['received','pending','production','fabrication','ready'] loop
    r:=woodland.quick_showroom_status(manager,jsonb_build_object('id',o,'version',v,'stage',stage));
    v:=r->>'version';
    select * into rec from woodland.orders where id=o;
    if stage='fabrication' then
      if rec.operational_status<>'production' or rec.fabrication_status<>'in_progress' then raise exception 'Fabrication incorrect'; end if;
    elsif rec.operational_status<>stage then raise exception 'Wrong stage %',stage;
    end if;
  end loop;
  if rec.fabrication_status<>'completed' then raise exception 'Fabrication not completed'; end if;
  blocked:=false;
  begin perform woodland.quick_showroom_status(manager,jsonb_build_object('id',o,'version','old','stage','pending')); exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'Stale version accepted'; end if;
  blocked:=false;
  begin perform woodland.quick_showroom_status(manager,jsonb_build_object('id',o,'version',v,'stage','delivered')); exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'Unconfirmed delivery accepted'; end if;
  blocked:=false;
  begin perform woodland.quick_showroom_status(actor,jsonb_build_object('id',o,'version',v,'stage','delivered','delivery_confirmed',true)); exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'Unpaid draft delivery accepted'; end if;
  perform woodland.phase2_finalize_terms(actor,o,v);
  select updated_at::text into v from woodland.orders where id=o;
  perform woodland.phase2_payment(actor,o,jsonb_build_object('operation','record','id',p,'amount',85000,'method','cash','purpose','full','paid_at',clock_timestamp()));
  blocked:=false;
  begin perform woodland.quick_showroom_status(actor,jsonb_build_object('id',o,'version',v,'stage','delivered','delivery_confirmed',true)); exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'Unconfirmed payment delivery accepted'; end if;
  perform woodland.phase2_payment(actor,o,jsonb_build_object('operation','verify','id',p,'review_confirmed',true,'reason','QA fixture confirmed'));
  select updated_at::text into v from woodland.orders where id=o;
  r:=woodland.quick_showroom_status(actor,jsonb_build_object('id',o,'version',v,'stage','delivered','delivery_confirmed',true)); v:=r->>'version';
  select * into rec from woodland.orders where id=o;
  if rec.status<>'Delivered' or rec.operational_status<>'delivered' or rec.confirmed_at is null or rec.quoted_total_kes<>85000 or rec.fabric_bought or rec.frame_work_status<>'pending' then raise exception 'Delivery modified unrelated data'; end if;
  blocked:=false;
  begin perform woodland.quick_showroom_status(actor,jsonb_build_object('id',o,'version',v,'stage','ready')); exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'Delivered reopened'; end if;
  if (select count(*) from woodland.operations_change_audit where entity_id=o and operation='showroom_quick_status')<>6 then raise exception 'Missing audit'; end if;
  if (select count(*) from woodland.order_payments where order_id=o and verification_status='verified')<>1 then raise exception 'Unexpected payment'; end if;
end $qa$;
rollback;
select 'PASS: unpaid and pending payment delivery blocked; settled delivery accepted; rolled back' as outcome;
