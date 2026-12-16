-- Enforce actual receipt of the entire amount before a new delivery transition.
-- Previously delivered imported orders are not reopened or rewritten.
create function woodland.guard_delivery_payment_balance()
returns trigger
language plpgsql
set search_path = pg_catalog, woodland
as $$
declare
  total numeric;
  paid numeric;
begin
  if (lower(coalesce(new.status,''))='delivered' or new.operational_status='delivered')
     and not (lower(coalesce(old.status,''))='delivered' or coalesce(old.operational_status,'')='delivered') then
    if new.confirmed_at is null or new.quoted_total_kes is null or new.quoted_total_kes<=0
       or new.transport_agreement is null
       or (new.transport_agreement in ('client','shared') and new.transport_amount_kes is null) then
      raise exception 'Confirm the agreed price and transport terms before marking Delivered';
    end if;
    total := new.quoted_total_kes + case new.transport_agreement
      when 'free' then 0 when 'client' then new.transport_amount_kes
      when 'shared' then round(new.transport_amount_kes/2,2) end;
    select coalesce(sum(amount_kes),0) into paid from woodland.order_payments
      where order_id=new.id and verification_status='verified';
    if total is null or paid<total then
      raise exception 'Clear the full confirmed payment balance before marking Delivered';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function woodland.guard_delivery_payment_balance() from public, anon, authenticated;
create trigger guard_delivery_payment_balance
before update of status, operational_status on woodland.orders
for each row execute function woodland.guard_delivery_payment_balance();
