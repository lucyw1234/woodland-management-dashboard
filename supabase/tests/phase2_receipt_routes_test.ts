import { phase2, phase2FinanceEnabled, receiptDeliveryUpdate } from "../functions/woodland-management/phase2.ts";
import type { Query } from "../functions/woodland-management/showroom.ts";

Deno.test("private download, delivery acknowledgment, and safe resend", async () => {
  for (const [name,value] of Object.entries({
    WOODLAND_PHASE2_ACCEPTANCE_PROJECT_URL:"https://edge.test",WOODLAND_PHASE2_TEST_RECIPIENT:"254755555010",WOODLAND_PHASE2_FINANCE_ENABLED:"true",WOODLAND_PHASE2_WHATSAPP_ENABLED:"true",
    WOODLAND_EVOLUTION_URL:"https://evolution.test",WOODLAND_EVOLUTION_KEY:"synthetic",
    WOODLAND_RECEIPT_WEBHOOK_SECRET:"synthetic-test-secret",SUPABASE_SERVICE_ROLE_KEY:"synthetic",
  })) Deno.env.set(name,value);
  const id="01d789d2-a94e-4b59-ab2e-419f4de94a0c";
  const recipient="254755555010";
  const number="TEST-WDL-RCP-000001";
  const document=id+"/"+number+"/synthetic.pdf";
  const reply=(data:unknown,status=200)=>Response.json(data,{status});
  let state="", provider="", sends=0;
  let routeStatus=201;
  const snapshot={customer:"Fictional QA",phone:recipient,received:3000000,subtotal:9000000,discount:0,transport:200000,previousPayments:2000000};
  const query:Query=async (sql,params=[])=>{
    if(sql.includes("select document_url"))return [{document_url:document}];
    if(sql.includes("select r.receipt_number"))return [{receipt_number:number,document_url:document,phone:recipient,phase2_snapshot:snapshot}];
    if(sql.includes("select state from woodland.receipt_delivery_jobs"))return state?[{state}]:[];
    if(sql.includes("insert into woodland.receipt_delivery_jobs")){
      if (state && (!params[4] || (state!=="failed" && !(state==="delivered" && params[3]===true))))return [];
      state="sending";provider="";
      return [{receipt_id:id}];
    }
    if(sql.includes("insert into woodland.operations_change_audit"))return [];
    if(sql.includes("provider_message_id=$4")){
      state=String(params[2]);provider=String(params[3]||"");return [];
    }
    if(sql.includes("state='delivered'")){
      if (state==="accepted" && provider===params[0] && recipient===params[1])state="delivered";
      return [];
    }
    throw Error("Unexpected SQL");
  };
  const old=globalThis.fetch;
  const equal=(actual:unknown,expected:unknown)=>{if(actual!==expected)throw Error("Expected "+expected+" but got "+actual);};
  globalThis.fetch=async(input,init)=>{
    const host=new URL(String(input)).hostname;
    if(host==="edge.test") {
      if (String(input).includes("/object/sign/"))return Response.json({signedURL:"/object/sign/woodland-order-receipts/"+document+"?token=synthetic"});
      return new Response("%PDF-synthetic",{headers:{"Content-Type":"application/pdf"}});
    }
    equal(host,"evolution.test");
    sends++;
    equal(JSON.parse(String(init?.body)).fileName,"Woodland-Receipt-"+number+".pdf");
    return Response.json(routeStatus===201?{status:"PENDING",key:{id:"MSGTEST"+String(sends).padStart(5,"0")}}:{error:"synthetic"},{status:routeStatus});
  };
  const call=(action:string,role:string,data?:Record<string,unknown>)=>{
    const url=new URL("https://dashboard.test/?id="+id);
    return phase2(new Request(url,data?{method:"POST",body:JSON.stringify(data)}:{}),url,action,{id,role},query,reply,"https://edge.test");
  };
  const event=(secret:string,s:string,phone=recipient)=>receiptDeliveryUpdate(new Request("https://dashboard.test",{
    method:"POST",headers:{"X-Woodland-Receipt-Secret":secret},
    body:JSON.stringify({instance:"Woodland",event:"messages.update",data:{status:s,keyId:provider,fromMe:true,remoteJid:phone+"@s.whatsapp.net"}}),
  }),query,reply,"https://edge.test");
  try {
    equal((await call("phase2_download","sales")).status,403);
    const download=(await (await call("phase2_download","manager")).json()).url;
    equal(new URL(download).hostname,"edge.test");
    equal(download.includes("token=synthetic"),true);
    equal((await call("phase2_send","owner",{recipient:"254755555011"})).status,409);
    routeStatus=422;
    equal((await (await call("phase2_send","manager",{recipient})).json()).state,"failed");
    routeStatus=201;
    equal((await call("phase2_send","manager",{recipient})).status,403);
    equal((await (await call("phase2_send","owner",{recipient})).json()).state,"accepted");
    equal((await call("phase2_send","owner",{recipient,resend:true})).status,409);
    equal((await event("wrong","DELIVERY_ACK")).status,401);
    await event("synthetic-test-secret","SERVER_ACK");
    await event("synthetic-test-secret","DELIVERY_ACK","254755555011");
    equal(state,"accepted");
    await event("synthetic-test-secret","DELIVERY_ACK");
    equal(state,"delivered");
    equal((await call("phase2_send","manager",{recipient,resend:true})).status,403);
    routeStatus=503;
    equal((await (await call("phase2_send","owner",{recipient,resend:true})).json()).state,"unknown");
    equal((await call("phase2_send","owner",{recipient,resend:true})).status,409);
    equal(sends,3);
  } finally {
    globalThis.fetch=old;
  }
});
Deno.test("dashboard generates a branded TEST PDF and fails closed on production", async () => {
  Deno.env.set("WOODLAND_PHASE2_FINANCE_ENABLED","true");
  Deno.env.set("WOODLAND_PHASE2_WHATSAPP_ENABLED","true");
  const production="https://xwhxvzlsawfktnezogng.supabase.co";
  const sandbox="https://acceptance.test";
  Deno.env.set("WOODLAND_PHASE2_ACCEPTANCE_PROJECT_URL",production);
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY","synthetic");
  const id="01d789d2-a94e-4b59-ab2e-419f4de94a0c";
  const receiptId="df428879-ba2d-4343-971b-e92160c9ae5a";
  const number="TEST-WDL-RCP-000001";
  const snapshot={
    issuedAt:"2026-12-02T09:00:00Z",customer:"Fictional QA",phone:"+12025550142",orderNumber:"QA-1",furniture:"QA sofa",
    subtotal:9000000,discount:200000,transport:400000,previousPayments:2000000,received:3000000,
    method:"M-Pesa",reference:"SAMPLE-1",purpose:"Deposit",staff:"QA Owner",
  };
  let publishedPath="";
  let attempts=0;
  let failUpload=true;
  let finalized=false;
  let bytes:Uint8Array|undefined;
  const query:Query=async (sql,params=[])=>{
    if(sql.includes("test_receipt_counter"))return [{next_number:"1"}];
    if(sql.includes("phase2_prepare_receipt"))return [{result:{id:receiptId,status:finalized?"issued":"generating",number:finalized?number:null,snapshot}}];
    if(sql.includes("finalize_test_receipt")){
      if(!publishedPath.includes(receiptId+"/"+number+"/")||params[3]!==publishedPath)throw Error("PDF path does not match proposal");
      finalized=true;
      return [{number}];
    }
    if(sql.includes("select document_url"))return [{document_url:publishedPath}];
    throw Error("Unexpected SQL: "+sql.slice(0,50));
  };
  const previousFetch=globalThis.fetch;
  const equal=(actual:unknown,expected:unknown)=>{if(actual!==expected)throw Error("Expected "+expected+" but got "+actual);};
  globalThis.fetch=async(input,init)=>{
    const url=new URL(String(input));
    equal(url.origin,sandbox);
    if(url.pathname.includes("/object/sign/"))return Response.json({signedURL:"/object/sign/woodland-order-receipts/"+publishedPath+"?token=synthetic"});
    equal(init?.method,"POST");
    attempts++;
    if(failUpload)return Response.json({message:"Simulated private storage outage"},{status:503});
    publishedPath=url.pathname.split("/woodland-order-receipts/")[1];
    bytes=init?.body as Uint8Array;
    return Response.json({Key:"woodland-order-receipts/"+publishedPath});
  };
  const invoke=(action:string,base:string)=>{
    const url=new URL("https://dashboard.test/?id="+id);
    const req=new Request(url,action==="phase2_issue"?{method:"POST",body:"{}"}:{});
    return phase2(req,url,action,{id,role:"manager"},query,(payload,status=200)=>Response.json(payload,{status}),base);
  };
  try {
    equal((await invoke("phase2_issue",production)).status,503);
    Deno.env.set("WOODLAND_PHASE2_ACCEPTANCE_PROJECT_URL",sandbox);
    equal((await invoke("phase2_issue",sandbox)).status,502);
    equal(finalized,false);
    failUpload=false;
    equal((await (await invoke("phase2_issue",sandbox)).json()).number,number);
    const {PDFDocument}=await import("npm:pdf-lib@1.17.1");
    const pdf=await PDFDocument.load(bytes!);
    equal(pdf.getTitle(),"Woodland Payment Receipt "+number);
    equal(pdf.getPageCount(),1);
    equal((await (await invoke("phase2_issue",sandbox)).json()).number,number);
    equal(attempts,2);
    equal((await (await invoke("phase2_download",sandbox)).json()).url.includes("token=synthetic"),true);
  } finally {
    globalThis.fetch=previousFetch;
  }
});


Deno.test("production mode requires explicit approval and the database switch", async () => {
  const production="https://xwhxvzlsawfktnezogng.supabase.co";
  Deno.env.set("WOODLAND_PHASE2_FINANCE_ENABLED","true");
  Deno.env.set("WOODLAND_PHASE2_ACCEPTANCE_PROJECT_URL",production);
  Deno.env.delete("WOODLAND_PHASE2_PRODUCTION_APPROVED");
  let calls=0;
  let enabled=false;
  const query:Query=async()=>{
    calls++;
    return [{issuance_enabled:enabled}];
  };
  try {
    if(await phase2FinanceEnabled(production,query)||calls!==0)throw Error("Acceptance config activated production");
    Deno.env.set("WOODLAND_PHASE2_PRODUCTION_APPROVED","true");
    if(await phase2FinanceEnabled(production,query)||Number(calls)!==1)throw Error("Closed database switch was ignored");
    enabled=true;
    if(!(await phase2FinanceEnabled(production,query)))throw Error("Approved production switch was ignored");
  } finally {
    Deno.env.delete("WOODLAND_PHASE2_PRODUCTION_APPROVED");
  }
});
