-- Finance access for the owner and, once the owner approves, active managers.
-- Additive: no changes to existing finance rows, operational tables or historical archive.
-- Manager access starts OFF; only the owner can switch it, and every switch is logged.

create table woodland_finance.access_policy (
  singleton boolean primary key default true check (singleton),
  managers_enabled boolean not null default false,
  changed_by uuid references woodland.staff_accounts(id) on delete restrict,
  changed_at timestamptz not null default clock_timestamp(),
  approval_note text check (approval_note is null or length(btrim(approval_note)) between 1 and 500)
);
insert into woodland_finance.access_policy(singleton) values (true);

create table woodland_finance.access_policy_log (
  log_id bigint generated always as identity primary key,
  managers_enabled boolean not null,
  changed_by uuid not null references woodland.staff_accounts(id) on delete restrict,
  changed_at timestamptz not null default clock_timestamp(),
  approval_note text not null check (length(btrim(approval_note)) between 1 and 500)
);

alter table woodland_finance.access_policy enable row level security;
alter table woodland_finance.access_policy_log enable row level security;
revoke all on woodland_finance.access_policy, woodland_finance.access_policy_log from public, anon, authenticated, service_role;

-- True for the active owner, or an active manager while manager access is approved.
-- Sales, production (fundi), accounts and inactive accounts are never allowed.
create function woodland_finance.has_access(p_actor uuid) returns boolean
language sql stable security invoker set search_path = pg_catalog as $$
  select exists(
    select 1 from woodland.staff_accounts a
    where a.id = p_actor and a.active
      and (a.role = 'owner'
           or (a.role = 'manager' and coalesce((select p.managers_enabled from woodland_finance.access_policy p where p.singleton), false)))
  )
$$;

-- Name kept because every finance function already calls it; it now applies has_access.
create or replace function woodland_finance.assert_owner(p_actor uuid) returns void
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if not woodland_finance.has_access(p_actor) then
    raise exception 'Finance access requires the owner or an approved manager' using errcode = '42501';
  end if;
end $$;

-- Owner-only switch for manager-wide access, with a required approval note.
create function woodland_finance.set_manager_access(p_actor uuid, p_enabled boolean, p_note text) returns boolean
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if not exists(select 1 from woodland.staff_accounts where id = p_actor and active and role = 'owner') then
    raise exception 'Only the owner can change manager finance access' using errcode = '42501';
  end if;
  if p_enabled is null or length(btrim(coalesce(p_note, ''))) not between 1 and 500 then
    raise exception 'Approval note required' using errcode = '22023';
  end if;
  update woodland_finance.access_policy
     set managers_enabled = p_enabled, changed_by = p_actor, changed_at = clock_timestamp(), approval_note = btrim(p_note)
   where singleton;
  insert into woodland_finance.access_policy_log(managers_enabled, changed_by, approval_note) values (p_enabled, p_actor, btrim(p_note));
  return p_enabled;
end $$;

revoke all on function woodland_finance.has_access(uuid) from public, anon, authenticated, service_role;
revoke all on function woodland_finance.assert_owner(uuid) from public, anon, authenticated, service_role;
revoke all on function woodland_finance.set_manager_access(uuid, boolean, text) from public, anon, authenticated, service_role;
