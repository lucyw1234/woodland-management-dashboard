create function woodland.save_material(actor uuid, request_key uuid, material_key uuid, material_name text, material_category text, material_unit text, minimum_stock numeric)
returns uuid language plpgsql set search_path=pg_catalog,woodland as $$
declare saved uuid; existing woodland.materials%rowtype;
begin
 if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager')) then raise exception 'Staff permission required' using errcode='42501'; end if;
 if request_key is null or coalesce(length(btrim(material_name)),0) not between 1 and 160 or coalesce(length(btrim(material_category)),0) not between 1 and 100 or coalesce(length(btrim(material_unit)),0) not between 1 and 40 or minimum_stock is null or minimum_stock::text in ('NaN','Infinity','-Infinity') or minimum_stock<0 or minimum_stock>1000000000 then raise exception 'Invalid material details' using errcode='22023'; end if;
 if material_key is null then
 insert into woodland.materials(id,name,category,unit,reorder_level) values(request_key,btrim(material_name),btrim(material_category),btrim(material_unit),minimum_stock) on conflict(id) do nothing;
 select * into existing from woodland.materials where id=request_key;
 if existing.name is distinct from btrim(material_name) or existing.category is distinct from btrim(material_category) or existing.unit is distinct from btrim(material_unit) or existing.reorder_level is distinct from minimum_stock then raise exception 'Registration conflict' using errcode='P0001'; end if;
 return request_key;
 end if;
 select * into existing from woodland.materials where id=material_key for update;
 if not found then raise exception 'Material not found' using errcode='P0001'; end if;
 if existing.unit is distinct from btrim(material_unit) and (existing.airtable_record_id is not null or existing.current_stock is not null) then raise exception 'Existing stock unit cannot be changed' using errcode='P0001'; end if;
 update woodland.materials set name=btrim(material_name),category=btrim(material_category),unit=btrim(material_unit),reorder_level=minimum_stock where id=material_key returning id into saved;
 return saved;
end $$;
create function woodland.record_material_movement(actor uuid, request_key uuid, material_key uuid, kind text, amount numeric, expected_stock numeric, explanation text, linked_order uuid)
returns numeric language plpgsql set search_path=pg_catalog,woodland as $$
declare m woodland.materials%rowtype; prev woodland.material_stock_movements%rowtype; delta numeric; balance numeric;
begin
 if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager')) then raise exception 'Staff permission required' using errcode='42501'; end if;
 if request_key is null or kind is null or kind not in ('opening','received','consumed','adjustment') or amount is null or amount::text in ('NaN','Infinity','-Infinity') or amount<0 or amount>1000000000 or coalesce(length(btrim(explanation)),0) not between 3 and 500 then raise exception 'Invalid stock movement' using errcode='22023'; end if;
 select * into m from woodland.materials where id=material_key and active for update;
 if not found then raise exception 'Material unavailable' using errcode='P0001'; end if;
 select * into prev from woodland.material_stock_movements where id=request_key;
 if found then
 if prev.material_id is distinct from material_key or prev.actor_id is distinct from actor or prev.movement_type is distinct from kind or prev.reason is distinct from btrim(explanation) or prev.order_id is distinct from linked_order or (case when kind in ('opening','adjustment') then prev.balance_after when kind='consumed' then -prev.quantity_delta else prev.quantity_delta end) is distinct from amount then raise exception 'Movement request conflict' using errcode='P0001'; end if;
 return prev.balance_after;
 end if;
 if m.current_stock is distinct from expected_stock then raise exception 'Stock changed; refresh' using errcode='P0001'; end if;
 if kind='opening' then
 if m.current_stock is not null then raise exception 'Opening stock already verified' using errcode='P0001'; end if;
 delta:=amount;balance:=amount;
 else
 if m.current_stock is null then raise exception 'Verify opening stock first' using errcode='P0001'; end if;
 if kind in ('received','consumed') and amount<=0 then raise exception 'Positive quantity required' using errcode='22023'; end if;
 delta:=case kind when 'received' then amount when 'consumed' then -amount else amount-m.current_stock end;
 balance:=m.current_stock+delta;
 end if;
 if balance<0 then raise exception 'Insufficient stock' using errcode='P0001'; end if;
 insert into woodland.material_stock_movements(id,material_id,movement_type,quantity_delta,balance_after,reason,order_id,actor_id) values(request_key,material_key,kind,delta,balance,btrim(explanation),linked_order,actor);
 update woodland.materials set current_stock=balance,stock_verified_at=case when kind in ('opening','adjustment') then now() else stock_verified_at end,stock_verified_by=case when kind in ('opening','adjustment') then actor else stock_verified_by end where id=material_key;
 return balance;
end $$;
revoke all on function woodland.save_material(uuid,uuid,uuid,text,text,text,numeric),woodland.record_material_movement(uuid,uuid,uuid,text,numeric,numeric,text,uuid) from public,anon,authenticated;
grant execute on function woodland.save_material(uuid,uuid,uuid,text,text,text,numeric),woodland.record_material_movement(uuid,uuid,uuid,text,numeric,numeric,text,uuid) to service_role;