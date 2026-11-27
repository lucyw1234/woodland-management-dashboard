alter table woodland.fundi_assignments
  add column production_step_id uuid references woodland.production_steps(id),
  add column assigned_by uuid references woodland.staff_accounts(id);

create function woodland.assign_fundi(actor uuid, assignment uuid, order_key uuid,
  worker text, responsibility text, step_key uuid)
returns uuid language plpgsql set search_path=pg_catalog,woodland as $$
declare
  existing woodland.fundi_assignments%rowtype;
begin
  if not exists(select 1 from woodland.staff_accounts
    where id=actor and active and role in ('owner','manager','production')) then
    raise exception 'Assignment permission required' using errcode='42501';
  end if;
  if assignment is null or coalesce(length(btrim(worker)),0) not between 2 and 160
     or coalesce(length(btrim(responsibility)),0) not between 2 and 200 then
    raise exception 'Worker and production responsibility are required' using errcode='22023';
  end if;
  perform 1 from woodland.orders where id=order_key
    and status in ('confirmed','Received','In Production') for update;
  if not found then raise exception 'Order is not open for assignments' using errcode='P0001'; end if;
  if step_key is not null then
    perform 1 from woodland.production_steps where id=step_key and order_id=order_key
      and status <> 'completed' for share;
    if not found then raise exception 'Choose an open step on the same order' using errcode='P0001'; end if;
  end if;
  insert into woodland.fundi_assignments(id,order_id,worker_name,role,production_step_id,assigned_by)
    values(assignment,order_key,btrim(worker),btrim(responsibility),step_key,actor)
    on conflict(id) do nothing;
  if not found then
    select * into existing from woodland.fundi_assignments where id=assignment;
    if existing.order_id is distinct from order_key or existing.assigned_by is distinct from actor
      or existing.worker_name is distinct from btrim(worker) or existing.role is distinct from btrim(responsibility)
      or existing.production_step_id is distinct from step_key then
      raise exception 'Assignment request conflicts with the saved record' using errcode='P0001';
    end if;
    return assignment;
  end if;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
    values('order',order_key,'fundi_assigned',actor,jsonb_build_object('assignment_id',assignment,'step_id',step_key));
  return assignment;
end;
$$;

create function woodland.schedule_order_delivery(actor uuid, order_key uuid,
  expected_updated_at timestamptz, scheduled_at timestamptz)
returns timestamptz language plpgsql set search_path=pg_catalog,woodland as $$
declare
  saved_at timestamptz;
begin
  if not exists(select 1 from woodland.staff_accounts
    where id=actor and active and role in ('owner','manager')) then
    raise exception 'Delivery scheduling requires an owner or manager' using errcode='42501';
  end if;
  if scheduled_at is null or not isfinite(scheduled_at) or scheduled_at <= now() then
    raise exception 'Choose a future delivery time' using errcode='22023';
  end if;
  update woodland.orders
    set delivery_date=scheduled_at,updated_at=clock_timestamp()
    where id=order_key and updated_at=expected_updated_at
      and status in ('confirmed','Received','In Production','Ready')
    returning delivery_date into saved_at;
  if not found then
    raise exception 'Order changed or is ineligible for scheduling' using errcode='P0001';
  end if;
  insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
    values('order',order_key,'delivery_scheduled',actor,jsonb_build_object('delivery_date',saved_at));
  return saved_at;
end;
$$;

revoke all on function woodland.assign_fundi(uuid,uuid,uuid,text,text,uuid) from public,anon,authenticated;
revoke all on function woodland.schedule_order_delivery(uuid,uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function woodland.assign_fundi(uuid,uuid,uuid,text,text,uuid) to service_role;
grant execute on function woodland.schedule_order_delivery(uuid,uuid,timestamptz,timestamptz) to service_role;
