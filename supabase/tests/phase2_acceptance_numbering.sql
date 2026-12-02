-- Install only in a separate acceptance project containing fictional customers.
create table woodland.test_receipt_counter (
  singleton boolean primary key default true check(singleton),
  next_number bigint not null check(next_number>0)
);
alter table woodland.test_receipt_counter enable row level security;
revoke all on woodland.test_receipt_counter from public,anon,authenticated;
insert into woodland.test_receipt_counter(next_number) values(1);

create function woodland.finalize_test_receipt(actor uuid, receipt_key uuid, proposal bigint, private_pdf text)
returns text language plpgsql set search_path=pg_catalog,woodland as $$
declare
  receipt woodland.receipts%rowtype;
  next_value bigint;
  test_number text;
begin
  if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager')) then
    raise exception 'Owner or Manager receipt issuance required' using errcode='42501';
  end if;
  select * into receipt from woodland.receipts where id=receipt_key for update;
  if receipt.status='issued' and receipt.receipt_number like 'TEST-WDL-RCP-%' then
    return receipt.receipt_number;
  end if;
  if not found or receipt.status<>'generating' or receipt.phase2_snapshot is null or receipt.receipt_number is not null
     or not exists(select 1 from woodland.order_payments p
       where p.id=receipt.payment_id and p.order_id=receipt.order_id and p.verification_status='verified') then
    raise exception 'An unnumbered receipt for a verified payment is required';
  end if;
  select next_number into strict next_value from woodland.test_receipt_counter where singleton for update;
  if next_value is distinct from proposal then
    raise exception 'TEST number changed; regenerate' using errcode='40001';
  end if;
  test_number := 'TEST-WDL-RCP-'||lpad(next_value::text,greatest(6,length(next_value::text)),'0');
  if private_pdf is null or private_pdf not like (receipt_key::text||'/'||test_number||'/%')
     or private_pdf !~ '^[0-9a-f-]+/TEST-WDL-RCP-[0-9]+/[0-9a-f-]+[.]pdf$'
     or not exists(select 1 from storage.objects s join storage.buckets b on b.id=s.bucket_id
       where b.id='woodland-order-receipts' and not b.public and s.name=private_pdf) then
    raise exception 'The TEST PDF must exist in private storage';
  end if;
  update woodland.receipts set receipt_number=test_number,status='issued',document_url=private_pdf,
    document_provider='woodland-private',generated_at=clock_timestamp() where id=receipt_key;
  update woodland.test_receipt_counter set next_number=next_value+1 where singleton;
  return test_number;
end;
$$;
revoke all on function woodland.finalize_test_receipt(uuid,uuid,bigint,text) from public,anon,authenticated;
grant execute on function woodland.finalize_test_receipt(uuid,uuid,bigint,text) to service_role;
