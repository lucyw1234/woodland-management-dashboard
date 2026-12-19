import { timingSafeEqual } from "node:crypto";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { renderPaymentReceipt } from "./payment-receipt-pdf.ts";
import { logoPng } from "./receipt-logo.ts";
import type { Query, Reply, Staff } from "./showroom.ts";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const productionUrl="https://xwhxvzlsawfktnezogng.supabase.co";

export function phase2FinanceMode(base: string): "off"|"test"|"production" {
  if (!base || Deno.env.get("WOODLAND_PHASE2_FINANCE_ENABLED")!=="true") return "off";
  if (base===productionUrl) {
    return Deno.env.get("WOODLAND_PHASE2_PRODUCTION_APPROVED")==="true"?"production":"off";
  }
  return base===Deno.env.get("WOODLAND_PHASE2_ACCEPTANCE_PROJECT_URL")?"test":"off";
}

export async function phase2FinanceEnabled(base:string,query:Query):Promise<boolean> {
  const mode=phase2FinanceMode(base);
  if(base!==productionUrl)return mode==="test";
  const [config]=await query("select r.issuance_enabled,c.receipts_enabled from woodland.dashboard_receipt_counter r cross join woodland.customer_update_control c where r.singleton and c.singleton");
  return config?.issuance_enabled===true && (mode==="production"||config?.receipts_enabled===true);
}

export async function manualPaymentsEnabled(base:string,query:Query):Promise<boolean> {
  if (base!==productionUrl) return phase2FinanceMode(base)==="test";
  const [settings]=await query("select manual_enabled from woodland.showroom_payment_control where singleton");
  return settings?.manual_enabled===true;
}

async function manualPaymentVerificationEnabled(base:string,query:Query):Promise<boolean> {
  if(base!==productionUrl) return phase2FinanceMode(base)==="test";
  const [settings]=await query("select manual_enabled and verification_enabled as enabled from woodland.showroom_payment_control where singleton");
  return settings?.enabled===true;
}

export function recipientNumber(input: string): string {
  const text=input.trim().replace(/[\s().-]/g,"");
  const digits=text.replace(/^\+/,"").replace(/^0(?=[17]\d{8}$)/,"254");
  if (!/^[1-9]\d{7,14}$/.test(digits)) throw Error("The saved customer phone number is invalid");
  return digits;
}

export async function sendReceiptDocument(bytes: Uint8Array, number: string, recipient: string, caption: string) {
  const base=Deno.env.get("WOODLAND_EVOLUTION_URL");
  const secret=Deno.env.get("WOODLAND_EVOLUTION_KEY");
  if (!base || !secret || new URL(base).protocol!=="https:") return {state:"failed",messageId:null};
  const media=btoa(Array.from(bytes,byte=>String.fromCharCode(byte)).join(""));
  try {
    const response=await fetch(new URL("/message/sendMedia/Woodland",base),{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),
      headers:{"Content-Type":"application/json",apikey:secret},
      body:JSON.stringify({number:recipient,mediatype:"document",mimetype:"application/pdf",media,
        fileName:"Woodland-Receipt-"+number+".pdf",caption}),
    });
    if ([400,401,403,404,413,422].includes(response.status)) return {state:"failed",messageId:null};
    if (!response.ok) return {state:"unknown",messageId:null};
    const result=await response.json();
    const messageId=result?.key?.id;
    if (typeof messageId!=="string" || !messageId) return {state:"unknown",messageId:null};
    return {state:"accepted",messageId};
  } catch { return {state:"unknown",messageId:null}; }
}

export async function receiptDeliveryUpdate(req:Request,query:Query,reply:Reply,base:string,acceptance=false) {
  if (!acceptance && (Deno.env.get("WOODLAND_PHASE2_WHATSAPP_ENABLED")!=="true" ||
      !(await phase2FinanceEnabled(base,query)))) return reply({error:"Receipt delivery is disabled"},503);
  if (req.method!=="POST") return reply({error:"Method not allowed"},405);
  const secret=Deno.env.get(acceptance?"WOODLAND_TEST_RECEIPT_WEBHOOK_SECRET":"WOODLAND_RECEIPT_WEBHOOK_SECRET");
  const supplied=req.headers.get("X-Woodland-Receipt-Secret")||"";
  const bytes=new TextEncoder();
  const expected=bytes.encode(secret||"");
  const actual=bytes.encode(supplied);
  if (!secret || expected.length!==actual.length || !timingSafeEqual(expected,actual))
    return reply({error:"Receipt webhook authentication required"},401);
  const raw=await req.text();
  if (raw.length>16000) return reply({error:"Receipt event is too large"},413);
  let event;
  try { event=JSON.parse(raw); } catch { return reply({error:"Invalid receipt event"},400); }
  const data=event?.data;
  if (event?.instance!=="Woodland" || event?.event!=="messages.update" ||
      data?.fromMe!==true || !["DELIVERY_ACK","READ","PLAYED","DELIVERED"].includes(data.status))
    return reply({ok:true});
  if (!/^[a-z0-9]{8,120}$/i.test(data.keyId||"") || !/^[1-9][0-9]{7,14}@s\.whatsapp\.net$/.test(data.remoteJid||""))
    return reply({ok:true});
  await query(`update woodland.receipt_delivery_jobs set state='delivered',updated_at=clock_timestamp()
    where provider_message_id=$1 and recipient=$2 and state='accepted'`,[data.keyId,data.remoteJid.split("@")[0]]);
  return reply({ok:true});
}

type Acceptance = {recipient:string; orderId:string};

export function acceptanceQuery(query:Query):Query {
  return (sql,params)=>query(sql.replaceAll("woodland.","woodland_qa."),params);
}

export async function phase2(req:Request,url:URL,action:string,me:Staff,query:Query,reply:Reply,base:string,acceptance?:Acceptance) {
  const issuanceEnabled=Boolean(acceptance) || await phase2FinanceEnabled(base,query);
  const ledgerAction=["phase2_history","phase2_payment","phase2_finalize_terms"].includes(action);
  if (!acceptance && (ledgerAction ? !(await manualPaymentsEnabled(base,query)) : !issuanceEnabled))
    return reply({error:ledgerAction?"Manual payments are disabled":"Official receipts are disabled"},503);
  const isTest=Boolean(acceptance) || phase2FinanceMode(base)==="test";
  const canSend=issuanceEnabled && (acceptance?Boolean(Deno.env.get("WOODLAND_EVOLUTION_KEY") && Deno.env.get("WOODLAND_EVOLUTION_URL")):Deno.env.get("WOODLAND_PHASE2_WHATSAPP_ENABLED")==="true");
  if (!["owner","manager","sales"].includes(me.role)) return reply({error:"Owner or Manager access required"},403);
  if (req.method==="GET" && action==="phase2_receipts") {
    if(me.role==="sales")return reply({error:"Manager access required for all receipts"},403);
    const needle=(url.searchParams.get("q")||"").trim().slice(0,160);
    const receipts=await query(`select r.id,r.receipt_number,r.generated_at,p.amount_kes,o.external_order_id,
      r.phase2_snapshot->>'customer' as customer,c.full_name as current_customer,j.state as delivery_state,exists(select 1 from woodland.operations_change_audit a where a.entity_type='order' and a.entity_id=r.order_id and a.operation='receipt_name_corrected' and a.details->>'receipt_id'=r.id::text and a.details->>'new_name'=c.full_name) as corrected_copy
      from woodland.receipts r join woodland.order_payments p on p.id=r.payment_id
      join woodland.orders o on o.id=r.order_id join woodland.customers c on c.id=o.customer_id left join woodland.receipt_delivery_jobs j on j.receipt_id=r.id
      where r.phase2_snapshot is not null and r.status='issued'
        and strpos(lower(concat_ws(' ',r.receipt_number,o.external_order_id,r.phase2_snapshot->>'customer',c.full_name)),lower($1))>0
      order by r.generated_at desc,r.id limit 50`,[needle]);
    return reply({receipts});
  }
  const id=url.searchParams.get("id")||"";
  if (!uuid.test(id)) return reply({error:"Select a valid record"},400);
  const storage=()=>createClient(base,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",
    {auth:{persistSession:false,autoRefreshToken:false}}).storage.from(acceptance?"woodland-test-receipts":"woodland-order-receipts");
  if (req.method==="GET" && action==="phase2_history") {
    const rows=await query(`
      select p.id,p.amount_kes,p.paid_at,p.purpose,p.payment_method,p.request_reference,p.verification_status,
        p.recorded_by=$2 as own_payment, a.display_name as recorded_by_name, r.id as receipt_id,r.receipt_number,r.status as receipt_status,
        case when j.state='sending' and j.updated_at<now()-interval '2 minutes' then 'unknown' else j.state end as delivery_state
      from woodland.order_payments p left join woodland.staff_accounts a on a.id=p.recorded_by left join woodland.receipts r on r.payment_id=p.id and r.phase2_snapshot is not null
      left join woodland.receipt_delivery_jobs j on j.receipt_id=r.id
      where p.order_id=$1 and p.recorded_by is not null order by p.paid_at,p.id`,[id,me.id]);
    return reply({payments:me.role==="sales"?rows.map(({request_reference,receipt_id,...safe})=>safe):rows,can_approve:me.role==="owner",can_verify:Boolean(acceptance) || await manualPaymentVerificationEnabled(base,query),can_issue:issuanceEnabled,can_resend:me.role==="owner",
      can_send:canSend});
  }
  if(req.method==="GET" && action==="phase2_corrected_download"){
    if(isTest || !["owner","manager"].includes(me.role))return reply({error:"Manager access required"},403);
    const [copy]=await query(`select a.details->>'corrected_pdf' as path from woodland.receipts r
      join woodland.orders o on o.id=r.order_id join woodland.customers c on c.id=o.customer_id
      join woodland.operations_change_audit a on a.entity_id=r.order_id and a.entity_type='order' and a.operation='receipt_name_corrected'
        and a.details->>'receipt_id'=r.id::text and a.details->>'new_name'=c.full_name
      where r.id=$1 and r.status='issued' order by a.created_at desc limit 1`,[id]);
    if(!copy?.path || !copy.path.startsWith(id+"/"))return reply({error:"Corrected copy unavailable"},404);
    const {data,error}=await storage().createSignedUrl(copy.path,90,{download:true});
    return error?reply({error:"Corrected PDF unavailable"},502):reply({url:data.signedUrl});
  }
  if (req.method==="GET" && action==="phase2_download") {
    const [receipt]=await query(`select document_url from woodland.receipts
      where id=$1 and ($2::boolean or approved_by=$3) and status='issued' and document_provider='woodland-private' and phase2_snapshot is not null`,[id,me.role!=="sales",me.id]);
    if (!receipt) return reply({error:"Receipt PDF unavailable"},404);
    const {data,error}=await storage().createSignedUrl(receipt.document_url,90,{download:true});
    return error?reply({error:"Receipt PDF unavailable"},502):reply({url:data.signedUrl});
  }
  if (req.method!=="POST") return reply({error:"Method not allowed"},405);
  const encoded=await req.text();
  if (encoded.length>10000) return reply({error:"Request is too large"},413);
  let data;
  try { data=JSON.parse(encoded); } catch { return reply({error:"Invalid request"},400); }
  if (!data || typeof data!=="object" || Array.isArray(data)) return reply({error:"Invalid request"},400);
  try {
    if (acceptance && ["phase2_payment","phase2_finalize_terms"].includes(action) && id!==acceptance.orderId)
      return reply({error:"Only the fictional acceptance order is available"},404);
    if (action==="phase2_payment") {
      if(data.operation==="verify"){
        if(acceptance&&me.role!=="owner") return reply({error:"Owner verification required"},403);
        if(!acceptance && !(await manualPaymentVerificationEnabled(base,query))) return reply({error:"Production payment verification is disabled"},503);
      }
      const statement = acceptance ? "select woodland.phase2_payment($1,$2,$3::text::jsonb) result"
        : "select woodland.showroom_ledger_payment($1,$2,$3::text::jsonb) result";
      const [row]=await query(statement,[me.id,id,encoded]);
      return reply(row.result);
    }
    if (action==="phase2_finalize_terms") {
      if (me.role!=="owner") return reply({error:"Owner approval is required"},403);
      await query("select woodland.phase2_finalize_terms($1,$2,$3)",[me.id,id,String(data.version||"")]);
      return reply({ok:true});
    }
    if (action==="phase2_issue") {
      const [config]=await query(isTest
        ? "select next_number::text from woodland.test_receipt_counter where singleton"
        : "select next_number::text from woodland.dashboard_receipt_counter where singleton and issuance_enabled");
      if (!config?.next_number) return reply({error:"Receipt numbering is unavailable"},503);
      const [{result:receipt}]=await query("select woodland.phase2_prepare_receipt($1,$2) result",[me.id,id]);
      if (receipt.status==="issued") return reply({number:receipt.number,id:receipt.id});
      const number=(isTest?"TEST-WDL-RCP-":"WDL-RCP-")+config.next_number.padStart(6,"0");
      const pdf=await renderPaymentReceipt({...receipt.snapshot,receiptNumber:number},logoPng,isTest);
      const path=receipt.id+"/"+number+"/"+crypto.randomUUID()+".pdf";
      const bucket=storage();
      const {error}=await bucket.upload(path,pdf,{contentType:"application/pdf",upsert:false});
      if (error) return reply({error:"Private PDF upload failed. The verified payment is unchanged."},502);
      try {
        const [issued]=await query(isTest?"select woodland.finalize_test_receipt($1,$2,$3,$4) number"
          :"select woodland.finalize_dashboard_receipt($1,$2,$3,$4) number",
          [me.id,receipt.id,config.next_number,path]);
        if (issued.number!==number) await bucket.remove([path]);
        return reply({id:receipt.id,number:issued.number});
      } catch (error) {
        // A connection failure at commit is ambiguous. Preserve the private object
        // unless PostgreSQL explicitly confirms that the proposal was stale.
        if ((error as {code?:string}).code==="40001") await bucket.remove([path]);
        throw error;
      }
    }
    if(action==="phase2_correct_name"){
      if(isTest || !["owner","manager"].includes(me.role))return reply({error:"Manager access required"},403);
      const [r]=await query(`select r.receipt_number,r.document_url,r.phase2_snapshot,r.order_id,c.full_name,c.phone
        from woodland.receipts r join woodland.orders o on o.id=r.order_id join woodland.customers c on c.id=o.customer_id
        where r.id=$1 and r.status='issued' and r.document_provider='woodland-private' and r.phase2_snapshot is not null
        and not exists(select 1 from woodland.receipt_delivery_jobs d where d.receipt_id=r.id and d.state='sending')`,[id]);
      if(!r || !/^WDL-RCP-[0-9]{6,}$/.test(r.receipt_number))return reply({error:"Official receipt unavailable or currently sending"},409);
      if(!r.full_name || r.full_name!==data.current_name || r.phase2_snapshot.customer!==data.previous_name || r.full_name===r.phase2_snapshot.customer ||
        recipientNumber(r.phone)!==recipientNumber(r.phase2_snapshot.phone))return reply({error:"Customer details changed. Refresh the receipt list."},409);
      const snapshot={...r.phase2_snapshot,customer:r.full_name,correctedName:true};
      const pdf=await renderPaymentReceipt({...snapshot,receiptNumber:r.receipt_number},logoPng);
      const path=id+"/"+r.receipt_number+"/corrected-"+crypto.randomUUID()+".pdf";
      const bucket=storage();
      const upload=await bucket.upload(path,pdf,{contentType:"application/pdf",upsert:false});
      if(upload.error)return reply({error:"Could not store corrected PDF"},502);
      const [saved]=await query(`insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
        select 'order',r.order_id,'receipt_name_corrected',$6,jsonb_build_object('receipt_id',r.id,'previous_name',$4::text,'new_name',$5::text,'original_pdf',$3::text,'corrected_pdf',$2::text)
        from woodland.receipts r join woodland.orders o on o.id=r.order_id join woodland.customers c on c.id=o.customer_id
        where r.id=$1 and r.document_url=$3 and r.phase2_snapshot->>'customer'=$4 and c.full_name=$5 and r.status='issued'
          and exists(select 1 from woodland.staff_accounts where id=$6 and active and role in ('owner','manager'))
          and not exists(select 1 from woodland.operations_change_audit a where a.entity_id=r.order_id and a.operation='receipt_name_corrected' and a.details->>'receipt_id'=r.id::text and a.details->>'new_name'=c.full_name)
        returning entity_id`,[id,path,r.document_url,r.phase2_snapshot.customer,r.full_name,me.id]);
      if(!saved){await bucket.remove([path]);return reply({error:"Corrected copy already exists or record changed. Refresh the receipt list."},409);}
      return reply({ok:true,number:r.receipt_number});
    }
    if (action==="phase2_send") {
      if(me.role==="sales")return reply({error:"Manager authorization required for manual sending"},403);
      if (data.resend===true && me.role!=="owner") return reply({error:"Owner authorization is required to resend"},403);
      if (!canSend) return reply({error:"Receipt WhatsApp delivery is disabled"},503);
      const [receipt]=await query(`select r.receipt_number,r.document_url,r.phase2_snapshot,c.phone
        from woodland.receipts r join woodland.orders o on o.id=r.order_id
        join woodland.customers c on c.id=o.customer_id
        where r.id=$1 and r.status='issued' and r.document_provider='woodland-private' and r.phase2_snapshot is not null`,[id]);
      if (!receipt) return reply({error:"Issue the receipt before sending"},409);
      const recipient=recipientNumber(receipt.phone);
      if (isTest && (!receipt.receipt_number.startsWith("TEST-WDL-RCP-") ||
          recipient!==(acceptance?.recipient??Deno.env.get("WOODLAND_PHASE2_TEST_RECIPIENT"))))
        return reply({error:"Only the authorized TEST recipient is available in acceptance"},403);
      if (!isTest && !/^WDL-RCP-[0-9]{6,}$/.test(receipt.receipt_number))
        return reply({error:"Only official receipts can be sent in production"},403);
      if (data.recipient!==recipient || recipientNumber(receipt.phase2_snapshot.phone)!==recipient)
        return reply({error:"Confirm the saved recipient. A changed customer number requires review."},409);
      const [existingJob]=await query("select state from woodland.receipt_delivery_jobs where receipt_id=$1",[id]);
      if (existingJob && me.role!=="owner") return reply({error:"Owner authorization is required to retry or resend"},403);
      const {data:file,error}=await storage().download(receipt.document_url);
      if (error || !file) return reply({error:"Receipt PDF unavailable"},502);
      const attempt=crypto.randomUUID();
      const [job]=await query(`insert into woodland.receipt_delivery_jobs(receipt_id,recipient,state,attempt_id,attempts)
        values($1,$2,'sending',$3,1)
        on conflict(receipt_id) do update set state='sending',attempt_id=$3,provider_message_id=null,attempts=receipt_delivery_jobs.attempts+1,updated_at=now()
        where $5::boolean and (receipt_delivery_jobs.state='failed' or ($4::boolean and receipt_delivery_jobs.state='delivered'))
          and receipt_delivery_jobs.recipient=$2 returning receipt_id`,[id,recipient,attempt,data.resend===true,me.role==="owner"]);
      if (!job) return reply({error:"A send is already accepted, delivered or unresolved. Reconcile it before resending."},409);
      await query(`insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
        select 'order',order_id,'phase2_receipt_send_requested',$2,jsonb_build_object('receipt_id',$1::uuid,'attempt_id',$3::uuid)
        from woodland.receipts where id=$1`,[id,me.id,attempt]);
      const snapshot=receipt.phase2_snapshot;
      const format=(minor:number)=>new Intl.NumberFormat("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2}).format(minor/100);
      const outstanding=snapshot.subtotal-snapshot.discount+snapshot.transport-snapshot.previousPayments-snapshot.received;
      const result=await sendReceiptDocument(new Uint8Array(await file.arrayBuffer()),receipt.receipt_number,recipient,
        "Hello "+snapshot.customer+", thank you for your payment of KES "+format(snapshot.received)+
        " to Woodland Furnitures & Interiors. Your receipt is attached. Remaining balance at issuance: KES "+format(outstanding)+".");
      await query(`update woodland.receipt_delivery_jobs set state=$3,provider_message_id=$4,updated_at=now()
        where receipt_id=$1 and attempt_id=$2 and state='sending'`,[id,attempt,result.state,result.messageId]);
      return reply(result);
    }
    return reply({error:"Unknown finance action"},404);
  } catch(error) {
    const failure=error as {code?:string,message?:string};
    if (failure.code==="42501") return reply({error:failure.message||"Staff permission required"},403);
    if (failure.code==="40001") return reply({error:"The receipt number was taken by another request. Generate again."},409);
    if (failure.code==="P0001") return reply({error:failure.message},409);
    if (["22P02","22007","22008","23505"].includes(failure.code||"")) return reply({error:"Check the submitted payment or receipt details"},400);
    throw error;
  }
}

