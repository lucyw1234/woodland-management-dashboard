create or replace function woodland.guard_dashboard_receipt_number()
returns trigger language plpgsql set search_path=pg_catalog,woodland as $$
begin
 if new.receipt_number like 'WDL-RCP-%' and exists(select 1 from woodland.live_receipt_test_orders where order_id=new.order_id) then raise exception 'Live demonstration orders cannot receive an official receipt number'; end if;
 if new.receipt_number like 'WDL-RCP-%' and current_user <> (select pg_get_userbyid(proowner) from pg_proc where oid='woodland.finalize_dashboard_receipt(uuid,uuid,bigint,text)'::regprocedure) then
   raise exception 'Official receipt numbers are assigned by the dashboard finalizer';
 end if;
 return new;
end $$;