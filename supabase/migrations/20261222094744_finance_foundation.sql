-- Additive, private finance foundation. No writes to existing operational tables.
create schema woodland_finance;
revoke all on schema woodland_finance from public, anon, authenticated, service_role;

create table woodland_finance.cost_revisions (
  revision_id bigint generated always as identity primary key,
  request_id uuid not null unique,
  order_id uuid references woodland.orders(id) on delete restrict,
  ready_made_id uuid references woodland.ready_mades(id) on delete restrict,
  amount_kes numeric(14,2) not null check (amount_kes >= 0 and amount_kes < 'Infinity'::numeric),
  note text not null check (length(btrim(note)) between 1 and 1000),
  actor_id uuid not null references woodland.staff_accounts(id) on delete restrict,
  recorded_at timestamptz not null default clock_timestamp(),
  check (num_nonnulls(order_id, ready_made_id)=1)
);
create index finance_cost_order_idx on woodland_finance.cost_revisions(order_id, revision_id desc) where order_id is not null;
create index finance_cost_stock_idx on woodland_finance.cost_revisions(ready_made_id, revision_id desc) where ready_made_id is not null;

create table woodland_finance.expenses (
  id uuid primary key, -- caller-generated idempotency key
  expense_date date not null,
  category text not null check (length(btrim(category)) between 1 and 100),
  description text not null check (length(btrim(description)) between 1 and 1000),
  amount_kes numeric(14,2) not null check (amount_kes > 0 and amount_kes < 'Infinity'::numeric),
  payment_method text not null check (payment_method in ('cash','mpesa','bank','other')),
  reference text check (length(reference)<=200),
  actor_id uuid not null references woodland.staff_accounts(id) on delete restrict,
  recorded_at timestamptz not null default clock_timestamp()
);
create index finance_expenses_date_idx on woodland_finance.expenses(expense_date);
create table woodland_finance.expense_voids (
  expense_id uuid primary key references woodland_finance.expenses(id) on delete restrict,
  reason text not null check(length(btrim(reason)) between 1 and 1000),
  actor_id uuid not null references woodland.staff_accounts(id) on delete restrict,
  voided_at timestamptz not null default clock_timestamp()
);

alter table woodland_finance.cost_revisions enable row level security;
alter table woodland_finance.expenses enable row level security;
alter table woodland_finance.expense_voids enable row level security;
revoke all on all tables in schema woodland_finance from public, anon, authenticated, service_role;
revoke all on all sequences in schema woodland_finance from public, anon, authenticated, service_role;

-- No browser-facing grants or SECURITY DEFINER functions. Called only from the
-- authenticated management server, with its verified staff ID (never client supplied).
create function woodland_finance.assert_owner(p_actor uuid) returns void
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if not exists(select 1 from woodland.staff_accounts where id=p_actor and active and role='owner') then
    raise exception 'Finance owner access required' using errcode='42501';
  end if;
end $$;

create function woodland_finance.save_cost(p_actor uuid, p_request uuid, p_order uuid, p_stock uuid, p_amount numeric, p_note text)
returns bigint language plpgsql security invoker set search_path=pg_catalog as $$
declare r woodland_finance.cost_revisions%rowtype;
begin
  perform woodland_finance.assert_owner(p_actor);
  if p_request is null or num_nonnulls(p_order,p_stock)<>1 or p_amount is null or p_amount<0 or p_amount>=1000000000000 or p_amount<>round(p_amount,2) or length(btrim(coalesce(p_note,''))) not between 1 and 1000 then
    raise exception 'Invalid cost record' using errcode='22023';
  end if;
  if p_order is not null and not exists(select 1 from woodland.orders o where o.id=p_order and o.confirmed_at is not null and o.cancelled_at is null and lower(o.status) not in ('draft','cancelled') and o.ready_made_id is null and not exists(select 1 from woodland.live_receipt_test_orders t where t.order_id=o.id)) then
    raise exception 'Select a confirmed non-stock order; ready-made costs belong to the stock item' using errcode='22023';
  end if;
  if p_stock is not null and not exists(select 1 from woodland.ready_mades where id=p_stock and source is distinct from 'dashboard_pilot_test') then
    raise exception 'Select a real ready-made item' using errcode='22023';
  end if;
  insert into woodland_finance.cost_revisions(request_id,order_id,ready_made_id,amount_kes,note,actor_id)
  values(p_request,p_order,p_stock,p_amount,btrim(p_note),p_actor) on conflict(request_id) do nothing;
  select * into strict r from woodland_finance.cost_revisions where request_id=p_request;
  if r.actor_id<>p_actor or r.order_id is distinct from p_order or r.ready_made_id is distinct from p_stock or r.amount_kes<>p_amount or r.note<>btrim(p_note) then
    raise exception 'Cost request key already used for different data' using errcode='23505';
  end if;
  return r.revision_id;
end $$;

create function woodland_finance.record_expense(p_actor uuid,p_id uuid,p_date date,p_category text,p_description text,p_amount numeric,p_method text,p_reference text)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare r woodland_finance.expenses%rowtype;
begin
  perform woodland_finance.assert_owner(p_actor);
  if p_id is null or p_date is null or p_date>(current_timestamp at time zone 'Africa/Nairobi')::date or p_amount is null or p_amount<=0 or p_amount>=1000000000000 or p_amount<>round(p_amount,2)
    or length(btrim(coalesce(p_category,''))) not between 1 and 100 or length(btrim(coalesce(p_description,''))) not between 1 and 1000 or p_method is null or p_method not in ('cash','mpesa','bank','other') or length(coalesce(p_reference,''))>200 then
    raise exception 'Invalid expense' using errcode='22023';
  end if;
  insert into woodland_finance.expenses(id,expense_date,category,description,amount_kes,payment_method,reference,actor_id)
  values(p_id,p_date,btrim(p_category),btrim(p_description),p_amount,p_method,nullif(btrim(p_reference),''),p_actor) on conflict(id) do nothing;
  select * into strict r from woodland_finance.expenses where id=p_id;
  if r.actor_id<>p_actor or r.expense_date<>p_date or r.category<>btrim(p_category) or r.description<>btrim(p_description) or r.amount_kes<>p_amount or r.payment_method<>p_method or r.reference is distinct from nullif(btrim(p_reference),'') then
    raise exception 'Expense key already used for different data' using errcode='23505';
  end if;
  return r.id;
end $$;

create function woodland_finance.void_expense(p_actor uuid,p_id uuid,p_reason text)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare r woodland_finance.expense_voids%rowtype;
begin
  perform woodland_finance.assert_owner(p_actor);
  if p_id is null or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 or not exists(select 1 from woodland_finance.expenses where id=p_id) then
    raise exception 'Invalid expense correction' using errcode='22023';
  end if;
  insert into woodland_finance.expense_voids(expense_id,reason,actor_id) values(p_id,btrim(p_reason),p_actor) on conflict(expense_id) do nothing;
  select * into strict r from woodland_finance.expense_voids where expense_id=p_id;
  if r.actor_id<>p_actor or r.reason<>btrim(p_reason) then raise exception 'Expense already voided' using errcode='23505'; end if;
  return r.expense_id;
end $$;

create function woodland_finance.monthly_report(p_actor uuid,p_month date)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare result jsonb;
begin
  perform woodland_finance.assert_owner(p_actor);
  if p_month is null or p_month<>date_trunc('month',p_month)::date or p_month>date_trunc('month',current_timestamp at time zone 'Africa/Nairobi')::date then
    raise exception 'Select a valid reporting month' using errcode='22023';
  end if;
  with period as (
    select p_month as start_date, (p_month+interval '1 month')::date as end_date
  ), real_orders as (
    select o.*, case when o.transport_agreement='client' then o.transport_amount_kes when o.transport_agreement='shared' then round(o.transport_amount_kes/2,2) when o.transport_agreement='free' then 0::numeric else null end customer_transport_kes
    from woodland.orders o where not exists(select 1 from woodland.live_receipt_test_orders t where t.order_id=o.id)
  ), eligible as (
    select * from real_orders where confirmed_at is not null and cancelled_at is null and lower(status) not in ('draft','cancelled')
  ), order_cost as (
    select o.*, case when o.ready_made_id is not null and count(*) over(partition by o.ready_made_id)>1 then null else c.amount_kes end cost_kes,
      (o.ready_made_id is not null and count(*) over(partition by o.ready_made_id)>1) duplicate_stock_link from eligible o
    left join lateral (select amount_kes from woodland_finance.cost_revisions r where (o.ready_made_id is null and r.order_id=o.id) or (o.ready_made_id is not null and r.ready_made_id=o.ready_made_id) order by revision_id desc limit 1) c on true
  ), bookings as (
    select count(*)::int order_count,coalesce(sum(quoted_total_kes),0) booked_sales_kes,
      coalesce(sum(customer_transport_kes),0) known_booked_transport_kes,
      count(*) filter(where customer_transport_kes is null or quoted_total_kes is null)::int incomplete_terms_count,
      count(*) filter(where cost_kes is null)::int missing_order_cost_count,
      count(*) filter(where duplicate_stock_link)::int ambiguous_stock_order_count,
      coalesce(sum(cost_kes),0) known_order_cost_kes,
      coalesce(sum(quoted_total_kes-cost_kes) filter(where cost_kes is not null),0) known_cost_bookings_profit_kes,
      case when count(*) filter(where cost_kes is null or quoted_total_kes is null)=0 then coalesce(sum(quoted_total_kes-cost_kes),0) end booked_gross_profit_kes
    from order_cost cross join period
    where confirmed_at >= (start_date::timestamp at time zone 'Africa/Nairobi') and confirmed_at < (end_date::timestamp at time zone 'Africa/Nairobi')
  ), collections as (
    select count(*) filter(where e.id is not null)::int payment_count,
      coalesce(sum(p.amount_kes) filter(where e.id is not null),0) received_kes,
      coalesce(sum(p.amount_kes),0) total_verified_cash_in_kes,
      coalesce(sum(p.amount_kes) filter(where e.id is not null and p.id=e.initial_payment_id),0) initial_kes,
      coalesce(sum(p.amount_kes) filter(where e.id is not null and e.initial_payment_id is not null and p.id<>e.initial_payment_id),0) subsequent_kes,
      coalesce(sum(p.amount_kes) filter(where e.id is not null and e.initial_payment_id is null),0) unclassified_kes,
      coalesce(sum(p.amount_kes) filter(where e.id is null),0) excluded_verified_receipts_kes
    from woodland.order_payments p join real_orders o on o.id=p.order_id left join eligible e on e.id=o.id cross join period
    where p.verification_status='verified' and coalesce(p.paid_at,p.payment_date)>=(start_date::timestamp at time zone 'Africa/Nairobi') and coalesce(p.paid_at,p.payment_date)<(end_date::timestamp at time zone 'Africa/Nairobi')
  ), balances as (
    select coalesce(sum(greatest(o.quoted_total_kes+o.customer_transport_kes-coalesce(p.verified_kes,0),0)) filter(where o.quoted_total_kes is not null and o.customer_transport_kes is not null),0) current_known_outstanding_kes,
      count(*) filter(where o.quoted_total_kes is null or o.customer_transport_kes is null)::int current_incomplete_terms_count,
      coalesce(sum(p.pending_kes),0) current_pending_kes,
      coalesce(sum(greatest(coalesce(p.verified_kes,0)-o.quoted_total_kes-o.customer_transport_kes,0)) filter(where o.quoted_total_kes is not null and o.customer_transport_kes is not null),0) current_overpaid_kes
    from eligible o left join lateral (select sum(amount_kes) filter(where verification_status='verified') verified_kes,sum(amount_kes) filter(where verification_status='pending') pending_kes from woodland.order_payments where order_id=o.id) p on true
  ), stock as (
    select count(*)::int current_unsold_items,coalesce(sum(s.selling_price_kes),0) current_known_stock_selling_kes,
      count(*) filter(where s.selling_price_kes is null)::int current_missing_stock_price_count,
      count(*) filter(where c.amount_kes is null)::int current_missing_stock_cost_count,
      coalesce(sum(c.amount_kes),0) current_known_stock_cost_kes,
      case when count(*) filter(where c.amount_kes is null or s.selling_price_kes is null)=0 then coalesce(sum(s.selling_price_kes-c.amount_kes),0) end current_stock_expected_profit_kes
    from woodland.ready_mades s left join lateral (select amount_kes from woodland_finance.cost_revisions where ready_made_id=s.id order by revision_id desc limit 1) c on true
    where s.status in ('Available','Reserved') and s.source is distinct from 'dashboard_pilot_test'
  ), expenses as (
    select count(*)::int expense_count,coalesce(sum(e.amount_kes),0) recorded_expenses_kes
    from woodland_finance.expenses e cross join period where expense_date>=start_date and expense_date<end_date and not exists(select 1 from woodland_finance.expense_voids v where v.expense_id=e.id)
  )
  select to_jsonb(b)||to_jsonb(c)||to_jsonb(a)||to_jsonb(s)||to_jsonb(x)||
    jsonb_build_object('month',p_month,'timezone','Africa/Nairobi','basis','management_bookings_current_revision',
      'historical_import_complete',false,'expense_completeness_confirmed',false,
      'profit_after_recorded_expenses_kes',case when b.booked_gross_profit_kes is not null then b.booked_gross_profit_kes-x.recorded_expenses_kes end,
      'current_snapshot_at',current_timestamp,'cash_flow_available',false,
      'undated_verified_payment_count',(select count(*) from woodland.order_payments p join real_orders o on o.id=p.order_id where p.verification_status='verified' and coalesce(p.paid_at,p.payment_date) is null))
  into result from bookings b cross join collections c cross join balances a cross join stock s cross join expenses x;
  return result;
end $$;

revoke all on all functions in schema woodland_finance from public, anon, authenticated, service_role;
