import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { renderPaymentReceipt } from "./payment-receipt-pdf.ts";
import { logoPng } from "./receipt-logo.ts";
import { recipientNumber } from "./phase2.ts";
import type { Query, Reply } from "./showroom.ts";

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const money=(minor:number)=>new Intl.NumberFormat("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2}).format(minor/100);
const date=(value:string,time:boolean)=>new Intl.DateTimeFormat("en-KE",{timeZone:"Africa/Nairobi",dateStyle:"medium",...(time?{timeStyle:"short"}:{})}).format(new Date(value));
export async function customerUpdateWorker(req:Request,query:Query,reply:Reply,base:string){
  if(req.method!=="POST")return reply({error:"Method not allowed"},405);
  if(base!=="https://xwhxvzlsawfktnezogng.supabase.co")return reply({error:"Worker unavailable"},503);
  const raw=await req.text();if(raw.length>1024)return reply({error:"Invalid job"},400);
  let input;try{input=JSON.parse(raw);}catch{return reply({error:"Invalid job"},400);}
  if(!uuid.test(input?.job_id||"")||!uuid.test(input?.token||""))return reply({error:"Invalid job"},400);
  const [job]=await query(`update woodland.customer_update_jobs j set state='processing',attempts=attempts+1,claim_token=null,claim_until=null,updated_at=clock_timestamp()
      from woodland.customer_update_control c where c.singleton and j.id=$1 and j.claim_token=$2 and j.state='claimed' and j.claim_until>clock_timestamp()
      and (j.kind='probe' or (j.kind='receipt' and c.receipts_enabled) or (j.kind not in ('probe','receipt') and c.notifications_enabled))
      returning j.id,j.kind,j.order_id,j.payment_id,j.actor_id,j.scheduled_for,c.review_url`,[input.job_id,input.token]);
  if(!job)return reply({ok:true,state:"not_claimed"});
  const finish=async(state:string,reason:string,id:string|null=null)=>{
    await query("update woodland.customer_update_jobs set state=$2,reason_code=$3,provider_message_id=$4,updated_at=clock_timestamp() where id=$1 and state='processing'",[job.id,state,reason,id]);
    return reply({ok:true,state,reason});
  };
  const prepare=async(path:string,method:string,body:unknown,attempt:string|null=null)=>{
    const token=crypto.randomUUID();
    const [ready]=await query("update woodland.customer_update_jobs set delivery_token=$2,delivery_attempt_id=$3,updated_at=clock_timestamp() where id=$1 and state='processing' returning id",[job.id,token,attempt]);
    if(!ready)return reply({ok:true,state:"not_claimed"});
    return reply({ok:true,state:"ready",job_id:job.id,callback_token:token,path,method,body});
  };
  const bucket=createClient(base,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",{auth:{persistSession:false,autoRefreshToken:false}}).storage.from("woodland-order-receipts");
  let sendStarted=false;
  try{
    if(job.kind==="probe"){
      const pdf=await renderPaymentReceipt({receiptNumber:"TEST-SAMPLE",issuedAt:new Date().toISOString(),customer:"Fictional QA",phone:"+254700000001",orderNumber:"QA-ONLY",furniture:"Test bed",subtotal:2500000,discount:0,transport:0,previousPayments:500000,received:1000000,method:"cash",purpose:"partial",staff:"Test staff"},logoPng,true);
      if(pdf.length<1000||new TextDecoder().decode(pdf.slice(0,4))!=="%PDF")return await finish("failed","pdf_invalid");
      const [privateBucket]=await query("select id from storage.buckets where id='woodland-order-receipts' and not public");
      if(!privateBucket)return await finish("failed","storage_not_private");
      const path="qa-probe/"+job.id+".pdf";
      const uploaded=await bucket.upload(path,pdf,{contentType:"application/pdf",upsert:false});
      if(uploaded.error)return await finish("failed","storage_upload_failed");
      const downloaded=await bucket.download(path);
      const removed=await bucket.remove([path]);
      if(downloaded.error||removed.error||!downloaded.data||downloaded.data.size!==pdf.length)return await finish("failed","storage_roundtrip_failed");
      return await prepare("/instance/connectionState/Woodland","GET",null);
    }
    const readOrder=async()=> (await query(`select o.id,o.external_order_id,o.showroom_product,o.sales_type,o.status,o.operational_status,o.customer_updates_phone,o.delivery_date,o.scheduled_delivery_time,o.handover_method,o.confirmed_at,c.full_name,c.phone
      from woodland.orders o join woodland.customers c on c.id=o.customer_id where o.id=$1`,[job.order_id]))[0];
    let order=await readOrder();
    if(!order)return await finish("cancelled","order_missing");
    const [test]=await query("select actor_id,recipient,expires_at from woodland.live_receipt_test_orders where order_id=$1",[job.order_id]);
    if(test && (!["receipt","production","ready","reminder","delivered"].includes(job.kind) || (job.kind==="receipt" && String(test.actor_id)!==String(job.actor_id)) || !String(order.showroom_product).startsWith("TEST - ") || new Date(test.expires_at)<=new Date() || test.recipient!==order.customer_updates_phone || recipientNumber(order.phone)!==test.recipient))return await finish("cancelled","live_test_scope_invalid");
    if(job.kind==="receipt"){
      const [payment]=await query("select id from woodland.order_payments where id=$1 and order_id=$2 and verification_status='verified' and verified_by=$3",[job.payment_id,job.order_id,job.actor_id]);
      if(!payment)return await finish("cancelled","payment_not_confirmed");
      const [{result:receipt}]=await query("select woodland.phase2_prepare_receipt($1,$2) result",[job.actor_id,job.payment_id]);
      const snap=receipt.snapshot;
      let number=receipt.number,bytes:Uint8Array|undefined;
      if(receipt.status!=="issued" && test){
        const proposed="TEST-WDL-RCP-"+String(receipt.id).replaceAll("-","").slice(0,12).toUpperCase();
        const pdf=await renderPaymentReceipt({...snap,receiptNumber:proposed},logoPng,true);
        const path=receipt.id+"/"+proposed+"/"+crypto.randomUUID()+".pdf";
        const uploaded=await bucket.upload(path,pdf,{contentType:"application/pdf",upsert:false});
        if(uploaded.error)return await finish("failed","sample_pdf_upload_failed");
        const [issued]=await query("select woodland.finalize_live_test_receipt($1,$2,$3) number",[job.actor_id,receipt.id,path]);
        number=issued.number;
        if(number!==proposed)throw new Error("Unexpected sample number");
        bytes=pdf;
      }else if(receipt.status!=="issued"){
        for(let tries=0;tries<4;tries++){
          const [counter]=await query("select next_number::text from woodland.dashboard_receipt_counter where singleton and issuance_enabled");
          if(!counter?.next_number)return await finish("failed","receipt_issuance_disabled");
          const proposed="WDL-RCP-"+counter.next_number.padStart(6,"0");
          const pdf=await renderPaymentReceipt({...snap,receiptNumber:proposed},logoPng);
          const path=receipt.id+"/"+proposed+"/"+crypto.randomUUID()+".pdf";
          const uploaded=await bucket.upload(path,pdf,{contentType:"application/pdf",upsert:false});
          if(uploaded.error)return await finish("failed","pdf_upload_failed");
          try{
            const [issued]=await query("select woodland.finalize_dashboard_receipt($1,$2,$3,$4) number",[job.actor_id,receipt.id,counter.next_number,path]);
            number=issued.number;
            if(number!==proposed)await bucket.remove([path]);else bytes=pdf;
            break;
          }catch(err){
            if((err as {code?:string}).code!=="40001")throw err;
            await bucket.remove([path]);
          }
        }
      }
      if(!number)return await finish("failed","number_conflict");
      if(test&&!String(number).startsWith("TEST-WDL-RCP-"))return await finish("failed","sample_number_invalid");
      order=await readOrder();
      let recipient;
      try{recipient=recipientNumber(order.phone);}catch{return await finish("issued_only","invalid_customer_number");}
      if(!order.customer_updates_phone||order.customer_updates_phone!==recipient||recipientNumber(snap.phone)!==recipient)return await finish("issued_only","no_matching_whatsapp_permission");
      const [previous]=await query("select state,provider_message_id from woodland.receipt_delivery_jobs where receipt_id=$1",[receipt.id]);
      if(previous)return await finish(["accepted","delivered"].includes(previous.state)?"accepted":"unknown","receipt_send_already_recorded",previous.provider_message_id||null);
      if(!bytes){
        const [file]=await query("select document_url from woodland.receipts where id=$1 and status='issued'",[receipt.id]);
        const {data,error}=await bucket.download(file.document_url);
        if(error||!data)return await finish("issued_only","pdf_download_failed");
        bytes=new Uint8Array(await data.arrayBuffer());
      }
      const attempt=crypto.randomUUID();
      const [delivery]=await query(`insert into woodland.receipt_delivery_jobs(receipt_id,recipient,state,attempt_id,attempts)
        values($1,$2,'sending',$3,1) on conflict(receipt_id) do nothing returning receipt_id`,[receipt.id,recipient,attempt]);
      if(!delivery)return await finish("unknown","receipt_send_already_claimed");
      const remaining=snap.subtotal-snap.discount+snap.transport-snap.previousPayments-snap.received;
      const caption=(test?"TEST ONLY - demonstration, no real money received.\n\n":"")+"Hello "+snap.customer+",\n\nThank you for choosing Woodland Furnitures & Interiors. We have received your payment of KES "+money(snap.received)+" for order "+snap.orderNumber+".\n\nYour payment receipt is attached.\n\nTotal paid: KES "+money(snap.previousPayments+snap.received)+"\nRemaining balance: KES "+money(remaining)+"\n\n"+(remaining===0?"Thank you for completing your payment.":"We appreciate your business.");
      const media=btoa(Array.from(bytes,byte=>String.fromCharCode(byte)).join(""));
      return await prepare("/message/sendMedia/Woodland","POST",{number:recipient,mediatype:"document",mimetype:"application/pdf",media,fileName:"Woodland-Receipt-"+number+".pdf",caption},attempt);
    }
    let recipient;try{recipient=recipientNumber(order.phone);}catch{return await finish("cancelled","invalid_customer_number");}
    if(order.customer_updates_phone!==recipient||String(order.status).toLowerCase()==="cancelled")return await finish("cancelled","permission_or_order_changed");
    const stage=String(order.status).toLowerCase()==="delivered"?"delivered":order.operational_status;
    const hello="Hello "+order.full_name+",\n\n";
    let message="";
    if(job.kind==="order")message=hello+"Thank you for placing order "+order.external_order_id+" with Woodland Furnitures & Interiors.\n\nWe look forward to making your space beautiful. Our team will keep you updated.";

    if(job.kind==="production"){
      if(order.sales_type==="deferred"||stage!=="production")return await finish("cancelled","stage_changed");
      message=hello+"Good news! Your Woodland order "+order.external_order_id+" has moved into production.\n\nOur team is working on your furniture and will keep you updated on the next step.";
    }
    if(job.kind==="ready"){
      if(order.sales_type==="deferred"||stage!=="ready")return await finish("cancelled","stage_changed");
      message=hello+"Good news! Your Woodland order "+order.external_order_id+" is ready "+(order.handover_method==="collection"?"for collection at our showroom.":"for delivery.")+"\n\nOur team will confirm the handover arrangements with you. Thank you for choosing Woodland.";
    }
    if(job.kind==="reminder"){
      if(order.sales_type==="deferred"||!order.confirmed_at||stage==="delivered"||!order.delivery_date||new Date(order.delivery_date).getTime()!==new Date(job.scheduled_for).getTime()||new Date(order.delivery_date)<=new Date()||!["delivery","collection"].includes(order.handover_method))return await finish("cancelled","schedule_changed");
      message=hello+"A friendly reminder about Woodland order "+order.external_order_id+".\n\nYour "+(order.handover_method==="collection"?"showroom collection":"delivery")+" is scheduled for "+date(order.delivery_date,Boolean(order.scheduled_delivery_time))+".\n\nOur team will confirm the final arrangements with you. We look forward to seeing your furniture in your space.";
    }
    if(job.kind==="delivered"){
      if(stage!=="delivered")return await finish("cancelled","stage_changed");
      message=hello+"Thank you for shopping with Woodland Furnitures & Interiors. We hope you enjoy your furniture.\n\nWe would love to hear about your experience. If you have a moment, please leave an honest Google review:\n"+job.review_url+"\n\nThank you for supporting Woodland.";
    }
    if(!message)return await finish("cancelled","unsupported_kind");
    return await prepare("/message/sendText/Woodland","POST",{number:recipient,text:(test?"TEST ONLY - demonstration. No actual furniture order or delivery.\n\n":"")+message});
  }catch{
    return await finish(sendStarted?"unknown":"failed",sendStarted?"send_result_unresolved":"worker_failed_before_send");
  }
}
export async function customerUpdateResult(req:Request,query:Query,reply:Reply,base:string){
  if(req.method!=="POST"||base!=="https://xwhxvzlsawfktnezogng.supabase.co")return reply({error:"Unavailable"},405);
  const raw=await req.text();if(raw.length>2048)return reply({error:"Invalid callback"},400);
  let data;try{data=JSON.parse(raw);}catch{return reply({error:"Invalid callback"},400);}
  if(!uuid.test(data?.job_id||"")||!uuid.test(data?.token||""))return reply({error:"Invalid callback"},400);
  const code=Number(data.http_status);
  const messageId=typeof data.message_id==="string"&&data.message_id.length>0&&data.message_id.length<=200?data.message_id:null;
  const state=code>=200&&code<300&&messageId?"accepted":[400,401,403,404,413,422].includes(code)?"failed":"unknown";
  const probeOk=code>=200&&code<300&&data.gateway_state==="open";
  const [result]=await query(`with completed as (
    update woodland.customer_update_jobs j set state=case when kind='probe' then case when $5::boolean then 'probe_passed' else 'failed' end else $3 end,
    reason_code=case when kind='probe' then case when $5::boolean then 'gateway_and_pdf_storage_ready' else 'gateway_not_connected' end else kind||'_'||$3 end,
    provider_message_id=case when kind='probe' then null else $4 end,delivery_token=null,updated_at=clock_timestamp()
    where id=$1 and delivery_token=$2 and state='processing' and updated_at>clock_timestamp()-interval '5 minutes'
    returning id,kind,state,payment_id,delivery_attempt_id,provider_message_id
  ), marked as (
    update woodland.receipt_delivery_jobs d set state=c.state,provider_message_id=c.provider_message_id,updated_at=clock_timestamp()
    from completed c join woodland.receipts r on r.payment_id=c.payment_id and r.phase2_snapshot is not null
    where c.kind='receipt' and d.receipt_id=r.id and d.attempt_id=c.delivery_attempt_id and d.state='sending' returning d.receipt_id
  ) select state from completed`,[data.job_id,data.token,state,messageId,probeOk]);
  return reply({ok:true,state:result?.state||"not_claimed"});
}
