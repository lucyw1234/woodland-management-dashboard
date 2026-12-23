import assert from "node:assert/strict";
import { finance } from "../functions/woodland-management/finance.ts";
const owner={role:"owner",id:"00000000-0000-4000-8000-000000000001"}, key="00000000-0000-4000-8000-000000000009";
let calls=[];
const query=async(q,p)=>{calls.push({q,p});return [{report:{order_count:3},id:key,revision_id:1}]};
const reply=(body,status=200)=>Response.json(body,{status});
async function call(action,{role="owner",method="GET",payload,enabled=true,qs=""}={}){
 const url=new URL("https://fixture.invalid/?action="+action+qs);
 const req=new Request(url,{method,...(payload===undefined?{}:{body:JSON.stringify(payload),headers:{"content-type":"application/json"}})});
 return finance(req,url,{...owner,role},query,reply,enabled);
}
for(const role of ["sales","manager","accounts","production","fundi",""]){
 assert.equal((await call("finance_monthly",{role,qs:"&month=2026-01-01"})).status,403);
 assert.equal((await call("finance_save_cost",{role,method:"POST",payload:{}})).status,403);
}
assert.equal(calls.length,0);
assert.equal((await call("finance_monthly",{enabled:false})).status,503);
assert.equal((await call("finance_monthly",{qs:"&month=2026-02-30"})).status,400);
assert.equal((await call("finance_monthly",{qs:"&month=2026-01-01"})).status,200);
assert.deepEqual(calls.at(-1).p,[owner.id,"2026-01-01"]);
assert.equal((await call("finance_save_cost",{method:"POST",payload:{request_id:key,order_id:key,ready_made_id:key,amount_kes:100,note:"x"}})).status,400);
assert.equal((await call("finance_save_cost",{method:"POST",payload:{request_id:key,order_id:key,amount_kes:"100.123",note:"x"}})).status,400);
assert.equal((await call("finance_save_cost",{method:"POST",payload:{request_id:key,order_id:key,amount_kes:"100.25",note:"x",actor_id:key}})).status,200);
assert.deepEqual(calls.at(-1).p,[owner.id,key,key,null,"100.25","x"]);
assert.equal((await call("finance_record_expense",{method:"POST",payload:{request_id:key,expense_date:"2026-01-01",category:"Rent",description:"x",amount_kes:0,payment_method:"cash"}})).status,400);
assert.equal((await call("finance_record_expense",{method:"POST",payload:{request_id:key,expense_date:"2026-01-01",category:"Materials",description:"Timber for order",amount_kes:"200",payment_method:"cash"}})).status,400,"order materials must not be recorded as an expense");
assert.equal((await call("finance_record_expense",{method:"POST",payload:{request_id:key,expense_date:"2026-01-01",category:"Rent",description:"x",amount_kes:"200",payment_method:"cash"}})).status,200);
assert.equal(calls.at(-1).p[0],owner.id);
assert.equal((await call("finance_void_expense",{method:"POST",payload:{expense_id:key,reason:"correction"}})).status,200);
assert.equal((await call("finance_cost_orders",{qs:"&page=-1"})).status,400);
assert.equal((await call("finance_cost_history",{qs:"&kind=invalid&target="+key})).status,400);
assert.equal((await call("finance_cost_orders",{qs:"&month=2026-01-01"})).status,200);
assert.deepEqual(calls.at(-1).p,["2026-01-01",0]);
assert.equal((await call("finance_payments",{qs:"&month=2026-01-01"})).status,200);
assert.deepEqual(calls.at(-1).p,["2026-01-01",0]);
assert.equal((await call("finance_report_series",{qs:"&month=2026-01-01"})).status,200);
assert.deepEqual(calls.at(-2).p,[owner.id,"2026-01-01"]);
assert.match(calls.at(-1).q,/historical_source_rows/);
assert.equal((await call("finance_report_series",{role:"sales",qs:"&month=2026-01-01"})).status,403);
assert.equal((await call("finance_cost_orders",{qs:"&month=2026-02-30"})).status,400);
assert.equal((await call("finance_payments",{role:"sales",qs:"&month=2026-01-01"})).status,403);
console.log("finance API access, feature flag, validation and authenticated actor tests passed");
