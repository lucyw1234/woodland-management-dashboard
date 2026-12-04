-- Candidate pending provider and test-recipient acceptance.
alter table woodland.orders
  add column acknowledgement_enrolled boolean not null default false,
  add column acknowledgement_deposit_kes numeric(12,2)
    check (acknowledgement_deposit_kes > 0 and acknowledgement_deposit_kes::text <> 'NaN');

create table woodland.order_acknowledgement_settings (
  singleton boolean primary key default true check (singleton),
  queue_enabled boolean not null default false
);
insert into woodland.order_acknowledgement_settings default values;

create table woodland.order_acknowledgements (
  order_id uuid primary key references woodland.orders(id),
  recipient text not null check (recipient ~ '^[1-9][0-9]{7,14}$'),
  body text not null,
  state text not null default 'pending' check (state in ('pending','sending','accepted','delivered','failed','unknown')),
  attempts integer not null default 0 check (attempts>=0),
  provider_message_id text unique,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (state not in ('accepted','delivered') or provider_message_id is not null)
);

alter table woodland.order_acknowledgement_settings enable row level security;
alter table woodland.order_acknowledgements enable row level security;
revoke all on woodland.order_acknowledgement_settings,woodland.order_acknowledgements from public,anon,authenticated;
grant select on woodland.order_acknowledgement_settings to service_role;
grant select,insert,update on woodland.order_acknowledgements to service_role;

create function woodland.enrol_showroom_acknowledgement()
returns trigger language plpgsql set search_path=pg_catalog,woodland as $$
begin
  new.acknowledgement_enrolled := new.sales_type is not null and new.operational_status is not distinct from 'received';
  return new;
end $$;

create trigger enrol_showroom_acknowledgement before insert on woodland.orders
for each row execute function woodland.enrol_showroom_acknowledgement();

create function woodland.queue_showroom_acknowledgement()
returns trigger language plpgsql set search_path=pg_catalog,woodland as $$
declare
  entry woodland.orders%rowtype;
  recipient_number text;
  customer_first_name text;
  reference text;
  payable numeric;
  verified numeric;
  threshold numeric;
begin
  if new.verification_status is distinct from 'verified' or new.verified_by is null
      or not exists(select 1 from woodland.order_acknowledgement_settings where singleton and queue_enabled) then
    return new;
  end if;
  if old.verification_status='verified' then return new; end if;
  select * into entry from woodland.orders where id=new.order_id for update;
  if not found or not entry.acknowledgement_enrolled or entry.confirmed_at is null
     or lower(entry.status) in ('draft','cancelled','delivered')
     or entry.quoted_total_kes is null or entry.transport_agreement is null then return new; end if;
  payable := entry.quoted_total_kes + case entry.transport_agreement
    when 'client' then entry.transport_amount_kes
    when 'shared' then round(entry.transport_amount_kes/2,2)
    else 0 end;
  threshold := case when entry.payment_arrangement='installments'
    then entry.acknowledgement_deposit_kes else payable end;
  if threshold is null or payable is null or threshold<=0 or threshold>payable then return new; end if;
  select coalesce(sum(amount_kes),0) into verified from woodland.order_payments
  where order_id=entry.id and verification_status='verified';
  if verified<threshold then return new; end if;
  select split_part(regexp_replace(btrim(full_name),'[[:space:]]+',' ','g'),' ',1),
         regexp_replace(coalesce(phone,''),'[[:space:]().-]','','g')
  into customer_first_name,recipient_number from woodland.customers where id=entry.customer_id;
  recipient_number:=regexp_replace(recipient_number,'^00','+');
  if recipient_number ~ '^0[17][0-9]{8}$' then recipient_number:='254'||substr(recipient_number,2); end if;
  recipient_number:=regexp_replace(recipient_number,'^[+]','');
  if recipient_number is null or recipient_number !~ '^[1-9][0-9]{7,14}$'
     or nullif(customer_first_name,'') is null or entry.external_order_id !~ '^WDL-[0-9]{4}-[0-9]{2,}$' then return new; end if;
  reference:=regexp_replace(entry.external_order_id,'^(WDL-[0-9]{4}-)0+([0-9]{2,})$','\1\2');
  insert into woodland.order_acknowledgements(order_id,recipient,body)
  values(entry.id,recipient_number,format(
    E'Hello %s,\n\nThank you for choosing Woodland Furnitures and Interiors.\n\nWe confirm that your order %s has been received and is being processed.\n\nOur team will keep you updated on your order''s progress.\n\nThank you for trusting us with your furniture needs.\n\nWoodland Furnitures and Interiors',
    customer_first_name,reference))
  on conflict(order_id) do nothing;
  return new;
end $$;

create trigger queue_showroom_acknowledgement after update of verification_status on woodland.order_payments
for each row execute function woodland.queue_showroom_acknowledgement();

revoke all on function woodland.enrol_showroom_acknowledgement(),woodland.queue_showroom_acknowledgement() from public,anon,authenticated;
