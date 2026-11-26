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
  target date;
begin
  select role into staff_role from woodland.staff_accounts where id=actor and active;
  if staff_role is null or staff_role not in ('owner','manager','sales') then
    raise exception 'Staff account required' using errcode='P0001';
  end if;
  if request_id is null or action is null or action not in ('create','edit','fabric_bought','confirm','start','ready','deliver','cancel','override') then
    raise exception 'Invalid order operation' using errcode='P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(request_id::text,0));
  select * into previous from woodland.orders where id=request_id for update;
  if action='create' and previous.id is not null then
    if previous.sales_type is not null and exists (
      select 1 from woodland.operations_change_audit where entity_type='order' and entity_id=request_id
      and operation='showroom_create' and staff_id=actor
    ) then
      return jsonb_build_object('id',previous.id,'number',previous.external_order_id,'version',previous.updated_at::text);
    end if;
    raise exception 'Order already exists' using errcode='P0001';
  elsif action<>'create' and (previous.sales_type is null or previous.updated_at::text is distinct from payload->>'version') then
    raise exception 'Order changed. Reopen the order and try again.' using errcode='P0001';
  end if;

  entry := previous;
  if action in ('create','edit') then
    if action='edit' and previous.status not in ('draft','confirmed','Received','In Production','Ready') then
      raise exception 'This order is closed' using errcode='P0001';
    end if;
    entry := jsonb_populate_record(previous, payload - array['status','id','created_at','updated_at','external_order_id','delivery_date','delivery_override_reason','product_id','confirmed_at','confirmed_by','airtable_record_id','lead_id','cancelled_at','cancelled_by','cancellation_reason','verified_amount_paid_kes','payment_verified_by']);
    if action='edit' and (entry.sales_type is distinct from previous.sales_type or
        (previous.status<>'draft' and (entry.customer_id is distinct from previous.customer_id
         or entry.quoted_total_kes is distinct from previous.quoted_total_kes
         or entry.ready_made_id is distinct from previous.ready_made_id
         or entry.transport_agreement is distinct from previous.transport_agreement
         or entry.transport_amount_kes is distinct from previous.transport_amount_kes
         or entry.transport_notes is distinct from previous.transport_notes
         or entry.timeline_days is distinct from previous.timeline_days
         or entry.payment_arrangement is distinct from previous.payment_arrangement))) then
      raise exception 'Confirmed commercial terms and sales type are locked' using errcode='P0001';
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
      if entry.customer_id is null then
        insert into woodland.customers(full_name,phone,source,created_by)
        values(new_name,customer_phone,'dashboard',actor) returning id into entry.customer_id;
        insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id)
        values('customer',entry.customer_id,'created',actor);
      end if;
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
        transport_notes,timeline_days,scheduled_delivery_time,production_ready)
      values(request_id,'WDL-'||to_char(now() at time zone 'Africa/Nairobi','YYYY')||'-'||lpad(nextval('woodland.order_number_seq')::text,6,'0'),
        entry.customer_id,'draft',entry.quoted_total_kes,entry.customer_specifications,entry.sales_type,entry.platform_source,
        entry.served_by,entry.ready_made_id,btrim(entry.showroom_product),coalesce(entry.fabric_required,false),coalesce(entry.fabric_bought,false),
        entry.fabric_code,entry.fabric_source,entry.fabric_quantity,entry.fabric_assignee,entry.payment_arrangement,
        entry.transport_agreement,entry.transport_amount_kes,entry.transport_notes,entry.timeline_days,
        entry.scheduled_delivery_time,coalesce(entry.production_ready,false)) returning * into entry;
    when 'edit' then null;
    when 'fabric_bought' then
      if not previous.fabric_required or previous.fabric_bought or lower(previous.status) in ('delivered','cancelled') then
        raise exception 'Fabric purchase is no longer outstanding' using errcode='P0001';
      end if;
      entry.fabric_bought := true;
    when 'confirm' then
      if previous.status<>'draft' or previous.transport_agreement is null or coalesce(previous.quoted_total_kes,0)<=0
        or (previous.transport_agreement in ('client','shared') and previous.transport_amount_kes is null) then
        raise exception 'Confirmation requires an agreed sales price, transport terms and an amount for paid transport' using errcode='P0001';
      end if;
      entry.status := 'Received';
      entry.confirmed_at := now();
      entry.confirmed_by := actor;
      target := (entry.confirmed_at at time zone 'Africa/Nairobi')::date + entry.timeline_days;
      entry.delivery_date := (target + coalesce(entry.scheduled_delivery_time,time '00:00')) at time zone 'Africa/Nairobi';
    when 'start' then
      if previous.status not in ('Received','confirmed') or previous.sales_type='ready_made' then
        raise exception 'Confirm a custom or repair order before starting production' using errcode='P0001';
      end if;
      entry.status := 'In Production';
    when 'ready' then
      if previous.status <> 'In Production' and not (previous.status='Received' and previous.sales_type='ready_made') then
        raise exception 'This order cannot be marked ready yet' using errcode='P0001';
      end if;
      entry.status := 'Ready';
    when 'deliver' then
      if previous.status <> 'Ready' then raise exception 'Only ready orders can be delivered' using errcode='P0001'; end if;
      entry.status := 'Delivered';
    when 'cancel' then
      if lower(previous.status) in ('delivered','cancelled') or coalesce(length(btrim(payload->>'reason')),0) not between 5 and 400
        or (previous.status<>'draft' and staff_role not in ('owner','manager'))
        or exists(select 1 from woodland.order_payments where order_id=request_id)
        or exists(select 1 from woodland.production_steps where order_id=request_id) then
        raise exception 'Cancellation needs a reason, permission and an order without linked payments or steps' using errcode='P0001';
      end if;
      entry.status := 'cancelled';
      entry.cancelled_at := now();
      entry.cancelled_by := actor;
      entry.cancellation_reason := btrim(payload->>'reason');
    when 'override' then
      if staff_role not in ('owner','manager') or previous.status not in ('Received','In Production','Ready')
        or coalesce(length(btrim(payload->>'reason')),0) not between 5 and 400 or payload->>'date' is null then
        raise exception 'Delivery overrides require a manager, a date and a reason' using errcode='P0001';
      end if;
      entry.delivery_override_reason := btrim(payload->>'reason');
      entry.delivery_date := ((payload->>'date')::date + coalesce(entry.scheduled_delivery_time,time '00:00')) at time zone 'Africa/Nairobi';
  end case;

  if action<>'create' then
    if action='edit' and entry.delivery_date is not null then
      entry.delivery_date := (((entry.delivery_date at time zone 'Africa/Nairobi')::date) +
        coalesce(entry.scheduled_delivery_time,time '00:00')) at time zone 'Africa/Nairobi';
    end if;
    update woodland.orders set customer_id=entry.customer_id,status=entry.status,quoted_total_kes=entry.quoted_total_kes,
      customer_specifications=entry.customer_specifications,platform_source=entry.platform_source,served_by=entry.served_by,
      ready_made_id=entry.ready_made_id,showroom_product=btrim(entry.showroom_product),fabric_required=entry.fabric_required,
      fabric_bought=entry.fabric_bought,fabric_code=entry.fabric_code,fabric_source=entry.fabric_source,
      fabric_quantity=entry.fabric_quantity,fabric_assignee=entry.fabric_assignee,payment_arrangement=entry.payment_arrangement,
      transport_agreement=entry.transport_agreement,transport_amount_kes=entry.transport_amount_kes,transport_notes=entry.transport_notes,
      timeline_days=entry.timeline_days,scheduled_delivery_time=entry.scheduled_delivery_time,production_ready=entry.production_ready,
      delivery_date=entry.delivery_date,delivery_override_reason=entry.delivery_override_reason,confirmed_at=entry.confirmed_at,
      confirmed_by=entry.confirmed_by,cancelled_at=entry.cancelled_at,cancelled_by=entry.cancelled_by,
      cancellation_reason=entry.cancellation_reason,updated_at=clock_timestamp()
    where id=request_id returning * into entry;
  end if;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
  values('order',entry.id,'showroom_'||action,actor,jsonb_build_object('previous_status',previous.status,'status',entry.status,
    'previous_delivery',previous.delivery_date,'delivery',entry.delivery_date,'reason',payload->>'reason',
    'previous_staff',previous.served_by,'staff',entry.served_by,'previous_price',previous.quoted_total_kes,'price',entry.quoted_total_kes,
    'previous_fabric_bought',previous.fabric_bought,'fabric_bought',entry.fabric_bought));
  return jsonb_build_object('id',entry.id,'number',entry.external_order_id,'version',entry.updated_at::text);
end;
$$;
revoke all on function woodland.save_showroom_order(uuid,jsonb) from public, anon, authenticated;
grant execute on function woodland.save_showroom_order(uuid,jsonb) to service_role;

-- Preserve the original columns and their types for existing API callers.
create or replace view woodland.verified_order_balances with (security_invoker=true) as
with paid as (
  select order_id,
    coalesce(sum(amount_kes) filter(where verification_status='verified'),0::numeric) as verified,
    count(*) filter(where verification_status='pending') as pending
  from woodland.order_payments group by order_id
), charges as (
  select o.id,o.external_order_id,o.quoted_total_kes,
    case
      when o.sales_type is null or o.transport_agreement='free' then 0::numeric
      when o.transport_agreement='client' then o.transport_amount_kes
      when o.transport_agreement='shared' then round(o.transport_amount_kes/2,2)
    end as customer_transport_kes
  from woodland.orders o
)
select c.id as order_id,c.external_order_id,c.quoted_total_kes as total_price_kes,
  coalesce(p.verified,0::numeric)::numeric(12,2) as verified_payments_kes,
  c.quoted_total_kes+c.customer_transport_kes-coalesce(p.verified,0::numeric) as balance_kes,
  coalesce(p.pending,0::bigint) as pending_payment_records,
  c.customer_transport_kes,
  c.quoted_total_kes+c.customer_transport_kes as total_payable_kes
from charges c left join paid p on p.order_id=c.id;
