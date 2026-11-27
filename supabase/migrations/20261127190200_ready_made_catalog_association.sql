create function woodland.associate_ready_made_product(actor uuid, stock_key uuid, catalog_key uuid)
returns uuid
language plpgsql
set search_path = pg_catalog, woodland
as $$
declare
  stock woodland.ready_mades%rowtype;
begin
  if not exists (
    select 1 from woodland.staff_accounts
    where id = actor and active and role in ('owner', 'manager')
  ) then
    raise exception 'Owner or manager required' using errcode = '42501';
  end if;
  select * into stock from woodland.ready_mades where id = stock_key for update;
  if not found then
    raise exception 'Ready-Made item not found' using errcode = 'P0002';
  end if;
  if stock.product_id = catalog_key then
    return stock_key;
  end if;
  if stock.product_id is not null or stock.status not in ('Available', 'Reserved') then
    raise exception 'Stock association cannot replace an existing link or edit closed stock' using errcode = 'P0001';
  end if;

  perform 1 from woodland.products
    where id = catalog_key and catalog_approved and availability = 'available'
    for share;
  if not found then
    raise exception 'Choose a catalog product with approved availability' using errcode = 'P0001';
  end if;

  update woodland.ready_mades set product_id = catalog_key, updated_at = now()
    where id = stock_key;
  insert into woodland.ready_made_status_audit(ready_made_id, old_status, new_status, changed_by, reason)
    values(stock_key, stock.status, stock.status, actor, 'Approved catalog product linked');
  return stock_key;
end;
$$;

revoke all on function woodland.associate_ready_made_product(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function woodland.associate_ready_made_product(uuid, uuid, uuid) to service_role;
