import assert from "node:assert/strict";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const modules=process.env.WOODLAND_TEST_NODE_MODULES;
const {PGlite}=createRequire(import.meta.url)(modules+"/@electric-sql/pglite");
const db=new PGlite();
const query=async(sql,args)=>(await db.query(sql,args)).rows;
const fixtures=process.env.WOODLAND_TEST_BASELINE;
const sql=fixtures?await readFile(fixtures,"utf8"):execFileSync("git",["show","01c336d:supabase/tests/ci/schema-baseline.sql"],{encoding:"utf8"});
const owner=randomUUID();
const first=randomUUID();
const historical=randomUUID();
const url="https://example.invalid";
const recipient="12025550142";
const env=new Map();
globalThis.Deno={env:{get:key=>env.get(key)}};
const moduleSource=await readFile("supabase/functions/woodland-management/order-acknowledgement.ts","utf8");
const {dispatchOrderAcknowledgement,orderAcknowledgementDeliveryUpdate}=await import(
  "data:text/javascript;base64,"+Buffer.from(stripTypeScriptTypes(moduleSource)).toString("base64"));
const install=async(name)=>db.exec(await readFile("supabase/migrations/"+name,"utf8"));
const job=async()=> (await query("select * from woodland.order_acknowledgements where order_id=$1",[first]))[0];
try {
  await db.exec("create role anon;create role authenticated;create role service_role;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);");
  await db.exec(sql);
  await install("20261202130000_showroom_operations.sql");
  await install("20261202055912_phase2_payment_core.sql");
  await install("20261204090000_showroom_order_improvements.sql");
  await install("20261204103000_showroom_lifecycle.sql");
  await query("insert into woodland.staff_accounts(id,email,display_name,role,active) values($1,'qa@example.invalid','Fictional owner','owner',true)",[owner]);
  const create=async(id,phone)=>query("select woodland.save_showroom_order($1,$2::jsonb)",[owner,JSON.stringify({
    id,operation:"create",sales_type:"custom",platform_source:"walk_in",served_by:owner,
    customer_name:"Amani Example",customer_phone:phone,showroom_product:"Fictional sofa",
    quoted_total_kes:"85000",transport_agreement:"client",transport_amount_kes:"5000",payment_arrangement:"full",
    customer_specifications:{},operational_status:"received"
  })]);
  await create(historical,"+12025550141");
  await install("20261204110000_showroom_acknowledgements.sql");
  await create(first,"+"+recipient);
  await query("update woodland.orders set confirmed_at=now(),status='confirmed' where id in ($1,$2)",[first,historical]);
  const payment=async(order,id,operation,fields)=>query("select woodland.phase2_payment($1,$2,$3::jsonb)",[owner,order,JSON.stringify({operation,id,...fields})]);
  const pay=async(order,amount,reference,shouldVerify=true)=>{
    const id=randomUUID();
    await payment(order,id,"record",{amount,method:"mpesa",purpose:amount==="90000"?"full":"deposit",paid_at:"2026-11-28T09:00:00Z",reference});
    if(shouldVerify) await payment(order,id,"verify",{review_confirmed:true,reason:"Fictional reconciliation"});
    return id;
  };
  await query("update woodland.order_acknowledgement_settings set queue_enabled=true where singleton");
  await pay(historical,"90000","ACK-HISTORICAL");
  assert.equal((await query("select count(*)::int n from woodland.order_acknowledgements"))[0].n,0);
  await pay(first,"30000","ACK-DEPOSIT");
  assert.equal(await job(),undefined);
  const final=await pay(first,"60000","ACK-BALANCE",false);
  assert.equal(await job(),undefined);
  for(let count=0;count<2;count++) await payment(first,final,"verify",{review_confirmed:true,reason:"Fictional reconciliation"});
  assert.equal((await query("select count(*)::int n from woodland.order_acknowledgements"))[0].n,1);
  assert.equal((await job()).recipient,recipient);
  assert.match((await job()).body,/Hello Amani,[\s\S]+WDL-\d{4}-02/);
  assert.equal(await dispatchOrderAcknowledgement(query,first),"disabled");

  env.set("WOODLAND_ORDER_ACK_WHATSAPP_ENABLED","true");
  env.set("WOODLAND_EVOLUTION_URL",url);
  env.set("WOODLAND_EVOLUTION_KEY","fictional-local-only");
  env.set("WOODLAND_ORDER_ACK_WEBHOOK_SECRET","fictional-webhook-secret");
  env.set("WOODLAND_ORDER_ACK_TEST_RECIPIENTS","12025550140");
  assert.equal(await dispatchOrderAcknowledgement(query,first),"not_claimed");
  env.set("WOODLAND_ORDER_ACK_TEST_RECIPIENTS",recipient);
  let calls=0;
  globalThis.fetch=async(endpoint,options)=>{
    calls++;
    assert.equal(String(endpoint),url+"/message/sendText/Woodland");
    assert.equal(JSON.parse(options.body).number,recipient);
    return calls===1?Response.json({}, {status:422}):Response.json({
      key:{fromMe:true,remoteJid:recipient+"@s.whatsapp.net",id:"TESTPROVIDER1234"}
    });
  };
  assert.equal(await dispatchOrderAcknowledgement(query,first),"failed");
  assert.equal(await dispatchOrderAcknowledgement(query,first,true),"accepted");
  assert.equal(await dispatchOrderAcknowledgement(query,first,true),"not_claimed");
  assert.equal(calls,2);
  assert.equal((await job()).state,"accepted");
  const callback=new Request(url,{method:"POST",headers:{"X-Woodland-Order-Ack-Secret":"fictional-webhook-secret"},
    body:JSON.stringify({instance:"Woodland",event:"messages.update",data:{
      fromMe:true,remoteJid:recipient+"@s.whatsapp.net",keyId:"TESTPROVIDER1234",status:"DELIVERY_ACK"}})});
  assert.equal((await orderAcknowledgementDeliveryUpdate(callback,query,(body,status=200)=>Response.json(body,{status}))).status,200);
  assert.equal((await job()).state,"delivered");
  console.log("PASS acknowledgement qualification, historical exclusion, verification replay, allowlist, controlled retry and delivery confirmation with mocked Evolution.");
} finally {
  await db.close();
}
