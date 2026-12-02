alter table woodland.orders
  add column sales_type text check (sales_type in ('custom','ready_made','repair')),
  add column platform_source text check (platform_source in ('walk_in','online','returning','referral','other')),
  add column served_by uuid references woodland.staff_accounts(id),
  add column ready_made_id uuid references woodland.ready_mades(id),
  add column showroom_product text,
  add column fabric_required boolean not null default false,
  add column fabric_bought boolean not null default false,
  add column fabric_code text,
  add column fabric_source text,
  add column fabric_quantity text,
  add column fabric_assignee uuid references woodland.staff_accounts(id),
  add column payment_arrangement text check (payment_arrangement in ('full','installments')),
  add column transport_agreement text check (transport_agreement in ('free','client','shared')),
  add column transport_amount_kes numeric(12,2) check (transport_amount_kes >= 0),
  add column transport_notes text,
  add column timeline_days integer check (timeline_days between 0 and 3650),
  add column scheduled_delivery_time time,
  add column production_ready boolean not null default false,
  add column delivery_override_reason text,
  add constraint showroom_transport_finite check (transport_amount_kes is null or transport_amount_kes::text not in ('NaN','Infinity','-Infinity')),
  add constraint showroom_order_shape check (sales_type is null or (
    customer_id is not null and external_order_id is not null and served_by is not null
    and platform_source is not null and payment_arrangement is not null
    and nullif(btrim(showroom_product),'') is not null
    and (sales_type = 'ready_made') = (ready_made_id is not null)
    and (status in ('draft','cancelled') or transport_agreement is not null)
  ));

create table woodland.order_attachments (
  id uuid primary key,
  order_id uuid not null references woodland.orders(id),
  kind text not null check (kind in ('inspiration','fabric','repair')),
  object_path text not null unique,
  original_name text not null,
  uploaded_by uuid not null references woodland.staff_accounts(id),
  created_at timestamptz not null default now()
);
alter table woodland.order_attachments enable row level security;
revoke all on woodland.order_attachments from public, anon, authenticated;
create index order_attachments_order_idx on woodland.order_attachments(order_id, kind, created_at);
create index showroom_fabric_queue_idx on woodland.orders(created_at desc, id)
  where fabric_required and not fabric_bought and lower(status) not in ('cancelled','delivered');

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('woodland-order-photos','woodland-order-photos',false,5242880,array['image/jpeg','image/png','image/webp']);

create function woodland.save_showroom_order(actor uuid, payload jsonb)
returns jsonb language plpgsql set search_path = pg_catalog, woodland as $$
declare
  entry woodland.orders%rowtype;
  previous woodland.orders%rowtype;
  staff_role text;
  request_id uuid := (payload->>'id')::uuid;
  action text := payload->>'operation';
  customer_phone text;
  new_name text;
  stock_name text;
begin
  select role into staff_role from woodland.staff_accounts where id=actor and active;
  if staff_role is null or staff_role not in ('owner','manager') then
    raise exception 'Staff account required' using errcode='P0001';
  end if;
  if request_id is null or action is null or action not in ('create','edit','fabric_bought') then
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
      'customer_id','quoted_total_kes','customer_specifications','sales_type','platform_source',
      'served_by','ready_made_id','showroom_product','fabric_required','fabric_bought','fabric_code',
      'fabric_source','fabric_quantity','fabric_assignee','payment_arrangement','transport_agreement',
      'transport_amount_kes','transport_notes','timeline_days','scheduled_delivery_time','production_ready'
    ])))).* into entry;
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
    if entry.sales_type is null or not exists(select 1 from woodland.staff_accounts where id=entry.served_by and active)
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
      and (status in ('Available','Reserved') or id=previous.ready_made_id);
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
      insert into woodland.orders(id,external_order_id,customer_id,status,quoted_total_kes,customer_specifications,
        sales_type,platform_source,served_by,ready_made_id,showroom_product,fabric_required,fabric_bought,fabric_code,
        fabric_source,fabric_quantity,fabric_assignee,payment_arrangement,transport_agreement,transport_amount_kes,
        transport_notes,timeline_days,scheduled_delivery_time,production_ready,delivery_date)
      values(request_id,'WDL-'||to_char(now() at time zone 'Africa/Nairobi','YYYY')||'-'||lpad(nextval('woodland.order_number_seq')::text,6,'0'),
        entry.customer_id,'draft',entry.quoted_total_kes,entry.customer_specifications,entry.sales_type,entry.platform_source,
        entry.served_by,entry.ready_made_id,btrim(entry.showroom_product),coalesce(entry.fabric_required,false),coalesce(entry.fabric_bought,false),
        entry.fabric_code,entry.fabric_source,entry.fabric_quantity,entry.fabric_assignee,entry.payment_arrangement,
        entry.transport_agreement,entry.transport_amount_kes,entry.transport_notes,entry.timeline_days,
        entry.scheduled_delivery_time,coalesce(entry.production_ready,false),entry.delivery_date) returning * into entry;
    when 'edit' then null;
    when 'fabric_bought' then
      if previous.status <> 'draft' or not previous.fabric_required or previous.fabric_bought or lower(previous.status) in ('delivered','cancelled') then
        raise exception 'Fabric purchase is no longer outstanding' using errcode='P0001';
      end if;
      entry.fabric_bought := true;
  end case;

  if action<>'create' then
    update woodland.orders set customer_id=entry.customer_id,quoted_total_kes=entry.quoted_total_kes,
      customer_specifications=entry.customer_specifications,platform_source=entry.platform_source,served_by=entry.served_by,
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
    'previous_staff',previous.served_by,'staff',entry.served_by,'previous_price',previous.quoted_total_kes,'price',entry.quoted_total_kes,
    'previous_fabric_bought',previous.fabric_bought,'fabric_bought',entry.fabric_bought));
  return jsonb_build_object('id',entry.id,'number',entry.external_order_id,'customer_id',entry.customer_id,'version',entry.updated_at::text);
end;
$$;
revoke all on function woodland.save_showroom_order(uuid,jsonb) from public, anon, authenticated;
grant execute on function woodland.save_showroom_order(uuid,jsonb) to service_role;

