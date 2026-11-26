import { receiptAction } from "./receipts.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";

const photoBucket = "woodland-order-photos";
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const photos: Record<string,string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export type Staff = { id: string; role: string };
export type Query = (statement: string, parameters?: (string | number | boolean | null)[]) => PromiseLike<Record<string, any>[]>;
export type Reply = (body: unknown, status?: number) => Response;

const orderList = `
  select o.id,o.external_order_id,o.status,o.sales_type,o.created_at,o.delivery_date,
    c.full_name as customer_name,coalesce(o.showroom_product,p.name) as product_name,
    s.display_name as served_by_name,b.total_price_kes,
    case when o.sales_type is not null then totals.balance_kes else b.balance_kes end as balance_kes,
    o.fabric_code,o.fabric_source,o.fabric_quantity,f.display_name as fabric_assignee_name,
    o.updated_at::text as version,
    (select id from woodland.order_attachments a where a.order_id=o.id and a.kind='fabric'
      order by created_at desc,id limit 1) as fabric_photo
  from woodland.orders o join woodland.verified_order_balances b on b.order_id=o.id
  left join woodland.showroom_order_totals totals on totals.order_id=o.id
  left join woodland.customers c on c.id=o.customer_id
  left join woodland.products p on p.id=o.product_id
  left join woodland.staff_accounts s on s.id=o.served_by
  left join woodland.staff_accounts f on f.id=o.fabric_assignee
`;

export async function showroom(req: Request, url: URL, action: string, me: Staff, query: Query, reply: Reply, base: string) {
  const arg = (name: string) => url.searchParams.get(name) || "";
  const needle = arg("q").trim().slice(0, 160);
  const page = Math.min(10000, Math.max(0, Number.parseInt(arg("page"), 10) || 0));
  const id = arg("id");
  const storage = () => createClient(base, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
    { auth: { persistSession: false, autoRefreshToken: false } }).storage.from(photoBucket);

  if (action.startsWith("showroom_receipt_")) return await receiptAction(req,url,action,me,query,reply,base);

  if (req.method === "GET") {
    if (action === "showroom_orders") {
      const rows = await query(orderList + `
        where ($1='' or strpos(lower(concat_ws(' ',o.external_order_id,c.full_name,c.phone,o.showroom_product,p.name)),lower($1))>0)
          and ($2='' or o.sales_type=$2)
          and case $3
            when 'fabric' then o.fabric_required and not o.fabric_bought and lower(o.status) not in ('cancelled','delivered')
            when 'production' then lower(o.status) in ('in production','in_production')
            when 'ready' then lower(o.status)='ready'
            else true end
          and ($4='' or case when o.status='confirmed' then 'received' else lower(o.status) end=$4)
        order by o.created_at desc,o.id limit 26 offset $5`,
        [needle,arg("type"),arg("view"),arg("status"),page*25]);
      const [{ total }] = await query("select count(*)::int total from woodland.orders");
      return reply({ orders: rows.slice(0,25), more: rows.length > 25,total });
    }
    if (action === "showroom_customers") {
      return reply({ customers: await query(`
        select id,full_name,phone from woodland.customers
        where strpos(lower(concat_ws(' ',full_name,phone)),lower($1))>0
          or (length(regexp_replace($1,'[^0-9]','','g'))>=3 and
            strpos(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),regexp_replace($1,'[^0-9]','','g'))>0)
        order by full_name,id limit 25`,[needle]) });
    }
    if (action === "showroom_stock") {
      return reply({ items: await query(`
        select id,item_code,name,status from woodland.ready_mades
        where status in ('Available','Reserved')
          and strpos(lower(concat_ws(' ',id,item_code,name)),lower($1))>0
        order by name,id limit 25`,[needle]) });
    }
    if (action === "showroom_staff") {
      return reply({ me:me.id, staff:await query("select id,display_name from woodland.staff_accounts where active order by display_name,id") });
    }
    if (action === "showroom_receipts") {
      const records=await query(`
        select r.id,r.status,r.receipt_number,r.document_url,r.document_provider,r.generated_at,r.showroom_snapshot is not null as approved_showroom,o.sales_type is not null as showroom_order,
          o.external_order_id,c.full_name as customer_name,case when p.verification_status='verified' then p.amount_kes end as amount_kes,coalesce(r.generation_error,a.last_error) as last_error
        from woodland.receipts r join woodland.orders o on o.id=r.order_id
        left join woodland.customers c on c.id=o.customer_id
        left join woodland.order_payments p on p.id=r.payment_id
        left join woodland.business_events e on e.event_key='receipt:'||r.receipt_request_key
        left join woodland.delivery_attempts a on a.event_id=e.id and a.action_type='receipt_doc'
        where $1='' or strpos(lower(concat_ws(' ',r.receipt_number,o.external_order_id,c.full_name)),lower($1))>0
        order by r.created_at desc,r.id limit 26 offset $2`,[needle,page*25]);
      return reply({ receipts:records.slice(0,25),more:records.length>25 });
    }
    if (!idPattern.test(id)) return reply({error:"Select a valid record"},400);
    if (action === "showroom_order") {
      const [order] = await query(`
        select o.*,o.updated_at::text as version,c.full_name as customer_name,c.phone as customer_phone,
          m.item_code,b.verified_payments_kes,totals.customer_transport_kes,totals.total_payable_kes,
          case when o.sales_type is not null then totals.balance_kes else b.balance_kes end as balance_kes
        from woodland.orders o left join woodland.customers c on c.id=o.customer_id
        left join woodland.ready_mades m on m.id=o.ready_made_id
        join woodland.verified_order_balances b on b.order_id=o.id
        left join woodland.showroom_order_totals totals on totals.order_id=o.id where o.id=$1`,[id]);
      if (!order) return reply({error:"Order not found"},404);
      const attachments = await query("select id,kind,original_name from woodland.order_attachments where order_id=$1 order by created_at,id",[id]);
      const payments = await query(`
        select p.id,p.amount_kes,p.payment_method,p.external_payment_reference,p.verification_status,
          p.payment_date,r.id as receipt_id from woodland.order_payments p
        left join woodland.receipts r on r.receipt_request_key='payment:'||p.id::text
        where p.order_id=$1 order by p.created_at,p.id`,[id]);
      const steps=await query(`
        select p.id,p.step_name,p.status,p.assigned_staff_id,p.target_date,p.notes,p.updated_at::text as version,
          s.display_name as assignee from woodland.production_steps p
        left join woodland.staff_accounts s on s.id=p.assigned_staff_id
        where p.order_id=$1 order by p.sort_order,p.id`,[id]);
      return reply({order,attachments,payments,steps});
    }
    if (action === "showroom_photo") {
      const [file] = await query("select object_path from woodland.order_attachments where id=$1",[id]);
      if (!file) return reply({error:"Photo not found"},404);
      const {data,error} = await storage().createSignedUrl(file.object_path,120);
      if (error) return reply({error:"Photo unavailable"},502);
      return reply({url:data.signedUrl});
    }
  }

  if (req.method === "POST" && action === "showroom_save") {
    const raw=await req.text();
    if (raw.length>24000) return reply({error:"Order details are too long"},413);
    let payload;
    try { payload=JSON.parse(raw); } catch { return reply({error:"Invalid order data"},400); }
    if (!payload || !idPattern.test(payload.id)) return reply({error:"Invalid order ID"},400);
    try {
      const [row]=await query("select woodland.save_showroom_order($1,$2::jsonb) as result",[me.id,raw]);
      return reply(row.result);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code==="P0001") return reply({error:error.message},409);
      if (["22P02","22001","22003","22007","22008","23502","23503","23514"].includes(String((error as {code?: string})?.code))) {
        return reply({error:"Check the required customer, product, staff and order details"},400);
      }
      throw error;
    }
  }

  if (req.method === "POST" && action === "showroom_step") {
    if (!["manager","owner"].includes(me.role))return reply({error:"Production assignments require a manager or owner"},403);
    if(!idPattern.test(id))return reply({error:"Invalid order"},400);
    const raw=await req.text();
    if(raw.length>6000)return reply({error:"Production step details are too long"},413);
    try {
      const [row]=await query("select woodland.save_showroom_step($1,$2,$3::jsonb) as id",[me.id,id,raw]);
      return reply(row);
    } catch(error) {
      if(error instanceof Error && "code" in error && error.code==="P0001")return reply({error:error.message},409);
      if(error instanceof Error && "code" in error && error.code==="23505")return reply({error:"This order already has a step with that name"},409);
      if(["22P02","22007","22008","23503"].includes(String((error as {code?: string})?.code)))return reply({error:"Check the production step details"},400);
      throw error;
    }
  }
  if (req.method === "POST" && action === "showroom_upload") {
    if (!idPattern.test(id)) return reply({error:"Select a valid order"},400);
    if (Number(req.headers.get("content-length"))>4400000) return reply({error:"Maximum photo size is 4 MB"},413);
    const form = await req.formData();
    const file = form.get("photo");
    const kind = String(form.get("kind") || "");
    const attachment = String(form.get("attachment") || "");
    if (!(file instanceof File) || !Object.hasOwn(photos,file.type) || !file.size || file.size>4194304 ||
      !["inspiration","fabric","repair"].includes(kind) || !idPattern.test(attachment || "")) {
      return reply({error:"Choose a JPG, PNG or WebP photo up to 4 MB"},400);
    }
    const [order] = await query("select sales_type,status,fabric_required from woodland.orders where id=$1",[id]);
    if (!order?.sales_type || ["cancelled","Delivered"].includes(order.status) ||
        (kind==="repair" && order.sales_type!=="repair") || (kind==="fabric" && !order.fabric_required)) {
      return reply({error:"This order does not accept that photo"},409);
    }
    const objectPath = id+"/"+attachment+"."+photos[file.type];
    const bucket = storage();
    const {error} = await bucket.upload(objectPath,file,{contentType:file.type,upsert:false});
    if (error && !["409","Duplicate"].includes(String(("statusCode" in error ? error.statusCode : undefined) ?? ("status" in error ? error.status : undefined)))) return reply({error:"Photo could not be uploaded"},502);
    try {
      const rows=await query(`
        insert into woodland.order_attachments(id,order_id,kind,object_path,original_name,uploaded_by)
        values($1,$2,$3,$4,$5,$6) on conflict(id) do nothing returning id`,
        [attachment,id,kind,objectPath,file.name.slice(0,180),me.id]);
      if (!rows.length) {
        const [existing]=await query("select id from woodland.order_attachments where id=$1 and order_id=$2 and kind=$3 and object_path=$4 and uploaded_by=$5",
          [attachment,id,kind,objectPath,me.id]);
        if (!existing) {
          if (!error) await bucket.remove([objectPath]);
          return reply({error:"Attachment already exists"},409);
        }
      }
    } catch (failure) {
      if (!error) await bucket.remove([objectPath]);
      throw failure;
    }
    return reply({id:attachment});
  }
  return reply({error:"Unknown order action"},404);
}
