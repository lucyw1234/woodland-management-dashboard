-- Staged only; apply after finance recovery approval.
begin;
create table woodland.funding_sources (
 id uuid primary key, source_type text not null check(source_type in ('owner_capital','loan','other')),
 amount_kes numeric(16,2) not null check(amount_kes>0 and amount_kes::text<>'NaN'),
 received_on date not null, reference text not null unique check(length(trim(reference)) between 1 and 160),
 notes text not null default '', created_by uuid not null references woodland.staff_accounts(id),
 created_at timestamptz not null default now()
);
create table woodland.funding_allocations (
 id uuid primary key, payment_id uuid references woodland.order_payments(id), funding_source_id uuid references woodland.funding_sources(id),
 order_id uuid not null references woodland.orders(id), category text not null check(category in ('materials','labour','transport','other')),
 amount_kes numeric(16,2) not null check(amount_kes>0 and amount_kes::text<>'NaN'),
 notes text not null default '', created_by uuid not null references woodland.staff_accounts(id), created_at timestamptz not null default now(),
 check(num_nonnulls(payment_id,funding_source_id)=1)
);
create table woodland.funding_expenses (
 id uuid primary key, allocation_id uuid references woodland.funding_allocations(id), order_id uuid references woodland.orders(id),
 category text not null check(category in ('materials','labour','transport','rent','utilities','advertising','other')),
 amount_kes numeric(16,2) not null check(amount_kes>0 and amount_kes::text<>'NaN'),
 reference text not null unique check(length(trim(reference)) between 1 and 160),
 spent_on date not null, description text not null check(length(trim(description)) between 3 and 500),
 material_movement_id uuid references woodland.material_stock_movements(id),
 fundi_assignment_id uuid references woodland.fundi_assignments(id),
 created_by uuid not null references woodland.staff_accounts(id),created_at timestamptz not null default now(),
 check(num_nonnulls(material_movement_id,fundi_assignment_id)<=1),
 check(material_movement_id is null or category='materials'),
 check(fundi_assignment_id is null or category='labour')
);
create index funding_allocations_payment_idx on woodland.funding_allocations(payment_id);
create index funding_allocations_source_idx on woodland.funding_allocations(funding_source_id);
create index funding_expenses_allocation_idx on woodland.funding_expenses(allocation_id);
create index funding_expenses_order_idx on woodland.funding_expenses(order_id);
alter table woodland.funding_sources enable row level security;
alter table woodland.funding_allocations enable row level security;
alter table woodland.funding_expenses enable row level security;
revoke all on woodland.funding_sources,woodland.funding_allocations,woodland.funding_expenses from public,anon,authenticated,service_role;
grant select on woodland.funding_sources,woodland.funding_allocations,woodland.funding_expenses to service_role;
-- Reporting only: receipts are not a second source of cash.
create view woodland.funding_overview with (security_invoker=true) as
with p as (select coalesce(sum(amount_kes),0) amount from woodland.order_payments where verification_status='verified'),
 f as (select coalesce(sum(amount_kes),0) amount from woodland.funding_sources),
 a as (select coalesce(sum(amount_kes),0) amount from woodland.funding_allocations),
 e as (select coalesce(sum(amount_kes),0) amount,coalesce(sum(amount_kes) filter(where allocation_id is not null),0) allocated_spent from woodland.funding_expenses)
select p.amount verified_customer_funds_kes,f.amount other_funds_kes,p.amount+f.amount recorded_inflows_kes,a.amount allocated_kes,e.amount recorded_expenses_kes,
 a.amount-e.allocated_spent remaining_allocations_kes,
 p.amount+f.amount-e.amount recorded_net_cash_flow_kes,
 p.amount+f.amount-a.amount-(e.amount-e.allocated_spent) uncommitted_recorded_funds_kes
from p cross join f cross join a cross join e;
revoke all on woodland.funding_overview from public,anon,authenticated;
grant select on woodland.funding_overview to service_role;
commit;