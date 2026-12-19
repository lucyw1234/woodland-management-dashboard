alter table woodland.customer_update_jobs drop constraint customer_update_jobs_kind_check;
alter table woodland.customer_update_jobs add constraint customer_update_jobs_kind_check check (kind in ('receipt','order','production','ready','reminder','delivered','probe'));
CREATE OR REPLACE FUNCTION woodland.enqueue_customer_order_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'woodland'
AS $function$
declare cfg woodland.customer_update_control%rowtype; old_stage text; new_stage text; has_permission boolean;
begin
 select * into cfg from woodland.customer_update_control where singleton;
 if not cfg.notifications_enabled or cfg.activated_at is null or new.sales_type is null then return new; end if;
 has_permission:=new.customer_updates_phone is not null;
 if not has_permission or lower(new.status)='cancelled' then
   update woodland.customer_update_jobs set state='cancelled',reason_code='permission_or_order_changed',updated_at=clock_timestamp() where order_id=new.id and kind in ('order','production','ready','reminder','delivered') and state in ('queued','claimed');
   return new;
 end if;
 new_stage:=coalesce(new.operational_status,lower(new.status));
 old_stage:=case when tg_op='UPDATE' then coalesce(old.operational_status,lower(old.status)) else null end;
 -- No initial payment: an order acknowledgement, not a receipt.
 if new.created_at>=cfg.activated_at and coalesce(new.initial_payment_kes,0)=0 and
    (tg_op='INSERT' or old.customer_updates_phone is distinct from new.customer_updates_phone) then
   insert into woodland.customer_update_jobs(event_key,kind,order_id) values('order:'||new.id,'order',new.id) on conflict(event_key) do nothing;
 end if;
 if new.sales_type<>'deferred' and new_stage='production' and (old_stage is distinct from 'production' or (new.created_at>=cfg.activated_at and old.customer_updates_phone is null)) then
   insert into woodland.customer_update_jobs(event_key,kind,order_id) values('production:'||new.id,'production',new.id) on conflict(event_key) do nothing;
 end if;
 if new.sales_type<>'deferred' and new_stage='ready' and old_stage is distinct from 'ready' then
   insert into woodland.customer_update_jobs(event_key,kind,order_id) values('ready:'||new.id,'ready',new.id) on conflict(event_key) do nothing;
 end if;
 if new.sales_type<>'deferred' and new_stage='delivered' and old_stage is distinct from 'delivered' then
   insert into woodland.customer_update_jobs(event_key,kind,order_id) values('delivered:'||new.id,'delivered',new.id) on conflict(event_key) do nothing;
 end if;
 if tg_op='INSERT' or old.delivery_date is distinct from new.delivery_date or old.confirmed_at is distinct from new.confirmed_at or old.customer_updates_phone is distinct from new.customer_updates_phone or new_stage is distinct from old_stage then
   update woodland.customer_update_jobs set state='cancelled',reason_code='schedule_changed',updated_at=clock_timestamp()
    where order_id=new.id and kind='reminder' and state in ('queued','claimed') and (scheduled_for is distinct from new.delivery_date or new_stage='delivered');
   if new.sales_type<>'deferred' and new_stage not in ('delivered','cancelled') and new.confirmed_at is not null and new.delivery_date>clock_timestamp() and new.handover_method in ('delivery','collection') then
      insert into woodland.customer_update_jobs(event_key,kind,order_id,scheduled_for,due_at)
        values('reminder:'||new.id||':'||extract(epoch from new.delivery_date)::text,'reminder',new.id,new.delivery_date,greatest(clock_timestamp(),new.delivery_date-interval '3 days'))
        on conflict(event_key) do update set state='queued',reason_code=null,updated_at=clock_timestamp(),due_at=excluded.due_at where customer_update_jobs.state='cancelled';
   end if;
 end if;
 return new;
end $function$
;
CREATE OR REPLACE FUNCTION woodland.claim_customer_update_jobs()
 RETURNS TABLE(job_id uuid, token uuid)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'woodland'
AS $function$
begin
 update woodland.customer_update_jobs set state='unknown',reason_code='worker_interrupted',claim_token=null,claim_until=null,delivery_token=null,updated_at=clock_timestamp()
 where state='processing' and updated_at<clock_timestamp()-interval '5 minutes';
 return query
 with due as materialized (
   select j.id,j.order_id,j.due_at,j.created_at,case j.kind when 'order' then 0 when 'receipt' then 1 when 'production' then 2 when 'ready' then 3 when 'reminder' then 4 else 5 end priority
   from woodland.customer_update_jobs j cross join woodland.customer_update_control c
   where c.singleton and (j.kind='probe' or (j.kind='receipt' and c.receipts_enabled) or (j.kind in ('order','production','ready','reminder','delivered') and c.notifications_enabled))
    and j.due_at<=clock_timestamp() and (j.state='queued' or (j.state='claimed' and j.claim_until<clock_timestamp()))
    and (j.order_id is null or not exists(select 1 from woodland.customer_update_jobs a where a.order_id=j.order_id and (a.state='processing' or (a.state='claimed' and a.claim_until>=clock_timestamp()))))
 ), eligible as (
 select j.id from woodland.customer_update_jobs j join due d on d.id=j.id
 where d.order_id is null or not exists(select 1 from due e where e.order_id=d.order_id and (e.priority,e.due_at,e.created_at,e.id)<(d.priority,d.due_at,d.created_at,d.id))
 order by d.due_at,d.created_at,d.id for update of j skip locked limit 3
 )
 update woodland.customer_update_jobs j set state='claimed',claim_token=gen_random_uuid(),claim_until=clock_timestamp()+interval '3 minutes',updated_at=clock_timestamp()
 from eligible where j.id=eligible.id returning j.id,j.claim_token;
end $function$
;
