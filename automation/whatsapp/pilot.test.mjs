import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { preparePilotWorkflow } from "./prepare-pilot-workflow.mjs";

test("requires native Header Auth and rejects wrong instance and malformed JIDs after auth", () => {
  const normalizer = [
    "const output = [];",
    "for (const item of $input.all()) {",
    "  const body = item.json.body;",
    "  const remoteJid = body.data.key.remoteJid;",
    '  const isGroup = remoteJid.endsWith("@g.us");',
    "  if (!isGroup) output.push(remoteJid);",
    "}",
    "return output;",
  ].join("\n");
  const source = {
    id: "ZVNZSVSogiqU3qoK", active: true, settings: { executionOrder: "v1" },
    nodes: [
      { name: "Webhook", type: "n8n-nodes-base.webhook", parameters: { httpMethod: "POST", path: "fixture" } },
      { name: "Normalize Incoming Text", type: "n8n-nodes-base.code", parameters: { jsCode: normalizer } },
      { name: "Send WhatsApp Text", parameters: { path: "fixture-send" } },
    ],
    connections: { fixture: true },
  };
  assert.throws(() => preparePilotWorkflow(source, ""));
  const draft = preparePilotWorkflow(source, "synthetic-credential-id");
  assert.equal(draft.active, false);
  assert.equal(draft.nodes[0].parameters.authentication, "headerAuth");
  assert.equal(draft.nodes[0].credentials.httpHeaderAuth.id, "synthetic-credential-id");
  assert.equal(source.nodes[0].parameters.authentication, undefined);
  assert.deepEqual(draft.nodes[2], source.nodes[2]);
  assert.deepEqual(draft.connections, source.connections);
  assert.equal(draft.settings.saveDataErrorExecution, "none");
  assert.equal(draft.settings.saveDataSuccessExecution, "none");
  assert.equal(draft.settings.saveManualExecutions, false);
  const run = new Function("$input", draft.nodes[1].parameters.jsCode);
  const event = (instance, remoteJid) => ({ json: { body: { instance, data: { key: { remoteJid } } } } });
  assert.deepEqual(run({ all: () => [
    event("Other", "12345678901@s.whatsapp.net"),
    event("Woodland", "12345678901@g.us"),
    event("Woodland", "12345678901@s.whatsapp.net"),
    event("Woodland", "12345@lid"),
  ] }), ["12345678901@s.whatsapp.net", "12345@lid"]);
});

test("actual migration binds redemption, preserves sessions, finds plurals, and enforces five replies", async () => {
  const modules = process.env.WOODLAND_TEST_NODE_MODULES;
  assert.ok(modules, "Set WOODLAND_TEST_NODE_MODULES to the isolated dependency directory");
  const require = createRequire(join(modules, "__woodland_test.cjs"));
  const { PGlite } = require("@electric-sql/pglite");
  const db = new PGlite();
  const migration = await readFile(new URL("../../supabase/migrations/20261127010000_whatsapp_bound_pilot_and_plural_catalog.sql", import.meta.url), "utf8");
  const joe = "12345678901@s.whatsapp.net";
  const other = "12345678902@s.whatsapp.net";
  const lid = "12345@lid";
  const digest = value => createHash("sha256").update(value).digest("hex");
  const code = randomBytes(16).toString("hex");
  try {
    await db.exec(`
      create schema woodland;
      create table woodland.whatsapp_pilot_invites(id uuid primary key default gen_random_uuid(),token text unique,enabled boolean,expires_at timestamptz,max_messages int,used_at timestamptz);
      create table woodland.whatsapp_pilot_sessions(whatsapp_jid text primary key,invite_id uuid references woodland.whatsapp_pilot_invites,expires_at timestamptz,remaining_messages int);
      create table woodland.leads(id uuid default gen_random_uuid(),whatsapp_jid text unique,customer_name text,first_message text,updated_at timestamptz);
      create table woodland.conversations(id uuid default gen_random_uuid(),lead_id uuid,whatsapp_jid text unique,control_state text,last_message_at timestamptz,updated_at timestamptz,escalation_reason text);
      create table woodland.message_events(id uuid default gen_random_uuid(),conversation_id uuid,provider_message_id text unique,direction text,message_text text,event_timestamp timestamptz);
      create table woodland.handoff_requests(conversation_id uuid,reason text,request_status text default 'pending',created_at timestamptz default now());
      create table woodland.handoff_customer_ack(message_id text primary key,conversation_id uuid unique,recipient_jid text,acknowledgement text);
      create table woodland.products(id uuid default gen_random_uuid(),name text,category text,description text,starting_price_kes numeric,pricing_type text,availability text,published_image_urls jsonb,ai_visible bool,catalog_approved bool);
      -- Existing production delivery predicate, unchanged by this candidate.
      create function woodland.authorize_pilot_delivery(p_jid text) returns boolean language plpgsql as $$
      begin
        update woodland.whatsapp_pilot_sessions s set remaining_messages=s.remaining_messages-1
        where s.whatsapp_jid=p_jid and s.expires_at>now() and s.remaining_messages>0
        and exists(select 1 from woodland.conversations c where c.whatsapp_jid=s.whatsapp_jid and c.control_state='ai_active');
        return found;
      end $$;
    `);
    await db.exec(migration);
    const issue = (jid, token, expiry) => db.query(
      "insert into woodland.whatsapp_pilot_invites(token,enabled,expires_at,max_messages,target_jid) values($1,true,now()+$2::interval,5,$3)",
      [digest(token),expiry,jid],
    );
    const say = async (jid,id,message) => (await db.query(
      "select * from woodland.ingest_whatsapp_message($1,$2,$3,$4)", [jid,id,"Synthetic",message],
    )).rows[0];
    const session = async jid => (await db.query(
      "select remaining_messages,invite_id,expires_at from woodland.whatsapp_pilot_sessions where whatsapp_jid=$1",[jid],
    )).rows[0];
    const redeem = (jid,id,token) => say(jid,id,"WOODLAND-PILOT:"+token);
    const deliver = async jid => (await db.query("select woodland.authorize_pilot_delivery($1) as allowed",[jid])).rows[0].allowed;
    await db.query("insert into woodland.whatsapp_pilot_invites(token,enabled,expires_at,max_messages) values($1,true,now()+interval '20 minutes',5)",[code+"legacy"]);
    await redeem(other,"legacy",code+"legacy");
    assert.equal(await session(other),undefined);
    await issue(joe,code,"20 minutes");
    await redeem(other,"1",code);
    assert.equal(await session(other),undefined);
    assert.equal((await db.query("select used_at from woodland.whatsapp_pilot_invites where target_jid=$1",[joe])).rows[0].used_at,null);
    assert.equal((await redeem(joe,"2",code)).reason,"pilot_command_no_reply");
    const original = await session(joe);
    assert.equal(original.remaining_messages,5);
    await redeem(joe,"3",code);
    await issue(joe,code+"second","20 minutes");
    await redeem(joe,"4",code+"second");
    assert.deepEqual(await session(joe),original);
    await issue(lid,code+"expired","-1 minute");
    await redeem(lid,"5",code+"expired");
    assert.equal(await session(lid),undefined);
    await issue(lid,code+"lid","20 minutes");
    await redeem(lid,"6",code+"lid");
    assert.equal((await session(lid)).remaining_messages,5);
    await db.exec("insert into woodland.products(name,category,ai_visible,catalog_approved) values('Approved sofa','sofa',true,true),('Draft sofa','sofa',true,false),('Hidden sofa','sofa',false,true),('Fabric couch','couch',true,true)");
    assert.deepEqual((await say(joe,"7","available sofas")).catalog_context.map(row=>row.name),["Approved sofa"]);
    assert.deepEqual((await say(joe,"8","sofa")).catalog_context.map(row=>row.name),["Approved sofa"]);
    assert.deepEqual((await say(joe,"9","couches")).catalog_context.map(row=>row.name),["Fabric couch"]);
    assert.equal((await say(other,"10","available sofas")).reason,"non_pilot_no_reply");
    assert.equal((await say(joe,"9","couches")).reason,"duplicate_message");
    assert.equal(await deliver(other),false);
    for(let i=0;i<4;i++) assert.equal(await deliver(joe),true);
    assert.equal((await session(joe)).remaining_messages,1);
    assert.equal((await say(joe,"11","I want to talk to a human")).ai_allowed,false);
    const acknowledge = async id => (await db.query("select allowed from woodland.reserve_pilot_handoff_ack($1,$2)",[joe,id])).rows[0].allowed;
    assert.equal(await acknowledge("11"),true);
    assert.equal(await acknowledge("12"),false);
    assert.equal(await deliver(joe),false);
    assert.equal((await session(joe)).remaining_messages,0);
  } finally {
    await db.close();
  }
});
