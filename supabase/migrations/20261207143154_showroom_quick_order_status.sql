create or replace function woodland.quick_showroom_status(actor uuid, payload jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,woodland as $$
declare
  previous woodland.orders%rowtype;
  entry woodland.orders%rowtype;
  order_key uuid := (payload->>'id')::uuid;
  stage text := payload->>'stage';
  next_operational text;
  next_fabrication text;
begin
  if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager')) then
    raise exception 'Owner or Manager access required' using errcode='P0001';
  end if;
  if stage is null or stage not in ('received','pending','production','fabrication','ready','delivered') then
    raise exception 'Choose a valid order status' using errcode='P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(order_key::text,0));
  select * into previous from woodland.orders where id=order_key for update;
  if not found or previous.sales_type is null or previous.updated_at::text is distinct from payload->>'version' then
    raise exception 'Order changed. Refresh the orders list and try again.' using errcode='P0001';
  end if;
  if lower(previous.status) in ('cancelled','delivered') or previous.operational_status='delivered' then
    raise exception 'This order is closed' using errcode='P0001';
  end if;
  if stage in ('production','fabrication') and previous.sales_type<>'custom' then
    raise exception 'Manufacturing stages apply only to custom orders' using errcode='P0001';
  end if;
  if stage='delivered' and ((coalesce(previous.operational_status,lower(previous.status)) is distinct from 'ready') or
     payload->'delivery_confirmed' is distinct from 'true'::jsonb) then
    raise exception 'Only a Ready order can be marked Delivered. Confirm actual handover first.' using errcode='P0001';
  end if;
  next_operational := case when stage='fabrication' then 'production' else stage end;
  next_fabrication := previous.fabrication_status;
  if previous.sales_type='custom' then
    if stage='fabrication' then next_fabrication := 'in_progress';
    elsif previous.fabrication_status='in_progress' then
      next_fabrication := case when stage in ('ready','delivered') then 'completed' else 'pending' end;
    end if;
  end if;
  update woodland.orders set operational_status=next_operational, fabrication_status=next_fabrication,
    status=case when stage='delivered' and previous.confirmed_at is not null and lower(previous.status) in ('confirmed','received','in production','in_production','ready') then 'Delivered' else previous.status end,
    updated_at=clock_timestamp() where id=order_key returning * into entry;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
    values('order',order_key,'showroom_quick_status',actor,jsonb_build_object(
      'previous_status',previous.status,'status',entry.status,'previous_operational_status',previous.operational_status,
      'operational_status',entry.operational_status,'previous_fabrication_status',previous.fabrication_status,
      'fabrication_status',entry.fabrication_status,'selected_stage',stage,'delivery_confirmed',stage='delivered'));
  return jsonb_build_object('id',entry.id,'version',entry.updated_at::text,'stage',stage);
end;
$$;
revoke all on function woodland.quick_showroom_status(uuid,jsonb) from public,anon,authenticated;
grant execute on function woodland.quick_showroom_status(uuid,jsonb) to service_role;

CREATE OR REPLACE FUNCTION woodland.save_showroom_order(actor uuid, payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'woodland'
AS $function$
declare
  entry woodland.orders%rowtype;
  previous woodland.orders%rowtype;
  staff_role text;
  request_id uuid := (payload->>'id')::uuid;
  action text := payload->>'operation';
  customer_phone text;
  new_name text;
  stock_name text;
  order_sequence text;
begin
  select role into staff_role from woodland.staff_accounts where id=actor and active;
  if staff_role is null or staff_role not in ('owner','manager') then
    raise exception 'Staff account required' using errcode='P0001';
  end if;
  if request_id is null or action is null or action not in ('create','edit','fabric_bought','lifecycle') then
    raise exception 'Invalid order operation' using errcode='P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(request_id::text,0));
  select * into previous from woodland.orders where id=request_id for update;
  if action='create' and previous.id is not null then
    if previous.sales_type is not null and exists (
      select 1 from woodland.operations_change_audit where entity_type='order' and entity_id=request_id
      and operation='showroom_create' and staff_id=actor
    ) then
      return jsonb_build_object('id',previous.id,'number',previous.external_order_id,'customer_id',previous.customer_id,'version',previous.updated_at::text);
    end if;
    raise exception 'Order already exists' using errcode='P0001';
  elsif action<>'create' and (previous.sales_type is null or previous.updated_at::text is distinct from payload->>'version') then
    raise exception 'Order changed. Reopen the order and try again.' using errcode='P0001';
  end if;

  entry := previous;
  if action in ('create','edit') then
    if action='edit' and previous.status <> 'draft' then
      raise exception 'This order is closed' using errcode='P0001';
    end if;
    select (jsonb_populate_record(previous, (select coalesce(jsonb_object_agg(key,value),'{}'::jsonb)
    from jsonb_each(payload) where key = any(array[
      'initial_payment_kes','handover_method','delivery_location','delivery_notes','repair_progress','expected_repair_date',
      'operational_status','frame_work_status','fabrication_status','instalment_period','next_instalment_date',
      'customer_id','quoted_total_kes','customer_specifications','sales_type','platform_source',
      'served_by','showroom_staff_code','ready_made_id','showroom_product','fabric_required','fabric_bought','fabric_code',
      'fabric_source','fabric_quantity','fabric_assignee','payment_arrangement','transport_agreement',
      'transport_amount_kes','transport_notes','timeline_days','scheduled_delivery_time','production_ready'
    ])))).* into entry;
    if entry.initial_payment_kes is not null then
      if entry.quoted_total_kes is null or entry.initial_payment_kes >
        entry.quoted_total_kes + (case entry.transport_agreement
          when 'client' then coalesce(entry.transport_amount_kes,0)
          when 'shared' then round(coalesce(entry.transport_amount_kes,0)/2,2)
          else 0 end)
      then raise exception 'Initial payment exceeds the agreed amount' using errcode='P0001'; end if;
      entry.initial_payment_id:=coalesce(previous.initial_payment_id,gen_random_uuid());
    else
      entry.initial_payment_id:=null;
    end if;
    if (entry.operational_status='delivered' and lower(coalesce(previous.status,''))<>'delivered' and previous.operational_status is distinct from 'delivered')
       or (previous.operational_status='delivered' and entry.operational_status is distinct from 'delivered') then
      raise exception 'Record delivery completion through the authorized delivery process first' using errcode='P0001';
    end if;
    if action='edit' and entry.sales_type is distinct from previous.sales_type then
      raise exception 'Sales type cannot change' using errcode='P0001';
    end if;
    entry.delivery_date := ((payload->>'expected_delivery_date')::date +
      coalesce(entry.scheduled_delivery_time,time '00:00')) at time zone 'Africa/Nairobi';
    if entry.scheduled_delivery_time is not null and entry.delivery_date is null then
      raise exception 'Choose an expected delivery date for the scheduled time' using errcode='P0001';
    end if;
    if length(btrim(entry.showroom_product)) > 180 then
      raise exception 'Furniture name must be 180 characters or fewer' using errcode='P0001';
    end if;
    if payload ? 'showroom_staff_code' then
      if entry.showroom_staff_code is null or not exists (
        select 1 from woodland.showroom_staff where code=entry.showroom_staff_code
      ) then
        raise exception 'Choose a showroom staff member' using errcode='P0001';
      end if;
      select staff_account_id into entry.served_by from woodland.showroom_staff where code=entry.showroom_staff_code;
    end if;
    if entry.sales_type is null or (entry.showroom_staff_code is null
      and (entry.served_by is null or (entry.served_by is distinct from previous.served_by
        and not exists(select 1 from woodland.staff_accounts where id=entry.served_by and active))))
      or (entry.fabric_assignee is not null and not exists(select 1 from woodland.staff_accounts where id=entry.fabric_assignee and active)) then
      raise exception 'Choose a sales type and active staff members' using errcode='P0001';
    end if;
    if entry.quoted_total_kes is not null and (entry.quoted_total_kes::text in ('NaN','Infinity','-Infinity')
        or entry.quoted_total_kes not between 0 and 9999999999.99 or entry.quoted_total_kes <> round(entry.quoted_total_kes,2)) then
      raise exception 'Enter a valid sales amount with up to two decimal places' using errcode='P0001';
    end if;
    if entry.customer_id is null then
      new_name := btrim(payload->>'customer_name');
      customer_phone := regexp_replace(coalesce(payload->>'customer_phone',''),'[^0-9+]','','g');
      if customer_phone ~ '^0[0-9]{9}$' then customer_phone := '+254'||substr(customer_phone,2); end if;
      if customer_phone ~ '^254[0-9]{9}$' then customer_phone := '+'||customer_phone; end if;
      if coalesce(length(new_name),0) not between 2 and 160 or customer_phone !~ '^\+[1-9][0-9]{7,14}$' then
        raise exception 'Enter a customer name and a valid phone number' using errcode='P0001';
      end if;
      perform pg_advisory_xact_lock(hashtextextended(customer_phone,1));
      select id into entry.customer_id from woodland.customers
      where regexp_replace(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),'^0([0-9]{9})$','254\1')=substr(customer_phone,2)
      order by created_at,id limit 1;
      if entry.customer_id is not null then
        raise exception 'This phone already belongs to a customer. Search and select the saved customer.' using errcode='P0001';
      end if;
      begin
        insert into woodland.customers(full_name,phone,source,created_by)
        values(new_name,customer_phone,'dashboard',actor) returning id into entry.customer_id;
      exception when unique_violation then
        raise exception 'This phone already belongs to a customer. Search and select the saved customer.' using errcode='P0001';
      end;
      insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id)
      values('customer',entry.customer_id,'created',actor);
    end if;
    if entry.sales_type='ready_made' then
      select name into stock_name from woodland.ready_mades where id=entry.ready_made_id
      and ((status in ('Available','Reserved') and source is distinct from 'dashboard_pilot_test') or id=previous.ready_made_id);
      if stock_name is null then raise exception 'Choose an available or reserved Ready Made' using errcode='P0001'; end if;
      entry.showroom_product := stock_name;
    end if;
    if jsonb_typeof(entry.customer_specifications) is distinct from 'object'
      or (entry.sales_type='repair' and coalesce(length(btrim(entry.customer_specifications->>'repair_details')),0)<5)
      or (entry.customer_specifications->>'measurement_type'='custom' and (
        coalesce(length(btrim(entry.customer_specifications->>'dimensions')),0)=0
        or coalesce(entry.customer_specifications->>'units','') not in ('cm','mm','m','in','ft')
      )) then
      raise exception 'Enter the relevant repair details or custom dimensions and units' using errcode='P0001';
    end if;
  end if;

  case action
    when 'create' then
      order_sequence := nextval('woodland.order_number_seq')::text;
      insert into woodland.orders(id,external_order_id,customer_id,status,quoted_total_kes,customer_specifications,
        initial_payment_kes,initial_payment_id,handover_method,delivery_location,delivery_notes,repair_progress,expected_repair_date,
        operational_status,frame_work_status,fabrication_status,instalment_period,next_instalment_date,
        sales_type,platform_source,served_by,showroom_staff_code,ready_made_id,showroom_product,fabric_required,fabric_bought,fabric_code,
        fabric_source,fabric_quantity,fabric_assignee,payment_arrangement,transport_agreement,transport_amount_kes,
        transport_notes,timeline_days,scheduled_delivery_time,production_ready,delivery_date)
      values(request_id,'WDL-'||to_char(now() at time zone 'Africa/Nairobi','YYYY')||'-'||lpad(order_sequence,greatest(6,length(order_sequence)),'0'),
        entry.customer_id,'draft',entry.quoted_total_kes,entry.customer_specifications,
        entry.initial_payment_kes,entry.initial_payment_id,entry.handover_method,entry.delivery_location,entry.delivery_notes,entry.repair_progress,entry.expected_repair_date,
        entry.operational_status,entry.frame_work_status,entry.fabrication_status,entry.instalment_period,entry.next_instalment_date,
        entry.sales_type,entry.platform_source,
        entry.served_by,entry.showroom_staff_code,entry.ready_made_id,btrim(entry.showroom_product),coalesce(entry.fabric_required,false),coalesce(entry.fabric_bought,false),
        entry.fabric_code,entry.fabric_source,entry.fabric_quantity,entry.fabric_assignee,entry.payment_arrangement,
        entry.transport_agreement,entry.transport_amount_kes,entry.transport_notes,entry.timeline_days,
        entry.scheduled_delivery_time,coalesce(entry.production_ready,false),entry.delivery_date) returning * into entry;
    when 'edit' then null;
    when 'lifecycle' then
      if lower(previous.status)='cancelled' then raise exception 'This order is cancelled' using errcode='P0001'; end if;
      entry.operational_status := payload->>'operational_status';
      entry.frame_work_status := payload->>'frame_work_status';
      if previous.sales_type='custom' then
        entry.fabrication_status := payload->>'fabrication_status';
      else
        entry.frame_work_status := previous.frame_work_status;
      end if;
      if previous.sales_type='repair' then
        entry.repair_progress := payload->>'repair_progress';
        entry.expected_repair_date := (payload->>'expected_repair_date')::date;
      end if;
      if (entry.operational_status='delivered' and lower(previous.status)<>'delivered' and previous.operational_status is distinct from 'delivered')
        or ((lower(previous.status)='delivered' or previous.operational_status='delivered') and entry.operational_status is distinct from 'delivered') then
        raise exception 'Delivery completion is managed through the authorized delivery process' using errcode='P0001';
      end if;
    when 'fabric_bought' then
      if not previous.fabric_required or previous.fabric_bought or lower(previous.status) in ('delivered','cancelled') or previous.operational_status='delivered' then
        raise exception 'Fabric purchase is no longer outstanding' using errcode='P0001';
      end if;
      entry.fabric_bought := true;
  end case;

  if action<>'create' then
    update woodland.orders set initial_payment_kes=entry.initial_payment_kes,initial_payment_id=entry.initial_payment_id,
      handover_method=entry.handover_method,delivery_location=entry.delivery_location,delivery_notes=entry.delivery_notes,
      repair_progress=entry.repair_progress,expected_repair_date=entry.expected_repair_date,operational_status=entry.operational_status,frame_work_status=entry.frame_work_status,
      fabrication_status=entry.fabrication_status,instalment_period=entry.instalment_period,next_instalment_date=entry.next_instalment_date,customer_id=entry.customer_id,quoted_total_kes=entry.quoted_total_kes,
      customer_specifications=entry.customer_specifications,platform_source=entry.platform_source,served_by=entry.served_by,showroom_staff_code=entry.showroom_staff_code,
      ready_made_id=entry.ready_made_id,showroom_product=btrim(entry.showroom_product),fabric_required=entry.fabric_required,
      fabric_bought=entry.fabric_bought,fabric_code=entry.fabric_code,fabric_source=entry.fabric_source,
      fabric_quantity=entry.fabric_quantity,fabric_assignee=entry.fabric_assignee,payment_arrangement=entry.payment_arrangement,
      transport_agreement=entry.transport_agreement,transport_amount_kes=entry.transport_amount_kes,transport_notes=entry.transport_notes,
      timeline_days=entry.timeline_days,scheduled_delivery_time=entry.scheduled_delivery_time,production_ready=entry.production_ready,
      delivery_date=entry.delivery_date,updated_at=clock_timestamp()
    where id=request_id returning * into entry;
  end if;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
  values('order',entry.id,'showroom_'||action,actor,jsonb_build_object('previous_status',previous.status,'status',entry.status,
    'previous_delivery',previous.delivery_date,'delivery',entry.delivery_date,'reason',payload->>'reason',
    'previous_operational_status',previous.operational_status,'operational_status',entry.operational_status,
    'previous_repair_progress',previous.repair_progress,'repair_progress',entry.repair_progress,
    'previous_initial_payment',previous.initial_payment_kes,'initial_payment',entry.initial_payment_kes,
    'previous_frame_work_status',previous.frame_work_status,'frame_work_status',entry.frame_work_status,
    'previous_fabrication_status',previous.fabrication_status,'fabrication_status',entry.fabrication_status,
    'previous_staff',previous.served_by,'staff',entry.served_by,
    'previous_showroom_staff',previous.showroom_staff_code,'showroom_staff',entry.showroom_staff_code,'previous_price',previous.quoted_total_kes,'price',entry.quoted_total_kes,
    'previous_fabric_bought',previous.fabric_bought,'fabric_bought',entry.fabric_bought));
  return jsonb_build_object('id',entry.id,'number',entry.external_order_id,'customer_id',entry.customer_id,'version',entry.updated_at::text);
end;
$function$
;

CREATE OR REPLACE FUNCTION woodland.phase2_finalize_terms(actor uuid, order_key uuid, expected_version text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'woodland'
AS $function$
begin
  if not exists(select 1 from woodland.staff_accounts where id=actor and active and role='owner') then
    raise exception 'Owner approval required to finalize terms' using errcode='42501';
  end if;
  update woodland.orders o set status=case when o.operational_status='delivered' then 'Delivered' else 'confirmed' end,confirmed_by=actor,confirmed_at=clock_timestamp(),updated_at=clock_timestamp()
    where o.id=order_key and o.status='draft' and o.updated_at::text=expected_version and o.sales_type is not null
      and o.customer_id is not null and o.quoted_total_kes>0 and o.transport_agreement is not null
      and (o.transport_agreement='free' or o.transport_amount_kes is not null);
  if not found then raise exception 'Order changed or agreed price and transport terms are incomplete'; end if;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id)
    values('order',order_key,'phase2_terms_finalized',actor);
end;
$function$
;
