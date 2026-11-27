import type { Query, Reply, Staff } from "./showroom.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";

const bucketName="woodland-order-receipts";
const transportLabels: Record<string,string>={free:"Free Delivery",client:"Client Pays Transport",shared:"Shared Transport, 50/50"};
const money=(value: unknown)=>value==null ? "—" : "KES "+Number(value).toLocaleString("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2});
const safeText=(value: unknown)=>String(value ?? "—").replace(/\s+/g," ").trim()
  .replace(/[^\u0020-\u007e\u00a0-\u00ff\u2013\u2014]/gu,"?");

const date=(value: string | number | null)=>value ?
  new Intl.DateTimeFormat("en-KE",{dateStyle:"medium",timeZone:"Africa/Nairobi"}).format(new Date(value)) : "—";
type Snapshot = Record<string,string | number | null>;
export async function makeReceipt(number: string,snapshot: Snapshot,approvedAt: string) {
  return makeDocument(number,snapshot,approvedAt,false);
}

async function makeDocument(number: string,snapshot: Snapshot,issuedAt: string,invoice: boolean) {
  const doc=await PDFDocument.create();
  doc.setTitle((invoice?"Woodland invoice ":"Woodland receipt ")+number);
  const normal=await doc.embedFont(StandardFonts.Helvetica);
  const bold=await doc.embedFont(StandardFonts.HelveticaBold);
  const ink=rgb(0.28,0.06,0.12);
  let sheet=doc.addPage([595,842]), y=785;
  const line=(value: unknown,size=12,font=normal)=>{
    if(y<52){sheet=doc.addPage([595,842]);y=785;}
    sheet.drawText(safeText(value),{x:46,y,size,font,color:ink});
    y-=size+8;
  };
  line("Woodland Furnitures and Interiors",21,bold);
  line(invoice?"Customer invoice":"Payment receipt",16,bold);
  y-=15;
  const fields: [string,unknown][] = [
    [invoice?"Invoice / order number":"Receipt number",number],
    ...(!invoice ? [["Order number",snapshot.order_number] as [string,unknown]] : []),
    ["Customer",snapshot.customer], [invoice?"Invoice date":"Approved",date(issuedAt)]
  ];
  if (!invoice) fields.push(["Amount paid",money(snapshot.amount)],["Payment date",date(snapshot.payment_date)],
    ["Payment method",snapshot.method],["Payment reference",snapshot.reference]);
  fields.push(
    ["Furniture selling price",money(snapshot.furniture_price)],
    ["Transport agreement",transportLabels[String(snapshot.transport)]],
    ["Agreed transport amount",money(snapshot.transport_amount)],
    ["Customer transport charge",money(snapshot.customer_transport)],
    ["Order total payable",money(snapshot.total_payable)],
    ["Remaining verified balance",money(snapshot.balance)],
    ["Transport notes",snapshot.transport_notes]
  );
  for(const [label,value] of fields){
    line(label,10,bold);
    let pending=safeText(value);
    while(pending){
      let length=pending.length;
      while(length>1 && normal.widthOfTextAtSize(pending.slice(0,length),12)>500)length--;
      const split=pending.lastIndexOf(" ",length);
      if(length<pending.length && split>0)length=split;
      line(pending.slice(0,length));
      pending=pending.slice(length).trimStart();
    }
    y-=5;
  }
  return await doc.save();
}

export async function receiptAction(req: Request,url: URL,action: string,me: Staff,query: Query,reply: Reply,base: string) {
  const id=url.searchParams.get("id") || "";
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))return reply({error:"Invalid receipt"},400);
  const storage=()=>createClient(base,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",
    {auth:{persistSession:false,autoRefreshToken:false}}).storage.from(bucketName);
  if(req.method==="GET" && action==="showroom_receipt_invoice"){
    const [row]=await query(`
      select o.external_order_id,c.full_name as customer,o.confirmed_at,o.transport_agreement as transport,
        o.transport_amount_kes as transport_amount,o.transport_notes,t.total_price_kes as furniture_price,
        t.customer_transport_kes as customer_transport,t.total_payable_kes as total_payable,t.balance_kes as balance
      from woodland.orders o join woodland.customers c on c.id=o.customer_id
      join woodland.verified_order_balances t on t.order_id=o.id
      where o.id=$1 and o.confirmed_at is not null and lower(o.status)<>'cancelled' and t.total_payable_kes is not null`,[id]);
    if(!row)return reply({error:"Confirm the order and complete transport terms before opening its invoice"},409);
    const pdf=await makeDocument(row.external_order_id,row,new Date(row.confirmed_at).toISOString(),true);
    return new Response(new Uint8Array(pdf),{headers:{"Content-Type":"application/pdf","Cache-Control":"no-store",
      "Content-Disposition":"attachment; filename=woodland-invoice.pdf"}});
  }
  if(req.method==="GET" && action==="showroom_receipt_document"){
    const [row]=await query("select document_url from woodland.receipts where id=$1 and status='issued' and document_provider='woodland-private'",[id]);
    if(!row)return reply({error:"Receipt PDF unavailable"},404);
    const {data,error}=await storage().createSignedUrl(row.document_url,120);
    return error?reply({error:"Receipt PDF unavailable"},502):reply({url:data.signedUrl});
  }
  if(req.method!=="POST")return reply({error:"Method not allowed"},405);
  if(me.role!=="owner")return reply({error:"Receipt approval and generation require an owner"},403);
  if(action==="showroom_receipt_approve"){
    const [row]=await query("select woodland.approve_showroom_receipt($1,$2) as approved",[me.id,id]);
    return row.approved?reply({status:"approved"}):reply({error:"Receipt must be awaiting approval with a verified payment and transport agreement"},409);
  }
  if(action!=="showroom_receipt_generate")return reply({error:"Unknown receipt action"},404);
  const token=crypto.randomUUID();
  const [claim]=await query(`
    update woodland.receipts set status='generating',generation_token=$2,generation_started_at=now(),generation_error=null
    where id=$1 and showroom_snapshot is not null and approved_by is not null
      and (status in ('approved','failed') or (status='generating' and generation_started_at < now()-interval '5 minutes'))
      and exists(select 1 from woodland.order_payments p where p.id=receipts.payment_id and p.verification_status='verified')
    returning receipt_number,showroom_snapshot,approved_at`,[id,token]);
  if(!claim)return reply({error:"Receipt must be approved and available for generation"},409);
  const objectPath=id+"/"+token+".pdf";
  let uploaded=false;
  try {
    const pdf=await makeReceipt(claim.receipt_number,claim.showroom_snapshot,claim.approved_at);
    const {error}=await storage().upload(objectPath,pdf,{contentType:"application/pdf",upsert:false});
    if(error) throw Error("Private storage upload failed");
    uploaded=true;
    const rows=await query(`
      with issued as (update woodland.receipts set status='issued',generated_at=now(),generation_token=null,
        document_url=$3,document_provider='woodland-private' where id=$1 and generation_token=$2 and status='generating'
        and exists(select 1 from woodland.order_payments p where p.id=receipts.payment_id and p.verification_status='verified')
        returning id,order_id),
      audit as (insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
        select 'order',order_id,'receipt_generated',$4,jsonb_build_object('receipt_id',id) from issued)
      select id from issued`,[id,token,objectPath,me.id]);
    if(!rows.length)throw Error("Receipt state changed during generation");
    return reply({status:"issued",id});
  } catch(error) {
    const reason=error instanceof Error ? error.message.slice(0,200) : "PDF generation failed";
    const rows=await query("update woodland.receipts set status='failed',generation_error=$3,generation_token=null where id=$1 and generation_token=$2 returning id",[id,token,reason]);
    if(uploaded && rows.length)await storage().remove([objectPath]);
    return reply({error:"Receipt PDF could not be generated"},502);
  }
}

// Payment verification commits before PDF generation. Keep the verified payment
// intact if document generation fails, and let a later request reuse the receipt.
export async function issueVerifiedShowroomReceipt(
  paymentId: string, me: Staff, query: Query,
  act: (action: string, receiptId: string) => Promise<Response>,
): Promise<"issued" | "pending" | "failed" | "unavailable"> {
  if (me.role !== "owner") return "unavailable";
  try {
    const [receipt] = await query(`
      select r.id,r.status from woodland.receipts r
      join woodland.order_payments p on p.id=r.payment_id and p.order_id=r.order_id
      join woodland.orders o on o.id=r.order_id
      join woodland.verified_order_balances b on b.order_id=o.id
      where p.id=$1::uuid and p.verification_status='verified' and p.amount_kes>0
        and r.receipt_request_key='payment:'||p.id::text
        and o.sales_type is not null and o.confirmed_at is not null
        and o.status in ('Received','In Production','Ready','Delivered')
        and o.transport_agreement is not null and b.total_payable_kes is not null`, [paymentId]);
    if (!receipt) return "unavailable";
    if (receipt.status === "issued") return "issued";
    if (receipt.status === "draft") {
      const approval = await act("showroom_receipt_approve", receipt.id);
      if (!approval.ok && approval.status !== 409) return "failed";
    }
    const generation = await act("showroom_receipt_generate", receipt.id);
    if (generation.ok) return "issued";
    if (generation.status !== 409) return "failed";
    // An overlapping request can win the claim while this one is in flight.
    const [current] = await query("select status from woodland.receipts where id=$1::uuid", [receipt.id]);
    if (current?.status === "issued") return "issued";
    return current?.status === "failed" ? "failed" : "pending";
  } catch {
    return "failed";
  }
}
