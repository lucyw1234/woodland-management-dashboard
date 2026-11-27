import { approvedFolder, fetchDrivePhoto, getDriveToken } from "./drive.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import postgres from "npm:postgres@3.4.7";
const BASE=Deno.env.get("SUPABASE_URL")||"";
const PUB=Deno.env.get("SUPABASE_PUBLISHABLE_KEY")||Deno.env.get("SUPABASE_ANON_KEY")||"";
const DB=Deno.env.get("SUPABASE_DB_URL")||"";
const SECRET=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const sql=DB?postgres(DB,{prepare:false,max:1,idle_timeout:10}):null;
const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const folder="1DxKeTiJEuGIQ8iawK2H9CX_D4DPVYZYi";

const MCP_RESOURCE="https://xwhxvzlsawfktnezogng.supabase.co/functions/v1/woodland-product-import/mcp";
const AUTH_ISSUER="https://xwhxvzlsawfktnezogng.supabase.co/auth/v1";
const METADATA_URL=MCP_RESOURCE+"/oauth-protected-resource";
const resourceMetadata={
 resource:MCP_RESOURCE,
 authorization_servers:[AUTH_ISSUER],
 scopes_supported:["openid","email","profile"]
};
function unauthorized(){
 return Response.json({error:"Woodland staff sign-in required",resource_metadata:METADATA_URL},{status:401,headers:{
 "Cache-Control":"no-store",
 "WWW-Authenticate":'Bearer resource_metadata="'+METADATA_URL+'", scope="openid email profile"'
 }});
}
function metadata(){
 return Response.json(resourceMetadata,{headers:{"Cache-Control":"no-store","Access-Control-Allow-Origin":"*"}});
}

function clean(v,max=200){return typeof v==="string"?v.trim().slice(0,max):""}
async function auth(req){
 const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
 if(!token||!BASE||!PUB||!sql)return null;
 const sb=createClient(BASE,PUB,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await sb.auth.getUser(token);
 if(error||!data.user?.email_confirmed_at)return null;
 const u=data.user;
 const rows=await sql`select id,role from woodland.staff_accounts where auth_user_id=${u.id}::uuid and lower(email)=lower(${u.email||""}) and active=true limit 1`;
 if(!rows.length||!["owner","manager"].includes(rows[0].role))return null;
 return {userId:u.id,role:rows[0].role};
}
const toolDefs=[
 {name:"list_import_jobs",description:"List tracked Woodland furniture import jobs (staff only).",inputSchema:{type:"object",properties:{},additionalProperties:false}},
 {name:"queue_drive_images",description:"Queue up to 25 Google Drive images by explicit file ID and filename; does not download, publish, or create products.",inputSchema:{type:"object",properties:{files:{type:"array",maxItems:25,items:{type:"object",required:["id","name"],properties:{id:{type:"string"},name:{type:"string"},revision:{type:"string"}}}},folder_id:{type:"string"}},required:["files"],additionalProperties:false}},
 {name:"get_import_job_details",description:"Read individual queued image IDs, draft suggestions, status, linked product and errors for a Woodland import job. Does not change data.",inputSchema:{type:"object",properties:{job_id:{type:"string"}},required:["job_id"],additionalProperties:false}},
 {name:"analyze_furniture_images",description:"Retrieve existing human/assistant-proposed analysis for queued images and requirements for visual review. This endpoint does not infer appearance from image bytes or invent prices.",inputSchema:{type:"object",properties:{job_id:{type:"string"}},required:["job_id"],additionalProperties:false}},
 {name:"create_product_drafts",description:"Import up to 3 queued Google Drive images and create one unpublished furniture draft or append photos to a draft from this same job. Requires an approved folder shared with the Woodland Drive service account. Never sets price or verified availability.",inputSchema:{type:"object",properties:{job_id:{type:"string"},file_ids:{type:"array",minItems:1,maxItems:3,items:{type:"string"}},name:{type:"string"},category:{type:"string"},description:{type:"string"},product_id:{type:"string"}},required:["job_id","file_ids","name","category","description"],additionalProperties:false}}
];
async function imageChecksum(bytes: Uint8Array) {
 const hash=await crypto.subtle.digest("SHA-256",Uint8Array.from(bytes));
 return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("");
}
async function listJobs(user){
 const rows=await sql`select id,source_folder_id,status,total_files,processed_files,error_summary,created_at from woodland.product_import_jobs where (requested_by=${user.userId}::uuid or ${user.role}='owner') order by created_at desc limit 30`;
 return {jobs:rows};
}
async function queue(args,user){
 const files=args?.files;
 if(!Array.isArray(files)||files.length<1||files.length>25)return {error:"Provide 1 to 25 files"};
 const normalized=files.map(x=>({id:clean(x?.id,120),name:clean(x?.name,240),revision:clean(x?.revision,120)}));
 if(normalized.some(x=>!x.id||!x.name||!/^[A-Za-z0-9_-]{15,120}$/.test(x.id)||!/\.(jpe?g|png|webp)$/i.test(x.name)))return {error:"Invalid Drive file ID or image filename"};
 if(new Set(normalized.map(x=>x.id)).size!==normalized.length)return {error:"Repeated Drive file IDs in batch"};
 const f=clean(args?.folder_id,120)||folder;
 if(!/^[A-Za-z0-9_-]{15,120}$/.test(f)||!approvedFolder(user,f,folder))return {error:"Folder not authorized"};
 const created=await sql.begin(async tx=>{
  const [job]=await tx`insert into woodland.product_import_jobs(source_folder_id,status,requested_by,total_files) values(${f},'pending',${user.userId}::uuid,${files.length}) returning id`;
  for(const file of normalized){
    const prior=await tx`select product_id,external_revision from woodland.product_import_items where external_file_id=${file.id} and status='draft_created' limit 1`;
    const status=prior.length?"duplicate":"pending";
    const review=prior.length && file.revision && file.revision!==prior[0].external_revision
      ? "Drive revision changed. Review the existing draft before replacing any image."
      : null;
    await tx`insert into woodland.product_import_items(import_job_id,external_file_id,external_revision,original_filename,status,product_id,error_message) values(${job.id},${file.id},${file.revision||null},${file.name},${status},${prior[0]?.product_id||null},${review})`;
  }
  return job;
 });
 return {ok:true,job_id:created.id,queued_files:normalized.length,published:false};
}
async function status(jobId,user){
 if(!uuid.test(jobId||""))return {error:"Invalid job id"};
 const jobs=await sql`select id,status,total_files,processed_files,created_at from woodland.product_import_jobs where id=${jobId}::uuid and (requested_by=${user.userId}::uuid or ${user.role}='owner')`;
 if(!jobs.length)return {error:"Job not found"};
 const items=await sql`select external_file_id,original_filename,status,product_id,error_message from woodland.product_import_items where import_job_id=${jobId}::uuid order by created_at,id limit 100`;
 return {job:jobs[0],items};
}
async function ingest(args,user){
 const jobId=clean(args?.job_id,40), fileId=clean(args?.file_id,120);
 const name=clean(args?.name,180), category=clean(args?.category,100),desc=clean(args?.description,2000);
 const b64=clean(args?.image_base64,9000000),mime=clean(args?.mime_type,70);
 if(!uuid.test(jobId)||!fileId||!name||!category||!["image/jpeg","image/png","image/webp"].includes(mime)||!b64)return {error:"Missing or invalid product/image fields"};
 if(args?.starting_price_kes!=null||args?.availability&&args.availability!=="unverified")return {error:"Automated imports cannot set prices or verified availability"};
 const [item]=await sql`select i.id,i.status,i.product_id from woodland.product_import_items i join woodland.product_import_jobs j on j.id=i.import_job_id where j.id=${jobId}::uuid and i.external_file_id=${fileId} and j.source_folder_id=${folder} and (j.requested_by=${user.userId}::uuid or ${user.role}='owner') limit 1`;
 if(!item)return {error:"File not queued"};
 if(item.status==="draft_created")return {ok:true,duplicate:true,product_id:item.product_id,published:false};
 if(item.status!=="pending"&&item.status!=="failed")return {error:"Item not eligible"};
 const previous=await sql`select product_id from woodland.product_import_items where external_file_id=${fileId} and status='draft_created' limit 1`;
 if(previous.length)return {error:"Source image already imported; link existing product rather than duplicate"};
 let bytes;
 try{bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));}catch{return {error:"Invalid base64"}}
 if(bytes.length<10||bytes.length>5*1024*1024)return {error:"Image must be 10 bytes to 5 MB"};
 const valid=mime==="image/jpeg"?(bytes[0]===255&&bytes[1]===216&&bytes[2]===255):mime==="image/png"?(bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71):(String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP");
 if(!valid)return {error:"Image signature does not match MIME type"};
 if(!SECRET)return {error:"Storage unavailable"};
 const attachId=clean(args?.product_id,40);
 if(attachId && !uuid.test(attachId))return {error:"Invalid linked product ID"};
 if(attachId){
  const matches=await sql`select p.id from woodland.products p where p.id=${attachId}::uuid and p.catalog_approved=false and p.ai_visible=false and exists (select 1 from woodland.product_import_items i where i.product_id=p.id and i.import_job_id=${jobId}::uuid and i.status='draft_created') limit 1`;
  if(!matches.length)return {error:"Linked draft must belong to the same import job"};
 }
 const checksum=await imageChecksum(bytes);
 const pid=attachId||crypto.randomUUID();
 const ext=mime==="image/jpeg"?"jpg":mime==="image/png"?"png":"webp";
 const path=pid+"/"+crypto.randomUUID()+"."+ext;
 const service=createClient(BASE,SECRET,{auth:{persistSession:false,autoRefreshToken:false}});
 const uploaded=await service.storage.from("woodland-product-photos").upload(path,bytes,{contentType:mime,upsert:false});
 if(uploaded.error)return {error:"Private image storage failed"};
 try{
  await sql.begin(async tx=>{
   const [current]=await tx`select status from woodland.product_import_items where id=${item.id}::uuid for update`;
   if (!current || !["pending","failed"].includes(current.status)) throw Error("Import item no longer eligible");
   if(attachId){
    const [draft]=await tx`select id from woodland.products where id=${pid}::uuid and catalog_approved=false and ai_visible=false for update`;
    if(!draft)throw Error("Linked draft no longer editable");
    await tx`update woodland.products set image_urls=image_urls||to_jsonb(${path}::text),updated_at=now() where id=${pid}::uuid and catalog_approved=false and ai_visible=false`;
   }else{
    await tx`insert into woodland.products(id,name,category,description,starting_price_kes,pricing_type,availability,image_urls,catalog_approved,ai_visible) values(${pid}::uuid,${name},${category},${desc},null,'quote_required','unverified',jsonb_build_array(${path}::text),false,false)`;
   }
   await tx`update woodland.product_import_items set product_id=${pid}::uuid,image_storage_path=${path},image_sha256=${checksum},proposed_fields=${JSON.stringify({name,category,description:desc,source:"AI draft; human review required"})}::jsonb,status='draft_created',processed_at=now(),error_message=null where id=${item.id}::uuid`;
   await tx`update woodland.products set image_urls=(select coalesce(jsonb_agg(image_storage_path order by created_at,external_file_id),'[]'::jsonb) from woodland.product_import_items where product_id=${pid}::uuid and status='draft_created' and image_storage_path is not null),updated_at=now() where id=${pid}::uuid and catalog_approved=false and ai_visible=false`;
   await tx`update woodland.product_import_jobs set processed_files=(select count(*) from woodland.product_import_items where import_job_id=${jobId}::uuid and status in ('draft_created','duplicate')),status='awaiting_review',updated_at=now() where id=${jobId}::uuid`;
  });
 }catch(e){await service.storage.from("woodland-product-photos").remove([path]);return {error:"Database draft creation failed"}}
 return {ok:true,product_id:pid,approved:false,published:false};
}

async function analyzeJob(jobId,user){
 const details=await status(jobId,user);
 if(details.error)return details;
 const rows=await sql`select external_file_id,original_filename,proposed_fields,status,product_id,image_storage_path,error_message from woodland.product_import_items where import_job_id=${jobId}::uuid order by created_at,id limit 100`;
 return {job:details.job,images:rows,visual_analysis_note:"Image filenames are not product labels. Proposed fields are preliminary. Review the actual photographs before grouping products; prices and availability cannot be inferred."};
}
async function downloadDrivePhoto(id,sourceFolder,token){
  const {bytes,mime:declared}=await fetchDrivePhoto(id,sourceFolder,token,AbortSignal.timeout(12000));
  if(bytes.length<100||bytes.length>5*1024*1024)throw new Error("Invalid image size");
  let mime="",ext="";
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255){mime="image/jpeg";ext="jpg"}
  else if(bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71){mime="image/png";ext="png"}
  else if(String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP"){mime="image/webp";ext="webp"}
  else throw new Error("Google Drive returned non-image content. Connect a Drive service account or use authenticated upload.");
  if(mime!==declared)throw Error("Image contents do not match Drive metadata");
  return {bytes,mime,ext};
}
async function createGroupedDraft(args,user){
 const jobId=clean(args?.job_id,40), ids=args?.file_ids;
 const name=clean(args?.name,180),category=clean(args?.category,100),description=clean(args?.description,1800),linked=clean(args?.product_id,40);
 if(!uuid.test(jobId)||!Array.isArray(ids)||ids.length<1||ids.length>3||!name||!category||!description)
  return {error:"Specify job ID, 1-3 source file IDs and draft name/category/description"};
 if(linked&&!uuid.test(linked))return {error:"Invalid linked product ID"};
 if(new Set(ids).size!==ids.length||ids.some(id=>typeof id!=="string"||!/^[A-Za-z0-9_-]{15,120}$/.test(id)))return {error:"Invalid or repeated file IDs"};
 if(!SECRET)return {error:"Storage unavailable; no draft created"};
 const jobs=await sql`select id,status,source_folder_id from woodland.product_import_jobs where id=${jobId}::uuid and (requested_by=${user.userId}::uuid or ${user.role}='owner') limit 1`;
 if(!jobs.length||!approvedFolder(user,jobs[0].source_folder_id,folder)||!["pending","processing","awaiting_review"].includes(jobs[0].status))return {error:"Job not open for import"};
 const rows=await sql`select id,external_file_id,status,product_id from woodland.product_import_items where import_job_id=${jobId}::uuid and external_file_id in ${sql(ids)} order by id`;
 if(rows.length!==ids.length)return {error:"Some image IDs are not in this job"};
 if(rows.some(x=>x.status==="draft_created"))return {error:"At least one source image is already imported; duplicates refused"};
 if(rows.some(x=>!["pending","failed"].includes(x.status)))return {error:"One or more queued items are not eligible"};
 const existing=await sql`select external_file_id from woodland.product_import_items where external_file_id in ${sql(ids)} and status='draft_created' limit 1`;
 if(existing.length)return {error:"Image was previously imported in another job"};
 if(linked){
  const match=await sql`select p.id from woodland.products p where p.id=${linked}::uuid and p.catalog_approved=false and p.ai_visible=false and exists(select 1 from woodland.product_import_items i where i.product_id=p.id and i.import_job_id=${jobId}::uuid and i.status='draft_created') limit 1`;
  if(match.length!==1)return {error:"Cannot append to a draft outside this job"};
 }
 const pid=linked||crypto.randomUUID();
 const service=createClient(BASE,SECRET,{auth:{persistSession:false,autoRefreshToken:false}});
 const uploads=[];
 try{
  const token=await getDriveToken();
  for(const fileId of ids){
   const photo=await downloadDrivePhoto(fileId,jobs[0].source_folder_id,token);
   const path=pid+"/"+crypto.randomUUID()+"."+photo.ext;
   const saved=await service.storage.from("woodland-product-photos").upload(path,photo.bytes,{contentType:photo.mime,upsert:false});
   if(saved.error)throw new Error("Storage upload rejected for "+fileId);
   uploads.push({id:fileId,path,checksum:await imageChecksum(photo.bytes)});
  }
  await sql.begin(async tx=>{
   const locked=await tx`select id,external_file_id,status from woodland.product_import_items where import_job_id=${jobId}::uuid and external_file_id in ${tx(ids)} for update`;
   if(locked.length!==ids.length||locked.some(x=>!["pending","failed"].includes(x.status)))throw new Error("Concurrent processing detected");
   if(linked){
    const revised=await tx`select id from woodland.products where id=${pid}::uuid and catalog_approved=false and ai_visible=false for update`;
    if(revised.length!==1)throw new Error("Linked draft no longer editable");
   }else{
    await tx`insert into woodland.products(id,name,category,description,starting_price_kes,pricing_type,availability,image_urls,catalog_approved,ai_visible,specifications) values(${pid}::uuid,${name},${category},${description},null,'quote_required','unverified','[]'::jsonb,false,false,jsonb_build_object('import_source','google_drive','import_job_id',${jobId}::text,'review_required',true))`;
   }
   for(const f of uploads){
    await tx`update woodland.product_import_items set product_id=${pid}::uuid,image_storage_path=${f.path},image_sha256=${f.checksum},status='draft_created',error_message=null,processed_at=now(),proposed_fields=jsonb_build_object('name',${name}::text,'category',${category}::text,'description',${description}::text,'needs_owner_review',true) where import_job_id=${jobId}::uuid and external_file_id=${f.id}`;
   }
   await tx`update woodland.products set image_urls=image_urls || ${JSON.stringify(uploads.map(f=>f.path))}::text::jsonb,updated_at=now()
      where id=${pid}::uuid and catalog_approved=false and ai_visible=false`;
   await tx`update woodland.product_import_jobs set processed_files=(select count(*) from woodland.product_import_items where import_job_id=${jobId}::uuid and status in ('draft_created','duplicate')),status='awaiting_review',updated_at=now() where id=${jobId}::uuid`;
  });
  return {ok:true,product_id:pid,images_imported:uploads.length,approved:false,published:false,price:null,availability:"unverified",image_paths:uploads.map(x=>x.path)};
 }catch(e){
  if(uploads.length)await service.storage.from("woodland-product-photos").remove(uploads.map(x=>x.path));
  return {error:"Import failed safely: "+String(e?.message||e).slice(0,240),images_imported:0,product_created:false};
 }
}
async function operate(name,args,user){
 if(name==="list_import_jobs")return listJobs(user);
 if(name==="queue_drive_images")return queue(args,user);
 if(name==="get_import_job_details")return status(clean(args?.job_id,40),user);
 if(name==="analyze_furniture_images")return analyzeJob(clean(args?.job_id,40),user);
 if(name==="create_product_drafts")return createGroupedDraft(args,user);
 return {error:"Unknown tool"};
}
Deno.serve(async req=>{
 try{
  const url=new URL(req.url);
  if(req.method==="GET" && (url.pathname.endsWith("/mcp/oauth-protected-resource")||url.pathname.endsWith("/mcp/.well-known/oauth-protected-resource")||url.pathname.endsWith("/.well-known/oauth-protected-resource")))return metadata();
  if(req.method==="GET" && (url.pathname.endsWith("/health")||url.pathname.endsWith("/woodland-product-import")))return json({service:"woodland-product-import",status:"ready",mcp:"/mcp",writes_require_staff_auth:true,oauth_resource_metadata:METADATA_URL});
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"authorization,content-type,mcp-protocol-version"}});
  const user=await auth(req);
  if(!user)return unauthorized();
  if(req.method!=="POST"&&req.method!=="GET")return json({error:"Method not allowed"},405);
  if(url.pathname.endsWith("/mcp")){
   if(req.method!=="POST")return json({error:"JSON-RPC POST required"},405);
   const b=await req.json();
   const ok=result=>json({jsonrpc:"2.0",id:b.id??null,result});
   if(b.method==="initialize")return ok({protocolVersion:"2025-03-26",capabilities:{tools:{}},serverInfo:{name:"woodland-product-import",version:"1.0.0"}});
   if(b.method==="notifications/initialized")return new Response(null,{status:202});
   if(b.method==="ping")return ok({});
   if(b.method==="tools/list")return ok({tools:toolDefs});
   if(b.method==="tools/call"){const res=await operate(b.params?.name,b.params?.arguments||{},user);return ok({content:[{type:"text",text:JSON.stringify(res)}],isError:!!res.error})}
   return json({jsonrpc:"2.0",id:b.id??null,error:{code:-32601,message:"Method not found"}});
  }
  if(url.pathname.endsWith("/jobs")&&req.method==="GET")return json(await listJobs(user));
  if(url.pathname.endsWith("/queue")&&req.method==="POST")return json(await queue(await req.json(),user));
  if(url.pathname.endsWith("/job")&&req.method==="GET")return json(await status(url.searchParams.get("id"),user));
  if(url.pathname.endsWith("/ingest")&&req.method==="POST")return json(await ingest(await req.json(),user));
  return json({error:"Not found"},404);
 }catch(e){return json({error:"Request failed"},500)}
});
