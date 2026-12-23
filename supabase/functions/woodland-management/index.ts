import { salesMayUse, scrubContact } from "./sales-access.ts";
import { acceptanceQuery, phase2, phase2FinanceEnabled, manualPaymentsEnabled, receiptDeliveryUpdate } from "./phase2.ts";
import { customerUpdateWorker, customerUpdateResult } from "./customer-updates.ts";
import { showroom } from "./showroom.ts";
import { finance } from "./finance.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import postgres from "npm:postgres@3.4.7";
const BASE=Deno.env.get("SUPABASE_URL")||"";
const PUB=Deno.env.get("SUPABASE_PUBLISHABLE_KEY")||Deno.env.get("SUPABASE_ANON_KEY")||"";
const CONNECTION=Deno.env.get("SUPABASE_DB_URL")||"";
const leadConversionEnabled=Deno.env.get("WOODLAND_LEAD_CONVERSION_ENABLED")==="true";
const showroomOperationsEnabled=Deno.env.get("WOODLAND_SHOWROOM_OPERATIONS_ENABLED")!=="false";
const financeFoundationEnabled=Deno.env.get("WOODLAND_FINANCE_FOUNDATION_ENABLED")==="true";
const operationalTrackingEnabled=Deno.env.get("WOODLAND_OPERATIONAL_TRACKING_ENABLED")==="true";
const sql=CONNECTION?postgres(CONNECTION,{prepare:false,max:1,idle_timeout:10}):null;
const html="<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Woodland Management</title><style>body{font:15px system-ui;background:#f3f6f3;color:#18362a;margin:0}main{max-width:1100px;margin:auto;padding:24px}.panel{padding:20px;background:white;border:1px solid #dbe3de;border-radius:12px;margin:14px 0}.top{display:flex;justify-content:space-between;align-items:center}h1{font-size:24px}button{cursor:pointer;border:1px solid #b9c9be;background:#fff;border-radius:8px;padding:10px 14px;margin:4px;color:#18362a}button.on,button.primary{background:#205c44;color:#fff}input,select,textarea{display:block;width:100%;box-sizing:border-box;margin:9px 0;padding:11px;border:1px solid #c0ccc2;border-radius:8px;font:inherit}.hide{display:none}.muted{font-size:13px;color:#64766c}.alert{background:#fff5df;padding:12px;border-radius:8px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.item{border:1px solid #e1e8e3;border-radius:10px;padding:13px;margin:8px 0}.msg{border-left:3px solid #46735f;padding:10px;margin:7px 0;white-space:pre-wrap}.counts{display:flex;gap:20px}.counts b{font-size:30px}@media(max-width:700px){.grid{grid-template-columns:1fr}.top{display:block}}</style></head><body><main><div class=\"top\"><div><h1>Woodland Management</h1><div class=\"muted\">Private staff dashboard • Phase 1</div></div><button id=\"logout\" class=\"hide\">Sign out</button></div><section id=\"login\" class=\"panel\"><h2>Staff sign in</h2><p class=\"muted\">Access is limited to authorised Woodland staff accounts.</p><input id=\"email\" type=\"email\" placeholder=\"Email\"><input id=\"password\" type=\"password\" placeholder=\"Password\"><button id=\"signin\" class=\"primary\">Sign in</button><button id=\"register\" type=\"button\">Create staff login</button><p class=\"muted\">Use your approved staff email and create your own password (at least 12 characters). You may be asked to verify your email before signing in.</p><p id=\"authmsg\"></p></section><section id=\"app\" class=\"hide\"><p class=\"alert\">Customer-facing AI and WhatsApp replies remain off. Messages composed here are saved as drafts, not sent.</p><nav><button class=\"on\" data-tab=\"overview\">Overview</button><button data-tab=\"handoffs\">Needs attention</button><button data-tab=\"products\">Products</button></nav><section class=\"panel tab\" id=\"overview\"><h2>Business overview</h2><div class=\"counts\"><p>Products<br><b id=\"pc\">0</b></p><p>Leads<br><b id=\"lc\">0</b></p><p>Open handoffs<br><b id=\"hc\">0</b></p></div></section><section class=\"panel tab hide\" id=\"handoffs\"><h2>Needs attention</h2><div class=\"grid\"><div id=\"handofflist\"></div><div><h3 id=\"chatname\">Select a customer</h3><div id=\"messages\"></div><div id=\"replybox\" class=\"hide\"><textarea id=\"reply\" placeholder=\"Draft a reply\"></textarea><button id=\"draft\">Save draft, do not send</button></div></div></div></section><section class=\"panel tab hide\" id=\"products\"><h2>Product catalogue</h2><div class=\"grid\"><div id=\"productlist\"></div><form id=\"addproduct\"><h3>Add draft product</h3><input id=\"pname\" required placeholder=\"Product name\"><input id=\"pcategory\" placeholder=\"Category\"><textarea id=\"pdescription\" placeholder=\"Description\"></textarea><input id=\"pprice\" type=\"number\" min=\"0\" step=\".01\" placeholder=\"Starting price KES (optional)\"><select id=\"pavail\"><option value=\"unverified\">Not verified</option><option value=\"available\">Available</option><option value=\"made_to_order\">Made to order</option><option value=\"unavailable\">Unavailable</option></select><label>Product photos (JPG, PNG or WebP, up to 5 MB each)</label><input id=\"pphotos\" type=\"file\" accept=\"image/jpeg,image/png,image/webp\" multiple><button class=\"primary\">Save product draft</button><p class=\"muted\">Product stays invisible to AI until reviewed and approved. Image uploads are not yet configured.</p></form></div></section><p id=\"status\"></p></section></main><script type=\"module\">import{createClient}from'https://esm.sh/@supabase/supabase-js@2.57.0';const config=__PUBLIC_CONFIG__,sb=createClient(config.url,config.key),$=id=>document.getElementById(id);let current=null,staffRole='',editingProductId=null;function label(t){const e=document.createElement('p');e.textContent=t;return e}async function api(action,data){const {data:{session}}=await sb.auth.getSession();if(!session)throw Error('Sign in first');const u=new URL(location.href);const chunks=action.split('&');u.searchParams.set('action',chunks[0]);if(chunks.length>1){const kv=chunks[1].split('=');u.searchParams.set(kv[0],decodeURIComponent(kv[1]||''))}const r=await fetch(u,{method:data?'POST':'GET',headers:{'Authorization':'Bearer '+session.access_token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const j=await r.json();if(!r.ok)throw Error(j.error||'Request failed');return j}async function uploadPhoto(productId,file){const {data:{session}}=await sb.auth.getSession();if(!session)throw Error('Sign in required');const form=new FormData();form.append('product_id',productId);form.append('photo',file);const u=new URL(location.href);u.searchParams.set('action','upload_photo');const r=await fetch(u,{method:'POST',headers:{Authorization:'Bearer '+session.access_token},body:form});const j=await r.json();if(!r.ok)throw Error(j.error||'Photo upload failed');return j}async function refresh(){try{const d=await api('overview');staffRole=d.role||'';$('pc').textContent=d.products;$('lc').textContent=d.leads;$('hc').textContent=d.handoffs;$('login').classList.add('hide');$('app').classList.remove('hide');$('logout').classList.remove('hide');await Promise.all([showHandoffs(),showProducts()])}catch(e){$('authmsg').textContent=e.message}}async function showHandoffs(){const d=await api('handoffs');$('handofflist').replaceChildren();for(const h of d.handoffs){const e=document.createElement('div');e.className='item';e.append(label((h.customer_name||'Customer')+' • '+h.control_state),label(h.reason));const b=document.createElement('button');b.textContent='Open';b.onclick=()=>conversation(h);e.append(b);$('handofflist').append(e)}if(!d.handoffs.length)$('handofflist').append(label('No pending handoffs'))}async function conversation(h){current=h;const d=await api('conversation&id='+encodeURIComponent(h.conversation_id));$('chatname').textContent=h.customer_name||'Customer';$('messages').replaceChildren();for(const m of d.messages){const e=document.createElement('div');e.className='msg';e.textContent=m.direction+': '+(m.message_text||'');$('messages').append(e)}for(const m of d.drafts){$('messages').append(label('DRAFT (unsent): '+m.body))}if(h.control_state!=='human_handling'){const b=document.createElement('button');b.className='primary';b.textContent='Take over';b.onclick=async()=>{await api('takeover',{conversation_id:h.conversation_id});$('status').textContent='Human takeover saved. AI paused.';await conversation({...h,control_state:'human_handling'});await showHandoffs()};$('messages').prepend(b)}$('replybox').classList.remove('hide')}async function showProducts(){const d=await api('products');$('productlist').replaceChildren();for(const p of d.products){const e=document.createElement('div');e.className='item';e.append(label(p.name),label((p.catalog_approved?'Approved':'Draft')+' • '+p.availability+' • '+(p.image_urls||[]).length+' photo(s)'));if(!p.catalog_approved&&staffRole==='owner'){const a=document.createElement('button');a.textContent='Approve for AI';a.onclick=async()=>{if(!confirm('Approve this product, price and photographs for customer-facing AI use?'))return;try{await api('approve_product',{product_id:p.id});$('status').textContent='Product approved';await showProducts()}catch(x){$('status').textContent=x.message}};e.append(a)}const edit=document.createElement('button');edit.textContent='Edit';edit.onclick=()=>{editingProductId=p.id;$('pname').value=p.name;$('pcategory').value=p.category||'';$('pdescription').value=p.description||'';$('pprice').value=p.starting_price_kes||'';$('pavail').value=p.availability;$('status').textContent='Editing '+p.name+'. Saving changes will require fresh approval.';window.scrollTo({top:0,behavior:'smooth'})};e.append(edit);$('productlist').append(e)}if(!d.products.length)$('productlist').append(label('No products yet'))}document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{document.querySelectorAll('nav button').forEach(x=>x.classList.remove('on'));b.classList.add('on');document.querySelectorAll('.tab').forEach(x=>x.classList.add('hide'));$(b.dataset.tab).classList.remove('hide')});$('signin').onclick=async()=>{const {error}=await sb.auth.signInWithPassword({email:$('email').value,password:$('password').value});if(error){$('authmsg').textContent=error.message;return}await refresh()};$('register').onclick=async()=>{const email=$('email').value.trim().toLowerCase(),password=$('password').value;if(!email||password.length<12){$('authmsg').textContent='Enter your approved staff email and a password of at least 12 characters.';return}const {error}=await sb.auth.signUp({email,password,options:{emailRedirectTo:location.origin}});$('authmsg').textContent=error?error.message:'Registration requested. Check your email for a verification link, then return here and sign in. If you already have an account, use Sign in.'};$('logout').onclick=async()=>{await sb.auth.signOut();location.reload()};$('draft').onclick=async()=>{if(!current)return;try{await api('save_draft',{conversation_id:current.conversation_id,body:$('reply').value});$('reply').value='';$('status').textContent='Saved as draft, not sent';await conversation(current)}catch(e){$('status').textContent=e.message}};$('addproduct').onsubmit=async e=>{e.preventDefault();try{const photos=Array.from($('pphotos').files);const payload={name:$('pname').value,category:$('pcategory').value,description:$('pdescription').value,starting_price_kes:$('pprice').value||null,availability:$('pavail').value};if(editingProductId)payload.product_id=editingProductId;const saved=await api(editingProductId?'update_product':'create_product',payload);for(const photo of photos)await uploadPhoto(saved.id,photo);editingProductId=null;e.target.reset();$('status').textContent='Saved product draft with '+photos.length+' new photo(s). Review required before AI visibility.';await refresh()}catch(e){$('status').textContent=e.message}};if((await sb.auth.getSession()).data.session)refresh();</script></body></html>";
const reply=(o,s=200)=>Response.json(o,{status:s,headers:{"Cache-Control":"no-store"}});
async function query(q,params=[]){return await sql.unsafe(q,params);}
function photoList(value) {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return []; }
  }
  return Array.isArray(value)
    ? value.filter(item => typeof item === "string" && item.trim()).map(item => item.trim())
    : [];
}

async function cataloguePhotos(rows, sales=false) {
  const products = rows.map(row => ({
    ...row,
    ...(sales?{name:scrubContact(row.name),description:scrubContact(row.description),category:scrubContact(row.category)}:{}),
    image_urls: photoList(row.image_urls),
    published_image_urls: row.catalog_approved ? photoList(row.published_image_urls) : [],
    preview_image_urls: [] as (string | null)[],
  }));
  const draftPaths = new Set<string>();
  for (const product of products) {
    if (product.catalog_approved) continue;
    for (const path of product.image_urls) {
      if (path.startsWith(product.id + "/") && !/[\\?#]/.test(path) &&
          !path.split("/").some(segment => !segment || segment === "." || segment === "..")) {
        draftPaths.add(path);
      }
    }
  }
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key || !draftPaths.size) return products;
  const service = createClient(BASE, key, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const { data } = await service.storage.from("woodland-product-photos")
      .createSignedUrls([...draftPaths], 600);
    const byPath=new Map((data||[]).filter(result=>result.signedUrl).map(result=>[result.path,result.signedUrl]));
    for(const product of products) {
      if(!product.catalog_approved) product.preview_image_urls=product.image_urls.map(path=>byPath.get(path)??null);
    }
  } catch {
    // Keep the catalogue available if private photo signing is temporarily unavailable.
  }
  return products;
}

Deno.serve(async(req)=>{
  try {
    const u=new URL(req.url),action=u.searchParams.get("action");
    if(req.method==="GET"&&!action){
      return Response.redirect("https://woodland-management-dashboard.vercel.app/",302);
    }
    if(!sql||!BASE||!PUB)return reply({error:"Dashboard backend unavailable"},503);
    if(action==="customer_update_result")return await customerUpdateResult(req,query,reply,BASE);
    if(action==="customer_update_worker")return await customerUpdateWorker(req,query,reply,BASE);
    if(action==="phase2_delivery_update")return await receiptDeliveryUpdate(req,query,reply,BASE);
    if(action==="phase2_qa_delivery_update"){
      const [scope]=await query("select 1 from woodland_qa.release_control where singleton and enabled and expires_at>clock_timestamp()");
      if(!scope)return reply({error:"Acceptance is disabled"},503);
      return await receiptDeliveryUpdate(req,acceptanceQuery(query),reply,BASE,true);
    }
    const token=(req.headers.get("Authorization")||"").replace(/^Bearer /,"");
    if(!token)return reply({error:"Sign in required"},401);
    const sb=createClient(BASE,PUB,{auth:{persistSession:false,autoRefreshToken:false}});
    const auth=await sb.auth.getUser(token);
    const user=auth.data.user;
    if(auth.error||!user||!user.email_confirmed_at)return reply({error:"Verified account required"},401);
    const staff=await query("update woodland.staff_accounts set auth_user_id=$1 where auth_user_id is null and lower(email)=lower($2) and active=true returning id,display_name,role",[user.id,user.email]);
    if(!staff.length) {
      const existing=await query("select id,display_name,role from woodland.staff_accounts where auth_user_id=$1 and lower(email)=lower($2) and active=true limit 1",[user.id,user.email]);
      staff.push(...existing);
    }
    if(!staff.length)return reply({error:"Account not authorised for Woodland staff access"},403);
    const me=staff[0];
    if(action?.startsWith("finance_"))return await finance(req,u,me,query,reply,financeFoundationEnabled);
    if(me.role==="sales"&&!salesMayUse(req.method,action))return reply({error:"This action requires manager or owner access"},403);
    if(action==="sales_profiles"){
      if(me.role!=="owner")return reply({error:"Owner access required"},403);
      if(req.method==="GET")return reply({profiles:await query("select id,email,display_name,active,auth_user_id is not null as linked from woodland.staff_accounts where role='sales' order by display_name")});
      if(req.method!=="POST")return reply({error:"Method not allowed"},405);
      const b=await req.json();
      if(b.operation==="create"){
        const email=String(b.email||"").trim().toLowerCase(),name=String(b.display_name||"").trim();
        if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||name.length<2||name.length>100)return reply({error:"Enter a valid name and email"},400);
        const [created]=await query("insert into woodland.staff_accounts(email,display_name,role,active) select $1,$2,'sales',true where not exists(select 1 from woodland.staff_accounts where lower(email)=$1) on conflict(email) do nothing returning id",[email,name]);
        if(!created)return reply({error:"An account already exists for this email"},409);
        return reply(created);
      }
      if(b.operation==="set_active"&&typeof b.active==="boolean"&&/^[0-9a-f-]{36}$/i.test(String(b.id||""))){
        const [changed]=await query("update woodland.staff_accounts set active=$2 where id=$1::uuid and role='sales' returning id",[b.id,b.active]);
        return changed?reply(changed):reply({error:"Sales profile not found"},404);
      }
      return reply({error:"Invalid sales profile action"},400);
    }
    if(action?.startsWith("phase2_qa_")){
      const [scope]=await query(`select c.recipient,c.order_id from woodland_qa.release_control c
        join woodland_qa.staff_accounts a on a.id=$1
        where c.singleton and c.enabled and c.expires_at>clock_timestamp()`,[me.id]);
      if(!scope)return reply({error:"TEST acceptance access is disabled or unauthorized"},403);
      if(action==="phase2_qa_order" && req.method==="GET"){
        const [order]=await query(`select o.id,o.external_order_id,o.confirmed_at,o.status,o.updated_at::text as version,
          c.phone as customer_phone,o.quoted_total_kes,o.transport_amount_kes,o.transport_agreement,
          coalesce((select sum(amount_kes) from woodland_qa.order_payments where order_id=o.id and verification_status='verified'),0) as verified
          from woodland_qa.orders o join woodland_qa.customers c on c.id=o.customer_id where o.id=$1`,[scope.order_id]);
        if(!order)return reply({error:"TEST fixture unavailable"},404);
        return reply({order});
      }
      const subAction=action.replace("phase2_qa_","phase2_");
      if(!["phase2_history","phase2_payment","phase2_finalize_terms","phase2_issue","phase2_download","phase2_send"].includes(subAction))
        return reply({error:"Unknown TEST acceptance action"},404);
      return await phase2(req,u,subAction,me,acceptanceQuery(query),reply,BASE,{recipient:scope.recipient,orderId:scope.order_id});
    }
    const phase2Enabled=await phase2FinanceEnabled(BASE,query);
    if(action?.startsWith("phase2_"))return await phase2(req,u,action,me,query,reply,BASE);
    if(action?.startsWith("showroom_")){
      if(!showroomOperationsEnabled)
        return reply({error:"Showroom Orders is temporarily unavailable"},503);
      return await showroom(req,u,action,me,query,reply,BASE);
    }
    if(req.method==="GET"&&action==="overview"){
      if(me.role==="sales"){
        const [counts]=await query("select (select count(*) from woodland.products)::int products,(select count(*) from woodland.orders)::int orders,(select count(*) from woodland.ready_mades where status='Available' and source is distinct from 'dashboard_pilot_test')::int available_stock");
        return reply({...counts,display_name:me.display_name,role:me.role,phase2_finance_enabled:phase2Enabled,showroom_manual_payments_enabled:await manualPaymentsEnabled(BASE,query),showroom_orders_enabled:showroomOperationsEnabled});
      }
      // orders counts every order type (custom, ready-made, deferred, repair); the legacy list only held untyped orders.
      const x=await query("select (select count(*) from woodland.products)::int products,(select count(*) from woodland.leads)::int leads,(select count(*) from woodland.handoff_requests where request_status in ('pending','acknowledged'))::int handoffs,(select count(*) from woodland.orders)::int orders,(select count(*) from woodland.orders where confirmed_at is not null and cancelled_at is null)::int confirmed_orders");
      let financeAccess=false;
      if(financeFoundationEnabled&&["owner","manager"].includes(me.role)){
        try{const [g]=await query("select woodland_finance.has_access($1::uuid) ok",[me.id]);financeAccess=g?.ok===true;}catch{financeAccess=false;}
      }
      return reply({...x[0],role:me.role,finance_foundation_enabled:financeAccess,phase2_finance_enabled:phase2Enabled,showroom_manual_payments_enabled:await manualPaymentsEnabled(BASE,query),showroom_orders_enabled:showroomOperationsEnabled && ["owner","manager","sales"].includes(me.role)});
    }
    if(req.method==="GET"&&action==="handoffs"){
      const rows=await query("select h.id handoff_id,c.id conversation_id,l.customer_name,c.whatsapp_jid,c.control_state,h.reason,h.assigned_to,h.created_at from woodland.handoff_requests h join woodland.conversations c on c.id=h.conversation_id join woodland.leads l on l.id=c.lead_id where h.request_status in ('pending','acknowledged') order by h.created_at desc limit 60");
      return reply({handoffs:rows});
    }
    if(req.method==="GET"&&action==="product_photos"){
      const id=u.searchParams.get("id")||"";
      if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))return reply({error:"Select a valid product"},400);
      const rows=await query("select id,image_urls,published_image_urls,catalog_approved from woodland.products where id=$1",[id]);
      if(!rows.length)return reply({error:"Product not found"},404);
      const [product]=await cataloguePhotos(rows);
      const urls=product.catalog_approved?product.published_image_urls:product.preview_image_urls;
      if(!urls.some(Boolean))return reply({error:"Product photos are temporarily unavailable"},503);
      return reply({urls});
    }
    if(req.method==="GET"&&["products","product_detail"].includes(action||"")){
      const columns="p.id,p.name,p.category,p.description,p.starting_price_kes,p.availability,p.image_urls,p.published_image_urls,p.catalog_approved,p.ai_visible,p.updated_at::text as version";
      if(action==="product_detail"){
        const pid=u.searchParams.get("id")||"";
        if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(pid))return reply({error:"Invalid product"},400);
        const rows=await query("select "+columns+" from woodland.products p where p.id=$1::uuid",[pid]);
        if(!rows.length)return reply({error:"Product not found"},404);
        return reply({product:(await cataloguePhotos(rows,me.role==="sales"))[0]});
      }
      if(!u.searchParams.has("page")){
        const rows=await query("select "+columns+" from woodland.products p order by p.updated_at desc,p.id desc limit 100");
        return reply({products:await cataloguePhotos(rows,me.role==="sales")});
      }
      const page=Number(u.searchParams.get("page"));
      const filter=u.searchParams.get("filter")||"all";
      if(!Number.isSafeInteger(page)||page<1||page>100000||
        !["all","draft","approved","available","sold","unverified"].includes(filter)){
        return reply({error:"Invalid catalogue page or filter"},400);
      }
      const search=(u.searchParams.get("q")||"").trim().slice(0,100).toLowerCase();
      const sold="exists(select 1 from woodland.ready_mades s where s.product_id=p.id and s.status='Sold') and not exists(select 1 from woodland.ready_mades s where s.product_id=p.id and s.status in ('Available','Reserved'))";
      const category=(u.searchParams.get("category")||"all").trim().toLowerCase().slice(0,100);
      const categoryExpr="case when lower(trim(coalesce(p.category,''))) in ('bed','box bed') then 'bed' when lower(trim(coalesce(p.category,''))) in ('sofa','living room sofa sets') then 'sofa' when lower(trim(coalesce(p.category,'')))='' then 'uncategorised' else lower(trim(p.category)) end";
      const condition=`($1::text='' or strpos(lower(concat_ws(' ',p.name,p.category,p.description)), $1::text)>0) and
        case $2::text
          when 'draft' then not p.catalog_approved
          when 'approved' then p.catalog_approved
          when 'available' then p.availability='available' and not (${sold})
          when 'sold' then ${sold}
          when 'unverified' then p.availability='unverified'
          else true
        end and ($3::text='all' or ${categoryExpr}=$3::text)`;
      const rows=await query(`select ${columns} from woodland.products p where ${condition} order by p.updated_at desc,p.id desc limit 25 offset $4::integer`,[search,filter,category,(page-1)*24]);
      const [counts]=await query("select count(*)::int as total,count(*) filter(where not catalog_approved)::int as drafts from woodland.products");
      const [matched]=await query(`select count(*)::int as total from woodland.products p where ${condition}`,[search,filter,category]);
      const categories=await query(`select ${categoryExpr} as category,count(*)::int as total from woodland.products p group by 1 order by 1`);
      return reply({products:await cataloguePhotos(rows.slice(0,24),me.role==="sales"),page,has_more:rows.length>24,draft_count:Number(counts?.drafts??0),total_count:counts.total,matched_count:matched.total,category_counts:categories});
    }
    if(req.method==="GET"&&action==="ready_mades"){
      if(me.role==="sales"){
        const rows=await query("select id,item_code,name,colour,status,selling_price_kes,(select count(*)::int from woodland.ready_made_photos a where a.ready_made_id=r.id) photo_count from woodland.ready_mades r where status in ('Available','Reserved') and source is distinct from 'dashboard_pilot_test' order by name,id");
        return reply({ready_mades:rows.map(r=>({...r,name:scrubContact(r.name),colour:scrubContact(r.colour)}))});
      }
      const rows=await query("select id,item_code,airtable_record_id,name,colour,status,selling_price_kes,date_added,date_sold,reservation_reference,source,updated_at,(select count(*)::int from woodland.ready_made_photos a where a.ready_made_id=r.id) photo_count from woodland.ready_mades r order by updated_at desc limit 100");
      return reply({ready_mades:rows});
    }
    if(req.method==="GET"&&action==="orders"){
      const rows=await query("select o.id,o.customer_id,c.full_name customer_name,o.lead_id,o.product_id,o.external_order_id,o.status,o.created_at,o.updated_at::text as updated_at,o.delivery_date,o.customer_specifications,o.confirmed_at,o.confirmed_by,o.cancelled_at,o.cancellation_reason, b.total_price_kes,b.verified_payments_kes,b.balance_kes,b.pending_payment_records from woodland.orders o join woodland.verified_order_balances b on b.order_id=o.id left join woodland.customers c on c.id=o.customer_id where o.sales_type is null order by o.created_at desc limit 100");
      return reply({orders:rows});
    }
    // Operational screens show current authoritative Supabase records only.
    // Historical Airtable data remains outside this API until reconciliation and cutover.
    if(req.method==="POST"&&action==="convert_lead"){
      if(!leadConversionEnabled)return reply({error:"Lead conversion is unavailable"},503);
      if(!["owner","manager"].includes(me.role))return reply({error:"Lead conversion requires an owner or manager"},403);
      const body=await req.json();
      const lead=body?.lead_id;
      if(typeof lead!=="string"||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(lead))return reply({error:"Select a valid lead"},400);
      try{
        const [converted]=await query("select woodland.convert_lead_to_customer($1::uuid,$2::uuid) as customer_id",[me.id,lead]);
        return reply({customer_id:converted.customer_id});
      }catch(error){
        if(error.code==="42501")return reply({error:"Lead conversion requires an owner or manager"},403);
        if(error.code==="P0002")return reply({error:"Lead not found"},404);
        if(error.code==="22023")return reply({error:"The lead needs a valid contact number and a customer name for a new record"},422);
        if(error.code==="P0001")return reply({error:"Multiple customer records match this phone number. Review the matches before converting."},409);
        throw error;
      }
    }
    if(req.method==="GET"&&action==="customers_leads"){
      const [leads,customers]=await Promise.all([
        query("select id,customer_name,phone_e164,stage,source,assigned_to,first_message,created_at,updated_at"+(leadConversionEnabled?",customer_id":"")+" from woodland.leads order by updated_at desc limit 100"),
        query("select id,full_name,phone,email,notes,source,created_at,updated_at::text as updated_at from woodland.customers order by updated_at desc limit 100")
      ]);
      return reply({records:leads,customers,scope:"supabase_live",historical_migrated:false,mode:"customer_edit_leads_read_only",lead_conversion_enabled:leadConversionEnabled});
    }
    if(req.method==="GET"&&action==="payments_receipts"){
      if(phase2Enabled && !["owner","manager"].includes(me.role))return reply({error:"Owner or Manager access required"},403);
      if(!["owner","manager","accounts"].includes(me.role))return reply({error:"Financial records require an authorized finance or manager role"},403);
      const payments=await query("select p.id,p.order_id,o.external_order_id,p.external_payment_reference,p.payment_method,p.amount_kes,p.payment_date,p.verification_status,p.verified_at,p.notes,p.created_at from woodland.order_payments p left join woodland.orders o on o.id=p.order_id"+(phase2Enabled?" where p.recorded_by is null":"")+" order by p.created_at desc limit 100");
      const receipts=await query("select r.id,r.order_id,o.external_order_id,r.receipt_number,r.status,r.document_url,r.document_provider,r.generated_at,r.created_at from woodland.receipts r left join woodland.orders o on o.id=r.order_id"+(phase2Enabled?" where r.phase2_snapshot is null":"")+" order by r.created_at desc limit 100");
      return reply({payments,receipts,scope:"supabase_live",historical_migrated:false,mode:"read_only"});
    }
    if(req.method==="GET"&&action==="production"){
      const rows=await query("select s.id,s.order_id,o.external_order_id,s.step_name,s.sort_order,s.status,s.target_date,s.completed_at,s.notes,s.updated_at from woodland.production_steps s left join woodland.orders o on o.id=s.order_id order by s.updated_at desc limit 100");
      return reply({records:rows,scope:"supabase_live",historical_migrated:false,mode:"read_only"});
    }
    if(req.method==="GET"&&action==="operations_order_options"){
      if(!operationalTrackingEnabled)return reply({error:"Operational tracking is unavailable"},503);
      const mode=u.searchParams.get("mode");
      if(mode!=="fundi"&&mode!=="delivery")return reply({error:"Select a module"},400);
      const roles=mode==="fundi"?["owner","manager","production"]:["owner","manager"];
      if(!roles.includes(me.role))return reply({error:"Staff permission required"},403);
      const orders=await query("select id,coalesce(external_order_id,id::text) as name,updated_at::text as version from woodland.orders where status in ('confirmed','Received','In Production') or ($1::boolean and status='Ready') order by updated_at desc limit 100",[mode==="delivery"]);
      const steps=mode==="fundi" ? await query("select s.id,s.order_id,s.step_name as name from woodland.production_steps s join woodland.orders o on o.id=s.order_id where s.status <> 'completed' and o.status in ('confirmed','Received','In Production') order by s.updated_at desc limit 500") : [];
      return reply({orders,steps});
    }
    if(req.method==="POST"&&["register_fundi","update_fundi_assignment_status"].includes(action)){
      if(!operationalTrackingEnabled)return reply({error:"Operational tracking is unavailable"},503);
      if(!["owner","manager"].includes(me.role))return reply({error:"Staff permission required"},403);
      const b=await req.json();
      const uuid=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
      try{
        if(action==="register_fundi"){
          if(!uuid(b.request_id)||typeof b.name!=="string"||typeof b.specialization!=="string"||(b.phone!=null&&typeof b.phone!=="string"))return reply({error:"Check fundi details"},400);
          const [saved]=await query("select woodland.register_fundi($1::uuid,$2::uuid,$3,$4,$5) as id",[me.id,b.request_id,b.name,b.specialization,b.phone??null]);
          return reply(saved);
        }
        if(!uuid(b.assignment_id)||typeof b.expected!=="string"||typeof b.status!=="string")return reply({error:"Check assignment status"},400);
        const [saved]=await query("select woodland.update_fundi_assignment_status($1::uuid,$2::uuid,$3,$4) as id",[me.id,b.assignment_id,b.expected,b.status]);
        return reply(saved);
      }catch(error){
        if(error.code==="42501")return reply({error:"Staff permission required"},403);
        if(error.code==="22023")return reply({error:"Check the required details or status"},422);
        if(error.code==="P0001")return reply({error:"Record changed or request conflicts. Refresh and check."},409);
        throw error;
      }
    }
    if(req.method==="POST"&&["assign_fundi","schedule_order_delivery"].includes(action)){
      if(!operationalTrackingEnabled)return reply({error:"Operational tracking is unavailable"},503);
      const fundi=action==="assign_fundi";
      if(!(fundi?["owner","manager","production"]:["owner","manager"]).includes(me.role))return reply({error:"Staff permission required"},403);
      const body=await req.json();
      const isUuid=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
      if(!isUuid(body?.order_id))return reply({error:"Select a valid order"},400);
      try {
        if(fundi){
          if(!isUuid(body.request_id)||(body.step_id!=null&&!isUuid(body.step_id)))return reply({error:"Invalid assignment or production step"},400);
          const worker=typeof body.worker==="string" ? body.worker.trim().slice(0,161) : "";
          const responsibility=typeof body.responsibility==="string" ? body.responsibility.trim().slice(0,201) : "";
          if(body.fundi_id!=null&&!isUuid(body.fundi_id))return reply({error:"Choose a valid fundi"},400);
          const [saved]=body.fundi_id
            ? await query("select woodland.assign_registered_fundi($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6::uuid) as id",[me.id,body.request_id,body.order_id,body.fundi_id,responsibility,body.step_id??null])
            : await query("select woodland.assign_fundi($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::uuid) as id",[me.id,body.request_id,body.order_id,worker,responsibility,body.step_id??null]);
          return reply(saved);
        }
        if(typeof body.version!=="string"||body.version.length>48||typeof body.scheduled_at!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}\+03:00$/.test(body.scheduled_at))
          return reply({error:"Choose a delivery date and time in Nairobi"},400);
        const [saved]=await query("select woodland.schedule_order_delivery($1::uuid,$2::uuid,$3::text::timestamptz,$4::text::timestamptz) as delivery_date",[me.id,body.order_id,body.version,body.scheduled_at]);
        return reply(saved);
      } catch(error) {
        if(error.code==="42501")return reply({error:"Staff permission required"},403);
        if(["22007","22008","22023"].includes(error.code))return reply({error:"Check the required assignment or delivery details"},422);
        if(error.code==="P0001")return reply({error:"The order or step is no longer eligible. Refresh and check the record."},409);
        throw error;
      }
    }
    if(req.method==="GET"&&action==="fundi_management"){
      if(!["owner","manager","production"].includes(me.role))return reply({error:"Fundi assignments require an authorized manager or production role"},403);
      const rows=await query("select f.id,f.order_id,o.external_order_id,f.worker_name,f.role,f.status,f.notes,f.created_at"+
        (operationalTrackingEnabled?",s.step_name,f.fundi_id":"")+" from woodland.fundi_assignments f left join woodland.orders o on o.id=f.order_id"+
        (operationalTrackingEnabled?" left join woodland.production_steps s on s.id=f.production_step_id":"")+" order by f.created_at desc limit 100");
      const fundis=operationalTrackingEnabled?await query("select f.id,f.full_name as name,f.specialization,f.phone,f.active,(select count(*)::int from woodland.fundi_assignments a where a.fundi_id=f.id and a.status in ('assigned','in_progress')) as active_jobs,(select count(*)::int from woodland.fundi_assignments a where a.fundi_id=f.id and a.status in ('completed','closed')) as completed_jobs from woodland.fundis f order by f.full_name,f.id limit 500"):[];
      return reply({records:rows,fundis,scope:"supabase_live",historical_migrated:false,mode:"read_only",finance_fields_restricted:true,operations_write_enabled:operationalTrackingEnabled});
    }
    if(req.method==="GET"&&action==="deliveries"){
      const orders=await query("select o.id,o.external_order_id,o.status,o.delivery_date,o.created_at from woodland.orders o where o.delivery_date is not null and o.sales_type is null order by o.delivery_date asc limit 100");
      return reply({records:orders,scope:"orders_delivery_date_only",mode:"read_only",delivery_jobs_configured:false,historical_migrated:false,operations_write_enabled:operationalTrackingEnabled&&["owner","manager"].includes(me.role)});
    }
    if(req.method==="GET"&&action==="materials_inventory"){
      if(!["owner","manager"].includes(me.role))return reply({error:"Staff permission required"},403);
      const [records,recipes,movements]=await Promise.all([
        query("select id,name,category,unit,historical_stock,historical_stock_as_of,reorder_level,current_stock,stock_verified_at,active,case when current_stock is null then 'unverified' when current_stock<=reorder_level then 'low_stock' else 'in_stock' end stock_status from woodland.materials where active order by name,id"),
        query("select r.airtable_record_id,r.original_product_name,m.name as material_name,m.unit,r.quantity_required,r.review_status,r.product_id from woodland.material_recipe_staging r left join woodland.materials m on m.airtable_record_id=r.material_source_id order by r.original_product_name,r.airtable_record_id"),
        query("select s.id,s.material_id,m.name as material_name,m.unit,s.movement_type,s.quantity_delta,s.balance_after,s.reason,s.created_at,s.order_id,a.display_name as recorded_by from woodland.material_stock_movements s join woodland.materials m on m.id=s.material_id left join woodland.staff_accounts a on a.id=s.actor_id order by s.created_at desc,s.id limit 200")
      ]);
      return reply({records,recipes,movements,mode:"manual_inventory",automatic_deductions:false,historical_migrated:true});
    }
    if(req.method==="POST"&&["save_material","record_material_movement"].includes(action)){
      if(!["owner","manager"].includes(me.role))return reply({error:"Staff permission required"},403);
      const b=await req.json();
      const uuid=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
      const number=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=1000000000;
      if(!uuid(b.request_id)||(b.material_id!=null&&!uuid(b.material_id)))return reply({error:"Invalid material request"},400);
      try{
        if(action==="save_material"){
          if(typeof b.name!=="string"||typeof b.category!=="string"||typeof b.unit!=="string"||!number(b.reorder_level))return reply({error:"Check material details"},400);
          const [saved]=await query("select woodland.save_material($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7::numeric) as id",[me.id,b.request_id,b.material_id??null,b.name,b.category,b.unit,b.reorder_level]);
          return reply(saved);
        }
        if(!uuid(b.material_id)||typeof b.kind!=="string"||!number(b.amount)||(b.expected_stock!==null&&!number(b.expected_stock))||typeof b.reason!=="string"||(b.order_id!=null&&!uuid(b.order_id)))return reply({error:"Check stock movement details"},400);
        const [saved]=await query("select woodland.record_material_movement($1::uuid,$2::uuid,$3::uuid,$4,$5::numeric,$6::numeric,$7,$8::uuid) as balance",[me.id,b.request_id,b.material_id,b.kind,b.amount,b.expected_stock,b.reason,b.order_id??null]);
        return reply(saved);
      }catch(error){
        if(error.code==="42501")return reply({error:"Staff permission required"},403);
        if(error.code==="22023")return reply({error:"Check material or stock movement details"},422);
        if(error.code==="P0001")return reply({error:"Stock or material changed, stock is unverified or insufficient, or request conflicts. Refresh and check."},409);
        throw error;
      }
    }
    if(req.method==="GET"&&action==="workflow_status"){
      const rows=await query("select status,count(*)::int as total from woodland.business_events group by status order by status");
      const actions=await query("select action_type,status,count(*)::int as total from woodland.delivery_attempts group by action_type,status order by action_type,status");
      return reply({events:rows,actions,provider_delivery_enabled:false});
    }
    if(req.method==="GET"&&action==="conversation"){
      const id=u.searchParams.get("id")||"";
      if(!/^[0-9a-f-]{36}$/i.test(id))return reply({error:"Invalid conversation id"},400);
      const messages=await query("select direction,message_text,message_type,sender_kind,media_url,processing_status,created_at,event_timestamp from woodland.message_events where conversation_id=$1::uuid order by coalesce(event_timestamp,created_at) desc,created_at desc,id desc limit 100",[id]);
      const drafts=await query("select body,status,created_at from woodland.staff_outbound_messages where conversation_id=$1::uuid order by created_at desc limit 30",[id]);
      return reply({messages:messages.reverse(),drafts:drafts.reverse()});
    }
    if(req.method==="POST"&&action==="upload_photo"){
      const form=await req.formData(),file=form.get("photo"),productId=form.get("product_id");
      if(!(file instanceof File)||typeof productId!=="string"||!/^[0-9a-f-]{36}$/i.test(productId))return reply({error:"Invalid product or photo"},400);
      if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5242880||file.size<10)return reply({error:"Images must be JPG, PNG or WebP under 5 MB"},400);
      const bytes=new Uint8Array(await file.arrayBuffer());
      const jpg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
      const png=bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71;
      const webp=String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP";
      if(!((file.type==="image/jpeg"&&jpg)||(file.type==="image/png"&&png)||(file.type==="image/webp"&&webp)))return reply({error:"File contents do not match image type"},400);
      const exists=await query("select id from woodland.products where id=$1::uuid",[productId]);
      if(!exists.length)return reply({error:"Product not found"},404);
      const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if(!key)return reply({error:"Photo storage service unavailable"},503);
      const service=createClient(BASE,key,{auth:{persistSession:false,autoRefreshToken:false}});
      const ext=file.type==="image/jpeg"?"jpg":file.type==="image/png"?"png":"webp";
      // Content-addressed paths make retries safe even when the first response was lost.
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
      const path=productId+"/"+hash+"."+ext;
      const uploaded=await service.storage.from("woodland-product-photos").upload(path,bytes,{contentType:file.type,upsert:true});
      if(uploaded.error)return reply({error:"Storage upload failed. Retry this photo."},503);
      await query("update woodland.products set image_urls=coalesce(image_urls,'[]'::jsonb)||to_jsonb($2::text),updated_at=now(),catalog_approved=false,ai_visible=false where id=$1::uuid and not (coalesce(image_urls,'[]'::jsonb) ? $2::text)",[productId,path]);
      const current=await query("select updated_at::text as version from woodland.products where id=$1::uuid",[productId]);
      if(!current.length)return reply({error:"Product no longer exists"},404);
      return reply({ok:true,path,version:current[0].version});
    }
    if(req.method==="POST"){
      const b=await req.json();
      const id=typeof b.conversation_id==="string"&&/^[0-9a-f-]{36}$/i.test(b.conversation_id)?b.conversation_id:null;
      if(action==="takeover"){
        if(!id)return reply({error:"Invalid conversation"},400);
        const rows=await query("update woodland.conversations set control_state='human_handling',assigned_to=$2,human_taken_over_at=now(),updated_at=now() where id=$1::uuid and (control_state in ('needs_human','ai_paused') or (control_state='human_handling' and assigned_to=$2)) returning id",[id,me.display_name]);
        if(!rows.length)return reply({error:"Conversation cannot be claimed"},409);
        await query("update woodland.handoff_requests set request_status='acknowledged',assigned_to=$2 where conversation_id=$1::uuid and request_status='pending'",[id,me.display_name]);
        return reply({ok:true});
      }
      if(action==="resume_ai"){
        if(!id)return reply({error:"Invalid conversation"},400);
        if(b.notes!==undefined&&(typeof b.notes!=="string"||b.notes.length>1000))return reply({error:"Invalid handoff notes"},400);
        const rows=await query("select resumed,pilot_active from woodland.resume_human_handled_conversation($1::uuid,$2,$3)",[id,me.display_name,String(b.notes||"")]);
        if(!rows.length)return reply({error:"Could not resume conversation"},409);
        return reply({ok:true,pilot_active:rows[0].pilot_active,customer_messages_sent:false});
      }
      if(action==="save_draft"){
        if(!id||typeof b.body!=="string"||!b.body.trim()||b.body.length>4096)return reply({error:"Invalid draft"},400);
        const rows=await query("insert into woodland.staff_outbound_messages(conversation_id,author_staff_id,body,status) select id,$2::uuid,$3,'draft' from woodland.conversations where id=$1::uuid and control_state='human_handling' and assigned_to=$4 returning id",[id,me.id,b.body.trim(),me.display_name]);
        if(!rows.length)return reply({error:"Take over the conversation first"},409);
        return reply({ok:true});
      }
      // Finance: all customer-reported payments enter as pending and never alter balances until verified.
      if(["submit_payment","review_payment","request_receipt"].includes(action)){
        if(phase2Enabled)return reply({error:"Use the payment controls on an eligible showroom order"},409);
        if(!["owner","manager","accounts"].includes(me.role))return reply({error:"Finance role required"},403);
        const uuid=(v)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
        if(action==="submit_payment"){
          if(!uuid(b.order_id))return reply({error:"Select a confirmed order"},400);
          const ref=typeof b.reference==="string"?b.reference.trim():"";
          const method=typeof b.method==="string"?b.method.trim():"";
          const amount=Number(b.amount_kes);
          const amountCents=Math.round(amount*100);
          const notes=typeof b.notes==="string"?b.notes.trim():"";
          if(ref.length<5||ref.length>160)return reply({error:"Payment reference must be 5 to 160 characters"},400);
          if(!["M-Pesa","Bank transfer","Cash","Card","Other"].includes(method))return reply({error:"Choose a payment method"},400);
          if(!Number.isFinite(amount)||amount<=0||!Number.isSafeInteger(amountCents)||Math.abs(amountCents/100-amount)>0.000001)return reply({error:"Enter a valid payment amount"},400);
          if(notes.length>1000)return reply({error:"Payment notes too long"},400);
          if(typeof b.payment_date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(b.payment_date))return reply({error:"Select the payment date"},400);
          const exists=await query("select id from woodland.orders where id=$1::uuid and status='confirmed'",[b.order_id]);
          if(!exists.length)return reply({error:"Payment records require a confirmed order"},409);
          const rows=await query("with inserted as (insert into woodland.order_payments(order_id,external_payment_reference,payment_method,amount_kes,payment_date,verification_status,notes) values($1::uuid,$2,$3,$4::numeric,$5::date,'pending',$6) on conflict(external_payment_reference) do nothing returning id,order_id,verification_status), audit as (insert into woodland.payment_action_audit(payment_id,order_id,action,staff_id) select id,order_id,'submitted',$7::uuid from inserted returning id) select inserted.id,inserted.verification_status from inserted join audit on true",[b.order_id,ref,method,(amountCents/100).toFixed(2),b.payment_date,notes||null,me.id]);
          if(!rows.length)return reply({error:"This payment reference already exists. Find the original payment rather than submitting it again."},409);
          return reply({ok:true,...rows[0],external_sync:"disabled",receipt_issued:false});
        }
        if(action==="review_payment"){
          if(!uuid(b.payment_id))return reply({error:"Invalid payment"},400);
          if(!["owner","accounts"].includes(me.role))return reply({error:"Only owner or Accounts can verify or reject a payment"},403);
          const decision=String(b.decision||"");
          if(!["verified","rejected"].includes(decision))return reply({error:"Choose verify or reject"},400);
          if(b.review_confirmed!==true)return reply({error:"Confirm that the payment evidence was checked"},400);
          const reason=typeof b.reason==="string"?b.reason.trim():"";
          if(reason.length<5||reason.length>500)return reply({error:"Record the verification evidence or rejection reason (5-500 characters)"},400);
          const rows=await query("with changed as (update woodland.order_payments set verification_status=$2,verified_by=case when $2='verified' then $3::uuid else null end,verified_at=case when $2='verified' then now() else null end,notes=left(concat_ws(E'\\n',notes,'Review: '||$4),1000) where id=$1::uuid and verification_status='pending' returning id,order_id,verification_status),audit as (insert into woodland.payment_action_audit(payment_id,order_id,action,staff_id,reason) select id,order_id,$2,$3::uuid,$4 from changed returning id) select changed.id,changed.verification_status from changed join audit on true",[b.payment_id,decision,me.id,reason]);
          if(!rows.length)return reply({error:"Payment is not pending or was already reviewed. Refresh the list."},409);
          return reply({ok:true,...rows[0],external_sync:"disabled",receipt_issued:false});
        }
        if(action==="request_receipt"){
          if(!uuid(b.payment_id))return reply({error:"Invalid payment"},400);
          if(!["owner","accounts"].includes(me.role))return reply({error:"Only owner or Accounts can request a receipt"},403);
          const rows=await query("with inserted as (insert into woodland.receipts(order_id,payment_id,receipt_request_key,status) select order_id,id,'payment:'||id::text,'draft' from woodland.order_payments where id=$1::uuid and verification_status='verified' on conflict(receipt_request_key) do nothing returning id,order_id,payment_id,status),audit as (insert into woodland.payment_action_audit(payment_id,order_id,action,staff_id) select payment_id,order_id,'receipt_requested',$2::uuid from inserted returning id) select inserted.id,inserted.status from inserted join audit on true",[b.payment_id,me.id]);
          if(!rows.length)return reply({error:"Receipt already requested or payment is not verified."},409);
          return reply({ok:true,...rows[0],document_generated:false,customer_notified:false});
        }
      }
      if(action==="confirm_order" || action==="cancel_order_draft"){
        if(!["owner","manager"].includes(me.role))return reply({error:"Order confirmation and cancellation require an owner or manager"},403);
        if(typeof b.id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.id))
          return reply({error:"Invalid order"},400);
        if(typeof b.expected_updated_at!=="string" || !b.expected_updated_at)
          return reply({error:"Refresh the order before continuing"},409);
        const cancel=action==="cancel_order_draft";
        if(cancel){
          const reason=typeof b.reason==="string"?b.reason.trim():"";
          if(reason.length<5 || reason.length>400)return reply({error:"Explain why this draft is being cancelled (5-400 characters)"},400);
          const rows=await query("with changed as (update woodland.orders set status='cancelled',cancelled_at=now(),cancelled_by=$3::uuid,cancellation_reason=$4,updated_at=now() where id=$1::uuid and updated_at=$2::timestamptz and status='draft' and sales_type is null and not exists(select 1 from woodland.order_payments p where p.order_id=$1::uuid) and not exists(select 1 from woodland.production_steps s where s.order_id=$1::uuid) returning id,status,updated_at), audited as (insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details) select 'order',id,'draft_cancelled',$3::uuid,jsonb_build_object('reason',$4) from changed returning id) select changed.id,changed.status,changed.updated_at from changed join audited on true",[b.id,b.expected_updated_at,me.id,reason]);
          if(!rows.length)return reply({error:"Draft changed elsewhere, is not editable, or has linked financial/production records. Refresh the order."},409);
          return reply({ok:true,...rows[0],external_sync:"disabled"});
        }
        if(b.confirm_details!==true)return reply({error:"Review the customer, agreed amount and furniture requirements before confirming"},400);
        // A confirmed order represents staff-approved commercial data, not verified payment.
        // Exclude any order with payment or production records from initial transition.
        const rows=await query("with changed as (update woodland.orders o set status='confirmed',external_order_id=coalesce(o.external_order_id,'WDL-'||to_char(now() at time zone 'Africa/Nairobi','YYYY')||'-'||lpad(nextval('woodland.order_number_seq'::regclass)::text,6,'0')),confirmed_at=now(),confirmed_by=$3::uuid,updated_at=now() where o.id=$1::uuid and o.updated_at::text=$2::text and o.status='draft' and o.sales_type is null and o.customer_id is not null and exists(select 1 from woodland.customers c where c.id=o.customer_id) and o.quoted_total_kes>0 and (o.product_id is not null or length(trim(coalesce(o.customer_specifications->>'notes','')))>=10) and not exists(select 1 from woodland.order_payments p where p.order_id=o.id) and not exists(select 1 from woodland.production_steps s where s.order_id=o.id) returning o.id,o.status,o.external_order_id,o.updated_at), audited as (insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id,details) select 'order',id,'confirmed',$3::uuid,jsonb_build_object('order_number',external_order_id) from changed returning id) select changed.id,changed.status,changed.external_order_id,changed.updated_at from changed join audited on true",[b.id,b.expected_updated_at,me.id]);
        if(!rows.length){
          const d=await query("select status,updated_at::text as version,customer_id,product_id,quoted_total_kes,customer_specifications,exists(select 1 from woodland.customers c where c.id=o.customer_id) as customer_exists,exists(select 1 from woodland.order_payments p where p.order_id=o.id) as has_payments,exists(select 1 from woodland.production_steps p where p.order_id=o.id) as has_production from woodland.orders o where id=$1::uuid",[b.id]);
          if(!d.length)return reply({error:"Order not found. Refresh Orders."},404);
          const v=d[0];
          if(v.status!=="draft")return reply({error:"This order is now "+v.status+". Refresh Orders."},409);
          if(String(v.version)!==b.expected_updated_at)return reply({error:"Order version changed. Refresh Orders before confirming.",detail:"version_conflict"},409);
          if(!v.customer_id||!v.customer_exists)return reply({error:"The linked customer is missing. Edit the order and select a saved customer."},409);
          if(!(Number(v.quoted_total_kes)>0))return reply({error:"Agreed price must be greater than zero."},409);
          if(!v.product_id&&String(v.customer_specifications?.notes||"").trim().length<10)return reply({error:"Select a product or enter meaningful furniture requirements."},409);
          if(v.has_payments||v.has_production)return reply({error:"This draft has linked payment or production records and needs manager review."},409);
          return reply({error:"Order validation passed, but the status transition failed. Report diagnostic code ORDER-CONFIRM-UNEXPECTED; do not create a second order.",detail:"unexpected_transition"},409);
        }
        return reply({ok:true,...rows[0],external_sync:"disabled",payment_verified:false,stock_reserved:false});
      }
      // Customer and draft-order operations are isolated from existing WhatsApp leads,
      // payment verification, automation events and the Ready Mades workflow.
      if(["create_customer","update_customer","create_order_draft","update_order_draft"].includes(action)){
        if(!["owner","manager"].includes(me.role))return reply({error:"Only an owner or manager can edit customers and order drafts"},403);
        const isCustomer=action.endsWith("customer");
        const isUpdate=action.startsWith("update");
        const uuid=(v)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
        if(isUpdate&&(!uuid(b.id)||typeof b.expected_updated_at!=="string"||!b.expected_updated_at))
          return reply({error:"Refresh the record before editing"},409);
        if(isCustomer){
          const name=typeof b.full_name==="string"?b.full_name.trim():"";
          const phone=typeof b.phone==="string"?b.phone.trim():"";
          const email=typeof b.email==="string"?b.email.trim().toLowerCase():"";
          const notes=typeof b.notes==="string"?b.notes.trim():"";
          if(name.length<2||name.length>180)return reply({error:"Customer name must be 2-180 characters"},400);
          if(phone.length>40||email.length>200||notes.length>2000)return reply({error:"Customer field too long"},400);
          if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return reply({error:"Invalid email"},400);
          const q=isUpdate
            ?"with changed as (update woodland.customers set full_name=$2,phone=$3,email=$4,notes=$5,updated_at=now() where id=$1::uuid and updated_at=$6::timestamptz returning id,updated_at),audit as (insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id) select 'customer',id,'updated',$7::uuid from changed returning id) select changed.id,changed.updated_at from changed join audit on true"
            :"with changed as (insert into woodland.customers(full_name,phone,email,notes,source,created_by) values($1,$2,$3,$4,'dashboard',$5::uuid) returning id,updated_at),audit as (insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id) select 'customer',id,'created',$5::uuid from changed returning id) select changed.id,changed.updated_at from changed join audit on true";
          const params=isUpdate?[b.id,name,phone||null,email||null,notes||null,b.expected_updated_at,me.id]:[name,phone||null,email||null,notes||null,me.id];
          let rows;
          try {
            rows=await query(q,params);
          } catch(error) {
            if(error.code==="23505"&&error.constraint_name==="woodland_customers_normalized_phone_unique")
              return reply({error:"A customer with this phone number already exists. Select or edit the existing customer instead."},409);
            throw error;
          }
          if(!rows.length)return reply({error:"Customer changed elsewhere. Refresh before retrying."},409);
          return reply({ok:true,...rows[0],external_sync:"disabled"});
        }
        const customerId=typeof b.customer_id==="string"&&uuid(b.customer_id)?b.customer_id:null;
        if(!customerId)return reply({error:"Select a saved customer"},400);
        const productId=typeof b.product_id==="string"&&uuid(b.product_id)?b.product_id:null;
        if(b.product_id&&!productId)return reply({error:"Invalid product"},400);
        const total=b.quoted_total_kes===null||b.quoted_total_kes===undefined||b.quoted_total_kes===""?null:Number(b.quoted_total_kes);
        if(total!==null&&(!Number.isFinite(total)||total<0||Math.round(total*100)!==total*100))return reply({error:"Enter a valid non-negative draft price in KES"},400);
        const specification=typeof b.specification==="string"?b.specification.trim():"";
        if(specification.length>3000)return reply({error:"Specifications must be under 3000 characters"},400);
        const spec=JSON.stringify({notes:specification});
        const exists=await query("select id from woodland.customers where id=$1::uuid limit 1",[customerId]);
        if(!exists.length)return reply({error:"Customer not found"},400);
        if(productId){
          const p=await query("select id from woodland.products where id=$1::uuid",[productId]);
          if(!p.length)return reply({error:"Product not found"},400);
        }
        if(isUpdate){
          const rows=await query("with changed as (update woodland.orders set customer_id=$2::uuid,product_id=$3::uuid,quoted_total_kes=$4,customer_specifications=case when jsonb_typeof(customer_specifications)='object' then jsonb_set(customer_specifications,'{notes}',to_jsonb($5::text),true) else jsonb_build_object('notes',$5::text) end,updated_at=now() where id=$1::uuid and status='draft' and sales_type is null and updated_at=$6::timestamptz returning id,updated_at),audit as (insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id) select 'order',id,'draft_updated',$7::uuid from changed returning id) select changed.id,changed.updated_at from changed join audit on true",[b.id,customerId,productId,total,specification,b.expected_updated_at,me.id]);
          if(!rows.length)return reply({error:"Draft changed elsewhere or is no longer editable. Refresh before retrying."},409);
          return reply({ok:true,...rows[0],status:"draft",external_sync:"disabled"});
        }
        const rows=await query("with changed as (insert into woodland.orders(customer_id,product_id,status,quoted_total_kes,customer_specifications) values($1::uuid,$2::uuid,'draft',$3,jsonb_build_object('notes',$4::text)) returning id,updated_at),audit as (insert into woodland.operations_change_audit(entity_type,entity_id,operation,staff_id) select 'order',id,'draft_created',$5::uuid from changed returning id) select changed.id,changed.updated_at from changed join audit on true",[customerId,productId,total,specification,me.id]);
        return reply({ok:true,...rows[0],status:"draft",external_sync:"disabled"});
      }
      if(action==="create_ready_made"){
        if(!["owner","manager"].includes(me.role))return reply({error:"Owner or Manager access required"},403);
        if(typeof b.name!=="string"||!b.name.trim()||b.name.length>180)return reply({error:"Enter a valid furniture name"},400);
        // New stock is always recorded as Available. Reservation and sale require a separate explicit action.
        if(b.status && b.status!=="Available")return reply({error:"Create the item as Available. Reserve or sell it from its individual stock card."},400);
        const price=(b.selling_price_kes===null||b.selling_price_kes===undefined||b.selling_price_kes==="")?null:Number(b.selling_price_kes);
        if(price!==null&&(!Number.isFinite(price)||price<0))return reply({error:"Invalid selling price"},400);
        const added=typeof b.date_added==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(b.date_added)?b.date_added:null;
        const isPilot=b.pilot_test===true;
        if(isPilot&&me.role!=="owner"&&me.role!=="manager")return reply({error:"Only owner or manager can create pilot items"},403);
        const source=isPilot?"dashboard_pilot_test":"dashboard";
        const requestId=b.request_id??crypto.randomUUID();
        if(typeof requestId!=="string"||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId))
          return reply({error:"Invalid stock submission"},400);
        const x=await query(`with created as (
          insert into woodland.ready_mades(id,name,colour,status,selling_price_kes,date_added,airtable_record_id,source)
          values($7,$1,$2,'Available',$3,$4,null,$5) on conflict(id) do nothing returning id,item_code,status
        ), audited as (
          insert into woodland.ready_made_status_audit(ready_made_id,old_status,new_status,changed_by,reason)
          select id,null,status,$6::uuid,'Stock item created' from created returning ready_made_id
        )
        select created.id,created.item_code,created.status from created join audited on audited.ready_made_id=created.id`,
          [b.name.trim(),String(b.colour||"").slice(0,100),price,added,source,me.id,requestId]);
        if(!x.length){
          const [existing]=await query(`select r.id,r.item_code,r.status from woodland.ready_mades r
            where r.id=$1 and exists(select 1 from woodland.ready_made_status_audit a
              where a.ready_made_id=r.id and a.changed_by=$2 and a.old_status is null and a.reason='Stock item created')`,[requestId,me.id]);
          if(!existing)return reply({error:"Stock submission conflicts with another record"},409);
          x.push(existing);
        }
        return reply({ok:true,...x[0],pilot_test:isPilot,excel_sync:"held_until_approved"});
      }
      if(action==="update_ready_made"){
        const pid=b.id;
        if(typeof pid!=="string"||!/^[0-9a-f-]{36}$/i.test(pid))return reply({error:"Invalid item ID"},400);
        if(me.role!=="owner"&&me.role!=="manager")return reply({error:"Only the owner or manager can change ready-made stock status"},403);
        const status=String(b.status||"");
        if(!["Available","Reserved","Sold","Unavailable"].includes(status))return reply({error:"Invalid stock status"},400);
        const expected=String(b.expected_status||"");
        if(!["Available","Reserved","Sold","Unavailable"].includes(expected))return reply({error:"Refresh the item before changing its status"},409);
        if(expected==="Sold")return reply({error:"Sold stock cannot be changed without a separately approved correction process"},409);
        if(expected===status)return reply({error:"Choose a different stock status"},400);
        const allowed=(expected==="Available"&&["Reserved","Sold","Unavailable"].includes(status)) ||
          (expected==="Reserved"&&["Available","Sold","Unavailable"].includes(status)) ||
          (expected==="Unavailable"&&status==="Available");
        if(!allowed)return reply({error:"Invalid status transition"},409);
        const reference=typeof b.reservation_reference==="string"?b.reservation_reference.trim():"";
        const reason=typeof b.reason==="string"?b.reason.trim():"";
        if(status==="Reserved"&&(!b.payment_confirmed||reference.length<3||reference.length>180))
          return reply({error:"Winnie must confirm the payment check and enter a customer or order reference before reserving"},400);
        if(status==="Reserved"&&!["owner","manager"].includes(me.role))return reply({error:"Reservation must be confirmed by Winnie or an authorized manager"},403);
        if(expected==="Reserved"&&status==="Available"&&reason.length<5)return reply({error:"Enter the reason for releasing the reservation"},400);
        const sold=status==="Sold" && typeof b.date_sold==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(b.date_sold)?b.date_sold:null;
        if(status==="Sold"&&(!sold||!b.sale_confirmed))return reply({error:"Confirm the sale and provide the sold date"},400);
        if(status==="Sold"&&expected==="Available"&&reference.length<3)return reply({error:"Enter an order or customer reference for direct sale"},400);
        const expectedUpdated=typeof b.expected_updated_at==="string"?b.expected_updated_at:"";
        if(!expectedUpdated)return reply({error:"Refresh stock before editing"},409);
        const rows=await query("with changed as (update woodland.ready_mades set status=$2,date_sold=case when $2='Sold' then $3::date else null end,reservation_reference=case when $2='Reserved' then $6 when $2='Sold' then coalesce(nullif($6,''),reservation_reference) else null end,reserved_at=case when $2='Reserved' then now() else null end,reserved_by=case when $2='Reserved' then $7::uuid else null end,updated_at=now() where id=$1::uuid and status=$4 and updated_at=$5::timestamptz returning id,item_code,status,updated_at), audited as (insert into woodland.ready_made_status_audit(ready_made_id,old_status,new_status,changed_by,reservation_reference,reason) select id,$4,$2,$7::uuid,$6,$8 from changed returning id) select changed.id,changed.item_code,changed.status,changed.updated_at from changed join audited on true",[pid,status,sold,expected,expectedUpdated,reference,me.id,reason||null]);
        if(!rows.length)return reply({error:"This stock item was changed by someone else. Refresh before trying again."},409);
        return reply({ok:true,...rows[0],excel_sync:"held_until_approved"});
      }
      if(action==="update_product"){
        if(typeof b.product_id!=="string"||!/^[0-9a-f-]{36}$/i.test(b.product_id))return reply({error:"Invalid product"},400);
        if(typeof b.name!=="string"||!b.name.trim()||b.name.length>180)return reply({error:"Invalid name"},400);
        if(!["available","made_to_order","unavailable","unverified"].includes(b.availability))return reply({error:"Invalid availability"},400);
        const price=b.starting_price_kes===null?null:Number(b.starting_price_kes);
        if(price!==null&&(!Number.isFinite(price)||price<0))return reply({error:"Invalid price"},400);
        const removals=b.remove_photo_paths??[];
        if(!Array.isArray(removals)||removals.some(path=>typeof path!=="string"||!path.startsWith(b.product_id+"/")||path.length>500))return reply({error:"Invalid photo selection"},400);
        const version=b.expected_version??null;
        if(version!==null&&(typeof version!=="string"||!Number.isFinite(Date.parse(version))))return reply({error:"Refresh product before editing"},409);
        if(removals.length&&(!version||!["owner","manager"].includes(me.role)))return reply({error:"Only the owner or manager can remove photos from a current product edit"},403);
        const updated=await query("update woodland.products set name=$2,category=$3,description=$4,starting_price_kes=$5,pricing_type=case when $5::numeric is null then 'quote_required' else 'starting_from' end,availability=$6,image_urls=coalesce(image_urls,'[]'::jsonb)-array(select jsonb_array_elements_text($7::text::jsonb)),catalog_approved=false,ai_visible=false,updated_at=now() where id=$1::uuid and ($8::text is null or updated_at=$8::text::timestamptz) and coalesce(image_urls,'[]'::jsonb) ?& array(select jsonb_array_elements_text($7::text::jsonb)) returning id,updated_at::text as version",[b.product_id,b.name.trim(),String(b.category||"").slice(0,100),String(b.description||"").slice(0,2000),price,b.availability,JSON.stringify(removals),version]);
        if(!updated.length)return reply({error:"Product changed since you opened it. Reopen the product before saving."},409);
        return reply({ok:true,id:updated[0].id,version:updated[0].version});
      }
      if(action==="approve_product"){
        const pid=b.product_id;
        const delegatedTestApproval=me.role==="manager" && pid==="0e1e127c-480c-4c4c-99b8-f0347ae203f5" && b.owner_confirmed===true;
        if(me.role!=="owner"&&!delegatedTestApproval)return reply({error:"Only the owner can approve products. This confirmed sofa has a limited approval exception for the current test."},403);
        if(typeof pid!=="string"||!/^[0-9a-f-]{36}$/i.test(pid))return reply({error:"Invalid product"},400);
        const candidates=await query("select id,name,category,pricing_type,starting_price_kes,availability,image_urls,updated_at::text as version from woodland.products where id=$1::uuid and length(trim(name))>0 and length(trim(coalesce(category,'')))>0 and availability <> 'unverified' and jsonb_typeof(image_urls)='array' and jsonb_array_length(image_urls)>0",[pid]);
        if(!candidates.length)return reply({error:"Product needs a category, verified availability and at least one photo before approval"},409);
        const product=candidates[0];
        if(product.pricing_type==='fixed'&&product.starting_price_kes===null)return reply({error:"Fixed-price product needs an approved price"},409);
        const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        if(!key)return reply({error:"Photo publication service unavailable"},503);
        const service=createClient(BASE,key,{auth:{persistSession:false,autoRefreshToken:false}});
        const publicUrls=[];
        const publicPaths:string[]=[];
        const abortPublication=async(message:string,status:number)=>{
          // Only discard new, unreferenced copies created by this attempted approval.
          if(publicPaths.length)await service.storage.from("woodland-approved-product-photos").remove(publicPaths).catch(()=>{});
          return reply({error:message},status);
        };
        for(const filePath of product.image_urls) {
          if(typeof filePath!=="string"||!filePath.startsWith(pid+"/"))return await abortPublication("Invalid product photo path",409);
          const data=await service.storage.from("woodland-product-photos").download(filePath);
          if(data.error||!data.data)return await abortPublication("Unable to retrieve a product photo for publication",503);
          const target=pid+"/"+crypto.randomUUID()+"."+filePath.split(".").pop();
          const uploaded=await service.storage.from("woodland-approved-product-photos").upload(target,data.data,{contentType:data.data.type||"image/jpeg",upsert:false});
          if(uploaded.error)return await abortPublication("Unable to publish an approved product photo",503);
          publicPaths.push(target);
          const publicUrl=service.storage.from("woodland-approved-product-photos").getPublicUrl(target).data.publicUrl;
          publicUrls.push(publicUrl);
        }
        const approved=await query("update woodland.products set catalog_approved=true,ai_visible=true,published_image_urls=case when jsonb_typeof($2::jsonb)='string' then ($2::jsonb #>> '{}')::jsonb else $2::jsonb end,verified_at=now(),updated_at=now() where id=$1::uuid and updated_at=$3::text::timestamptz and not catalog_approved returning id",[pid,JSON.stringify(publicUrls),product.version]);
        if(!approved.length)return await abortPublication("Product changed during approval. Refresh and approve the latest draft.",409);
        await query("insert into woodland.product_approval_audit(product_id,staff_id,approval_basis,price_at_approval) values($1::uuid,$2::uuid,$3,$4)",[pid,me.id,delegatedTestApproval?"Owner price and test approval confirmed by manager":"Owner dashboard approval",product.starting_price_kes]);
        return reply({ok:true,images_published:publicUrls.length});
      }
      if(action==="create_product"){
        if(typeof b.name!=="string"||!b.name.trim()||b.name.length>180)return reply({error:"Invalid product name"},400);
        if(!["available","made_to_order","unavailable","unverified"].includes(b.availability))return reply({error:"Invalid availability"},400);
        const price=b.starting_price_kes===null?null:Number(b.starting_price_kes);
        if(price!==null&&(!Number.isFinite(price)||price<0))return reply({error:"Invalid price"},400);
        const r=await query("insert into woodland.products(name,category,description,starting_price_kes,pricing_type,availability,catalog_approved,ai_visible) values($1,$2,$3,$4,case when $4::numeric is null then 'quote_required' else 'starting_from' end,$5,false,false) returning id,updated_at::text as version",[b.name.trim(),String(b.category||"").slice(0,100),String(b.description||"").slice(0,2000),price,b.availability]);
        return reply({ok:true,id:r[0].id,version:r[0].version});
      }
    }
    return reply({error:"Unknown operation"},404);
  }catch(e){console.error("Woodland dashboard API error:",String(e));return reply({error:"Request could not be completed"},500)}
});


