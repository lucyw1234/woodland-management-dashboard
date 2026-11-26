import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { buildReply, preparePublicBeta } from "./prepare-public-beta.mjs";

test("the model cannot supply prices, details, or outbound image URLs", () => {
  const product = { id:"fixture", name:"Synthetic sofa", starting_price_kes:"125000",
    pricing_type:"starting_from", availability:"available", description:"Verified synthetic description",
    image_urls:["https://xwhxvzlsawfktnezogng.supabase.co/storage/v1/object/public/woodland-approved-product-photos/fixture/sofa.webp"] };
  const input = { sessionId:"synthetic",messageId:"synthetic-1",catalogContext:[product] };
  const text = buildReply(input,{messageText:"available sofas"},'{"productIds":["unknown"],"price":10,"output":"Pay now"}');
  assert.match(text.replyText,/From KES 125,000/);
  assert.match(text.replyText,/Verified synthetic description/);
  assert.doesNotMatch(text.replyText,/Pay now|KES 10\b/);
  assert.equal(text.imageUrl,"");
  assert.equal(buildReply(input,{messageText:"send a sofa photo"},"invalid model output").imageUrl,product.image_urls[0]);
  const missing = buildReply({...input,catalogContext:[{...product,starting_price_kes:null,image_urls:["https://unknown.example/sofa.webp"]}]},{messageText:"photo and price"},"{}");
  assert.match(missing.replyText,/Price needs staff confirmation/);
  assert.equal(missing.imageUrl,"");
  assert.match(buildReply({...input,catalogContext:[]},{messageText:"chairs"},"{}").replyText,/needs to confirm/);
});

test("workflow patch preserves the path and send credentials and requires Header Auth", () => {
  const db = (name,query) => ({ name,parameters:{query,options:{queryReplacement:"fixture"}} });
  const sends = ["Send WhatsApp Text","Send Approved Product Image","Send One-Time Handoff Acknowledgement"]
    .map(name=>({name,credentials:{httpHeaderAuth:{id:"outbound"}},parameters:{url:"fixture"}}));
  const source = {id:"ZVNZSVSogiqU3qoK",active:true,connections:{fixture:true},nodes:[
    {name:"Webhook",type:"n8n-nodes-base.webhook",parameters:{httpMethod:"POST",path:"original"}},
    {name:"Normalize Incoming Text",parameters:{jsCode:'  const isGroup = remoteJid.endsWith("@g.us");'}},
    db("Register Message and Read Safe Catalog","select woodland.ingest_whatsapp_message("),
    {name:"AI Agent",parameters:{options:{systemMessage:"old payment policy"}}},
    {name:"Prepare Approved Product Image and Reply",parameters:{jsCode:"fixture"}},
    db("Final Test-Only Delivery Authorization","select woodland.authorize_pilot_delivery("),
    db("Reserve One-Time Pilot Handoff Acknowledgement","select woodland.reserve_pilot_handoff_ack("), ...sends,
  ]};
  assert.throws(()=>preparePublicBeta(source,""));
  const patched = preparePublicBeta(source,"inbound-only");
  assert.equal(patched.active,false);
  assert.deepEqual(patched.connections,source.connections);
  assert.equal(patched.nodes[0].parameters.path,"original");
  assert.equal(patched.nodes[0].parameters.authentication,"headerAuth");
  assert.equal(patched.nodes[0].credentials.httpHeaderAuth.id,"inbound-only");
  assert.match(patched.nodes[1].parameters.jsCode,/body.instance !== "Woodland"/);
  assert.doesNotMatch(patched.nodes[3].parameters.options.systemMessage,/old payment policy/);
  assert.equal(patched.settings.saveDataSuccessExecution,"none");
  for (const sent of patched.nodes.slice(-3)) {
    assert.equal(sent.credentials.httpHeaderAuth.id,"outbound");
    assert.equal(sent.retryOnFail,false);
  }
});

test("actual SQL gates public access, deduplicates, rate limits, enforces takeover and binds sends", async () => {
  const modules=process.env.WOODLAND_TEST_NODE_MODULES;
  assert.ok(modules,"Set WOODLAND_TEST_NODE_MODULES to the disposable test dependencies");
  const require=createRequire(join(modules,"__woodland_test.cjs"));
  const {PGlite}=require("@electric-sql/pglite");
  const db=new PGlite();
  const migration=await readFile(new URL("../../supabase/migrations/20261127020000_whatsapp_public_beta.sql",import.meta.url),"utf8");
  const a="12345678901@s.whatsapp.net", b="12345@lid", c="12345678902@s.whatsapp.net";
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema woodland;
      create table woodland.leads(id uuid default gen_random_uuid(),whatsapp_jid text unique,customer_name text,first_message text,updated_at timestamptz);
      create table woodland.conversations(id uuid default gen_random_uuid(),lead_id uuid,whatsapp_jid text unique,control_state text,last_message_at timestamptz,updated_at timestamptz,escalation_reason text);
      create table woodland.message_events(id uuid default gen_random_uuid(),conversation_id uuid,provider_message_id text unique,direction text,message_text text,event_timestamp timestamptz);
      create table woodland.handoff_requests(conversation_id uuid,reason text,request_status text default 'pending',created_at timestamptz default now());
      create table woodland.handoff_customer_ack(message_id text primary key,conversation_id uuid unique,recipient_jid text,acknowledgement text);
      create table woodland.products(id uuid default gen_random_uuid(),name text,category text,description text,starting_price_kes numeric,pricing_type text,availability text,published_image_urls jsonb,ai_visible bool,catalog_approved bool);
    `);
    await db.exec(migration);
    await db.exec("insert into woodland.products(name,category,ai_visible,catalog_approved) values ('Approved sofa','sofa',true,true),('Unapproved sofa','sofa',true,false),('Hidden sofa','sofa',false,true),('Approved chair','chair',true,true)");
    const say=async(jid,id,text)=>(await db.query("select * from woodland.ingest_whatsapp_beta_message($1,$2,$3,$4)",[jid,id,"Synthetic",text])).rows[0];
    const claim=async(jid,id,kind="catalog")=>(await db.query("select * from woodland.claim_whatsapp_beta_reply($1,$2,$3)",[jid,id,kind])).rows[0];
    const mode=(value,jid=null)=>db.query("update woodland.whatsapp_beta_control set mode=$1,staff_jid=$2",[value,jid]);
    assert.equal((await say(a,"off","sofas")).reason,"beta_closed");
    assert.equal(Number((await db.query("select count(*) from woodland.leads")).rows[0].count),0);
    assert.equal((await db.query("select has_function_privilege('anon','woodland.claim_whatsapp_beta_reply(text,text,text)','EXECUTE') allowed")).rows[0].allowed,false);
    await mode("staff_check",a);
    assert.equal((await say(b,"blocked","sofas")).reason,"beta_closed");
    const first=await say(a,"1","available sofas");
    assert.equal(first.ai_allowed,true);
    assert.deepEqual(first.catalog_context.map(x=>x.name),["Approved sofa"]);
    assert.equal((await claim(b,"1")).allowed,false);
    assert.deepEqual(await claim(a,"1"),{allowed:true,recipient:"12345678901"});
    assert.equal((await claim(a,"1")).allowed,false);
    assert.equal((await say(a,"1","available sofas")).reason,"duplicate_message");
    assert.deepEqual((await say(a,"2","chairs")).catalog_context.map(x=>x.name),["Approved chair"]);
    await db.query("update woodland.conversations set control_state='human_handling' where whatsapp_jid=$1",[a]);
    assert.equal((await claim(a,"2")).allowed,false);
    assert.equal((await say(a,"3","available sofas")).ai_allowed,false);
    await db.query("update woodland.conversations set control_state='ai_active' where whatsapp_jid=$1",[a]);
    assert.equal((await say(a,"4","available sofas")).ai_allowed,true);
    await mode("off");
    assert.equal((await claim(a,"4")).allowed,false);
    await mode("public");
    assert.equal((await say(b,"old-command","WOODLAND-PILOT:synthetic")).reason,"legacy_command_ignored");
    assert.equal((await claim(b,"old-command")).allowed,false);
    assert.equal((await say(b,"5","How do I pay the deposit?")).reason,"human_review");
    assert.equal((await claim(b,"5")).allowed,false);
    assert.deepEqual(await claim(b,"5","handoff"),{allowed:true,recipient:b});
    assert.equal((await claim(b,"5","handoff")).allowed,false);
    for(let i=0;i<6;i++) assert.equal((await say(c,"rate-"+i,"sofas")).ai_allowed,true);
    assert.equal((await say(c,"rate-over","sofas")).reason,"rate_limited");
    assert.equal((await claim(c,"rate-over")).allowed,false);
  } finally {await db.close();}
});
