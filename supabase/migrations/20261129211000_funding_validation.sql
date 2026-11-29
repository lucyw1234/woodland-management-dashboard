-- Staged, not for production until recovery and financial review.
begin;
-- Serialize all funding commands, including source and expense checks.
create function woodland.funding_command(actor uuid, command text, request_key uuid, payload jsonb)
returns uuid language plpgsql security invoker set search_path=pg_catalog,woodland as $$
declare amt numeric; src uuid; pay uuid; ord uuid; alloc uuid; mv uuid; job uuid; cat text; ref text; note text; day date; cap numeric; used numeric; available numeric; existing jsonb; a woodland.funding_allocations%rowtype;
begin
 if not exists(select 1 from woodland.staff_accounts where id=actor and active and role='owner') then raise exception 'Owner permission required' using errcode='42501'; end if;
 if request_key is null or command not in ('source','allocate','expense') or payload is null then raise exception 'Invalid request' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(813472019::bigint);
 amt:=(payload->>'amount_kes')::numeric;
 if amt is null or amt::text in ('NaN','Infinity','-Infinity') or amt<=0 or amt>99999999999999.99 or round(amt,2)<>amt then raise exception 'Invalid amount' using errcode='22023'; end if;
 cat:=payload->>'category'; ref:=lower(btrim(payload->>'reference')); note:=btrim(coalesce(payload->>'notes',''));
 if length(note)>500 then raise exception 'Notes too long' using errcode='22023'; end if;
 if command='source' then
  day:=(payload->>'received_on')::date;
  if day is null or day>(now() at time zone 'Africa/Nairobi')::date or cat is null or cat not in ('owner_capital','loan','other') or coalesce(length(ref),0) not between 1 and 160 then raise exception 'Invalid funding source' using errcode='22023'; end if;
  select to_jsonb(s) into existing from woodland.funding_sources s where id=request_key;
  if found then
   if existing->>'created_by'<>actor::text or (existing->>'amount_kes')::numeric<>amt or existing->>'source_type'<>cat or existing->>'reference'<>ref or existing->>'received_on'<>day::text or existing->>'notes'<>note then raise exception 'Request conflicts' using errcode='P0001'; end if;
   return request_key;
  end if;
  insert into woodland.funding_sources(id,source_type,amount_kes,received_on,reference,notes,created_by) values(request_key,cat,amt,day,ref,note,actor);
  return request_key;
 end if;
 ord:=(payload->>'order_id')::uuid;
 if command='allocate' then
  pay:=(payload->>'payment_id')::uuid; src:=(payload->>'funding_source_id')::uuid;
  if num_nonnulls(pay,src)<>1 or ord is null or cat is null or cat not in ('materials','labour','transport','other') then raise exception 'Invalid allocation' using errcode='22023'; end if;
  select to_jsonb(x) into existing from woodland.funding_allocations x where id=request_key;
  if found then
   if existing->>'created_by'<>actor::text or (existing->>'amount_kes')::numeric<>amt or existing->>'order_id'<>ord::text or existing->>'category'<>cat or (existing->>'payment_id') is distinct from pay::text or (existing->>'funding_source_id') is distinct from src::text or existing->>'notes'<>note then raise exception 'Request conflicts' using errcode='P0001'; end if;
   return request_key;
  end if;
  if not exists(select 1 from woodland.orders where id=ord and status in ('confirmed','Received','In Production','Ready')) then raise exception 'Order ineligible' using errcode='P0001'; end if;
  if pay is not null then
   select amount_kes into cap from woodland.order_payments where id=pay and verification_status='verified' and order_id=ord for update;
   select coalesce(sum(amount_kes),0) into used from woodland.funding_allocations where payment_id=pay;
  else
   select amount_kes into cap from woodland.funding_sources where id=src for update;
   select coalesce(sum(amount_kes),0) into used from woodland.funding_allocations where funding_source_id=src;
  end if;
  if cap is null or cap-used<amt then raise exception 'Funding source insufficient' using errcode='P0001'; end if;
  select uncommitted_recorded_funds_kes into available from woodland.funding_overview;
  if available<amt then raise exception 'Insufficient uncommitted recorded funds' using errcode='P0001'; end if;
  insert into woodland.funding_allocations(id,payment_id,funding_source_id,order_id,category,amount_kes,notes,created_by) values(request_key,pay,src,ord,cat,amt,note,actor);
  return request_key;
 end if;
 alloc:=(payload->>'allocation_id')::uuid; mv:=(payload->>'material_movement_id')::uuid; job:=(payload->>'fundi_assignment_id')::uuid; day:=(payload->>'spent_on')::date;
 if day is null or day>(now() at time zone 'Africa/Nairobi')::date or cat is null or cat not in ('materials','labour','transport','rent','utilities','advertising','other') or coalesce(length(ref),0) not between 1 and 160 or length(note)<3 or num_nonnulls(mv,job)>1 then raise exception 'Invalid expense' using errcode='22023'; end if;
 select to_jsonb(e) into existing from woodland.funding_expenses e where id=request_key;
 if found then
  if existing->>'created_by'<>actor::text or (existing->>'amount_kes')::numeric<>amt or existing->>'category'<>cat or existing->>'reference'<>ref or existing->>'spent_on'<>day::text or existing->>'description'<>note or (existing->>'allocation_id') is distinct from alloc::text or (existing->>'order_id') is distinct from ord::text or (existing->>'material_movement_id') is distinct from mv::text or (existing->>'fundi_assignment_id') is distinct from job::text then raise exception 'Request conflicts' using errcode='P0001'; end if;
  return request_key;
 end if;
 if alloc is not null then
  select * into a from woodland.funding_allocations where id=alloc for update;
  if not found or a.order_id is distinct from ord or a.category is distinct from cat then raise exception 'Allocation mismatch' using errcode='P0001'; end if;
  if a.payment_id is not null and not exists(select 1 from woodland.order_payments where id=a.payment_id and verification_status='verified') then raise exception 'Funding payment no longer verified' using errcode='P0001'; end if;
  select coalesce(sum(amount_kes),0) into used from woodland.funding_expenses where allocation_id=alloc;
  if a.amount_kes-used<amt then raise exception 'Allocation insufficient' using errcode='P0001'; end if;
 else
  select uncommitted_recorded_funds_kes into available from woodland.funding_overview;
  if available<amt then raise exception 'Insufficient uncommitted recorded funds' using errcode='P0001'; end if;
 end if;
 if mv is not null and (cat<>'materials' or not exists(select 1 from woodland.material_stock_movements where id=mv and movement_type='received' and (order_id is null or order_id=ord))) then raise exception 'Invalid material purchase link' using errcode='P0001'; end if;
 if job is not null and (cat<>'labour' or not exists(select 1 from woodland.fundi_assignments where id=job and order_id=ord)) then raise exception 'Invalid labour link' using errcode='P0001'; end if;
 insert into woodland.funding_expenses(id,allocation_id,order_id,category,amount_kes,reference,spent_on,description,material_movement_id,fundi_assignment_id,created_by) values(request_key,alloc,ord,cat,amt,ref,day,note,mv,job,actor);
 return request_key;
end $$;
revoke all on function woodland.funding_command(uuid,text,uuid,jsonb) from public,anon,authenticated,service_role;
-- No runtime execute grant in this staged release. Grant only after recovery, approval, reversal and reconciliation tests.
commit;