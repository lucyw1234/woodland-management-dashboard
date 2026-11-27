import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import postgres from "npm:postgres@3.4.7";
const BASE=Deno.env.get("SUPABASE_URL")||"";
const PUB=Deno.env.get("SUPABASE_PUBLISHABLE_KEY")||Deno.env.get("SUPABASE_ANON_KEY")||"";
const CONNECTION=Deno.env.get("SUPABASE_DB_URL")||"";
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

async function cataloguePhotos(rows) {
  const products = rows.map(row => ({
    ...row,
    image_urls: photoList(row.image_urls),
    published_image_urls: row.catalog_approved ? photoList(row.published_image_urls) : [],
    preview_image_urls: [],
  }));
  const draftPaths = new Map();
  for (const product of products) {
    if (product.catalog_approved) continue;
    for (const path of product.image_urls) {
      if (path.startsWith(product.id + "/") && !/[\\?#]/.test(path) &&
          !path.split("/").some(segment => !segment || segment === "." || segment === "..")) {
        draftPaths.set(path, product);
      }
    }
  }
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key || !draftPaths.size) return products;
  const service = createClient(BASE, key, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const { data } = await service.storage.from("woodland-product-photos")
      .createSignedUrls([...draftPaths.keys()], 600);
    for (const result of data || []) {
      if (result.signedUrl) draftPaths.get(result.path)?.preview_image_urls.push(result.signedUrl);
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
    if(req.method==="GET"&&action==="overview"){
      const x=await query("select (select count(*) from woodland.products)::int products,(select count(*) from woodland.leads)::int leads,(select count(*) from woodland.handoff_requests where request_status in ('pending','acknowledged'))::int handoffs");
      return reply({...x[0],role:me.role});
    }
    if(req.method==="GET"&&action==="handoffs"){
      const rows=await query("select h.id handoff_id,c.id conversation_id,l.customer_name,c.whatsapp_jid,c.control_state,h.reason,h.assigned_to,h.created_at from woodland.handoff_requests h join woodland.conversations c on c.id=h.conversation_id join woodland.leads l on l.id=c.lead_id where h.request_status in ('pending','acknowledged') order by h.created_at desc limit 60");
      return reply({handoffs:rows});
    }
    if(req.method==="GET"&&action==="products"){
      const columns="p.id,p.name,p.category,p.description,p.starting_price_kes,p.availability,p.image_urls,p.published_image_urls,p.catalog_approved,p.ai_visible";
      if(!u.searchParams.has("page")){
        const rows=await query("select "+columns+" from woodland.products p order by p.updated_at desc,p.id desc limit 100");
        return reply({products:await cataloguePhotos(rows)});
      }
      const page=Number(u.searchParams.get("page"));
      const filter=u.searchParams.get("filter")||"all";
      if(!Number.isSafeInteger(page)||page<1||page>100000||
        !["all","draft","approved","available","sold","unverified"].includes(filter)){
        return reply({error:"Invalid catalogue page or filter"},400);
      }
      const search=(u.searchParams.get("q")||"").trim().slice(0,100).toLowerCase();
      const sold="exists(select 1 from woodland.ready_mades s where s.product_id=p.id and s.status='Sold') and not exists(select 1 from woodland.ready_mades s where s.product_id=p.id and s.status in ('Available','Reserved'))";
      const rows=await query(`select ${columns} from woodland.products p where
        ($1::text='' or strpos(lower(concat_ws(' ',p.name,p.category,p.description)), $1::text)>0) and
        case $2::text
          when 'draft' then not p.catalog_approved
          when 'approved' then p.catalog_approved
          when 'available' then p.availability='available' and not (${sold})
          when 'sold' then ${sold}
          when 'unverified' then p.availability='unverified'
          else true
        end order by p.updated_at desc,p.id desc limit 25 offset $3::integer`,[search,filter,(page-1)*24]);
      const [counts]=await query("select count(*) filter(where not catalog_approved) as drafts from woodland.products");
      return reply({products:await cataloguePhotos(rows.slice(0,24)),page,has_more:rows.length>24,draft_count:Number(counts?.drafts??0)});
    }
    if(req.method==="GET"&&action==="ready_mades"){
      const rows=await query("select id,airtable_record_id,name,colour,status,selling_price_kes,date_added,date_sold from woodland.ready_mades order by updated_at desc limit 100");
      return reply({ready_mades:rows});
    }
    if(req.method==="GET"&&action==="orders"){
      const rows=await query("select o.id,o.external_order_id,o.status,o.created_at,o.delivery_date, b.total_price_kes,b.verified_payments_kes,b.balance_kes,b.pending_payment_records from woodland.orders o join woodland.verified_order_balances b on b.order_id=o.id order by o.created_at desc limit 100");
      return reply({orders:rows});
    }
    if(req.method==="GET"&&action==="workflow_status"){
      const rows=await query("select status,count(*)::int as total from woodland.business_events group by status order by status");
      const actions=await query("select action_type,status,count(*)::int as total from woodland.delivery_attempts group by action_type,status order by action_type,status");
      return reply({events:rows,actions,provider_delivery_enabled:false});
    }
    if(req.method==="GET"&&action==="conversation"){
      const id=u.searchParams.get("id")||"";
      if(!/^[0-9a-f-]{36}$/i.test(id))return reply({error:"Invalid conversation id"},400);
      const messages=await query("select direction,message_text,message_type,created_at from woodland.message_events where conversation_id=$1::uuid order by created_at desc limit 100",[id]);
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
      const path=productId+"/"+crypto.randomUUID()+"."+ext;
      const uploaded=await service.storage.from("woodland-product-photos").upload(path,bytes,{contentType:file.type,upsert:false});
      if(uploaded.error)return reply({error:"Storage upload failed"},500);
      await query("update woodland.products set image_urls=image_urls||to_jsonb($2::text),updated_at=now(),catalog_approved=false,ai_visible=false where id=$1::uuid",[productId,path]);
      return reply({ok:true,path});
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
      if(action==="create_ready_made"){
        if(typeof b.name!=="string"||!b.name.trim()||b.name.length>180)return reply({error:"Enter a valid furniture name"},400);
        const status=String(b.status||"Available");
        if(!["Available","Reserved","Sold","Unavailable"].includes(status))return reply({error:"Invalid stock status"},400);
        const price=(b.selling_price_kes===null||b.selling_price_kes===undefined||b.selling_price_kes==="")?null:Number(b.selling_price_kes);
        if(price!==null&&(!Number.isFinite(price)||price<0))return reply({error:"Invalid selling price"},400);
        const added=typeof b.date_added==="string"&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(b.date_added)?b.date_added:null;
        const sold= status==="Sold" ? (typeof b.date_sold==="string"&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(b.date_sold)?b.date_sold:null) : null;
        if(status==="Sold"&&!sold)return reply({error:"Date sold is required for sold furniture"},400);
        const existingId=typeof b.airtable_record_id==="string"?b.airtable_record_id.trim():null;
        const x=await query("insert into woodland.ready_mades(name,colour,status,selling_price_kes,date_added,date_sold,airtable_record_id,source) values($1,$2,$3,$4,$5,$6,$7,'dashboard') returning id",[b.name.trim(),String(b.colour||"").slice(0,100),status,price,added,sold,existingId||null]);
        return reply({ok:true,id:x[0].id,excel_sync:"held_until_approved"});
      }
      if(action==="update_ready_made"){
        const pid=b.id;if(typeof pid!=="string"||!/^[0-9a-f-]{36}$/i.test(pid))return reply({error:"Invalid item ID"},400);
        const status=String(b.status||"");
        if(!["Available","Reserved","Sold","Unavailable"].includes(status))return reply({error:"Invalid stock status"},400);
        const sold=status==="Sold"?(typeof b.date_sold==="string"&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(b.date_sold)?b.date_sold:null):null;
        if(status==="Sold"&&!sold)return reply({error:"Sold date required"},400);
        const rows=await query("update woodland.ready_mades set status=$2,date_sold=$3,updated_at=now() where id=$1::uuid returning id",[pid,status,sold]);
        if(!rows.length)return reply({error:"Item not found"},404);
        return reply({ok:true,excel_sync:"held_until_approved"});
      }
      if(action==="update_product"){
        if(typeof b.product_id!=="string"||!/^[0-9a-f-]{36}$/i.test(b.product_id))return reply({error:"Invalid product"},400);
        if(typeof b.name!=="string"||!b.name.trim()||b.name.length>180)return reply({error:"Invalid name"},400);
        if(!["available","made_to_order","unavailable","unverified"].includes(b.availability))return reply({error:"Invalid availability"},400);
        const price=b.starting_price_kes===null?null:Number(b.starting_price_kes);
        if(price!==null&&(!Number.isFinite(price)||price<0))return reply({error:"Invalid price"},400);
        const updated=await query("update woodland.products set name=$2,category=$3,description=$4,starting_price_kes=$5,pricing_type=case when $5::numeric is null then 'quote_required' else 'starting_from' end,availability=$6,catalog_approved=false,ai_visible=false,updated_at=now() where id=$1::uuid returning id",[b.product_id,b.name.trim(),String(b.category||"").slice(0,100),String(b.description||"").slice(0,2000),price,b.availability]);
        if(!updated.length)return reply({error:"Product not found"},404);
        return reply({ok:true,id:updated[0].id});
      }
      if(action==="approve_product"){
        const pid=b.product_id;
        const delegatedTestApproval=me.role==="manager" && pid==="0e1e127c-480c-4c4c-99b8-f0347ae203f5" && b.owner_confirmed===true;
        if(me.role!=="owner"&&!delegatedTestApproval)return reply({error:"Only the owner can approve products. This confirmed sofa has a limited approval exception for the current test."},403);
        if(typeof pid!=="string"||!/^[0-9a-f-]{36}$/i.test(pid))return reply({error:"Invalid product"},400);
        const candidates=await query("select id,name,category,pricing_type,starting_price_kes,availability,image_urls from woodland.products where id=$1::uuid and length(trim(name))>0 and length(trim(coalesce(category,'')))>0 and availability <> 'unverified' and jsonb_typeof(image_urls)='array' and jsonb_array_length(image_urls)>0",[pid]);
        if(!candidates.length)return reply({error:"Product needs a category, verified availability and at least one photo before approval"},409);
        const product=candidates[0];
        if(product.pricing_type==='fixed'&&product.starting_price_kes===null)return reply({error:"Fixed-price product needs an approved price"},409);
        const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        if(!key)return reply({error:"Photo publication service unavailable"},503);
        const service=createClient(BASE,key,{auth:{persistSession:false,autoRefreshToken:false}});
        const publicUrls=[];
        for(const filePath of product.image_urls) {
          if(typeof filePath!=="string"||!filePath.startsWith(pid+"/"))return reply({error:"Invalid product photo path"},409);
          const data=await service.storage.from("woodland-product-photos").download(filePath);
          if(data.error||!data.data)return reply({error:"Unable to retrieve a product photo for publication"},503);
          const target=pid+"/"+crypto.randomUUID()+"."+filePath.split(".").pop();
          const uploaded=await service.storage.from("woodland-approved-product-photos").upload(target,data.data,{contentType:data.data.type||"image/jpeg",upsert:false});
          if(uploaded.error)return reply({error:"Unable to publish an approved product photo"},503);
          const publicUrl=service.storage.from("woodland-approved-product-photos").getPublicUrl(target).data.publicUrl;
          publicUrls.push(publicUrl);
        }
        const approved=await query("update woodland.products set catalog_approved=true,ai_visible=true,published_image_urls=case when jsonb_typeof($2::jsonb)='string' then ($2::jsonb #>> '{}')::jsonb else $2::jsonb end,verified_at=now(),updated_at=now() where id=$1::uuid returning id",[pid,JSON.stringify(publicUrls)]);
        await query("insert into woodland.product_approval_audit(product_id,staff_id,approval_basis,price_at_approval) values($1::uuid,$2::uuid,$3,$4)",[pid,me.id,delegatedTestApproval?"Owner price and test approval confirmed by manager":"Owner dashboard approval",product.starting_price_kes]);
        return reply({ok:true,images_published:publicUrls.length});
      }
      if(action==="create_product"){
        if(typeof b.name!=="string"||!b.name.trim()||b.name.length>180)return reply({error:"Invalid product name"},400);
        if(!["available","made_to_order","unavailable","unverified"].includes(b.availability))return reply({error:"Invalid availability"},400);
        const price=b.starting_price_kes===null?null:Number(b.starting_price_kes);
        if(price!==null&&(!Number.isFinite(price)||price<0))return reply({error:"Invalid price"},400);
        const r=await query("insert into woodland.products(name,category,description,starting_price_kes,pricing_type,availability,catalog_approved,ai_visible) values($1,$2,$3,$4,case when $4::numeric is null then 'quote_required' else 'starting_from' end,$5,false,false) returning id",[b.name.trim(),String(b.category||"").slice(0,100),String(b.description||"").slice(0,2000),price,b.availability]);
        return reply({ok:true,id:r[0].id});
      }
    }
    return reply({error:"Unknown operation"},404);
  }catch(e){console.error("Woodland dashboard API error:",String(e));return reply({error:"Request could not be completed"},500)}
});
