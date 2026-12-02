import { phase2, receiptDeliveryUpdate } from "../functions/woodland-management/phase2.ts";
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
    if(sql.includes("insert into woodland.receipt_delivery_jobs")){
      if (state && state!=="failed" && !(state==="delivered" && params[3]===true))return [];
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
    equal((await (await call("phase2_send","owner",{recipient})).json()).state,"failed");
    routeStatus=201;
    equal((await (await call("phase2_send","owner",{recipient})).json()).state,"accepted");
    equal((await call("phase2_send","owner",{recipient,resend:true})).status,409);
    equal((await event("wrong","DELIVERY_ACK")).status,401);
    await event("synthetic-test-secret","SERVER_ACK");
    await event("synthetic-test-secret","DELIVERY_ACK","254755555011");
    equal(state,"accepted");
    await event("synthetic-test-secret","DELIVERY_ACK");
    equal(state,"delivered");
    routeStatus=503;
    equal((await (await call("phase2_send","owner",{recipient,resend:true})).json()).state,"unknown");
    equal((await call("phase2_send","owner",{recipient,resend:true})).status,409);
    equal(sends,3);
  } finally {
    globalThis.fetch=old;
  }
});
