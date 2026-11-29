create table woodland.fundis (
 id uuid primary key, full_name text not null check (length(btrim(full_name)) between 2 and 160),
 specialization text not null check (length(btrim(specialization)) between 2 and 200),
 phone text check (length(phone)<=40), active boolean not null default true,
 created_by uuid not null references woodland.staff_accounts(id),
 created_at timestamptz not null default now()
);
alter table woodland.fundis enable row level security;
revoke all on woodland.fundis from public,anon,authenticated;
grant select,insert,update on woodland.fundis to service_role;
alter table woodland.fundi_assignments add column fundi_id uuid references woodland.fundis(id);
create index woodland_fundi_assignments_fundi_idx on woodland.fundi_assignments(fundi_id);
create function woodland.register_fundi(actor uuid, request_key uuid, worker text, specialty text, contact text)
returns uuid language plpgsql set search_path=pg_catalog,woodland as $$
declare existing woodland.fundis%rowtype;
begin
 if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager')) then raise exception 'Staff permission required' using errcode='42501'; end if;
 if request_key is null or coalesce(length(btrim(worker)),0) not between 2 and 160 or coalesce(length(btrim(specialty)),0) not between 2 and 200 or coalesce(length(contact),0)>40 then raise exception 'Check fundi details' using errcode='22023'; end if;
 insert into woodland.fundis(id,full_name,specialization,phone,created_by) values(request_key,btrim(worker),btrim(specialty),nullif(btrim(contact),''),actor) on conflict(id) do nothing;
 if not found then
 select * into existing from woodland.fundis where id=request_key;
 if existing.created_by is distinct from actor or existing.full_name is distinct from btrim(worker) or existing.specialization is distinct from btrim(specialty) or existing.phone is distinct from nullif(btrim(contact),'') then raise exception 'Registration conflict' using errcode='P0001'; end if;
 end if;
 return request_key;
end $$;
create function woodland.assign_registered_fundi(actor uuid, assignment uuid, order_key uuid, fundi_key uuid, responsibility text, step_key uuid)
returns uuid language plpgsql set search_path=pg_catalog,woodland as $$
declare worker text; saved uuid;
begin
 if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager','production')) then raise exception 'Staff permission required' using errcode='42501'; end if;
 select full_name into worker from woodland.fundis where id=fundi_key and active for share;
 if not found then raise exception 'Choose an active fundi' using errcode='P0001'; end if;
 saved:=woodland.assign_fundi(actor,assignment,order_key,worker,responsibility,step_key);
 update woodland.fundi_assignments set fundi_id=fundi_key where id=saved and (fundi_id is null or fundi_id=fundi_key);
 if not found then raise exception 'Assignment conflict' using errcode='P0001'; end if;
 return saved;
end $$;
create function woodland.update_fundi_assignment_status(actor uuid, assignment uuid, expected text, next_status text)
returns uuid language plpgsql set search_path=pg_catalog,woodland as $$
declare order_key uuid;
begin
 if not exists(select 1 from woodland.staff_accounts where id=actor and active and role in ('owner','manager','production')) then raise exception 'Staff permission required' using errcode='42501'; end if;
 if not coalesce((expected='assigned' and next_status='in_progress') or (expected='in_progress' and next_status='completed'),false) then raise exception 'Invalid status transition' using errcode='22023'; end if;
 update woodland.fundi_assignments set status=next_status where id=assignment and status=expected returning order_id into order_key;
 if not found then raise exception 'Assignment changed; refresh' using errcode='P0001'; end if;
 insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details) values('order',order_key,'fundi_status_changed',actor,jsonb_build_object('assignment_id',assignment,'from',expected,'to',next_status));
 return assignment;
end $$;
revoke all on function woodland.register_fundi(uuid,uuid,text,text,text),woodland.assign_registered_fundi(uuid,uuid,uuid,uuid,text,uuid),woodland.update_fundi_assignment_status(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function woodland.register_fundi(uuid,uuid,text,text,text),woodland.assign_registered_fundi(uuid,uuid,uuid,uuid,text,uuid),woodland.update_fundi_assignment_status(uuid,uuid,text,text) to service_role;