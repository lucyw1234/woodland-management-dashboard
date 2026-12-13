create table woodland.materials (
id uuid primary key default gen_random_uuid(), airtable_record_id text unique, name text not null check(length(trim(name)) between 1 and 160), category text not null, unit text not null, historical_stock numeric check(historical_stock>=0), historical_stock_as_of timestamptz, reorder_level numeric not null check(reorder_level>=0), current_stock numeric check(current_stock>=0), stock_verified_at timestamptz, stock_verified_by uuid references woodland.staff_accounts(id), active boolean not null default true, created_at timestamptz not null default now());
create table woodland.material_recipe_staging (
airtable_record_id text primary key, original_product_name text, material_source_id text references woodland.materials(airtable_record_id), quantity_required numeric, product_id uuid references woodland.products(id), review_status text not null default 'pending' check(review_status in ('pending','approved','rejected')), source_snapshot_at timestamptz not null, source_payload jsonb not null default '{}'::jsonb);
create table woodland.material_stock_movements (
id uuid primary key, material_id uuid not null references woodland.materials(id), movement_type text not null check(movement_type in ('opening','received','consumed','adjustment')), quantity_delta numeric not null, balance_after numeric not null check(balance_after>=0), reason text not null, order_id uuid references woodland.orders(id), actor_id uuid not null references woodland.staff_accounts(id), created_at timestamptz not null default now());
alter table woodland.materials enable row level security;
alter table woodland.material_recipe_staging enable row level security;
alter table woodland.material_stock_movements enable row level security;
revoke all on woodland.materials,woodland.material_recipe_staging,woodland.material_stock_movements from public,anon,authenticated;
grant select,insert,update on woodland.materials,woodland.material_recipe_staging to service_role;
grant select,insert on woodland.material_stock_movements to service_role;
create index woodland_stock_material_history_idx on woodland.material_stock_movements(material_id,created_at);
