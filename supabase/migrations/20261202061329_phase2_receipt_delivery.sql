-- Additive preparation. Neither financial writes nor delivery are enabled by this migration.
alter table woodland.receipts add column phase2_snapshot jsonb;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('woodland-order-receipts','woodland-order-receipts',false,5242880,array['application/pdf']);

create table woodland.receipt_delivery_jobs (
  receipt_id uuid primary key references woodland.receipts(id),
  recipient text not null check(recipient ~ '^[1-9][0-9]{7,14}$'),
  state text not null default 'pending' check(state in ('pending','sending','accepted','delivered','failed','unknown')),
  attempt_id uuid,
  attempts integer not null default 0,
  provider_message_id text,
  updated_at timestamptz not null default now(),
  check(state not in ('accepted','delivered') or provider_message_id is not null)
);
alter table woodland.receipt_delivery_jobs enable row level security;
revoke all on woodland.receipt_delivery_jobs from public,anon,authenticated;
create unique index woodland_receipt_provider_message on woodland.receipt_delivery_jobs(provider_message_id)
where provider_message_id is not null;

create function woodland.phase2_prepare_receipt(actor uuid, payment_key uuid)
returns jsonb language plpgsql set search_path=pg_catalog,woodland as $$
declare
  payment woodland.order_payments%rowtype;
  entry woodland.orders%rowtype;
  receipt woodland.receipts%rowtype;
  snapshot jsonb;
  prior numeric;
  charge numeric;
begin
  if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager')) then
    raise exception 'Owner or Manager receipt issuance required' using errcode='42501';
  end if;
  select * into payment from woodland.order_payments where id=payment_key;
  if not found then raise exception 'Payment not found'; end if;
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
$$;
revoke all on function woodland.phase2_prepare_receipt(uuid,uuid) from public,anon,authenticated;
grant execute on function woodland.phase2_prepare_receipt(uuid,uuid) to service_role;

create function woodland.phase2_protect_issued_receipt()
returns trigger language plpgsql set search_path=pg_catalog,woodland as $$
begin
  if tg_op='UPDATE' and new.status='cancelled'
     and (to_jsonb(new)-'status')=(to_jsonb(old)-'status') then return new; end if;
  raise exception 'Issued Phase 2 receipts are immutable' using errcode='23514';
end;
$$;
create trigger phase2_protect_issued_receipt before update or delete on woodland.receipts
  for each row when (old.phase2_snapshot is not null and old.receipt_number is not null)
  execute function woodland.phase2_protect_issued_receipt();
create function woodland.phase2_finalize_terms(actor uuid, order_key uuid, expected_version text)
returns void language plpgsql set search_path=pg_catalog,woodland as $$
begin
  if not exists(select 1 from woodland.staff_accounts where id=actor and active and role='owner') then
    raise exception 'Owner approval required to finalize terms' using errcode='42501';
  end if;
  update woodland.orders o set status='confirmed',confirmed_by=actor,confirmed_at=clock_timestamp(),updated_at=clock_timestamp()
    where o.id=order_key and o.status='draft' and o.updated_at::text=expected_version and o.sales_type is not null
      and o.customer_id is not null and o.quoted_total_kes>0 and o.transport_agreement is not null
      and (o.transport_agreement='free' or o.transport_amount_kes is not null);
  if not found then raise exception 'Order changed or agreed price and transport terms are incomplete'; end if;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id)
    values('order',order_key,'phase2_terms_finalized',actor);
end;
$$;
revoke all on function woodland.phase2_finalize_terms(uuid,uuid,text) from public,anon,authenticated;
grant execute on function woodland.phase2_finalize_terms(uuid,uuid,text) to service_role;
