import { timingSafeEqual } from "node:crypto";
import type { Query, Reply } from "./showroom.ts";

const enabled = () => Deno.env.get("WOODLAND_ORDER_ACK_WHATSAPP_ENABLED")==="true";
const instance = "Woodland";

export async function dispatchOrderAcknowledgement(query: Query, orderId: string, retry=false) {
  if(!enabled()) return "disabled";
  const endpoint=Deno.env.get("WOODLAND_EVOLUTION_URL");
  const key=Deno.env.get("WOODLAND_EVOLUTION_KEY");
  if(!endpoint || !key || new URL(endpoint).protocol!=="https:") return "unconfigured";
  const recipients=(Deno.env.get("WOODLAND_ORDER_ACK_TEST_RECIPIENTS")||"").split(",").map(v=>v.trim()).filter(v=>/^[1-9]\d{7,14}$/.test(v));
  if(!recipients.length) return "unconfigured";
  const [job]=await query(
    "update woodland.order_acknowledgements a set state='sending',attempts=attempts+1,updated_at=clock_timestamp() " +
    "where a.order_id=$1 and a.state=$2 and a.attempts<3 and a.recipient in (select jsonb_array_elements_text($3::jsonb)) " +
    "and exists(select 1 from woodland.order_acknowledgement_settings where singleton and queue_enabled) " +
    "and exists(select 1 from woodland.orders o where o.id=a.order_id and lower(o.status) not in ('draft','cancelled','delivered')) " +
    "returning recipient,body,attempts",
    [orderId,retry?"failed":"pending",JSON.stringify(recipients)]);
  if(!job) return "not_claimed";

  let messageId:string|null=null;
  let state="unknown";
  try {
    const response=await fetch(new URL("/message/sendText/"+instance,endpoint),{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),
      headers:{"Content-Type":"application/json",apikey:key},
      body:JSON.stringify({number:job.recipient,text:job.body})
    });
    if([400,401,403,404,422].includes(response.status)) state="failed";
    else if(response.ok) {
      const data=await response.json();
      if(data?.key?.fromMe===true && data.key.remoteJid===job.recipient+"@s.whatsapp.net" && /^[a-z0-9]{8,120}$/i.test(data.key.id||"")){
        messageId=data.key.id;
        state="accepted";
      }
    }
  } catch {
    // An ambiguous provider outcome must not be retried automatically.
  }
  await query("update woodland.order_acknowledgements set state=$2,provider_message_id=$3,updated_at=clock_timestamp() " +
    "where order_id=$1 and state='sending' and attempts=$4",[orderId,state,messageId,job.attempts]);
  return state;
}

export async function orderAcknowledgementDeliveryUpdate(req: Request, query: Query, reply: Reply) {
  if(!enabled()) return reply({error:"Order acknowledgements are disabled"},503);
  if(req.method!=="POST") return reply({error:"Method not allowed"},405);
  const encoder=new TextEncoder();
  const expected=encoder.encode(Deno.env.get("WOODLAND_ORDER_ACK_WEBHOOK_SECRET")||"");
  const actual=encoder.encode(req.headers.get("X-Woodland-Order-Ack-Secret")||"");
  if(!expected.length || expected.length!==actual.length || !timingSafeEqual(expected,actual)) return reply({error:"Unauthorized"},401);
  const raw=await req.text();
  if(raw.length>16000) return reply({error:"Event is too large"},413);
  let event;
  try {event=JSON.parse(raw);} catch {return reply({error:"Invalid event"},400);}
  const data=event?.data;
  if(event?.instance===instance && event.event==="messages.update" && data?.fromMe===true &&
      ["DELIVERY_ACK","READ","PLAYED","DELIVERED"].includes(data.status) &&
      /^[a-z0-9]{8,120}$/i.test(data.keyId||"") && /^[1-9]\d{7,14}@s\.whatsapp\.net$/.test(data.remoteJid||"")) {
    await query("update woodland.order_acknowledgements set state='delivered',updated_at=clock_timestamp() " +
      "where provider_message_id=$1 and recipient=$2 and state='accepted'",[data.keyId,data.remoteJid.split("@")[0]]);
  }
  return reply({ok:true});
}
