CREATE OR REPLACE FUNCTION woodland.phase2_payment(actor uuid, order_key uuid, request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'woodland'
AS $function$
declare
  actor_role text;
  entry woodland.orders%rowtype;
  payment woodland.order_payments%rowtype;
  operation text := request->>'operation';
  payment_key uuid := (request->>'id')::uuid;
  amount numeric := (request->>'amount')::numeric;
  method text := request->>'method';
  payment_purpose text := request->>'purpose';
  payment_time timestamptz := (request->>'paid_at')::timestamptz;
  txn text := nullif(upper(btrim(request->>'reference')),'');
  evidence text := nullif(btrim(request->>'reason'),'');
  memo text := nullif(btrim(request->>'notes'),'');
  total numeric;
  paid numeric;
  pending numeric;
begin
  select role into actor_role from woodland.staff_accounts where id=actor and active;
  if actor_role is null or actor_role not in ('owner','manager','sales') then
    raise exception 'Owner or Manager access required' using errcode='42501';
  end if;
  if operation is null or operation not in ('record','verify') or payment_key is null then
    raise exception 'Invalid payment operation';
  end if;

  if operation='verify' and ((request->'review_confirmed') is distinct from 'true'::jsonb
      or coalesce(length(evidence),0) not between 5 and 500) then
    raise exception 'Confirm that the funds were received and record verification evidence';
  end if;

  select * into entry from woodland.orders where id=order_key for update;
  if not found or entry.sales_type is null or entry.customer_id is null or (
       (entry.confirmed_at is null or lower(entry.status) not in ('confirmed','received','in production','ready','delivered'))
       and not (operation='record' and entry.status='draft' and entry.initial_payment_id is not distinct from payment_key
         and entry.initial_payment_kes is not distinct from amount)
     )
     or entry.quoted_total_kes is null or entry.quoted_total_kes <= 0 or entry.transport_agreement is null
     or (entry.transport_agreement in ('client','shared') and entry.transport_amount_kes is null) then
    raise exception 'Finalize the order and transport terms before recording payment';
  end if;
  total := entry.quoted_total_kes + case entry.transport_agreement
    when 'client' then entry.transport_amount_kes
    when 'shared' then round(entry.transport_amount_kes/2,2) else 0 end;
  select coalesce(sum(amount_kes),0) into paid from woodland.order_payments
    where order_id=order_key and verification_status='verified';
  select * into payment from woodland.order_payments where id=payment_key;
  if operation='verify' and actor_role<>'owner' and payment.recorded_by is distinct from actor then
    raise exception 'Only the staff member who recorded this payment or the owner may confirm it' using errcode='42501';
  end if;
  if operation='record' then
    if amount is null or amount not between 0.01 and 9999999999.99 or amount <> round(amount,2) then
      raise exception 'Use a positive KES amount with up to two decimals';
    end if;
    if method is null or method not in ('mpesa','cash','bank_transfer','other')
       or payment_purpose is null or payment_purpose not in ('deposit','instalment','partial','final','transport','full')
       or payment_time is null or not isfinite(payment_time) or payment_time>clock_timestamp()
       or length(memo)>1000 or (method<>'cash' and txn is null)
       or (txn is not null and txn !~ '^[A-Z0-9][A-Z0-9._/-]{2,119}$') then
      raise exception 'Check method, purpose, payment time, notes and transaction reference';
    end if;
    if payment.id is not null then
      if payment.order_id=order_key and payment.recorded_by=actor and payment.amount_kes=amount
         and payment.payment_method=method and payment.purpose=payment_purpose and payment.paid_at=payment_time
         and payment.request_reference is not distinct from txn and payment.notes is not distinct from memo then
        return jsonb_build_object('id',payment.id,'status',payment.verification_status,'balance',total-paid);
      end if;
      raise exception 'Payment submission ID already used';
    end if;
    select coalesce(sum(amount_kes),0) into pending from woodland.order_payments
      where order_id=order_key and verification_status='pending';
    if amount > total-paid-pending then raise exception 'Amount exceeds the balance and requires authorized review'; end if;
    if txn is not null then
      perform pg_advisory_xact_lock(hashtextextended(txn,2));
      if exists (select 1 from woodland.order_payments where upper(btrim(external_payment_reference))=txn
        or upper(btrim(request_reference))=txn) then
        raise exception 'Transaction reference already recorded';
      end if;
    end if;
    insert into woodland.order_payments(id,order_id,external_payment_reference,payment_method,amount_kes,payment_date,
      verification_status,notes,recorded_by,paid_at,purpose,request_reference)
    values(payment_key,order_key,coalesce(txn,'cash:'||payment_key::text),method,amount,
      (payment_time at time zone 'Africa/Nairobi')::date,'pending',memo,actor,payment_time,payment_purpose,txn)
    returning * into payment;
  else
    if payment.id is null or payment.order_id<>order_key or payment.recorded_by is null then
      raise exception 'Phase 2 payment was not found';
    end if;
    if payment.verification_status='verified' then
      return jsonb_build_object('id',payment.id,'status','verified','balance',total-paid);
    end if;
    if payment.verification_status<>'pending' then raise exception 'Payment must be pending'; end if;
    if payment.amount_kes > total-paid then raise exception 'Amount exceeds the balance and requires authorized review'; end if;
    update woodland.order_payments set verification_status='verified',verified_by=actor,verified_at=clock_timestamp()
      where id=payment.id returning * into payment;
    paid := paid + payment.amount_kes;
  end if;
  insert into woodland.payment_action_audit(payment_id,order_id,action,staff_id,reason)
    values(payment.id,order_key,case operation when 'record' then 'submitted' else 'verified' end,actor,
      case when operation='verify' then evidence end);
  return jsonb_build_object('id',payment.id,'status',payment.verification_status,'balance',total-paid);
end;
$function$;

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
  if staff_role is null or staff_role not in ('owner','manager','sales') then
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

  if staff_role='sales' and action<>'create' and (action<>'edit' or not exists(select 1 from woodland.operations_change_audit where entity_type='order' and entity_id=request_id and operation='showroom_create' and staff_id=actor)) then raise exception 'Sales staff may edit only their own draft orders' using errcode='42501'; end if;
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
$function$;

CREATE OR REPLACE FUNCTION woodland.phase2_prepare_receipt(actor uuid, payment_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'woodland'
AS $function$
declare
  payment woodland.order_payments%rowtype;
  entry woodland.orders%rowtype;
  receipt woodland.receipts%rowtype;
  snapshot jsonb;
  prior numeric;
  charge numeric;
begin
  if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager','sales')) then
    raise exception 'Owner or Manager receipt issuance required' using errcode='42501';
  end if;
  select * into payment from woodland.order_payments where id=payment_key;
  if not found then raise exception 'Payment not found'; end if;
  if exists(select 1 from woodland.staff_accounts where id=actor and role='sales') and actor is distinct from payment.verified_by then raise exception 'Sales staff can issue only receipts for payments they confirmed' using errcode='42501'; end if;
  select * into entry from woodland.orders where id=payment.order_id for update;
  select * into payment from woodland.order_payments where id=payment_key for update;
  if payment.verification_status<>'verified' or payment.recorded_by is null or entry.sales_type is null
     or entry.confirmed_at is null or lower(entry.status) not in ('confirmed','received','in production','ready','delivered')
     or entry.quoted_total_kes is null or entry.quoted_total_kes<=0 or entry.transport_agreement is null
     or (entry.transport_agreement in ('client','shared') and entry.transport_amount_kes is null) then
    raise exception 'A verified Phase 2 payment and finalized order are required';
  end if;
  select * into receipt from woodland.receipts where receipt_request_key='payment:'||payment_key::text;
  if found then
    if receipt.phase2_snapshot is null then raise exception 'A legacy receipt already exists for this payment'; end if;
    return jsonb_build_object('id',receipt.id,'status',receipt.status,'number',receipt.receipt_number,'snapshot',receipt.phase2_snapshot);
  end if;
  if exists(select 1 from woodland.receipts where payment_id=payment_key) then
    raise exception 'A legacy receipt already exists for this payment';
  end if;
  select coalesce(sum(amount_kes),0) into prior from woodland.order_payments
    where order_id=entry.id and verification_status='verified'
    and (verified_at,id)<(payment.verified_at,payment.id);
  charge := case entry.transport_agreement when 'client' then entry.transport_amount_kes
    when 'shared' then round(entry.transport_amount_kes/2,2) else 0 end;
  select jsonb_build_object(
    'issuedAt',clock_timestamp(),'customer',c.full_name,'phone',c.phone,'orderNumber',entry.external_order_id,
    'furniture',entry.showroom_product,'subtotal',entry.quoted_total_kes*100,'discount',0,'transport',charge*100,
    'previousPayments',prior*100,'received',payment.amount_kes*100,'method',payment.payment_method,
    'reference',payment.request_reference,'purpose',payment.purpose,'staff',a.display_name
  ) into snapshot from woodland.customers c join woodland.staff_accounts a on a.id=payment.verified_by
    where c.id=entry.customer_id and nullif(btrim(c.phone),'') is not null;
  if snapshot is null then raise exception 'The saved customer needs a phone number'; end if;

  -- Start in generating to avoid the legacy receipt approval delivery trigger.
  insert into woodland.receipts(order_id,payment_id,receipt_request_key,status,approved_by,approved_at,phase2_snapshot)
    values(entry.id,payment_key,'payment:'||payment_key::text,'generating',actor,clock_timestamp(),snapshot)
    returning * into receipt;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
    values('order',entry.id,'phase2_receipt_prepared',actor,jsonb_build_object('receipt_id',receipt.id,'payment_id',payment_key));
  return jsonb_build_object('id',receipt.id,'status',receipt.status,'snapshot',snapshot);
end;
$function$;

CREATE OR REPLACE FUNCTION woodland.finalize_dashboard_receipt(actor uuid, receipt_key uuid, proposed_number bigint, private_pdf_path text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'woodland'
AS $function$
declare
  receipt woodland.receipts%rowtype;
  counter woodland.dashboard_receipt_counter%rowtype;
  official text;
begin
  if not exists (select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager','sales')) then
    raise exception 'Owner or Manager receipt issuance required' using errcode='42501';
  end if;

  select * into receipt from woodland.receipts where id=receipt_key for update;
  if not found then raise exception 'Receipt does not exist'; end if;
  if exists(select 1 from woodland.staff_accounts where id=actor and role='sales') and receipt.approved_by is distinct from actor then raise exception 'Sales staff may finalize only receipts they prepared' using errcode='42501'; end if;
  if receipt.status='issued' and receipt.receipt_number like 'WDL-RCP-%' then
    return receipt.receipt_number;
  end if;
  if receipt.status not in ('approved','generating') or receipt.receipt_number is not null
     or receipt.approved_by is null or receipt.approved_at is null
     or receipt.receipt_request_key is distinct from ('payment:'||receipt.payment_id::text) then
    raise exception 'An approved, unnumbered receipt is required';
  end if;

  perform 1 from woodland.order_payments p
    join woodland.orders o on o.id=p.order_id
    where p.id=receipt.payment_id and o.id=receipt.order_id
      and p.verification_status='verified' and p.amount_kes>0
      and o.customer_id is not null and o.confirmed_at is not null and o.quoted_total_kes>0
      and lower(o.status) in ('confirmed','received','in production','ready','delivered')
      and o.transport_agreement is not null
      and (o.transport_agreement='free' or o.transport_amount_kes is not null)
    for update of p,o;
  if not found then raise exception 'A verified payment and finalized order are required'; end if;
  if exists(select 1 from woodland.receipts where payment_id=receipt.payment_id and id<>receipt_key
      and receipt_number like 'WDL-RCP-%') then
    raise exception 'An official receipt already exists for this payment';
  end if;

  select * into strict counter from woodland.dashboard_receipt_counter where singleton for update;
  if not counter.issuance_enabled then raise exception 'Official dashboard receipt issuance is disabled'; end if;
  if proposed_number is distinct from counter.next_number then
    raise exception 'Receipt number changed; render again with the current number' using errcode='40001';
  end if;
  official := 'WDL-RCP-'||lpad(counter.next_number::text,greatest(6,length(counter.next_number::text)),'0');
  if private_pdf_path is null or private_pdf_path not like (receipt_key::text||'/'||official||'/%')
     or private_pdf_path !~ '^[0-9a-f-]+/WDL-RCP-[0-9]+/[0-9a-f-]+[.]pdf$'
     or not exists(select 1 from storage.objects s join storage.buckets b on b.id=s.bucket_id
       where b.id='woodland-order-receipts' and not b.public and s.name=private_pdf_path) then
    raise exception 'The numbered PDF must be present in private receipt storage';
  end if;

  update woodland.receipts set receipt_number=official,status='issued',document_url=private_pdf_path,
    document_provider='woodland-private',generated_at=clock_timestamp() where id=receipt_key;
  update woodland.dashboard_receipt_counter set next_number=counter.next_number+1 where singleton;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
    values('order',receipt.order_id,'dashboard_receipt_issued',actor,
      jsonb_build_object('receipt_id',receipt_key,'receipt_number',official));
  return official;
end;
$function$;
-- Deferred orders and transactional customer updates. No historical backfill.
alter table woodland.orders drop constraint orders_sales_type_check,
  add constraint orders_sales_type_check check (sales_type in ('custom','ready_made','repair','deferred')),
  add column customer_updates_phone text,
  add constraint orders_updates_phone_check check (customer_updates_phone ~ '^[1-9][0-9]{7,14}$');

create table woodland.customer_update_control (
  singleton boolean primary key default true check(singleton),
  receipts_enabled boolean not null default false,
  notifications_enabled boolean not null default false,
  review_url text not null default 'https://share.google/8Fmy9mtLYguczXBPZ',
  activated_at timestamptz
);
insert into woodland.customer_update_control(singleton) values(true);
alter table woodland.customer_update_control enable row level security;
revoke all on woodland.customer_update_control from public,anon,authenticated;

create table woodland.customer_update_jobs (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  kind text not null check(kind in ('receipt','order','production','reminder','delivered','probe')),
  order_id uuid references woodland.orders(id),
  payment_id uuid references woodland.order_payments(id),
  actor_id uuid references woodland.staff_accounts(id),
  scheduled_for timestamptz,
  due_at timestamptz not null default clock_timestamp(),
  state text not null default 'queued' check(state in ('queued','claimed','processing','accepted','issued_only','failed','unknown','cancelled','probe_passed')),
  claim_token uuid, claim_until timestamptz,
  attempts integer not null default 0,
  provider_message_id text,
  reason_code text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((kind='probe')=(order_id is null)),
  check ((kind='receipt')=(payment_id is not null))
);
create index customer_update_jobs_due on woodland.customer_update_jobs (state,due_at);
create index customer_update_jobs_order on woodland.customer_update_jobs (order_id,created_at);
alter table woodland.customer_update_jobs enable row level security;
revoke all on woodland.customer_update_jobs from public,anon,authenticated;

create function woodland.customer_update_phone(value text)
returns text language sql immutable set search_path=pg_catalog as $$
  select case when d ~ '^[1-9][0-9]{7,14}$' then d else null end
  from (select regexp_replace(regexp_replace(regexp_replace(coalesce(value,''),'[[:space:]().-]','','g'),'^\+',''),'^0([17][0-9]{8})$','254\1') d) x
$$;
create function woodland.guard_deferred_order()
returns trigger language plpgsql set search_path=pg_catalog,woodland as $$
begin
 if new.sales_type='deferred' then
   if coalesce(new.operational_status,'pending')<>'pending' or lower(new.status) in ('ready','delivered','in production','in_production') then
     raise exception 'Deferred production is on hold until Woodland approves the customer journey';
   end if;
   new.operational_status:='pending';
   new.frame_work_status:='not_required'; new.fabrication_status:='not_required';
   new.fabric_required:=false; new.fabric_bought:=false; new.production_ready:=false;
   new.delivery_date:=null; new.scheduled_delivery_time:=null;
 end if;
 return new;
end $$;
create trigger guard_deferred_order before insert or update on woodland.orders for each row execute function woodland.guard_deferred_order();

create function woodland.set_order_whatsapp_consent(actor uuid,order_key uuid,enabled boolean,expected_version text)
returns text language plpgsql set search_path=pg_catalog,woodland as $$
declare entry woodland.orders%rowtype; phone text; ver text;
begin
 if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager','sales')) then raise exception 'Staff account required' using errcode='42501'; end if;
 select * into entry from woodland.orders where id=order_key for update;
 if not found or entry.sales_type is null or entry.updated_at::text is distinct from expected_version then raise exception 'Order changed. Refresh it first'; end if;
 if enabled then
   select woodland.customer_update_phone(c.phone) into phone from woodland.customers c where id=entry.customer_id;
   if phone is null then raise exception 'A valid saved WhatsApp number is required'; end if;
 end if;
 if entry.customer_updates_phone is distinct from phone then
   update woodland.orders set customer_updates_phone=phone,updated_at=clock_timestamp() where id=order_key returning updated_at::text into ver;
   insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details) values('order',order_key,'customer_whatsapp_permission',actor,jsonb_build_object('enabled',enabled));
 else ver:=entry.updated_at::text;
 end if;
 return ver;
end $$;

create function woodland.enqueue_customer_order_update()
returns trigger language plpgsql set search_path=pg_catalog,woodland as $$
declare cfg woodland.customer_update_control%rowtype; old_stage text; new_stage text; has_permission boolean;
begin
 select * into cfg from woodland.customer_update_control where singleton;
 if not cfg.notifications_enabled or cfg.activated_at is null or new.sales_type is null then return new; end if;
 has_permission:=new.customer_updates_phone is not null;
 if not has_permission or lower(new.status)='cancelled' then
   update woodland.customer_update_jobs set state='cancelled',reason_code='permission_or_order_changed',updated_at=clock_timestamp() where order_id=new.id and kind in ('order','production','reminder','delivered') and state in ('queued','claimed');
   return new;
 end if;
 new_stage:=coalesce(new.operational_status,lower(new.status));
 old_stage:=case when tg_op='UPDATE' then coalesce(old.operational_status,lower(old.status)) else null end;
 -- No initial payment: an order acknowledgement, not a receipt.
 if new.created_at>=cfg.activated_at and coalesce(new.initial_payment_kes,0)=0 and
    (tg_op='INSERT' or old.customer_updates_phone is distinct from new.customer_updates_phone) then
   insert into woodland.customer_update_jobs(event_key,kind,order_id) values('order:'||new.id,'order',new.id) on conflict(event_key) do nothing;
 end if;
 if new.sales_type<>'deferred' and new_stage='production' and (old_stage is distinct from 'production' or (new.created_at>=cfg.activated_at and old.customer_updates_phone is null)) then
   insert into woodland.customer_update_jobs(event_key,kind,order_id) values('production:'||new.id,'production',new.id) on conflict(event_key) do nothing;
 end if;
 if new.sales_type<>'deferred' and new_stage='delivered' and old_stage is distinct from 'delivered' then
   insert into woodland.customer_update_jobs(event_key,kind,order_id) values('delivered:'||new.id,'delivered',new.id) on conflict(event_key) do nothing;
 end if;
 if tg_op='INSERT' or old.delivery_date is distinct from new.delivery_date or old.confirmed_at is distinct from new.confirmed_at or old.customer_updates_phone is distinct from new.customer_updates_phone or new_stage is distinct from old_stage then
   update woodland.customer_update_jobs set state='cancelled',reason_code='schedule_changed',updated_at=clock_timestamp()
    where order_id=new.id and kind='reminder' and state in ('queued','claimed') and (scheduled_for is distinct from new.delivery_date or new_stage='delivered');
   if new.sales_type<>'deferred' and new_stage not in ('delivered','cancelled') and new.confirmed_at is not null and new.delivery_date>clock_timestamp() and new.handover_method in ('delivery','collection') then
      insert into woodland.customer_update_jobs(event_key,kind,order_id,scheduled_for,due_at)
        values('reminder:'||new.id||':'||extract(epoch from new.delivery_date)::text,'reminder',new.id,new.delivery_date,greatest(clock_timestamp(),new.delivery_date-interval '3 days'))
        on conflict(event_key) do update set state='queued',reason_code=null,updated_at=clock_timestamp(),due_at=excluded.due_at where customer_update_jobs.state='cancelled';
   end if;
 end if;
 return new;
end $$;
create trigger enqueue_customer_order_update after insert or update of operational_status,status,delivery_date,confirmed_at,customer_updates_phone on woodland.orders for each row execute function woodland.enqueue_customer_order_update();

create function woodland.enqueue_customer_payment_receipt()
returns trigger language plpgsql set search_path=pg_catalog,woodland as $$
begin
 if new.verification_status='verified' and new.recorded_by is not null and new.verified_by is not null and
   (tg_op='INSERT' or old.verification_status is distinct from 'verified') and
   exists(select 1 from woodland.customer_update_control c where singleton and receipts_enabled and activated_at is not null and new.verified_at>=activated_at) then
   insert into woodland.customer_update_jobs(event_key,kind,order_id,payment_id,actor_id) values('receipt:'||new.id,'receipt',new.order_id,new.id,new.verified_by) on conflict(event_key) do nothing;
 end if;
 return new;
end $$;
create trigger enqueue_customer_payment_receipt after insert or update of verification_status on woodland.order_payments for each row execute function woodland.enqueue_customer_payment_receipt();

create function woodland.claim_customer_update_jobs()
returns table(job_id uuid,token uuid) language plpgsql set search_path=pg_catalog,woodland as $$
begin
 update woodland.customer_update_jobs set state='unknown',reason_code='worker_interrupted',claim_token=null,claim_until=null,updated_at=clock_timestamp()
 where state='processing' and updated_at<clock_timestamp()-interval '5 minutes';
 return query
 with eligible as (
   select j.id from woodland.customer_update_jobs j cross join woodland.customer_update_control c
   where c.singleton and (j.kind='probe' or (j.kind='receipt' and c.receipts_enabled) or (j.kind in ('order','production','reminder','delivered') and c.notifications_enabled))
    and j.due_at<=clock_timestamp() and (j.state='queued' or (j.state='claimed' and j.claim_until<clock_timestamp()))
    order by j.due_at,j.created_at,j.id for update of j skip locked limit 3
 )
 update woodland.customer_update_jobs j set state='claimed',claim_token=gen_random_uuid(),claim_until=clock_timestamp()+interval '3 minutes',updated_at=clock_timestamp()
 from eligible where j.id=eligible.id returning j.id,j.claim_token;
end $$;
revoke execute on function woodland.customer_update_phone(text),woodland.guard_deferred_order(),woodland.set_order_whatsapp_consent(uuid,uuid,boolean,text),woodland.enqueue_customer_order_update(),woodland.enqueue_customer_payment_receipt(),woodland.claim_customer_update_jobs() from public,anon,authenticated;

CREATE OR REPLACE FUNCTION woodland.save_showroom_order_with_payment(actor uuid, payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'woodland'
AS $function$
declare
  order_key uuid := (payload->>'id')::uuid;
  action text := payload->>'operation';
  amount numeric := (payload->>'initial_payment_kes')::numeric;
  entry woodland.orders%rowtype;
  result jsonb;
  has_initial boolean;
  committed numeric;
  total numeric;
begin
  if action not in ('create','edit') then
    return woodland.save_showroom_order(actor,payload);
  end if;
  if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager','sales')) then
    raise exception 'Staff account required' using errcode='42501';
  end if;
  if amount is not null and (amount not between 0 and 9999999999.99 or amount <> round(amount,2)) then
    raise exception 'Use a nonnegative KES amount with up to two decimals';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(order_key::text,0));
  select * into entry from woodland.orders where id=order_key for update;
  select exists(select 1 from woodland.order_payments where id=entry.initial_payment_id and order_id=order_key)
    into has_initial;
  if has_initial and action='edit' and amount>0 then
    raise exception 'Initial payment is already recorded. Use Payments and receipts for instalments.';
  end if;
  if has_initial then
    payload := payload-'initial_payment_kes';
  elsif amount=0 then
    payload := jsonb_set(payload,'{initial_payment_kes}','null');
  end if;
  result := woodland.save_showroom_order(actor,payload);
  select * into entry from woodland.orders where id=order_key;
  if action='create' and has_initial then return result || jsonb_build_object('initial_payment_id',entry.initial_payment_id); end if;
  total := entry.quoted_total_kes + case entry.transport_agreement
    when 'client' then entry.transport_amount_kes when 'shared' then round(entry.transport_amount_kes/2,2) else 0 end;
  select coalesce(sum(amount_kes),0) into committed from woodland.order_payments
    where order_id=order_key and verification_status in ('verified','pending');
  if committed>0 and (total is null or total<committed) then
    raise exception 'Total payable cannot be below payments already recorded';
  end if;
  if amount>0 then
    if not exists(select 1 from woodland.showroom_payment_control where singleton and manual_enabled) then
      raise exception 'Payment recording is disabled';
    end if;
    if entry.initial_payment_id is null or entry.initial_payment_kes is distinct from amount then
      raise exception 'Order payment changed. Reopen the order and try again.';
    end if;
    perform woodland.phase2_payment(actor,order_key,jsonb_build_object(
      'id',entry.initial_payment_id,'operation','record','amount',amount,
      'method',payload->>'initial_method','reference',payload->>'initial_reference',
      'purpose',case when amount=total then 'full' else 'deposit' end,'paid_at',clock_timestamp()));
  end if;
  if payload ? 'customer_updates_consent' then
    select * into entry from woodland.orders where id=order_key;
    perform woodland.set_order_whatsapp_consent(actor,order_key,coalesce((payload->>'customer_updates_consent')::boolean,false),entry.updated_at::text);
    select * into entry from woodland.orders where id=order_key;
  end if;
  if amount>0 and not has_initial and payload->'confirm_funds'='true'::jsonb then
    if not exists(select 1 from woodland.showroom_payment_control where singleton and manual_enabled and verification_enabled) then raise exception 'Payment confirmation disabled'; end if;
    perform woodland.showroom_ledger_payment(actor,order_key,jsonb_build_object('operation','verify','id',entry.initial_payment_id,'version',entry.updated_at::text,'review_confirmed',true,'reason','Staff confirmed payment received while saving order'));
    select * into entry from woodland.orders where id=order_key;
  end if;
  if entry.sales_type='deferred' and (amount is null or amount<>total or payload->'confirm_funds' is distinct from 'true'::jsonb) and not has_initial then
    raise exception 'Deferred production requires full payment received';
  end if;
  return result || jsonb_build_object('initial_payment_id',entry.initial_payment_id,'version',entry.updated_at::text,'payment_confirmed',exists(select 1 from woodland.order_payments where id=entry.initial_payment_id and verification_status='verified'));
end;
$function$;

CREATE OR REPLACE FUNCTION woodland.showroom_ledger_payment(actor uuid, order_key uuid, request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'woodland'
AS $function$
declare
  entry woodland.orders%rowtype;
  result jsonb;
begin
  if request->>'operation'='record' and request->'confirm_funds'='true'::jsonb then
    if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager','sales')) or not exists(select 1 from woodland.showroom_payment_control where singleton and manual_enabled and verification_enabled) then
      raise exception 'Sales staff confirmation required' using errcode='42501';
    end if;
    result:=woodland.phase2_payment(actor,order_key,request);
    return woodland.phase2_payment(actor,order_key,jsonb_build_object('operation','verify','id',request->>'id','review_confirmed',true,'reason','Staff confirmed receipt of funds on recording'));
  end if;
  if request->>'operation'='verify' then
    if request->'review_confirmed' is distinct from 'true'::jsonb or not exists(select 1 from woodland.showroom_payment_control where singleton and manual_enabled and verification_enabled) then raise exception 'Explicit confirmation of received funds required'; end if;
    if not exists(select 1 from woodland.staff_accounts a join woodland.order_payments p on p.id=(request->>'id')::uuid where a.id=actor and a.active and a.role in ('owner','manager','sales') and p.order_id=order_key and (a.role='owner' or p.recorded_by=actor)) then raise exception 'Only the staff member who recorded this payment or the owner may confirm it' using errcode='42501'; end if;
    select * into entry from woodland.orders where id=order_key for update;
    if entry.status='draft' and entry.initial_payment_id=(request->>'id')::uuid and exists(
      select 1 from woodland.order_payments where id=entry.initial_payment_id and order_id=order_key
        and verification_status='pending'
    ) then
      -- This is scoped to a recorded initial payment, not a general order approval.
      update woodland.orders o set status=case when o.operational_status='delivered' then 'Delivered' else 'confirmed' end,confirmed_by=actor,confirmed_at=clock_timestamp(),updated_at=clock_timestamp()
      where o.id=order_key and o.status='draft' and o.updated_at::text=request->>'version' and o.customer_id is not null and o.quoted_total_kes>0 and o.transport_agreement is not null and (o.transport_agreement='free' or o.transport_amount_kes is not null);
      if not found then raise exception 'Order changed or agreed price and transport terms are incomplete'; end if;
      insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id) values('order',order_key,'phase2_terms_finalized',actor);
    end if;
  end if;
  return woodland.phase2_payment(actor,order_key,request);
end;
$function$;

