import { salesOrder, salesCreate, salesEdit, scrubContact } from "./sales-access.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";

const photoBucket = "woodland-order-photos";
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const photos: Record<string,string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export type Staff = { id: string; role: string };
export type Query = (statement: string, parameters?: (string | number | boolean | null)[]) => PromiseLike<Record<string, any>[]>;
export type Reply = (body: unknown, status?: number) => Response;

const orderAmounts = `
  join woodland.verified_order_balances b on b.order_id=o.id
  cross join lateral (select case o.transport_agreement
    when 'client' then o.transport_amount_kes when 'shared' then round(o.transport_amount_kes / 2,2)
    when 'free' then 0::numeric end as customer_transport_kes) t
  cross join lateral (select coalesce(sum(amount_kes),0) as pending_payments_kes
    from woodland.order_payments where order_id=o.id and verification_status='pending') payment
`;
const shortReference = String.raw`regexp_replace(o.external_order_id,'^(WDL-[0-9]{4}-)0+([0-9]{2,})$','\1\2')`;
const confirmedTerms = "(o.confirmed_at is not null and o.quoted_total_kes is not null and t.customer_transport_kes is not null) as terms_confirmed";
const payable = "o.quoted_total_kes+coalesce(t.customer_transport_kes,0)";
// Ledger totals include pending entries for display, never for payment approval or receipts.
const recordedAmounts = `b.verified_payments_kes+payment.pending_payments_kes as recorded_payments_kes,
  ${payable}-b.verified_payments_kes-payment.pending_payments_kes as recorded_balance_kes,
  case when coalesce(o.initial_payment_kes,0)>0 and not exists(
    select 1 from woodland.order_payments ip where ip.order_id=o.id
    and (ip.id=o.initial_payment_id or o.initial_payment_id is null)
  ) then o.initial_payment_kes else 0 end as unrecorded_initial_payment_kes`;
const displayStatus = "case when lower(o.status) in ('cancelled','delivered') then lower(o.status) " +
  "when o.operational_status='delivered' then 'delivered' " +
  "when o.sales_type='custom' and o.operational_status='production' and o.fabrication_status='in_progress' then 'fabrication' " +
  "else coalesce(o.operational_status,case lower(o.status) when 'confirmed' then 'received' " +
  "when 'in production' then 'production' when 'in_production' then 'production' " +
  "when 'pending order' then 'pending' else lower(o.status) end) end";
const orderList = `
  select o.id,o.external_order_id,o.status,${displayStatus} as display_status,o.sales_type,o.created_at,o.delivery_date,
    o.operational_status,o.frame_work_status,o.fabrication_status,o.payment_arrangement,o.instalment_period,o.next_instalment_date,
    o.transport_agreement,o.customer_specifications->>'direct_transport' as direct_transport,o.handover_method,o.scheduled_delivery_time,o.customer_specifications->>'colour' as colour,o.customer_specifications->>'frame' as frame,
    c.full_name as customer_name,c.phone as customer_phone,coalesce(o.showroom_product,p.name) as product_name,
    coalesce(ss.display_name,s.display_name) as served_by_name,o.quoted_total_kes,t.customer_transport_kes,
    b.verified_payments_kes,payment.pending_payments_kes,${confirmedTerms},
    (select coalesce(array_agg(distinct payment_method order by payment_method) filter (where payment_method is not null),array[]::text[]) from woodland.order_payments where order_id=o.id and verification_status in ('verified','pending')) as recorded_payment_methods,
    ${payable} as total_payable_kes,${payable}-b.verified_payments_kes as balance_kes,${recordedAmounts},
    o.fabric_code,o.fabric_source,o.fabric_quantity,f.display_name as fabric_assignee_name,
    o.updated_at::text as version,
    (select id from woodland.order_attachments a where a.order_id=o.id and a.kind='fabric'
      order by created_at desc,id limit 1) as fabric_photo,
    (select array_agg(id order by created_at,id) from woodland.order_attachments a where a.order_id=o.id and a.kind='inspiration') as inspiration_photos,
    (select coalesce(sum(amount_kes),0) from woodland.order_payments where order_id=o.id and purpose='deposit' and verification_status='verified') as verified_deposit_kes,
    (select coalesce(sum(amount_kes),0) from woodland.order_payments where order_id=o.id and purpose='deposit' and verification_status in ('verified','pending')) as recorded_deposit_kes
  from woodland.orders o ${orderAmounts}
  left join woodland.customers c on c.id=o.customer_id
  left join woodland.products p on p.id=o.product_id
  left join woodland.staff_accounts s on s.id=o.served_by
  left join woodland.showroom_staff ss on ss.code=o.showroom_staff_code
  left join woodland.staff_accounts f on f.id=o.fabric_assignee
`;

export async function showroom(req: Request, url: URL, action: string, me: Staff, query: Query, reply: Reply, base: string) {
  const arg = (name: string) => url.searchParams.get(name) || "";
  const needle = arg("q").trim().slice(0, 160);
  const page = Math.min(10000, Math.max(0, Number.parseInt(arg("page"), 10) || 0));
  const id = arg("id");
  const storage = (bucket=photoBucket) => createClient(base, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
    { auth: { persistSession: false, autoRefreshToken: false } }).storage.from(bucket);

  if (!["owner","manager","sales"].includes(me.role)) return reply({error:"Owner or Manager access required"},403);

  if (req.method === "GET") {
    if (action === "showroom_orders") {
      if(me.role==="sales" && arg("view")!=="" && arg("view")!=="all")return reply({error:"Production queues require manager access"},403);
      const rows = await query(orderList + `
        where ($1='' or strpos(lower(concat_ws(' ',o.external_order_id,${shortReference},c.full_name,${me.role==="sales"?"null":"c.phone"},o.showroom_product,p.name)),lower($1))>0)
          and ($2='' or o.sales_type=$2)
          and case $3
            -- Preparation queues must not retain orders moved into a later lifecycle stage.
            -- Keep actual purchase/frame completion flags intact; changing the order stage
            -- is not evidence of a purchase or a completed frame.
            when 'fabric' then o.fabric_required and not o.fabric_bought and o.sales_type is distinct from 'deferred' and ${displayStatus} in ('draft','received','pending')
            when 'frames' then o.sales_type='custom' and o.frame_work_status in ('pending','in_progress') and ${displayStatus} in ('draft','received','pending')
            when 'production' then (o.sales_type='custom' or o.sales_type is null) and ${displayStatus}='production'
            when 'fabrication' then o.sales_type='custom' and ${displayStatus}='fabrication'
            when 'ready' then (o.operational_status='ready' or (o.operational_status is null and lower(o.status)='ready')) and lower(o.status) not in ('cancelled','delivered') and o.operational_status is distinct from 'delivered'
            when 'installments' then o.payment_arrangement='installments' and lower(o.status)<>'cancelled'
            when 'delivered' then lower(o.status)<>'cancelled' and (lower(o.status)='delivered' or o.operational_status='delivered')
            else true end
          and ($4='' or ($4='draft' and lower(o.status)='draft') or ${displayStatus}=$4)
        order by o.created_at desc,o.id limit 26 offset $5`,
        [needle,arg("type"),arg("view"),arg("status"),page*25]);
      const [{ total }] = await query("select count(*)::int total from woodland.orders");
      return reply({ orders: me.role==="sales"?rows.slice(0,25).map(salesOrder):rows.slice(0,25), more: rows.length > 25,total });
    }
    if (action === "showroom_customers") {
      if(me.role==="sales"){
        if(needle.length<2)return reply({customers:[]});
        const rows=await query("select c.id,c.full_name from woodland.customers c where strpos(lower(c.full_name),lower($1))>0 and exists(select 1 from woodland.orders o where o.customer_id=c.id) order by c.full_name,c.id limit 25",[needle]);
        return reply({customers:rows.map(r=>({id:r.id,full_name:scrubContact(r.full_name)}))});
      }
      return reply({ customers: await query(`
        select id,full_name,phone from woodland.customers
        where strpos(lower(concat_ws(' ',full_name,phone)),lower($1))>0
          or (length(regexp_replace($1,'[^0-9]','','g'))>=3 and
            strpos(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),regexp_replace($1,'[^0-9]','','g'))>0)
        order by full_name,id limit 25`,[needle]) });
    }
    if (action === "showroom_stock") {
      if(me.role==="sales")return reply({items:await query("select id,item_code,name,status,selling_price_kes from woodland.ready_mades where status='Available' and source is distinct from 'dashboard_pilot_test' and strpos(lower(concat_ws(' ',item_code,name)),lower($1))>0 order by name,id limit 25",[needle])});
      return reply({ items: await query(`
        select id,item_code,name,status from woodland.ready_mades
        where status in ('Available','Reserved') and source is distinct from 'dashboard_pilot_test'
          and strpos(lower(concat_ws(' ',id,item_code,name)),lower($1))>0
        order by name,id limit 25`,[needle]) });
    }
    if (action === "showroom_staff") {
      
      const showroom_staff = await query("select code as id,display_name,staff_account_id=$1 as current from woodland.showroom_staff ss where ss.staff_account_id is null or exists(select 1 from woodland.staff_accounts sa where sa.id=ss.staff_account_id and sa.active) order by position",[me.id]);
      const staff = await query("select id,display_name from woodland.staff_accounts where active order by display_name,id");
      const unlinked=await query("select 'account:'||id::text as id,display_name,id=$1 as current from woodland.staff_accounts a where active and role in ('owner','manager','sales') and not exists(select 1 from woodland.showroom_staff ss where ss.staff_account_id=a.id) order by display_name,id",[me.id]);
      showroom_staff.push(...unlinked);
      return reply({ me:me.id, staff:me.role==="sales"?[]:staff, showroom_me:showroom_staff.find(person=>person.current)?.id, showroom_staff });
    }
    if (!idPattern.test(id)) return reply({error:"Select a valid record"},400);
    if (action === "showroom_stock_media") {
      if(me.role==="sales"){
        const [available]=await query("select 1 from woodland.ready_mades where id=$1 and status in ('Available','Reserved') and source is distinct from 'dashboard_pilot_test'",[id]);
        if(!available)return reply({error:"Stock item unavailable"},404);
      }
      const rows=await query("select id,object_path from woodland.ready_made_photos where ready_made_id=$1 order by created_at,id",[id]);
      if(!rows.length) return reply({photos:[]});
      const {data,error}=await storage("woodland-product-photos").createSignedUrls(rows.map(row=>row.object_path),120);
      if(error) return reply({error:"Stock photos are temporarily unavailable"},502);
      return reply({photos:data.map(item=>item.signedUrl).filter(Boolean)});
    }
    if (action === "showroom_order") {
      const [order] = await query(`
        select o.*, ${displayStatus} as display_status, exists(select 1 from woodland.order_payments p where p.id=o.initial_payment_id and p.order_id=o.id) as initial_payment_recorded,o.updated_at::text as version,c.full_name as customer_name,c.phone as customer_phone,
          m.item_code,b.verified_payments_kes,t.customer_transport_kes,payment.pending_payments_kes,
          coalesce(ss.display_name,s.display_name) as served_by_name,${confirmedTerms},
          (select coalesce(array_agg(distinct payment_method order by payment_method) filter (where payment_method is not null),array[]::text[]) from woodland.order_payments where order_id=o.id and verification_status in ('verified','pending')) as recorded_payment_methods,
          ${payable} as total_payable_kes,${payable}-b.verified_payments_kes as balance_kes,${recordedAmounts}
        from woodland.orders o left join woodland.customers c on c.id=o.customer_id
        left join woodland.ready_mades m on m.id=o.ready_made_id
        left join woodland.staff_accounts s on s.id=o.served_by
        left join woodland.showroom_staff ss on ss.code=o.showroom_staff_code
        ${orderAmounts} where o.id=$1 ${me.role==="sales"?"":"and o.sales_type is not null"}`,[id]);
      if (!order) return reply({error:"Order not found"},404);
      const attachments = await query("select id,kind,original_name from woodland.order_attachments where order_id=$1 order by created_at,id",[id]);
      const customer_updates=await query("select kind,state,reason_code,due_at,payment_id from woodland.customer_update_jobs where order_id=$1 order by created_at desc limit 40",[id]);
      if(me.role==="sales")return reply({order:salesOrder(order),attachments:attachments.map(({id,kind})=>({id,kind})),customer_updates:customer_updates.filter(x=>x.kind==="receipt").map(x=>({kind:x.kind,state:x.state}))});
      return reply({order,attachments,customer_updates});
    }
    if (action === "showroom_photo") {
      const [file] = await query("select object_path,kind from woodland.order_attachments where id=$1",[id]);
      if (!file) return reply({error:"Photo not found"},404);
      const {data,error} = await storage().createSignedUrl(file.object_path,120);
      if (error) return reply({error:"Photo unavailable"},502);
      return reply({url:data.signedUrl});
    }
  }

  if (req.method === "POST" && action === "showroom_quick_status") {
    if(me.role==="sales")return reply({error:"Manager access required for production or delivery status"},403);
    let payload;
    try { payload=await req.json(); } catch { return reply({error:"Invalid status data"},400); }
    if (!payload || !idPattern.test(payload.id) || typeof payload.version!=="string" ||
      !["received","pending","production","fabrication","ready","delivered"].includes(payload.stage))
      return reply({error:"Invalid order status request"},400);
    try {
      const [row]=await query("select woodland.quick_showroom_status($1,$2::text::jsonb) as result",[me.id,JSON.stringify({
        id:payload.id,version:payload.version,stage:payload.stage,delivery_confirmed:payload.delivery_confirmed===true
      })]);
      return reply(row.result);
    } catch(error) {
      if(error instanceof Error && "code" in error && error.code==="P0001")return reply({error:error.message},409);
      throw error;
    }
  }

  if(req.method==="POST" && action==="showroom_customer_updates"){
    if(!idPattern.test(id))return reply({error:"Select a valid order"},400);
    let payload;try{payload=await req.json();}catch{return reply({error:"Invalid request"},400);}
    if(typeof payload?.enabled!=="boolean"||typeof payload?.version!=="string")return reply({error:"Confirm the customer's WhatsApp permission"},400);
    if(me.role==="sales")return reply({error:"Ask a manager to change consent on a saved order"},403);
    try{const [row]=await query("select woodland.set_order_whatsapp_consent($1,$2,$3,$4) version",[me.id,id,payload.enabled,payload.version]);return reply(row);}
    catch(error){if((error as {code?:string}).code==="P0001")return reply({error:(error as Error).message},409);throw error;}
  }
  if (req.method === "POST" && action === "showroom_save") {
    let raw=await req.text();
    if (raw.length>24000) return reply({error:"Order details are too long"},413);
    let payload;
    try { payload=JSON.parse(raw); } catch { return reply({error:"Invalid order data"},400); }
    if (!payload || !idPattern.test(payload.id)) return reply({error:"Invalid order ID"},400);
    try {
      // Corrections to saved orders never call the payment or lifecycle RPC.
      if (payload.operation==="correct_customer_name" || payload.operation==="fabric_details") {
        if (!["owner","manager"].includes(me.role) && !(me.role==="sales"&&payload.operation==="fabric_details")) return reply({error:"Owner or manager access required"},403);
        if (typeof payload.version!=="string") return reply({error:"Reopen the order before editing"},400);
        if (payload.operation==="correct_customer_name") {
          const name=typeof payload.customer_name==="string"?payload.customer_name.trim():"";
          const previous=typeof payload.previous_name==="string"?payload.previous_name:"";
          if(name.length<2 || name.length>160 || !previous || previous.length>180)
            return reply({error:"Enter a customer name between 2 and 160 characters"},400);
          const [row]=await query(`with changed as (
            update woodland.customers c set full_name=$3,updated_at=clock_timestamp()
            from woodland.orders o where o.id=$1::uuid and o.updated_at::text=$2
              and o.customer_id=c.id and c.full_name=$4
              and exists(select 1 from woodland.staff_accounts where id=$5::uuid and active and role in ('owner','manager'))
            returning c.id,c.full_name
          ), audited as (
            insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
            select 'customer',id,'customer_name_corrected',$5::uuid,jsonb_build_object('order_id',$1::uuid,'previous_name',$4::text,'name',full_name)
            from changed returning entity_id
          ) select changed.* from changed join audited on changed.id=audited.entity_id`,[payload.id,payload.version,name,previous,me.id]);
          return row?reply(row):reply({error:"Customer or order changed. Reopen the order and try again."},409);
        }
        const trim=(value: unknown,max: number)=>typeof value==="string"&&value.trim().length<=max?value.trim():null;
        const colour=trim(payload.colour,120),code=trim(payload.fabric_code,120),source=trim(payload.fabric_source,180);
        if(typeof payload.fabric_required!=="boolean" || colour===null || code===null || source===null || (me.role==="sales"&&[colour,code,source].some(v=>scrubContact(v)!==v)))
          return reply({error:"Check the fabric details and field lengths"},400);
        const [row]=await query(`with changed as (
          update woodland.orders o set
            fabric_required=$3::boolean,
            fabric_code=case when $3::boolean then nullif($4::text,'') else null end,
            fabric_source=case when $3::boolean then nullif($5::text,'') else null end,
            customer_specifications=case when $6::text='' then coalesce(o.customer_specifications,'{}'::jsonb)-'colour'
              else jsonb_set(coalesce(o.customer_specifications,'{}'::jsonb),'{colour}',to_jsonb($6::text),true) end,
            updated_at=clock_timestamp()
          where o.id=$1::uuid and o.updated_at::text=$2 and o.sales_type is not null and o.sales_type<>'deferred'
            and lower(o.status) not in ('cancelled','delivered') and o.operational_status is distinct from 'delivered'
            and ($3::boolean or not coalesce(o.fabric_bought,false))
            and (not coalesce(o.fabric_bought,false) or exists(select 1 from woodland.staff_accounts where id=$7 and role in ('owner','manager')))
            and exists(select 1 from woodland.staff_accounts where id=$7::uuid and active and role in ('owner','manager','sales'))
          returning o.id,o.updated_at::text as version,o.fabric_required,o.fabric_code,o.fabric_source
        ), audited as (
          insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
          select 'order',id,'showroom_fabric_details',$7::uuid,jsonb_build_object('fabric_required',fabric_required,'fabric_code',fabric_code,'fabric_source',fabric_source,'colour',$6::text)
          from changed returning entity_id
        ) select changed.* from changed join audited on changed.id=audited.entity_id`,
          [payload.id,payload.version,payload.fabric_required,code,source,colour,me.id]);
        return row?reply(row):reply({error:"Order changed, is closed or fabric is already purchased. Reopen and try again."},409);
      }
      if(me.role==="sales"){
        if(payload.operation==="sales_edit"){
          const specs=salesEdit(payload);
          if(!specs)return reply({error:"Only furniture details can be edited by sales staff"},400);
          const [row]=await query(`with changed as (
            update woodland.orders o set customer_specifications=o.customer_specifications||$3::text::jsonb,updated_at=clock_timestamp()
            where o.id=$1 and o.updated_at::text=$2 and lower(o.status) not in ('cancelled','delivered')
              and o.operational_status is distinct from 'delivered'
              and exists(select 1 from woodland.staff_accounts where id=$4 and active and role='sales')
              and (coalesce(($3::text::jsonb->>'measurement_type'),o.customer_specifications->>'measurement_type','standard')<>'custom'
                or (length(trim(coalesce($3::text::jsonb->>'dimensions',o.customer_specifications->>'dimensions','')))>0
                and coalesce($3::text::jsonb->>'units',o.customer_specifications->>'units','') in ('cm','mm','m','in','ft')))
            returning id,updated_at::text as version
          ), audited as (insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details)
            select 'order',id,'sales_edit',$4,jsonb_build_object('fields', (select jsonb_agg(key) from jsonb_object_keys($3::text::jsonb) key)) from changed returning entity_id)
          select changed.* from changed join audited on changed.id=audited.entity_id`,[payload.id,payload.version,JSON.stringify(specs),me.id]);
          return row?reply(row):reply({error:"Order changed, is closed or the specifications are invalid. Reopen and try again."},409);
        }
        if(payload.operation!=="create")return reply({error:"Sales may create orders or edit permitted furniture details only"},403);
        if(!["custom","ready_made","repair","deferred"].includes(payload.sales_type))return reply({error:"Invalid sales type"},400);
        const data=salesCreate(payload,me.id);
        const selected=String(payload.showroom_staff_code||"");
        if(!selected)return reply({error:"Choose who served the customer"},400);
        if(selected.startsWith("account:")){
          const staffId=selected.slice(8);
          if(!idPattern.test(staffId))return reply({error:"Invalid staff member"},400);
          const [person]=await query("select id from woodland.staff_accounts where id=$1 and active and role in ('owner','manager','sales')",[staffId]);
          if(!person)return reply({error:"Choose an active showroom staff member"},400);
          data.served_by=person.id;
        }else{
          const [linked]=await query("select code from woodland.showroom_staff ss where code=$1 and (ss.staff_account_id is null or exists(select 1 from woodland.staff_accounts sa where sa.id=ss.staff_account_id and sa.active))",[selected]);
          if(!linked)return reply({error:"Choose an active showroom staff member"},400);
          data.showroom_staff_code=linked.code;
        }
        // A salesperson can select an available physical stock item but cannot change inventory status directly.
        if(data.sales_type==="ready_made"){
          if(!idPattern.test(data.ready_made_id||""))return reply({error:"Choose a valid stock item"},400);
          const [stock]=await query("select 1 from woodland.ready_mades where id=$1 and status='Available' and source is distinct from 'dashboard_pilot_test'",[data.ready_made_id]);
          if(!stock)return reply({error:"Stock is no longer available. Ask the manager."},409);
        }
        raw=JSON.stringify(data);
      }
      if(me.role!=="sales"&&typeof payload.showroom_staff_code==="string"&&payload.showroom_staff_code.startsWith("account:")){
        const staffId=payload.showroom_staff_code.slice(8);
        if(!idPattern.test(staffId))return reply({error:"Invalid staff member"},400);
        const [person]=await query("select id from woodland.staff_accounts where id=$1 and active and role in ('owner','manager','sales')",[staffId]);
        if(!person)return reply({error:"Choose an active showroom staff member"},400);
        delete payload.showroom_staff_code;payload.served_by=person.id;raw=JSON.stringify(payload);
      }
      const [row]=await query("select woodland.save_showroom_order_with_payment($1,$2::text::jsonb) as result",[me.id,raw]);
      return reply(row.result);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code==="P0001") return reply({error:error.message},409);
      if((error as {code?:string}).code==="42501")return reply({error:"This account cannot confirm or edit this order"},403);
      if (["22P02","22001","22003","22007","22008","23502","23503","23514"].includes(String((error as {code?: string})?.code))) {
        return reply({error:"Check the required customer, product, staff and order details"},400);
      }
      throw error;
    }
  }

  const stockUpload=action==="showroom_stock_upload";
  if (req.method === "POST" && (action === "showroom_upload" || stockUpload)) {
    if (!idPattern.test(id)) return reply({error:"Select a valid order"},400);
    if (Number(req.headers.get("content-length"))>4400000) return reply({error:"Maximum photo size is 4 MB"},413);
    const form = await req.formData();
    const file = form.get("photo");
    const kind = String(form.get("kind") || "");
    const attachment = String(form.get("attachment") || "");
    if (!(file instanceof File) || !Object.hasOwn(photos,file.type) || !file.size || file.size>4194304 ||
      (!stockUpload && !["inspiration","fabric","repair"].includes(kind)) || !idPattern.test(attachment || "")) {
      return reply({error:"Choose a JPG, PNG or WebP photo up to 4 MB"},400);
    }
    const header = new Uint8Array(await file.slice(0,12).arrayBuffer());
    const matches = (offset: number, bytes: number[]) => bytes.every((byte,index)=>header[offset+index]===byte);
    if (!(file.type==="image/jpeg" && matches(0,[255,216,255]) ||
          file.type==="image/png" && matches(0,[137,80,78,71,13,10,26,10]) ||
          file.type==="image/webp" && matches(0,[82,73,70,70]) && matches(8,[87,69,66,80]))) {
      return reply({error:"The photo content does not match its file type"},400);
    }
    if (stockUpload) {
      if(me.role==="sales")return reply({error:"Manager stock access required"},403);
      const [item]=await query("select id from woodland.ready_mades where id=$1",[id]);
      if(!item) return reply({error:"Stock item not found"},404);
    } else {
      const [order] = await query("select o.sales_type,o.status,o.operational_status,o.fabric_required,exists(select 1 from woodland.operations_change_audit a where a.entity_type='order' and a.entity_id=o.id and a.operation in ('showroom_create','showroom_edit') and a.staff_id=$2 and a.created_at>now()-interval '30 minutes') as just_saved from woodland.orders o where o.id=$1",[id,me.id]);
      const mayAddFabric=kind==="fabric" && ["owner","manager"].includes(me.role) &&
        order?.sales_type!=="deferred" && !["cancelled","delivered"].includes(String(order?.status).toLowerCase()) &&
        order?.operational_status!=="delivered" && order?.fabric_required===true;
      if (!order?.sales_type || (me.role==="sales" && (["cancelled","delivered"].includes(String(order.status).toLowerCase()) || order.operational_status==="delivered")) || (me.role!=="sales"&&order.status!=="draft"&&!order.just_saved&&!mayAddFabric) ||
          (kind==="repair" && order.sales_type!=="repair") || (kind==="fabric" && !order.fabric_required)) {
        return reply({error:"This order does not accept that photo"},409);
      }
    }
    const objectPath = (stockUpload?"ready-mades/":"")+id+"/"+attachment+"."+photos[file.type];
    if(stockUpload) {
      const [existing]=await query("select ready_made_id,object_path,uploaded_by from woodland.ready_made_photos where id=$1",[attachment]);
      if(existing) {
        if(existing.ready_made_id===id && existing.object_path===objectPath && existing.uploaded_by===me.id) return reply({id:attachment});
        return reply({error:"Attachment already exists"},409);
      }
    }
    const bucket=storage(stockUpload?"woodland-product-photos":photoBucket);
    const {error} = await bucket.upload(objectPath,file,{contentType:file.type,upsert:false});
    if (error && !["409","Duplicate"].includes(String(("statusCode" in error ? error.statusCode : undefined) ?? ("status" in error ? error.status : undefined)))) return reply({error:"Photo could not be uploaded"},502);
    try {
      const rows=stockUpload?await query(
        "insert into woodland.ready_made_photos(id,ready_made_id,object_path,uploaded_by) values($1,$2,$3,$4) on conflict(id) do nothing returning id",
        [attachment,id,objectPath,me.id]):await query(`
        insert into woodland.order_attachments(id,order_id,kind,object_path,original_name,uploaded_by)
        values($1,$2,$3,$4,$5,$6) on conflict(id) do nothing returning id`,
        [attachment,id,kind,objectPath,file.name.slice(0,180),me.id]);
      if (!rows.length) {
        const [existing]=stockUpload?await query("select id from woodland.ready_made_photos where id=$1 and ready_made_id=$2 and object_path=$3 and uploaded_by=$4",
          [attachment,id,objectPath,me.id]):await query("select id from woodland.order_attachments where id=$1 and order_id=$2 and kind=$3 and object_path=$4 and uploaded_by=$5",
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

