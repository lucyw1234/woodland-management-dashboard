import assert from "node:assert/strict";
import { createRequire } from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const server=http.createServer((req,res)=>{
  const name=new URL(req.url,"http://localhost").pathname.slice(1)||"staff.html";
  const file=path.resolve(root,name);
  if(!file.startsWith(root+"/")||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
  res.setHeader("Content-Type",({".js":"text/javascript",".html":"text/html",".css":"text/css",".webp":"image/webp",".json":"application/json"})[path.extname(file)]||"application/octet-stream");res.end(fs.readFileSync(file));
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const origin="http://127.0.0.1:"+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",args:["--no-sandbox"]});
const fakeId="00000000-0000-4000-8000-000000000001",stockId="00000000-0000-4000-8000-000000000002",expenseId="00000000-0000-4000-8000-000000000003";
let role="owner",enabled=true,managerApproved=false,cost=null,expense=null,failedOnce=false,requests=[],errors=[],reportDelay=0;
const report=m=>({month:m,order_count:2,booked_sales_kes:80000,payment_count:3,received_kes:50000,initial_kes:30000,subsequent_kes:20000,unclassified_kes:0,total_verified_cash_in_kes:50000,excluded_verified_receipts_kes:0,missing_order_cost_count:cost===null?2:1,known_order_cost_kes:cost??0,booked_gross_profit_kes:null,expense_count:expense&&!expense.voided_at?1:0,recorded_expenses_kes:expense&&!expense.voided_at?expense.amount_kes:0,profit_after_recorded_expenses_kes:null,current_known_outstanding_kes:30000,current_pending_kes:0,current_unsold_items:1,current_known_stock_selling_kes:20000,current_missing_stock_cost_count:1,current_known_stock_cost_kes:0,current_stock_expected_profit_kes:null,historical_import_complete:false,expense_completeness_confirmed:false,current_incomplete_terms_count:0,ambiguous_stock_order_count:0,undated_verified_payment_count:0});
const authStub=`export function createClient(){let cb;let session={access_token:'synthetic',user:{id:'fixture-owner',email:'fixture@example.invalid'}};window.testAuth={switchRole(){session={access_token:'fake-other',user:{id:'other',email:'other@example.invalid'}};cb('SIGNED_IN',session);},signOut(){session=null;cb('SIGNED_OUT',null);}};return {auth:{getSession:async()=>({data:{session}}),onAuthStateChange(f){cb=f;queueMicrotask(()=>f('INITIAL_SESSION',session));},signOut:async()=>{window.testAuth.signOut();}}};}`;
async function setup(page){
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",async route=>{
    const u=new URL(route.request().url());
    if(u.hostname==="esm.sh")return route.fulfill({status:200,contentType:"text/javascript",headers:{"Access-Control-Allow-Origin":"*"},body:authStub});
    if(u.origin!==origin)return route.abort();
    if(u.pathname!=="/api/woodland")return route.continue();
    const action=u.searchParams.get("action"),m=u.searchParams.get("month")??"2026-01-01",payload=route.request().postDataJSON?.();
    if(action.startsWith("finance_"))requests.push({action,payload});
    const allowed=role==="owner"||(role==="manager"&&managerApproved);
    if(action.startsWith("finance_")&&(!allowed||(action.includes("access")&&role!=="owner")))return route.fulfill({status:403,json:{error:"Blocked"}});
    let json={records:[],orders:[],products:[],ready_mades:[],handoffs:[],staff:[],workflows:[],payments:[],receipts:[]},code=200;
    switch(action){
      case "overview":json={role,display_name:"Fixture",products:2,handoffs:0,orders:2,available_stock:1,finance_foundation_enabled:enabled&&allowed};break;
      case "finance_access_policy":json={policy:{managers_enabled:managerApproved,changed_by:null}};break;
      case "finance_monthly":if(reportDelay)await new Promise(r=>setTimeout(r,reportDelay));json={report:report(m)};break;
      case "finance_cost_orders":json={orders:[{id:fakeId,external_order_id:"TEST-001",customer_name:"Synthetic customer",showroom_product:"Example sofa",confirmed_at:"2026-01-05T08:00:00+03:00",quoted_total_kes:50000,production_cost_kes:cost,ready_made_id:null}],more:false};break;
      case "finance_payments":json={payments:[{id:fakeId,external_order_id:"TEST-001",customer_name:"Synthetic customer",payment_method:"mpesa",classification:"initial",paid_at:"2026-01-05T08:00:00+03:00",amount_kes:30000}],more:false};break;
      case "finance_expenses":json={expenses:expense?[expense]:[],more:false};break;
      case "finance_cost_stock":json={stock:[{id:stockId,item_code:"TEST-STOCK",name:"Example chair",status:"Available",selling_price_kes:20000,production_cost_kes:null}],more:false};break;
      case "finance_report_series":json={months:Array.from({length:6},(_,i)=>report("2026-"+String(i+1).padStart(2,"0")+"-01"))};break;
      case "finance_save_cost":cost=Number(payload.amount_kes);if(!failedOnce){failedOnce=true;code=503;json={error:"Connection interrupted"};}else json={revision_id:1};break;
      case "finance_cost_history":json={history:cost===null?[]:[{recorded_at:"2026-01-05T08:00:00+03:00",amount_kes:cost,note:"Fixture cost"}],more:false};break;
      case "finance_record_expense":expense={id:expenseId,...payload};json={id:expenseId};break;
      case "finance_void_expense":expense.voided_at="2026-01-05T08:00:00+03:00";expense.void_reason=payload.reason;json={id:expenseId};break;
    }
    return route.fulfill({status:code,json});
  });
}
try{
 const context=await browser.newContext({viewport:{width:1366,height:900},serviceWorkers:"block"});const page=await context.newPage();await setup(page);
 await page.goto(origin+"/staff.html");await page.locator("#finance-nav").waitFor({state:"visible"});
 await page.locator("#finance-nav").click();await page.getByText("KES 80,000",{exact:true}).waitFor();
 assert(await page.getByText("These figures cover live Woodland records only.",{exact:false}).isVisible());
 if(process.env.FINANCE_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.FINANCE_SCREENSHOT_DIR,"woodland-finance-overview.png"),fullPage:true});
 await page.locator('[data-finance-tab="sales"]').click();await page.getByText("TEST-001",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Enter cost",exact:true}).click();await page.locator('#finance-dialog input[name="amount"]').fill("32000");await page.locator('#finance-dialog textarea[name="note"]').fill("Fixture cost");await page.getByRole("button",{name:"Save cost",exact:true}).click();
 await page.getByText("Connection interrupted",{exact:false}).waitFor();await page.getByRole("button",{name:"Save cost",exact:true}).click();
 await page.locator("#finance-dialog").waitFor({state:"hidden"});await page.locator(".finance-table").getByText("KES 32,000",{exact:true}).waitFor();
 const writes=requests.filter(r=>r.action==="finance_save_cost");assert.equal(writes.length,2);assert.equal(writes[0].payload.request_id,writes[1].payload.request_id);
 await page.getByRole("button",{name:"History",exact:true}).click();await page.getByText("Fixture cost",{exact:true}).waitFor();await page.locator("#finance-dialog-close").click();
 await page.locator('[data-finance-tab="payments"]').click();await page.getByText("Synthetic customer",{exact:true}).waitFor();assert(await page.locator(".finance-table").getByText("M-Pesa",{exact:true}).isVisible());
 await page.locator('[data-finance-tab="expenses"]').click();await page.getByRole("button",{name:"Add expense"}).click();
 await page.locator('#finance-dialog [name="category"]').selectOption("Rent");await page.locator('#finance-dialog [name="description"]').fill("Fixture rent");await page.locator('#finance-dialog [name="amount"]').fill("4000");await page.locator('#finance-dialog [name="payment_method"]').selectOption("cash");
 await page.getByRole("button",{name:"Save expense"}).click();await page.getByText("Fixture rent",{exact:true}).waitFor();await page.getByRole("button",{name:"Void",exact:true}).click();await page.locator('#finance-dialog [name="reason"]').fill("Correction");await page.getByRole("button",{name:"Void expense"}).click();await page.getByText("Voided",{exact:true}).waitFor();
 await page.locator('[data-finance-tab="stock"]').click();await page.getByText("Example chair",{exact:true}).waitFor();
 await page.locator('[data-finance-tab="reports"]').click();await page.getByText("Monthly summary",{exact:true}).waitFor();
 await page.locator('[data-finance-tab="overview"]').click();await page.getByText("KES 80,000",{exact:true}).waitFor();
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(150);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),"mobile page overflow");
 if(process.env.FINANCE_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.FINANCE_SCREENSHOT_DIR,"woodland-finance-mobile.png"),fullPage:true});
 await page.locator('[data-finance-tab="sales"]').click();await page.getByText("TEST-001",{exact:true}).waitFor();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),"mobile table overflow");
 await page.evaluate(()=>window.testAuth.signOut());await page.locator("#finance-nav").waitFor({state:"hidden"});assert.equal(await page.locator("#finance-results").innerText(),"");
 await context.close();
 for(const entry of [{role:"sales",enabled:true},{role:"manager",enabled:true},{role:"owner",enabled:false}]){
   role=entry.role;enabled=entry.enabled;const p=await browser.newPage();await setup(p);await p.goto(origin+"/staff.html");await p.locator("#app").waitFor({state:"visible"});assert(await p.locator("#finance-nav").isHidden());await p.locator("#finance-nav").evaluate(b=>b.click());assert(await p.locator("#finances").isHidden());await p.close();
 }
 {role="owner";enabled=true;const p=await browser.newPage();await setup(p);await p.goto(origin+"/staff.html");await p.locator("#finance-nav").click();await p.getByText("Manager access to Finances").waitFor();await p.getByText("Only the owner can open Finances. Managers are blocked.").waitFor();await p.close();}
 {role="manager";enabled=true;managerApproved=true;const p=await browser.newPage();await setup(p);await p.goto(origin+"/staff.html");await p.locator("#finance-nav").waitFor({state:"visible"});await p.locator("#finance-nav").click();await p.locator("#finances").waitFor({state:"visible"});await p.getByText("Booked furniture sales").first().waitFor();assert(await p.getByText("Manager access to Finances").count()===0,"manager must not see owner access switch");await p.close();managerApproved=false;role="owner";}
 assert.deepEqual(errors,[]);console.log("Finance UI: all six tabs, cost retry idempotency, history, expense save/void, desktop/mobile, sign-out clearing role/flag guards, approved-manager access and owner-only access switch passed.");
}finally{await browser.close();server.close();}
