import {execFileSync,spawn} from "node:child_process";
import assert from "node:assert/strict";
import {randomBytes,createHash} from "node:crypto";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {writeFile,readFile,rm} from "node:fs/promises";

const origin="http://127.0.0.1:54321";
const edge="http://127.0.0.1:8000";
const qa=join(process.env.RUNNER_TEMP,"woodland-orders-ci");
const real=process.env.WOODLAND_REAL_SAMPLE==="1";
const samplePath=join(process.env.RUNNER_TEMP,"woodland-sample.json");
const report={scope:real?"four approved photo fixtures":"synthetic fixtures only"};
let server;
let stage="validate runner isolation";
const run=(command,args,options={})=>execFileSync(command,args,{encoding:"utf8",stdio:["pipe","pipe","pipe"],...options}).trim();
const request=(url,{token,key,data}={})=>fetch(url,{
  method:data?"POST":"GET",redirect:"error",
  headers:{...(key?{apikey:key}:{}),...(token?{Authorization:"Bearer "+token}:{}),...(data?{"Content-Type":"application/json"}:{})},
  body:data?JSON.stringify(data):undefined,
});
async function closeServer(){
  if(!server || server.exitCode!==null || server.signalCode!==null)return;
  const exited=new Promise(resolve=>server.once("exit",resolve));
  server.kill("SIGTERM");
  await exited;
}
async function startServer(path,ready,env){
  await closeServer();
  server=spawn("deno",["run","--no-lock","--allow-net=0.0.0.0:8000,127.0.0.1:54321,127.0.0.1:54322","--allow-env",path],{env,stdio:"ignore"});
  for(let n=0;n<40;n++){
    if(server.exitCode!==null)throw Error("Isolated Edge process exited");
    try{
      const response=await fetch(edge+ready,{signal:AbortSignal.timeout(1000)});
      if([200,401].includes(response.status)){await response.body?.cancel(); return;}
    }catch{}
    await delay(1000);
  }
  throw Error("Isolated Edge did not start");
}
try{
  const status=JSON.parse(run("supabase",["--workdir",qa,"status","--output","json"]));
  const db=new URL(status.DB_URL);
  assert.equal(status.API_URL,origin);
  assert.equal(db.hostname,"127.0.0.1");
  assert.equal(db.port,"54322");
  const postgres=sql=>run("docker",["exec","-i","supabase_db_woodland-orders-ci","psql","-U","postgres","-d","postgres","-At","-v","ON_ERROR_STOP=1"],{input:sql});
  const env={PATH:process.env.PATH,HOME:process.env.HOME,SUPABASE_URL:origin,SUPABASE_DB_URL:status.DB_URL,
    SUPABASE_PUBLISHABLE_KEY:status.ANON_KEY,SUPABASE_SERVICE_ROLE_KEY:status.SERVICE_ROLE_KEY};
  const email="import-manager-"+randomBytes(6).toString("hex")+"@example.test";
  const password=randomBytes(24).toString("hex");
  stage="seed and sign in synthetic manager";
  const created=await request(origin+"/auth/v1/admin/users",{token:status.SERVICE_ROLE_KEY,key:status.SERVICE_ROLE_KEY,data:{email,password,email_confirm:true}});
  assert.equal(created.status,200);
  const {id}=await created.json();
  assert.match(id,/^[0-9a-f-]{36}$/);
  postgres("insert into woodland.staff_accounts(auth_user_id,email,display_name,role,active) values ('"+id+"','"+email+"','QA importer','manager',true);");
  const auth=await request(origin+"/auth/v1/token?grant_type=password",{key:status.ANON_KEY,data:{email,password}});
  assert.equal(auth.status,200);
  const {access_token:token}=await auth.json();
  assert(token);
  stage="run candidate importer and reject unauthenticated queue";
  await startServer("import-candidate/supabase/functions/woodland-product-import/index.ts","/health",env);
  const call=async(path,data)=>await (await request(edge+path,{token,data})).json();
  const queue=(file,revision)=>call("/queue",{files:[{id:file,name:"qa.png",revision}]});
  assert.equal((await request(edge+"/queue",{data:{files:[]}})).status,401);

  if(real){
    stage="validate transferred samples and provisional grouping";
    const fixture=JSON.parse(await readFile(samplePath,"utf8"));
    await rm(samplePath);
    const photos=fixture.photos;
    const hashes=photos.map(photo=>createHash("sha256").update(Buffer.from(photo.bytes,"base64")).digest("hex"));
    assert.equal(photos.length,4);
    assert.equal(new Set(hashes).size,3);
    assert.equal(fixture.review.observations.length,3);
    assert.equal(fixture.review.requires_manual_grouping_and_approval,true);
    assert(fixture.review.group_suggestions.every(group=>group.review_required===true));
    const reviewByHash=new Map();
    const drafts=new Map();
    stage="queue imported sample with synthetic source identities";
    const job=await call("/queue",{files:photos.map((_,i)=>({id:"synthetic-real-photo-"+i,name:"sample-"+i+".jpg",revision:"1"}))});
    assert(job.ok);
    for(let i=0;i<photos.length;i++){
      const photo=photos[i];
      if(!reviewByHash.has(hashes[i]))reviewByHash.set(hashes[i],"photo_"+(reviewByHash.size+1));
      const observation=fixture.review.observations.find(row=>row.ref===reviewByHash.get(hashes[i]));
      assert(observation);
      const args={job_id:job.job_id,file_id:"synthetic-real-photo-"+i,name:"QA sample "+observation.ref,category:observation.furniture_type,
        description:[...observation.visible_colours,...observation.shape_features,...observation.upholstery_features].join(", "),
        mime_type:photo.mime,image_base64:photo.bytes};
      stage="import real photo bytes and collapse exact duplicates";
      const imported=await call("/ingest",args);
      if(drafts.has(hashes[i])){assert(!imported.ok || imported.duplicate);continue;}
      assert(imported.ok);
      assert.match(imported.product_id,/^[0-9a-f-]{36}$/);
      drafts.set(hashes[i],imported.product_id);
      const replay=await call("/ingest",args);
      assert(replay.ok && replay.duplicate && replay.product_id===imported.product_id);
    }
    stage="verify changed source is flagged";
    const revised=await queue("synthetic-real-photo-0","2");
    const revisedStatus=await call("/job?id="+revised.job_id);
    assert.match(revisedStatus.items[0].error_message,/revision changed/);
    stage="verify draft privacy and exclusion from the agent catalog predicate";
    assert.equal(postgres("select count(*) from woodland.products where name like 'QA sample %' and not catalog_approved and not ai_visible and starting_price_kes is null and availability='unverified';"),"3");
    assert.equal(postgres("select count(*) from woodland.products where name like 'QA sample %' and catalog_approved=true and ai_visible=true;"),"0");
    assert.equal(postgres("select count(*) from storage.objects where bucket_id='woodland-product-photos';"),"3");
    await startServer("import-candidate/supabase/functions/woodland-management/index.ts","/?action=overview",env);
    assert.equal((await request(edge+"/?action=products")).status,401);
    const view=await request(edge+"/?action=products",{token});
    assert.equal(view.status,200);
    const products=(await view.json()).products;
    stage="compare signed image bytes and deny unsigned reads";
    for(const [checksum,id] of drafts){
      const draft=products.find(row=>row.id===id);
      assert(draft && !draft.catalog_approved && !draft.ai_visible);
      const signed=new URL(draft.preview_image_urls[0]);
      assert.equal(signed.origin,origin);
      const publicImage=new URL(signed);
      publicImage.pathname=publicImage.pathname.replace("/object/sign/","/object/public/");
      publicImage.search="";
      assert(!(await fetch(publicImage,{redirect:"error"})).ok);
      const image=await fetch(signed,{redirect:"error"});
      assert(image.ok);
      assert.equal(createHash("sha256").update(Buffer.from(await image.arrayBuffer())).digest("hex"),checksum);
    }
    report.importer="PASS: four input photos, three private drafts, exact duplicate blocked, safe replay and revision review";
    report.grouping="PASS: stored analysis verified as provisional; separate candidates retained";
    report.dashboardApi="PASS: signed image hashes match, anonymous product and object requests denied";
    report.agentPredicate="PASS: zero drafts match catalog_approved=true AND ai_visible=true; live WhatsApp execution out of scope";
    await closeServer();
    stage="render private product drafts in authenticated browser";
    const gateway=spawn(process.execPath,["supabase/tests/ci/serve-candidate.mjs"],{env:{...process.env,QA_CANDIDATE_PATH:"import-candidate",QA_ORDERS:"false",QA_FINANCE:"unset"},stdio:"ignore"});
    try{
      const base="http://127.0.0.1:54329";
      for(let i=0;i<25;i++){
        try{if((await fetch(base+"/functions/v1/woodland-management?action=overview")).status===401)break;}catch{}
        await delay(1000);
      }
      const {smoke}=await import("./browser.mjs");
      process.chdir("import-candidate");
      try{await smoke(base,status.ANON_KEY,{email,password},"product-sample");}
      finally{process.chdir("..");}
    }finally{gateway.kill("SIGTERM");}
    report.browser="PASS: authenticated dashboard rendered three draft cards and loaded three private images";
  }else{
  const ids=["synthetic-drive-image-A","synthetic-drive-image-B"];
  const png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPz8AAAAASUVORK5CYII=";
  const first=await queue(ids[0],"1");
  const second=await queue(ids[1],"1");
  assert(first.ok&&second.ok);
  const args={name:"QA private vision draft",category:"Sofa",description:"Synthetic visual fixture",mime_type:"image/png",image_base64:png};
  stage="create one private draft under concurrent same-content requests";
  const result=await Promise.all([first,second].map((job,index)=>call("/ingest",{...args,job_id:job.job_id,file_id:ids[index]})));
  assert.equal(result.filter(row=>row.ok).length,1);
  const index=result.findIndex(row=>row.ok);
  const product=result[index].product_id;
  assert.match(product,/^[0-9a-f-]{36}$/);
  assert.equal(postgres("select count(*) from woodland.products where name='QA private vision draft' and not catalog_approved and not ai_visible and starting_price_kes is null and availability='unverified';"),"1");
  assert.equal(postgres("select count(*) from storage.objects where bucket_id='woodland-product-photos';"),"1");
  stage="verify idempotent replay and revised source review";
  const replay=await call("/ingest",{...args,job_id:[first,second][index].job_id,file_id:ids[index]});
  assert(replay.ok&&replay.duplicate);
  assert.equal(replay.product_id,product);
  const revised=await queue(ids[index],"2");
  assert(revised.ok);
  const job=await call("/job?id="+revised.job_id);
  assert.equal(job.items[0].status,"duplicate");
  assert.match(job.items[0].error_message,/revision changed/);
  assert.equal(job.items[0].product_id,product);
  report.importer="PASS: scoped QA Manager, private draft, checksum collision, safe replay and revision review";

  stage="read draft through candidate dashboard API";
  await startServer("import-candidate/supabase/functions/woodland-management/index.ts","/?action=overview",env);
  const products=await request(edge+"/?action=products",{token});
  assert.equal(products.status,200);
  const draft=(await products.json()).products.find(item=>item.id===product);
  assert(draft && !draft.catalog_approved && !draft.ai_visible);
  const signed=new URL(draft.preview_image_urls[0]);
  assert.equal(signed.origin,origin);
  assert.match(signed.pathname,/^\/storage\/v1\/object\/sign\/woodland-product-photos\//);
  const unsigned=new URL(signed);
  unsigned.pathname=unsigned.pathname.replace("/object/sign/","/object/public/");
  unsigned.search="";
  const publicRead=await fetch(unsigned,{redirect:"error"});
  assert(!publicRead.ok);
  await publicRead.body?.cancel();
  const image=await fetch(signed,{redirect:"error"});
  assert(image.ok);
  assert.equal(Buffer.from(await image.arrayBuffer()).toString("base64"),png);
  report.dashboard="PASS: authenticated draft with signed private photo; anonymous object read denied";
  }
}catch(error){
  report.failure=stage;
  if(error?.code==="ERR_ASSERTION")report.assertion="fixture or response did not meet expected contract";
  process.exitCode=1;
}finally{
  await closeServer();
  await writeFile("import-candidate/qa-report/importer.json",JSON.stringify(report,null,2)+"\n");
  console.log(JSON.stringify(report));
}
