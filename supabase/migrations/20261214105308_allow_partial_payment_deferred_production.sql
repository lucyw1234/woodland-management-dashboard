do $guard$
begin
  if pg_get_functiondef('woodland.save_showroom_order_with_payment(uuid,jsonb)'::regprocedure) is distinct from $expected$CREATE OR REPLACE FUNCTION woodland.save_showroom_order_with_payment(actor uuid, payload jsonb)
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
$function$
$expected$ then
    raise exception 'Showroom save function changed since review; recheck before migration';
  end if;
end $guard$;
-- Allow confirmed partial deposits on deferred orders. Production hold and all payment safeguards remain unchanged.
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
  if entry.sales_type='deferred' and (amount is null or amount<=0 or payload->'confirm_funds' is distinct from 'true'::jsonb) and not has_initial then
    raise exception 'Deferred production requires a confirmed deposit or payment received';
  end if;
  return result || jsonb_build_object('initial_payment_id',entry.initial_payment_id,'version',entry.updated_at::text,'payment_confirmed',exists(select 1 from woodland.order_payments where id=entry.initial_payment_id and verification_status='verified'));
end;
$function$;
