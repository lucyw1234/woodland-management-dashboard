do $$
declare owner uuid:='00000000-0000-4000-8000-000000000001'; target uuid:='00000000-0000-4000-8000-000000000011'; k uuid:='00000000-0000-4000-8000-000000000201'; exp uuid:='00000000-0000-4000-8000-000000000301'; a jsonb; b jsonb; revision bigint; forbidden text; role_name text;
begin
  a:=woodland_finance.monthly_report(owner,'2026-01-01');
  if (a->>'booked_sales_kes')::numeric<>80000 or (a->>'received_kes')::numeric<>50000 or a->>'booked_gross_profit_kes' is not null or (a->>'missing_order_cost_count')::int<>2 or (a->>'excluded_verified_receipts_kes')::numeric<>1000 or (a->>'total_verified_cash_in_kes')::numeric<>51000 then raise exception 'January fixture failed %',a; end if;
  b:=woodland_finance.monthly_report(owner,'2026-02-01');
  if (b->>'booked_sales_kes')::numeric<>10000 or (b->>'received_kes')::numeric<>15000 or (b->>'subsequent_kes')::numeric<>10000 or (b->>'unclassified_kes')::numeric<>5000 or (b->>'current_known_outstanding_kes')::numeric<>26500 or (b->>'current_pending_kes')::numeric<>21000 then raise exception 'February or balance fixture failed %',b; end if;
  revision:=woodland_finance.save_cost(owner,k,target,null,32000,'fixture');
  if revision<>woodland_finance.save_cost(owner,k,target,null,32000,'fixture') then raise exception 'Duplicate cost request'; end if;
  begin perform woodland_finance.save_cost(owner,k,target,null,31000,'fixture'); raise exception 'Conflicting cost retry accepted'; exception when unique_violation then null; end;
  perform woodland_finance.save_cost(owner,'00000000-0000-4000-8000-000000000202',null,'00000000-0000-4000-8000-000000000101',18000,'fixture');
  perform woodland_finance.save_cost(owner,'00000000-0000-4000-8000-000000000203',null,'00000000-0000-4000-8000-000000000102',12000,'fixture');
  a:=woodland_finance.monthly_report(owner,'2026-01-01');
  if (a->>'booked_gross_profit_kes')::numeric<>30000 or (a->>'known_order_cost_kes')::numeric<>50000 or (a->>'current_known_stock_cost_kes')::numeric<>12000 or a->>'current_stock_expected_profit_kes' is not null then raise exception 'Cost or stock fixture failed %',a; end if;
  perform woodland_finance.save_cost(owner,'00000000-0000-4000-8000-000000000204',target,null,33000,'correction');
  perform woodland_finance.save_cost(owner,'00000000-0000-4000-8000-000000000205',null,'00000000-0000-4000-8000-000000000103',0,'known zero');
  perform woodland_finance.record_expense(owner,exp,'2026-01-05','Rent','fixture',4000,'cash',null);
  perform woodland_finance.record_expense(owner,exp,'2026-01-05','Rent','fixture',4000,'cash',null);
  a:=woodland_finance.monthly_report(owner,'2026-01-01');
  if (a->>'booked_gross_profit_kes')::numeric<>29000 or (a->>'expense_count')::int<>1 or (a->>'profit_after_recorded_expenses_kes')::numeric<>25000 or (a->>'current_stock_expected_profit_kes')::numeric<>18000 then raise exception 'Correction, expense or zero fixture failed %',a; end if;
  perform woodland_finance.void_expense(owner,exp,'fixture correction');
  a:=woodland_finance.monthly_report(owner,'2026-01-01');
  if (a->>'recorded_expenses_kes')::numeric<>0 or (select count(*) from woodland_finance.expenses)<>1 then raise exception 'Expense void lost original'; end if;
  foreach forbidden in array array['00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004'] loop
    begin perform woodland_finance.monthly_report(forbidden::uuid,'2026-01-01'); raise exception 'Unauthorized report'; exception when insufficient_privilege then null; end;
    begin perform woodland_finance.save_cost(forbidden::uuid,k,target,null,1,'fixture'); raise exception 'Unauthorized cost'; exception when insufficient_privilege then null; end;
    begin perform woodland_finance.record_expense(forbidden::uuid,exp,'2026-01-05','Rent','fixture',1,'cash',null); raise exception 'Unauthorized expense'; exception when insufficient_privilege then null; end;
    begin perform woodland_finance.void_expense(forbidden::uuid,exp,'fixture'); raise exception 'Unauthorized void'; exception when insufficient_privilege then null; end;
  end loop;
  foreach role_name in array array['anon','authenticated','service_role'] loop
    if has_schema_privilege(role_name,'woodland_finance','USAGE') or has_table_privilege(role_name,'woodland_finance.expenses','SELECT') or has_function_privilege(role_name,'woodland_finance.monthly_report(uuid,date)','EXECUTE') then raise exception 'Unexpected API privilege %',role_name; end if;
  end loop;
  begin perform woodland_finance.record_expense(owner,gen_random_uuid(),'2026-01-01','Rent','fixture',-1,'cash',null); raise exception 'Negative expense accepted'; exception when invalid_parameter_value then null; end;
  begin perform woodland_finance.save_cost(owner,gen_random_uuid(),'00000000-0000-4000-8000-000000000012',null,1,'fixture'); raise exception 'Duplicate stock/order cost accepted'; exception when invalid_parameter_value then null; end;
  insert into woodland_finance_test_source.orders values ('00000000-0000-4000-8000-000000000017','confirmed','2026-02-05 08:00+03',null,30000,'free',0,null,'00000000-0000-4000-8000-000000000101');
  a:=woodland_finance.monthly_report(owner,'2026-01-01');
  if (a->>'ambiguous_stock_order_count')::int<>1 or a->>'booked_gross_profit_kes' is not null then raise exception 'Ambiguous stock link did not suppress profit'; end if;
  raise notice 'FINANCE FIXTURE PASS';
end $$;
