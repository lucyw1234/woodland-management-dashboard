-- Public access starts off. staff_check is a single known sender on the same workflow.
create table woodland.whatsapp_beta_control (
  singleton boolean primary key default true check (singleton),
  mode text not null default 'off' check (mode in ('off','staff_check','public')),
  staff_jid text,
  check (mode <> 'staff_check' or staff_jid is not null)
);
insert into woodland.whatsapp_beta_control(singleton) values(true);

create table woodland.whatsapp_beta_deliveries (
  message_id text primary key,
  whatsapp_jid text not null,
  reply_kind text not null check (reply_kind in ('catalog','handoff','none')),
  created_at timestamptz not null default clock_timestamp(),
  claimed_at timestamptz
);
create index whatsapp_beta_deliveries_rate_idx on woodland.whatsapp_beta_deliveries(whatsapp_jid,created_at desc);

alter table woodland.whatsapp_beta_control enable row level security;
alter table woodland.whatsapp_beta_deliveries enable row level security;
revoke all on woodland.whatsapp_beta_control, woodland.whatsapp_beta_deliveries from public, anon, authenticated;

create function woodland.whatsapp_beta_allowed(jid text)
returns boolean language sql stable set search_path=pg_catalog,woodland as $$
  select coalesce(
    jid ~ '^([1-9][0-9]{6,14}@s[.]whatsapp[.]net|[0-9]{1,30}@lid)$'
    and (select mode='public' or (mode='staff_check' and staff_jid=jid) from woodland.whatsapp_beta_control),false);
$$;

CREATE OR REPLACE FUNCTION woodland.ingest_whatsapp_beta_message(p_jid text, p_message_id text, p_name text, p_message text, p_message_timestamp timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(message_id text, message_text text, session_id text, ai_allowed boolean, reason text, catalog_context jsonb)
 LANGUAGE plpgsql
 SET search_path TO 'woodland', 'pg_temp'
AS $function$
declare
 v_lead uuid;v_conv uuid;v_state text;v_escalate boolean;v_reason text;v_inserted uuid;
 v_catalog jsonb;
begin
 if nullif(btrim(p_jid),'') is null or nullif(btrim(p_message_id),'') is null or nullif(btrim(p_message),'') is null then
  raise exception 'Missing required message details';
 end if;
 if left(btrim(p_message),15)='WOODLAND-PILOT:' then
  return query select p_message_id,''::text,p_jid,false,'legacy_command_ignored'::text,'[]'::jsonb;
  return;
 end if;
 if not woodland.whatsapp_beta_allowed(p_jid) then
  return query select p_message_id,''::text,p_jid,false,'beta_closed'::text,'[]'::jsonb;
  return;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_jid,4014));
 if exists(select 1 from woodland.whatsapp_beta_deliveries d where d.message_id=p_message_id)
    or exists(select 1 from woodland.message_events e where e.provider_message_id=p_message_id) then
  return query select p_message_id,''::text,p_jid,false,'duplicate_message'::text,'[]'::jsonb;
  return;
 end if;
 if (select count(*) from woodland.whatsapp_beta_deliveries d
     where d.whatsapp_jid=p_jid and d.created_at>clock_timestamp()-interval '1 minute')>=6 then
  return query select p_message_id,''::text,p_jid,false,'rate_limited'::text,'[]'::jsonb;
  return;
 end if;
 insert into woodland.leads(whatsapp_jid,customer_name,first_message)
 values(p_jid,nullif(btrim(p_name),''),left(p_message,2000))
 on conflict(whatsapp_jid) do update set
 customer_name=coalesce(woodland.leads.customer_name,excluded.customer_name),updated_at=now()
 returning id into v_lead;
 insert into woodland.conversations(lead_id,whatsapp_jid,control_state,last_message_at)
 values(v_lead,p_jid,'ai_active',now())
 on conflict(whatsapp_jid) do update set last_message_at=now(),updated_at=now()
 returning id,control_state into v_conv,v_state;
 insert into woodland.message_events(conversation_id,provider_message_id,direction,message_text,event_timestamp)
 values(v_conv,p_message_id,'incoming',left(p_message,10000),coalesce(p_message_timestamp,now()))
 on conflict(provider_message_id) do nothing returning id into v_inserted;
 v_escalate:=p_message ~* '(refund|cancel|compensat|warrant|damage|defect|complain|manager|human|real person|speak to (someone|a person)|discount|special price|quotation|quote for|custom quote|dispute|chargeback|wrong item|replacement|bad service|paybill|m-pesa|mpesa|deposit|payment|pay (now|via|by|for)|how (do|can) i pay|how to pay|place an order|confirm (my |the |this )?order|buy now|checkout|invoice|receipt)';
 if v_escalate and v_inserted is not null and v_state not in ('human_handling','resolved') then
   v_reason:='Customer message requests management review';
   update woodland.conversations set control_state='needs_human',escalation_reason=v_reason,updated_at=now() where id=v_conv;
   insert into woodland.handoff_requests(conversation_id,reason)
    select v_conv,v_reason where not exists(select 1 from woodland.handoff_requests
      where conversation_id=v_conv and request_status in ('pending','acknowledged'));
   v_state:='needs_human';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',x.id,'name',x.name,'description',x.description,'starting_price_kes',x.starting_price_kes,
  'pricing_type',x.pricing_type,'availability',x.availability,'image_urls',x.published_image_urls
 )),'[]'::jsonb) into v_catalog
 from (select id,name,description,starting_price_kes,pricing_type,availability,published_image_urls
   from woodland.products where ai_visible=true and catalog_approved=true
   and (name ilike '%'||left(btrim(p_message),100)||'%' or
     exists(
       select 1
       from regexp_split_to_table(lower(p_message),'[^a-z0-9]+') as words(token)
       cross join lateral (values (case
         when token in ('couches','benches') then left(token,-2)
         when token = 'shelves' then 'shelf'
         when length(token)>=5 and right(token,1)='s' and right(token,2) not in ('ss','us','is') then left(token,-1)
         else token end)) as singular(term)
       where length(token)>=4
         and (strpos(lower(name),token)>0 or strpos(lower(coalesce(category,'')),token)>0
           or strpos(lower(name),singular.term)>0 or strpos(lower(coalesce(category,'')),singular.term)>0)
     ))
    order by name limit 5) x;
 if v_inserted is not null then
  insert into woodland.whatsapp_beta_deliveries(message_id,whatsapp_jid,reply_kind)
  values(p_message_id,p_jid,case when v_escalate and v_state='needs_human' then 'handoff'
    when not v_escalate and v_state='ai_active' then 'catalog' else 'none' end)
  on conflict do nothing;
 end if;
 return query select p_message_id,p_message,p_jid,
 (v_inserted is not null and v_state='ai_active' and not v_escalate),
 case when v_inserted is null then 'duplicate_message' when v_escalate and v_state='needs_human' then 'human_review' else v_state end,
 v_catalog;
end $function$;

create function woodland.claim_whatsapp_beta_reply(jid text, inbound_id text, kind text)
returns table(allowed boolean, recipient text)
language plpgsql set search_path=pg_catalog,woodland as $$
declare
  conversation uuid;
  claimed text;
begin
  if kind not in ('catalog','handoff') or not woodland.whatsapp_beta_allowed(jid) then
    return query select false,''::text;
    return;
  end if;

  -- Lock the conversation so a concurrent takeover cannot pass the final state check.
  select c.id into conversation from woodland.conversations c
  where c.whatsapp_jid=jid and (
    (kind='catalog' and c.control_state='ai_active') or
    (kind='handoff' and c.control_state='needs_human'
      and exists(select 1 from woodland.handoff_requests h where h.conversation_id=c.id and h.request_status='pending'))
  ) for update;
  if conversation is null then
    return query select false,''::text;
    return;
  end if;

  update woodland.whatsapp_beta_deliveries d
  set claimed_at=clock_timestamp()
  where d.message_id=inbound_id and d.whatsapp_jid=jid and d.reply_kind=kind
    and d.claimed_at is null and d.created_at > clock_timestamp()-interval '2 minutes'
    and woodland.whatsapp_beta_allowed(jid)
  returning d.message_id into claimed;
  if claimed is null then
    return query select false,''::text;
    return;
  end if;

  if kind='handoff' then
    insert into woodland.handoff_customer_ack(message_id,conversation_id,recipient_jid,acknowledgement)
    values(inbound_id,conversation,jid,'A Woodland team member needs to assist with this request.')
    on conflict do nothing returning message_id into claimed;
    if claimed is null then
      return query select false,''::text;
      return;
    end if;
  end if;

  return query select true,case when right(jid,4)='@lid' then jid else split_part(jid,'@',1) end;
end;
$$;

revoke all on function woodland.whatsapp_beta_allowed(text),
  woodland.ingest_whatsapp_beta_message(text,text,text,text,timestamptz),
  woodland.claim_whatsapp_beta_reply(text,text,text) from public, anon, authenticated;
