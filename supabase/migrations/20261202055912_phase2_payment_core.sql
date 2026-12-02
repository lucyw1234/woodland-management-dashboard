-- Phase 2 candidate. Apply only after the finance recovery and authorization gates pass.
alter table woodland.order_payments
  add column recorded_by uuid references woodland.staff_accounts(id),
  add column paid_at timestamptz,
  add column purpose text check (purpose in ('deposit','instalment','partial','final','transport','full')),
  add column request_reference text;

create unique index phase2_payment_reference_unique
  on woodland.order_payments (upper(btrim(request_reference))) where request_reference is not null;

create function woodland.phase2_payment(actor uuid, order_key uuid, request jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,woodland as $$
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
begin
  select role into actor_role from woodland.staff_accounts where id=actor and active;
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

  select * into entry from woodland.orders where id=order_key for update;
  if not found or entry.sales_type is null or entry.customer_id is null or entry.confirmed_at is null
     or lower(entry.status) not in ('confirmed','received','in production','ready','delivered')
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
$$;

revoke all on function woodland.phase2_payment(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function woodland.phase2_payment(uuid,uuid,jsonb) to service_role;
