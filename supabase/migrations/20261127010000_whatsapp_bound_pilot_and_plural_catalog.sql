-- Bind new pilot invites to an exact provider JID. Bound invite tokens are SHA-256 hex digests.
-- Existing sessions and invite rows are preserved. Unbound codes cannot activate a new session.
alter table woodland.whatsapp_pilot_invites
  add column target_jid text,
  add constraint whatsapp_pilot_bound_invite_check check (
    target_jid is null or (
      target_jid ~ '^([1-9][0-9]{6,14}@s[.]whatsapp[.]net|[0-9]{1,30}@lid)$'
      and token ~ '^[0-9a-f]{64}$'
    )
  );

CREATE OR REPLACE FUNCTION woodland.ingest_whatsapp_message(p_jid text, p_message_id text, p_name text, p_message text, p_message_timestamp timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(message_id text, message_text text, session_id text, ai_allowed boolean, reason text, catalog_context jsonb)
 LANGUAGE plpgsql
 SET search_path TO 'woodland', 'pg_temp'
AS $function$
declare
 v_lead uuid;v_conv uuid;v_state text;v_escalate boolean;v_reason text;v_inserted uuid;
 v_catalog jsonb;v_pilot boolean := false;v_command text;v_invite woodland.whatsapp_pilot_invites%rowtype;
 v_activated text;
begin
 if nullif(btrim(p_jid),'') is null or nullif(btrim(p_message_id),'') is null or nullif(btrim(p_message),'') is null then
  raise exception 'Missing required message details';
 end if;
 v_command:=btrim(p_message);
 if left(v_command,15)='WOODLAND-PILOT:' then
  select * into v_invite from woodland.whatsapp_pilot_invites
   where target_jid=p_jid
   and token=encode(sha256(convert_to(substring(v_command from 16),'UTF8')),'hex')
   and enabled=true and expires_at>now() and used_at is null
   for update;
  if found then
   insert into woodland.whatsapp_pilot_sessions(whatsapp_jid,invite_id,expires_at,remaining_messages)
   values(p_jid,v_invite.id,least(v_invite.expires_at,now()+interval '30 minutes'),v_invite.max_messages)
   on conflict(whatsapp_jid) do nothing returning whatsapp_jid into v_activated;
   if v_activated is not null then
    update woodland.whatsapp_pilot_invites set used_at=now() where id=v_invite.id;
   end if;
  end if;
  return query select p_message_id,'[pilot activation omitted]'::text,p_jid,false,'pilot_command_no_reply'::text,'[]'::jsonb;
  return;
 end if;
 select exists(select 1 from woodland.whatsapp_pilot_sessions s
 where s.whatsapp_jid=p_jid and s.expires_at>now() and s.remaining_messages>0) into v_pilot;
 if not v_pilot then
  return query select p_message_id,'[non-pilot message not stored]'::text,p_jid,false,'non_pilot_no_reply'::text,'[]'::jsonb;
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
 v_escalate:=p_message ~* '(refund|cancel|compensat|warrant|damage|defect|complain|manager|human|real person|speak to (someone|a person)|discount|special price|quotation|quote for|custom quote|dispute|chargeback|wrong item|replacement|bad service)';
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
 return query select p_message_id,p_message,p_jid,
 (v_inserted is not null and v_state='ai_active' and not v_escalate),
 case when v_inserted is null then 'duplicate_message' when v_escalate then 'human_review' else v_state end,
 v_catalog;
end $function$;

-- Handoff acknowledgements consume the same reply allowance as AI text or images.
CREATE OR REPLACE FUNCTION woodland.reserve_pilot_handoff_ack(p_jid text, p_message_id text)
 RETURNS TABLE(allowed boolean, recipient text, reply_text text)
 LANGUAGE plpgsql
 SET search_path TO 'woodland', 'pg_temp'
AS $function$
declare v_conversation uuid;
v_reply text:='Thank you for your message. This request needs assistance from our team. I will pass it to a Woodland team member who can help you further. They will continue the conversation with you here on WhatsApp.';
v_added text;
begin
 if coalesce(p_message_id,'')='' or coalesce(p_jid,'')='' then
 return query select false,''::text,''::text;return;
 end if;
 select c.id into v_conversation from woodland.conversations c
 join woodland.whatsapp_pilot_sessions s on s.whatsapp_jid=c.whatsapp_jid
 join woodland.handoff_requests h on h.conversation_id=c.id
 where c.whatsapp_jid=p_jid and c.control_state='needs_human'
 and s.expires_at>now() and s.remaining_messages>0
 and h.request_status='pending'
 order by h.created_at desc limit 1 for update of s;
 if v_conversation is null then
 return query select false,''::text,''::text;return;
 end if;
 insert into woodland.handoff_customer_ack(message_id,conversation_id,recipient_jid,acknowledgement)
 values(p_message_id,v_conversation,p_jid,v_reply)
 on conflict do nothing returning message_id into v_added;
 if v_added is null then
 return query select false,''::text,''::text;return;
 end if;
 update woodland.whatsapp_pilot_sessions
 set remaining_messages=remaining_messages-1
 where whatsapp_jid=p_jid;
 return query select true,p_jid,v_reply;
end $function$;
