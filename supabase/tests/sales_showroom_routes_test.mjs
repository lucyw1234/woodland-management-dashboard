import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
// Run the actual TypeScript handler, replacing only the unused Supabase storage SDK.
const dir=fs.mkdtempSync(join(tmpdir(),'woodland-sales-route-'));
try{
 const base=new URL('../functions/woodland-management/',import.meta.url);
 fs.copyFileSync(new URL('sales-access.ts',base),join(dir,'sales-access.ts'));
 const source=fs.readFileSync(new URL('showroom.ts',base),'utf8').replace('import { createClient } from "npm:@supabase/supabase-js@2.57.0";','const createClient=()=>{throw Error("Unexpected storage call")};');
 fs.writeFileSync(join(dir,'showroom.ts'),source);
 const {showroom}=await import(pathToFileURL(join(dir,'showroom.ts')));
 const id="00000000-0000-4000-8000-000000000001",actor={id:"00000000-0000-4000-8000-000000000002",role:"sales"};
 const calls=[];
 const fake={id,customer_name:"QA Name",customer_phone:"+254700000001",customer_updates_phone:"+254700000001",display_status:"fabrication",status:"confirmed",sales_type:"custom",quoted_total_kes:25000,recorded_payments_kes:15000,recorded_balance_kes:10000,customer_specifications:{colour:"Beige",extras:"Call 0712345678"}};
 const query=async(sql,params)=>{calls.push({sql,params});if(sql.includes("count(*)::int total"))return [{total:1}];if(sql.startsWith("select id,kind,original_name"))return [{id,kind:"fabric",original_name:"contact.jpg"}];if(sql.includes("woodland.customer_update_jobs"))return [{kind:"receipt",state:"accepted",reason_code:"secret"}];if(sql.includes("select code from woodland.showroom_staff"))return [];if(sql.includes("save_showroom_order_with_payment"))return [{result:{id,number:"QA"}}];return [fake];};
 const dispatch=async(action,params={},body)=>{const u=new URL("https://example.invalid/?"+new URLSearchParams({action,...params}));const req=new Request(u,{method:body?"POST":"GET",...(body?{body:JSON.stringify(body)}:{})});const response=await showroom(req,u,action,actor,query,(data,status=200)=>Response.json(data,{status}),"https://example.invalid");return {status:response.status,data:await response.json()};};
 let r=await dispatch("showroom_orders",{view:"all",q:"QA"});
 assert.equal(r.status,200);assert.equal(r.data.orders[0].customer_phone,undefined);assert.equal(r.data.orders[0].display_status,"fabrication");
 assert.match(calls[0].sql,/c.full_name,null,o.showroom_product/);
 for(const view of ["fabric","frames","production","fabrication","ready","installments","delivered"])assert.equal((await dispatch("showroom_orders",{view})).status,403);
 r=await dispatch("showroom_order",{id});assert.equal(r.status,200);assert.equal(r.data.order.customer_updates_phone,undefined);assert.deepEqual(r.data.attachments,[]);assert.deepEqual(r.data.customer_updates,[{kind:"receipt",state:"accepted"}]);
 assert.equal((await dispatch("showroom_save",{},{id,operation:"lifecycle"})).status,403);
 assert.equal((await dispatch("showroom_save",{},{id,operation:"sales_edit",version:"v",quoted_total_kes:1,customer_specifications:{colour:"Grey"}})).status,400);
 await dispatch("showroom_save",{},{id,operation:"create",sales_type:"custom",served_by:"forged",operational_status:"delivered",frame_work_status:"completed",customer_phone:"+254700000001"});
 const sent=JSON.parse(calls.at(-1).params[1]);assert.equal(sent.served_by,actor.id);assert.equal(sent.operational_status,"received");assert.equal(sent.frame_work_status,"pending");
 console.log("PASS: actual showroom API sales route masking, blocked production queues, forbidden status and price edits, creation actor and stage enforced");
}finally{fs.rmSync(dir,{recursive:true,force:true});}
