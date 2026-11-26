alter table woodland.production_steps add column created_by uuid references woodland.staff_accounts(id);
create index production_steps_staff_idx on woodland.production_steps(assigned_staff_id) where assigned_staff_id is not null;

create function woodland.save_showroom_step(actor uuid, order_key uuid, payload jsonb)
returns uuid language plpgsql set search_path=pg_catalog,woodland as $$
declare
  step_key uuid := (payload->>'id')::uuid;
  assignee uuid := (payload->>'staff')::uuid;
  step_label text := btrim(payload->>'name');
  step_status text := payload->>'status';
  step_version text := payload->>'version';
  old_step woodland.production_steps%rowtype;
  order_status text;
begin
  if not exists (select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager')) then
    raise exception 'Production assignments require a manager or owner' using errcode='P0001';
  end if;
  select status into order_status from woodland.orders
  where id=order_key and sales_type in ('custom','repair') for update;
  if order_status is null or order_status not in ('Received','In Production') then
    raise exception 'Production steps require a received or in-production order' using errcode='P0001';
  end if;
  if coalesce(length(step_label),0) not between 2 and 120
     or step_status is null or step_status not in ('pending','in_progress','blocked','completed')
     or (assignee is not null and not exists(select 1 from woodland.staff_accounts where id=assignee and active)) then
    raise exception 'Enter a step name, status and valid staff assignment' using errcode='P0001';
  end if;
  if step_key is null then
    insert into woodland.production_steps(order_id,step_name,sort_order,status,assigned_staff_id,target_date,completed_at,notes,created_by)
    values(order_key,step_label,coalesce((select max(sort_order)+1 from woodland.production_steps where order_id=order_key),0),
      step_status,assignee,(payload->>'target_date')::date,case when step_status='completed' then now() end,left(payload->>'notes',1000),actor)
    returning id into step_key;
  else
    select * into old_step from woodland.production_steps where id=step_key and order_id=order_key for update;
    if not found or old_step.updated_at::text is distinct from step_version then
      raise exception 'Production step changed. Reopen the order and try again.' using errcode='P0001';
    end if;
    update woodland.production_steps set step_name=step_label,status=step_status,assigned_staff_id=assignee,
      target_date=(payload->>'target_date')::date,
      completed_at=case when step_status='completed' then coalesce(old_step.completed_at,now()) end,
      notes=left(payload->>'notes',1000),updated_at=clock_timestamp() where id=step_key;
  end if;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
  values('order',order_key,'production_step_saved',actor,jsonb_build_object('step_id',step_key,'status',step_status,
    'previous_status',old_step.status,'assigned_staff',assignee,'previous_staff',old_step.assigned_staff_id));
  return step_key;
end;
$$;
revoke all on function woodland.save_showroom_step(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function woodland.save_showroom_step(uuid,uuid,jsonb) to service_role;

create function woodland.check_showroom_production_completion()
returns trigger language plpgsql set search_path=pg_catalog,woodland as $$
begin
  if new.sales_type in ('custom','repair') and new.status='Ready' and old.status is distinct from 'Ready'
    and exists(select 1 from woodland.production_steps where order_id=new.id and status<>'completed') then
    raise exception 'Complete the linked production steps before marking the order ready' using errcode='P0001';
  end if;
  return new;
end;
$$;
create trigger showroom_production_completion before update of status on woodland.orders
for each row execute function woodland.check_showroom_production_completion();
