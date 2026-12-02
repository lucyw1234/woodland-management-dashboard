-- Acceptance data is isolated from the Woodland ledger and its triggers.
create schema woodland_qa;
revoke all on schema woodland_qa from public, anon, authenticated, service_role;
create table woodland_qa.release_control (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  expires_at timestamptz,
  recipient text check(recipient ~ '^[1-9][0-9]{7,14}$'),
  order_id uuid,
  check(not enabled or (expires_at is not null and recipient is not null and order_id is not null))
);
insert into woodland_qa.release_control default values;
create table woodland_qa.allowed_staff (staff_id uuid primary key references woodland.staff_accounts(id));
create view woodland_qa.staff_accounts with (security_invoker=true) as
  select s.id,s.role,s.display_name,s.active
  from woodland.staff_accounts s join woodland_qa.allowed_staff a on a.staff_id=s.id
  join woodland_qa.release_control c on c.singleton and c.enabled and c.expires_at>clock_timestamp()
  where s.active and s.role in ('owner','manager');

create table woodland_qa.orders (like woodland.orders including all);
alter table woodland_qa.orders enable row level security;
create table woodland_qa.customers (like woodland.customers including all);
alter table woodland_qa.customers enable row level security;
create table woodland_qa.order_payments (like woodland.order_payments including all);
alter table woodland_qa.order_payments enable row level security;
create table woodland_qa.receipts (like woodland.receipts including all);
alter table woodland_qa.receipts enable row level security;
create table woodland_qa.payment_action_audit (like woodland.payment_action_audit including all);
alter table woodland_qa.payment_action_audit enable row level security;
create table woodland_qa.operations_change_audit (like woodland.operations_change_audit including all);
alter table woodland_qa.operations_change_audit enable row level security;
create table woodland_qa.receipt_delivery_jobs (like woodland.receipt_delivery_jobs including all);
alter table woodland_qa.receipt_delivery_jobs enable row level security;

alter table woodland_qa.release_control enable row level security;
alter table woodland_qa.allowed_staff enable row level security;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('woodland-test-receipts','woodland-test-receipts',false,5242880,array['application/pdf']);
create function woodland_qa.phase2_payment(actor uuid, order_key uuid, request jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,woodland_qa as $$
declare
  actor_role text;
  entry woodland_qa.orders%rowtype;
  payment woodland_qa.order_payments%rowtype;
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
begin
  select role into actor_role from woodland_qa.staff_accounts where id=actor and active;
  if actor_role is null or actor_role not in ('owner','manager') then
    raise exception 'Owner or Manager access required' using errcode='42501';
  end if;
  if operation is null or operation not in ('record','verify') or payment_key is null then
    raise exception 'Invalid payment operation';
  end if;
  if operation='verify' and actor_role <> 'owner' then
    raise exception 'Owner verification required' using errcode='42501';
  end if;

  if operation='verify' and ((request->'review_confirmed') is distinct from 'true'::jsonb
      or coalesce(length(evidence),0) not between 5 and 500) then
    raise exception 'Confirm that the funds were received and record verification evidence';
  end if;

  select * into entry from woodland_qa.orders where id=order_key for update;
  if not found or entry.sales_type is null or entry.customer_id is null or entry.confirmed_at is null
     or lower(entry.status) not in ('confirmed','received','in production','ready','delivered')
     or entry.quoted_total_kes is null or entry.quoted_total_kes <= 0 or entry.transport_agreement is null
     or (entry.transport_agreement in ('client','shared') and entry.transport_amount_kes is null) then
    raise exception 'Finalize the order and transport terms before recording payment';
  end if;
  total := entry.quoted_total_kes + case entry.transport_agreement
    when 'client' then entry.transport_amount_kes
    when 'shared' then round(entry.transport_amount_kes/2,2) else 0 end;
  select coalesce(sum(amount_kes),0) into paid from woodland_qa.order_payments
    where order_id=order_key and verification_status='verified';
  select * into payment from woodland_qa.order_payments where id=payment_key;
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
    if amount > total-paid then raise exception 'Amount exceeds the balance and requires authorized review'; end if;
    if txn is not null then
      perform pg_advisory_xact_lock(hashtextextended(txn,2));
      if exists (select 1 from woodland_qa.order_payments where upper(btrim(external_payment_reference))=txn
        or upper(btrim(request_reference))=txn) then
        raise exception 'Transaction reference already recorded';
      end if;
    end if;
    insert into woodland_qa.order_payments(id,order_id,external_payment_reference,payment_method,amount_kes,payment_date,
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
    update woodland_qa.order_payments set verification_status='verified',verified_by=actor,verified_at=clock_timestamp()
      where id=payment.id returning * into payment;
    paid := paid + payment.amount_kes;
  end if;
  insert into woodland_qa.payment_action_audit(payment_id,order_id,action,staff_id,reason)
    values(payment.id,order_key,case operation when 'record' then 'submitted' else 'verified' end,actor,
      case when operation='verify' then evidence end);
  return jsonb_build_object('id',payment.id,'status',payment.verification_status,'balance',total-paid);
end;
$$;

create function woodland_qa.phase2_prepare_receipt(actor uuid, payment_key uuid)
returns jsonb language plpgsql set search_path=pg_catalog,woodland_qa as $$
declare
  payment woodland_qa.order_payments%rowtype;
  entry woodland_qa.orders%rowtype;
  receipt woodland_qa.receipts%rowtype;
  snapshot jsonb;
  prior numeric;
  charge numeric;
begin
  if not exists(select 1 from woodland_qa.staff_accounts where id=actor and active and role in ('owner','manager')) then
    raise exception 'Owner or Manager receipt issuance required' using errcode='42501';
  end if;
  select * into payment from woodland_qa.order_payments where id=payment_key;
  if not found then raise exception 'Payment not found'; end if;
  select * into entry from woodland_qa.orders where id=payment.order_id for update;
  select * into payment from woodland_qa.order_payments where id=payment_key for update;
  if payment.verification_status<>'verified' or payment.recorded_by is null or entry.sales_type is null
     or entry.confirmed_at is null or lower(entry.status) not in ('confirmed','received','in production','ready','delivered')
     or entry.quoted_total_kes is null or entry.quoted_total_kes<=0 or entry.transport_agreement is null
     or (entry.transport_agreement in ('client','shared') and entry.transport_amount_kes is null) then
    raise exception 'A verified Phase 2 payment and finalized order are required';
  end if;
  select * into receipt from woodland_qa.receipts where receipt_request_key='payment:'||payment_key::text;
  if found then
    if receipt.phase2_snapshot is null then raise exception 'A legacy receipt already exists for this payment'; end if;
    return jsonb_build_object('id',receipt.id,'status',receipt.status,'number',receipt.receipt_number,'snapshot',receipt.phase2_snapshot);
  end if;
  if exists(select 1 from woodland_qa.receipts where payment_id=payment_key) then
    raise exception 'A legacy receipt already exists for this payment';
  end if;
  select coalesce(sum(amount_kes),0) into prior from woodland_qa.order_payments
    where order_id=entry.id and verification_status='verified'
    and (verified_at,id)<(payment.verified_at,payment.id);
  charge := case entry.transport_agreement when 'client' then entry.transport_amount_kes
    when 'shared' then round(entry.transport_amount_kes/2,2) else 0 end;
  select jsonb_build_object(
    'issuedAt',clock_timestamp(),'customer',c.full_name,'phone',c.phone,'orderNumber',entry.external_order_id,
    'furniture',entry.showroom_product,'subtotal',entry.quoted_total_kes*100,'discount',0,'transport',charge*100,
    'previousPayments',prior*100,'received',payment.amount_kes*100,'method',payment.payment_method,
    'reference',payment.request_reference,'purpose',payment.purpose,'staff',a.display_name
  ) into snapshot from woodland_qa.customers c join woodland_qa.staff_accounts a on a.id=payment.verified_by
    where c.id=entry.customer_id and nullif(btrim(c.phone),'') is not null;
  if snapshot is null then raise exception 'The saved customer needs a phone number'; end if;

  -- Start in generating to avoid the legacy receipt approval delivery trigger.
  insert into woodland_qa.receipts(order_id,payment_id,receipt_request_key,status,approved_by,approved_at,phase2_snapshot)
    values(entry.id,payment_key,'payment:'||payment_key::text,'generating',actor,clock_timestamp(),snapshot)
    returning * into receipt;
  insert into woodland_qa.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
    values('order',entry.id,'phase2_receipt_prepared',actor,jsonb_build_object('receipt_id',receipt.id,'payment_id',payment_key));
  return jsonb_build_object('id',receipt.id,'status',receipt.status,'snapshot',snapshot);
end;
$$;
create function woodland_qa.phase2_protect_issued_receipt()
returns trigger language plpgsql set search_path=pg_catalog,woodland_qa as $$
begin
  if tg_op='UPDATE' and new.status='cancelled'
     and (to_jsonb(new)-'status')=(to_jsonb(old)-'status') then return new; end if;
  raise exception 'Issued Phase 2 receipts are immutable' using errcode='23514';
end;
$$;
create trigger phase2_protect_issued_receipt before update or delete on woodland_qa.receipts
  for each row when (old.phase2_snapshot is not null and old.receipt_number is not null)
  execute function woodland_qa.phase2_protect_issued_receipt();
create function woodland_qa.phase2_finalize_terms(actor uuid, order_key uuid, expected_version text)
returns void language plpgsql set search_path=pg_catalog,woodland_qa as $$
begin
  if not exists(select 1 from woodland_qa.staff_accounts where id=actor and active and role='owner') then
    raise exception 'Owner approval required to finalize terms' using errcode='42501';
  end if;
  update woodland_qa.orders o set status='confirmed',confirmed_by=actor,confirmed_at=clock_timestamp(),updated_at=clock_timestamp()
    where o.id=order_key and o.status='draft' and o.updated_at::text=expected_version and o.sales_type is not null
      and o.customer_id is not null and o.quoted_total_kes>0 and o.transport_agreement is not null
      and (o.transport_agreement='free' or o.transport_amount_kes is not null);
  if not found then raise exception 'Order changed or agreed price and transport terms are incomplete'; end if;
  insert into woodland_qa.operations_change_audit(entity_type,entity_id,operation,staff_id)
    values('order',order_key,'phase2_terms_finalized',actor);
end;
$$;
create table woodland_qa.test_receipt_counter (
  singleton boolean primary key default true check(singleton),
  next_number bigint not null check(next_number>0)
);
alter table woodland_qa.test_receipt_counter enable row level security;
revoke all on woodland_qa.test_receipt_counter from public,anon,authenticated;
insert into woodland_qa.test_receipt_counter(next_number) values(1);

create function woodland_qa.finalize_test_receipt(actor uuid, receipt_key uuid, proposal bigint, private_pdf text)
returns text language plpgsql set search_path=pg_catalog,woodland_qa as $$
declare
  receipt woodland_qa.receipts%rowtype;
  next_value bigint;
  test_number text;
begin
  if not exists(select 1 from woodland_qa.staff_accounts where id=actor and active and role in ('owner','manager')) then
    raise exception 'Owner or Manager receipt issuance required' using errcode='42501';
  end if;
  select * into receipt from woodland_qa.receipts where id=receipt_key for update;
  if receipt.status='issued' and receipt.receipt_number like 'TEST-WDL-RCP-%' then
    return receipt.receipt_number;
  end if;
  if not found or receipt.status<>'generating' or receipt.phase2_snapshot is null or receipt.receipt_number is not null
     or not exists(select 1 from woodland_qa.order_payments p
       where p.id=receipt.payment_id and p.order_id=receipt.order_id and p.verification_status='verified') then
    raise exception 'An unnumbered receipt for a verified payment is required';
  end if;
  select next_number into strict next_value from woodland_qa.test_receipt_counter where singleton for update;
  if next_value is distinct from proposal then
    raise exception 'TEST number changed; regenerate' using errcode='40001';
  end if;
  test_number := 'TEST-WDL-RCP-'||lpad(next_value::text,greatest(6,length(next_value::text)),'0');
  if private_pdf is null or private_pdf not like (receipt_key::text||'/'||test_number||'/%')
     or private_pdf !~ '^[0-9a-f-]+/TEST-WDL-RCP-[0-9]+/[0-9a-f-]+[.]pdf$'
     or not exists(select 1 from storage.objects s join storage.buckets b on b.id=s.bucket_id
       where b.id='woodland-test-receipts' and not b.public and s.name=private_pdf) then
    raise exception 'The TEST PDF must exist in private storage';
  end if;
  update woodland_qa.receipts set receipt_number=test_number,status='issued',document_url=private_pdf,
    document_provider='woodland-private',generated_at=clock_timestamp() where id=receipt_key;
  update woodland_qa.test_receipt_counter set next_number=next_value+1 where singleton;
  return test_number;
end;
$$;

revoke all on all tables in schema woodland_qa from public,anon,authenticated,service_role;
revoke all on all functions in schema woodland_qa from public,anon,authenticated,service_role;
