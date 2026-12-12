-- Private registry for explicitly authorized, removable live receipt demonstrations.
create table woodland.live_receipt_test_orders(
  order_id uuid primary key references woodland.orders(id) on delete cascade,
  actor_id uuid not null references woodland.staff_accounts(id),
  recipient text not null check(recipient ~ '^[1-9][0-9]{7,14}$'),
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp()
);
alter table woodland.live_receipt_test_orders enable row level security;
revoke all on woodland.live_receipt_test_orders from public,anon,authenticated;

create function woodland.finalize_live_test_receipt(actor uuid, receipt_key uuid, private_pdf_path text)
returns text language plpgsql set search_path=pg_catalog,woodland as $$
declare r woodland.receipts%rowtype; t woodland.live_receipt_test_orders%rowtype; number text;
begin
  select * into strict r from woodland.receipts where id=receipt_key for update;
  select * into strict t from woodland.live_receipt_test_orders where order_id=r.order_id for update;
  if t.expires_at<clock_timestamp() or t.actor_id<>actor or not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager')) then
    raise exception 'Live sample authorization expired or invalid';
  end if;
  number:='TEST-WDL-RCP-'||upper(substr(replace(r.id::text,'-',''),1,12));
  if r.status='issued' and r.receipt_number=number then return number; end if;
  if r.status<>'generating' or r.receipt_number is not null or r.approved_by<>actor or r.receipt_request_key<>('payment:'||r.payment_id::text) or not exists(
    select 1 from woodland.orders o join woodland.order_payments p on p.order_id=o.id
    where o.id=t.order_id and o.showroom_product like 'TEST - %' and o.initial_payment_id=p.id and p.id=r.payment_id and p.recorded_by=actor and p.verified_by=actor and p.verification_status='verified' and o.customer_updates_phone=t.recipient
  ) then raise exception 'Only the registered sample initial payment can be finalized'; end if;
  if private_pdf_path not like (r.id::text||'/'||number||'/%') or not exists(select 1 from storage.objects s join storage.buckets b on b.id=s.bucket_id where b.id='woodland-order-receipts' and not b.public and s.name=private_pdf_path) then raise exception 'Sample PDF not present in private storage'; end if;
  update woodland.receipts set receipt_number=number,status='issued',document_url=private_pdf_path,document_provider='woodland-private',generated_at=clock_timestamp(),phase2_snapshot=phase2_snapshot||jsonb_build_object('live_test',true) where id=r.id;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details) values ('order',r.order_id,'live_test_receipt_issued',actor,jsonb_build_object('receipt_id',r.id,'receipt_number',number));
  return number;
end $$;
revoke execute on function woodland.finalize_live_test_receipt(uuid,uuid,text) from public,anon,authenticated;

-- Keep every real numbered financial receipt immutable. Only the specifically registered test receipt can be removed.
create or replace function woodland.phase2_protect_issued_receipt()
returns trigger language plpgsql set search_path=pg_catalog,woodland as $$
begin
  if tg_op='DELETE' and old.receipt_number=('TEST-WDL-RCP-'||upper(substr(replace(old.id::text,'-',''),1,12))) and old.phase2_snapshot->'live_test'='true'::jsonb and exists(
     select 1 from woodland.live_receipt_test_orders t join woodland.orders o on o.id=t.order_id where t.order_id=old.order_id and o.showroom_product like 'TEST - %'
  ) then return old; end if;
  if tg_op='UPDATE' and new.status='cancelled' and (to_jsonb(new)-'status')=(to_jsonb(old)-'status') then return new; end if;
  raise exception 'Issued Phase 2 receipts are immutable' using errcode='23514';
end $$;
