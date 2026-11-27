begin;
insert into woodland.staff_accounts(id,active,role,email,display_name) values
  ('10000000-0000-4000-8000-000000000001',true,'manager','lead-manager@example.test','QA Manager'),
  ('10000000-0000-4000-8000-000000000002',true,'sales','lead-sales@example.test','QA Sales');
insert into woodland.leads(id,phone_e164,customer_name,whatsapp_jid) values
  ('20000000-0000-4000-8000-000000000001','0712345678','QA one','73301@lid'),
  ('20000000-0000-4000-8000-000000000002','+254 712 345 678','QA duplicate','73302@lid'),
  ('20000000-0000-4000-8000-000000000003',null,'QA missing phone','73303@lid'),
  ('20000000-0000-4000-8000-000000000004','0788888888','QA ambiguous','73304@lid');
insert into woodland.orders(id,lead_id,status) values
  ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','draft');
do $$
declare
  actor uuid:='10000000-0000-4000-8000-000000000001';
  denied uuid:='10000000-0000-4000-8000-000000000002';
  lead_id uuid:='20000000-0000-4000-8000-000000000001';
  cust uuid;
  replay uuid;
  second uuid;
begin
  cust:=woodland.convert_lead_to_customer(actor,lead_id);
  replay:=woodland.convert_lead_to_customer(actor,lead_id);
  second:=woodland.convert_lead_to_customer(actor,'20000000-0000-4000-8000-000000000002');
  if cust is null then raise exception 'missing customer';end if;
  if cust is distinct from replay then raise exception 'replay';end if;
  if cust is distinct from second then raise exception 'normalized duplicate';end if;
  if cust is distinct from (select customer_id from woodland.orders where id='30000000-0000-4000-8000-000000000001') then
    raise exception 'order link';
  end if;
  if (select count(*) from woodland.operations_change_audit where operation='lead_converted')<>2 then raise exception 'audit replay';end if;
  begin
    perform woodland.convert_lead_to_customer(denied,lead_id);
    raise exception 'expected denial';
  exception when insufficient_privilege then null; end;
  begin
    perform woodland.convert_lead_to_customer(actor,'20000000-0000-4000-8000-000000000003');
    raise exception 'expected invalid input';
  exception when invalid_parameter_value then null; end;
  insert into woodland.customers(full_name,phone) values('QA A','0788888888'),('QA B','+254788888888');
  begin
    perform woodland.convert_lead_to_customer(actor,'20000000-0000-4000-8000-000000000004');
    raise exception using errcode='XX000',message='expected ambiguity';
  exception when raise_exception then null; end;
  if has_function_privilege('anon','woodland.convert_lead_to_customer(uuid,uuid)','execute')
      or has_function_privilege('authenticated','woodland.convert_lead_to_customer(uuid,uuid)','execute')
      or not has_function_privilege('service_role','woodland.convert_lead_to_customer(uuid,uuid)','execute') then raise exception 'incorrect ACL';end if;
end;
$$;
rollback;
