create or replace function woodland.claim_customer_update_jobs()
returns table(job_id uuid,token uuid) language plpgsql set search_path=pg_catalog,woodland as $$
begin
 update woodland.customer_update_jobs set state='unknown',reason_code='worker_interrupted',claim_token=null,claim_until=null,delivery_token=null,updated_at=clock_timestamp()
 where state='processing' and updated_at<clock_timestamp()-interval '5 minutes';
 return query
 with due as materialized (
   select j.id,j.order_id,j.due_at,j.created_at,case j.kind when 'order' then 0 when 'receipt' then 1 when 'production' then 2 when 'reminder' then 3 else 4 end priority
   from woodland.customer_update_jobs j cross join woodland.customer_update_control c
   where c.singleton and (j.kind='probe' or (j.kind='receipt' and c.receipts_enabled) or (j.kind in ('order','production','reminder','delivered') and c.notifications_enabled))
    and j.due_at<=clock_timestamp() and (j.state='queued' or (j.state='claimed' and j.claim_until<clock_timestamp()))
    and (j.order_id is null or not exists(select 1 from woodland.customer_update_jobs a where a.order_id=j.order_id and (a.state='processing' or (a.state='claimed' and a.claim_until>=clock_timestamp()))))
 ), eligible as (
 select j.id from woodland.customer_update_jobs j join due d on d.id=j.id
 where d.order_id is null or not exists(select 1 from due e where e.order_id=d.order_id and (e.priority,e.due_at,e.created_at,e.id)<(d.priority,d.due_at,d.created_at,d.id))
 order by d.due_at,d.created_at,d.id for update of j skip locked limit 3
 )
 update woodland.customer_update_jobs j set state='claimed',claim_token=gen_random_uuid(),claim_until=clock_timestamp()+interval '3 minutes',updated_at=clock_timestamp()
 from eligible where j.id=eligible.id returning j.id,j.claim_token;
end $$;