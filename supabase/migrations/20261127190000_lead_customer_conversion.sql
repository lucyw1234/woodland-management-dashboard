alter table woodland.leads
  add column customer_id uuid references woodland.customers(id),
  add column converted_at timestamptz,
  add column converted_by uuid references woodland.staff_accounts(id);

create index leads_converted_customer_idx on woodland.leads(customer_id)
  where customer_id is not null;

create function woodland.convert_lead_to_customer(actor uuid, lead_key uuid)
returns uuid
language plpgsql
set search_path = pg_catalog, woodland
as $$
declare
  lead woodland.leads%rowtype;
  customer_key uuid;
  matches uuid[];
  normalized_phone text;
  customer_name text;
begin
  if not exists (
    select 1 from woodland.staff_accounts
    where id = actor and active and role in ('owner', 'manager')
  ) then
    raise exception 'Owner or manager required' using errcode = '42501';
  end if;

  select * into lead from woodland.leads where id = lead_key for update;
  if not found then
    raise exception 'Lead not found' using errcode = 'P0002';
  end if;
  if lead.customer_id is not null then
    return lead.customer_id;
  end if;

  normalized_phone := regexp_replace(coalesce(lead.phone_e164, ''), '[^0-9+]', '', 'g');
  if normalized_phone ~ '^0[0-9]{9}$' then
    normalized_phone := '+254' || substr(normalized_phone, 2);
  elsif normalized_phone ~ '^254[0-9]{9}$' then
    normalized_phone := '+' || normalized_phone;
  end if;
  if normalized_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'A confirmed contact number is required' using errcode = '22023';
  end if;

  -- Use the same phone lock as the showroom Orders customer resolver.
  perform pg_advisory_xact_lock(hashtextextended(normalized_phone, 1));
  select array_agg(id) into matches
  from woodland.customers
  where regexp_replace(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'),
      '^0([0-9]{9})$', '254\1') = substr(normalized_phone, 2);
  if cardinality(matches) > 1 then
    raise exception 'Multiple customers match this phone number' using errcode = 'P0001';
  end if;

  customer_key := matches[1];
  if customer_key is null then
    customer_name := btrim(lead.customer_name);
    if coalesce(length(customer_name), 0) not between 2 and 160 then
      raise exception 'A customer name is required' using errcode = '22023';
    end if;
    insert into woodland.customers(full_name, phone, source, created_by)
      values(customer_name, normalized_phone, 'dashboard', actor)
      returning id into customer_key;
  end if;

  update woodland.leads
  set customer_id = customer_key, converted_at = now(), converted_by = actor, updated_at = now()
  where id = lead_key;
  update woodland.orders
  set customer_id = customer_key, updated_at = now()
  where lead_id = lead_key and customer_id is null;
  insert into woodland.operations_change_audit(entity_type, entity_id, operation, staff_id, details)
    values('customer', customer_key, 'lead_converted', actor, jsonb_build_object('lead_id', lead_key));
  return customer_key;
end;
$$;

revoke all on function woodland.convert_lead_to_customer(uuid, uuid) from public, anon, authenticated;
grant execute on function woodland.convert_lead_to_customer(uuid, uuid) to service_role;
