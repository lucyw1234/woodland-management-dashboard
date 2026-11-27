alter table woodland.receipts
  add column showroom_snapshot jsonb,
  add column generation_token uuid,
  add column generation_started_at timestamptz,
  add column generation_error text;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('woodland-order-receipts','woodland-order-receipts',false,5242880,array['application/pdf']);

create function woodland.approve_showroom_receipt(actor uuid, receipt uuid)
returns boolean language plpgsql set search_path=pg_catalog,woodland as $$
declare
  snapshot jsonb;
begin
  if not exists(select 1 from woodland.staff_accounts where id=actor and active and role='owner') then
    return false;
  end if;
  select jsonb_build_object('order_number',o.external_order_id,'customer',c.full_name,
    'amount',p.amount_kes,'balance',b.balance_kes,'reference',p.external_payment_reference,
    'payment_date',p.payment_date,'furniture_price',b.total_price_kes,
    'customer_transport',b.customer_transport_kes,'total_payable',b.total_payable_kes,
    'method',p.payment_method,'transport',o.transport_agreement,'transport_amount',o.transport_amount_kes,
    'transport_notes',o.transport_notes)
  into snapshot
  from woodland.receipts r join woodland.orders o on o.id=r.order_id
  join woodland.customers c on c.id=o.customer_id
  join woodland.order_payments p on p.id=r.payment_id and p.order_id=o.id
  join woodland.verified_order_balances b on b.order_id=o.id
  where r.id=receipt and r.status='draft' and o.sales_type is not null and o.transport_agreement is not null
    and p.verification_status='verified' and b.total_payable_kes is not null
  for update of r,p;
  if not found then return false; end if;
  update woodland.receipts set status='approved',approved_by=actor,approved_at=now(),showroom_snapshot=snapshot,
    receipt_number='RCPT-'||upper(replace(receipt::text,'-',''))
    where id=receipt;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
    select 'order',order_id,'receipt_approved',actor,jsonb_build_object('receipt_id',id) from woodland.receipts where id=receipt;
  return true;
end;
$$;
revoke all on function woodland.approve_showroom_receipt(uuid,uuid) from public, anon, authenticated;
grant execute on function woodland.approve_showroom_receipt(uuid,uuid) to service_role;

create function woodland.request_verified_showroom_receipt()
returns trigger language plpgsql set search_path=pg_catalog,woodland as $$
begin
  if new.verification_status='verified' and exists (
    select 1 from woodland.orders where id=new.order_id and sales_type is not null
  ) and not exists (select 1 from woodland.receipts where payment_id=new.id) then
    insert into woodland.receipts(order_id,payment_id,receipt_request_key,status)
      values(new.order_id,new.id,'payment:'||new.id,'draft')
      on conflict(receipt_request_key) do nothing;
  end if;
  return new;
end;
$$;
create trigger request_verified_showroom_receipt after insert or update of verification_status on woodland.order_payments
for each row execute function woodland.request_verified_showroom_receipt();


create function woodland.protect_issued_receipt()
returns trigger language plpgsql set search_path=pg_catalog,woodland as $$
begin
  raise exception 'Issued receipts are immutable' using errcode='23514';
end;
$$;

create trigger protect_issued_receipt before update or delete on woodland.receipts
for each row when (old.status='issued' and old.showroom_snapshot is not null)
execute function woodland.protect_issued_receipt();
