import {execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";

const {PGlite}=createRequire(import.meta.url)(process.env.WOODLAND_TEST_NODE_MODULES+"/@electric-sql/pglite");
const db=new PGlite();
const row=async(sql,args)=>(await db.query(sql,args)).rows[0];
try {
  await db.exec("create role anon; create role authenticated; create role service_role; create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); create table storage.objects(bucket_id text,name text);");
  await db.exec(execFileSync("git",["show","01c336d:supabase/tests/ci/schema-baseline.sql"],{encoding:"utf8"}));
  for (const file of ["20261202130000_showroom_operations.sql","20261202055912_phase2_payment_core.sql","20261202060301_official_receipt_numbering.sql","20261202061329_phase2_receipt_delivery.sql","20261202065936_phase2_proposed_issuer_roles.sql"]) {
    await db.exec("begin;"+await readFile("supabase/migrations/"+file,"utf8")+"commit;");
  }
  const [owner,manager,order]=Array.from({length:3},randomUUID);
  for (const [id,role] of [[owner,"owner"],[manager,"manager"]]) {
    await row("insert into woodland.staff_accounts(id,email,display_name,role,active) values($1,$2,$3,$3,true)",[id,role+"@example.invalid",role]);
  }
  const created=(await row("select woodland.save_showroom_order($1,$2) result",[manager,JSON.stringify({
    id:order,operation:"create",customer_name:"Fictional Receipt QA",customer_phone:"+12025550142",showroom_product:"QA sofa",
    sales_type:"custom",platform_source:"walk_in",served_by:manager,quoted_total_kes:88000,payment_arrangement:"installments",
    transport_agreement:"shared",transport_amount_kes:8000,customer_specifications:{}
  })])).result;
  const record=(id,amount,purpose)=>({operation:"record",id,amount,purpose,method:"mpesa",paid_at:"2026-11-28T09:00:00Z",reference:"QA-"+id});
  const pay=async(actor,request)=>(await row("select woodland.phase2_payment($1,$2,$3) result",[actor,order,JSON.stringify(request)])).result;
  const prepare=async(actor,id)=>(await row("select woodland.phase2_prepare_receipt($1,$2) result",[actor,id])).result;
  const verify=id=>pay(owner,{operation:"verify",id,review_confirmed:true,reason:"Fictional bank reconciliation"});
  const first=randomUUID(), second=randomUUID(), last=randomUUID();
  const accounts=randomUUID();
  await row("insert into woodland.staff_accounts(id,email,display_name,role,active) values($1,'accounts@example.invalid','QA Accounts','accounts',true)",[accounts]);
  await assert.rejects(pay(accounts,record(first,30000,"deposit")),/Owner or Manager/);
  await assert.rejects(pay(manager,record(first,30000,"deposit")),/Finalize/);
  await assert.rejects(row("select woodland.phase2_finalize_terms($1,$2,$3)",[manager,order,created.version]),/Owner/);
  await row("select woodland.phase2_finalize_terms($1,$2,$3)",[owner,order,created.version]);
  await pay(manager,record(first,30000,"deposit"));
  await assert.rejects(prepare(owner,first),/verified/);
  assert.equal((await verify(first)).balance,62000);
  await pay(manager,record(second,20000,"instalment"));
  assert.equal((await verify(second)).balance,42000);
  await pay(owner,record(last,42000,"final"));
  assert.equal((await verify(last)).balance,0);
  await assert.rejects(prepare(accounts,last),/Owner or Manager/);

  await db.exec(await readFile("supabase/tests/phase2_acceptance_numbering.sql","utf8"));
  for (const [ordinal,paymentId,previous,amount] of [[1,first,0,3000000],[2,second,3000000,2000000],[3,last,5000000,4200000]]) {
    const issuer=ordinal===1?manager:owner;
    const receipt=await prepare(issuer,paymentId);
    const replay=await prepare(owner,paymentId);
    assert.equal(replay.id,receipt.id);
    assert.equal(receipt.snapshot.previousPayments,previous);
    assert.equal(receipt.snapshot.received,amount);
    assert.equal(receipt.snapshot.transport,400000);
    assert.equal(receipt.snapshot.subtotal,8800000);
    const number="TEST-WDL-RCP-"+String(ordinal).padStart(6,"0");
    const path=receipt.id+"/"+number+"/"+randomUUID()+".pdf";
    await row("insert into storage.objects values('woodland-order-receipts',$1)",[path]);
    const issued=await row("select woodland.finalize_test_receipt($1,$2,$3,$4) receipt_number",[issuer,receipt.id,ordinal,path]);
    assert.equal(issued.receipt_number,number);
    await assert.rejects(row("update woodland.receipts set phase2_snapshot='{}' where id=$1",[receipt.id]),/immutable/);
    assert.equal((await prepare(owner,paymentId)).number,issued.receipt_number);
  }
  assert.deepEqual(await row("select next_number::int,issuance_enabled from woodland.dashboard_receipt_counter"),{next_number:1,issuance_enabled:false});
  assert.equal((await row("select count(*)::int n from woodland.business_events")).n,0);
  assert.equal((await row("select public from storage.buckets where id='woodland-order-receipts'")).public,false);
  assert.equal((await row("select has_function_privilege('authenticated','woodland.phase2_prepare_receipt(uuid,uuid)','execute') allowed")).allowed,false);
  await db.exec(await readFile("supabase/migrations/20261202074825_phase2_restricted_acceptance.sql","utf8"));
  const testOrder=randomUUID(), testCustomer=randomUUID(), testPayment=randomUUID();
  await row("insert into woodland_qa.allowed_staff values($1),($2)",[owner,manager]);
  await row("insert into woodland_qa.customers(id,full_name,phone) values($1,'Fictional QA','+12025550142')",[testCustomer]);
  const fixture=await row(`insert into woodland_qa.orders(id,customer_id,status,external_order_id,sales_type,platform_source,
    served_by,showroom_product,quoted_total_kes,payment_arrangement,transport_agreement)
    values($1,$2,'draft','TEST-ORDER-000001','custom','walk_in',$3,'Fictional sofa',50000,'installments','free')
    returning updated_at::text as version`,[testOrder,testCustomer,manager]);
  const testPay=async(actor,request,key=testOrder)=>(await row("select woodland_qa.phase2_payment($1,$2,$3) result",[actor,key,JSON.stringify(request)])).result;
  const testPrepare=async(actor,id)=>(await row("select woodland_qa.phase2_prepare_receipt($1,$2) result",[actor,id])).result;
  await assert.rejects(testPay(manager,record(testPayment,10000,"deposit")),/Owner or Manager/);
  await row("update woodland_qa.release_control set enabled=true,expires_at=clock_timestamp()+interval '60 minutes',recipient='12025550142',order_id=$1",[testOrder]);
  await assert.rejects(testPay(accounts,record(testPayment,10000,"deposit")),/Owner or Manager/);
  await assert.rejects(testPay(manager,record(testPayment,10000,"deposit"),order),/Finalize/);
  await row("select woodland_qa.phase2_finalize_terms($1,$2,$3)",[owner,testOrder,fixture.version]);
  await testPay(manager,record(testPayment,10000,"deposit"));
  await assert.rejects(testPay(manager,{operation:"verify",id:testPayment,review_confirmed:true,reason:"Evidence fixture"}),/Owner verification/);
  assert.equal((await testPay(owner,{operation:"verify",id:testPayment,review_confirmed:true,reason:"Evidence fixture"})).balance,40000);
  const testReceipt=await testPrepare(manager,testPayment);
  const testPath=testReceipt.id+"/TEST-WDL-RCP-000001/"+randomUUID()+".pdf";
  await row("insert into storage.objects values('woodland-test-receipts',$1)",[testPath]);
  assert.equal((await row("select woodland_qa.finalize_test_receipt($1,$2,1,$3) number",[manager,testReceipt.id,testPath])).number,"TEST-WDL-RCP-000001");
  assert.equal((await row("select count(*)::int n from woodland.order_payments where id=$1 or order_id=$2",[testPayment,testOrder])).n,0);
  assert.equal((await row("select count(*)::int n from woodland.receipts where id=$1 or order_id=$2",[testReceipt.id,testOrder])).n,0);
  assert.equal((await row("select count(*)::int n from woodland.business_events")).n,0);
  assert.deepEqual(await row("select next_number::int,issuance_enabled from woodland.dashboard_receipt_counter"),{next_number:1,issuance_enabled:false});
  assert.equal((await row("select has_schema_privilege('authenticated','woodland_qa','usage') allowed")).allowed,false);
  assert.equal((await row("select has_schema_privilege('service_role','woodland_qa','usage') allowed")).allowed,false);
  await db.exec("update woodland_qa.release_control set expires_at=clock_timestamp()-interval '1 second'");
  await assert.rejects(testPrepare(manager,testPayment),/Owner or Manager/);
  console.log("PASS same-project TEST isolation, disabled default, staff allowlist and expiry, separate PDF bucket and counter, genuine ledger untouched");
  console.log("PASS saved showroom draft, Owner finalization, deposit/instalment/final, private TEST snapshots, cumulative transport/balance, duplicate prevention, immutability, official counter untouched, no business events");
} finally {
  await db.close();
}
