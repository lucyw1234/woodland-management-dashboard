-- Apply only after final client approval. The production issuance flag remains untouched.
create or replace function woodland.finalize_dashboard_receipt(
  actor uuid, receipt_key uuid, proposed_number bigint, private_pdf_path text
) returns text language plpgsql security definer set search_path=pg_catalog,woodland as $$
declare
  receipt woodland.receipts%rowtype;
  counter woodland.dashboard_receipt_counter%rowtype;
  official text;
begin
  if not exists (select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager')) then
    raise exception 'Owner or Manager receipt issuance required' using errcode='42501';
  end if;

  select * into receipt from woodland.receipts where id=receipt_key for update;
  if not found then raise exception 'Receipt does not exist'; end if;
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
$$;

revoke all on function woodland.finalize_dashboard_receipt(uuid,uuid,bigint,text) from public,anon,authenticated;
grant execute on function woodland.finalize_dashboard_receipt(uuid,uuid,bigint,text) to service_role;
