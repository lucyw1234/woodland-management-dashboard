import assert from "node:assert/strict";
import {bindFinance,cash,nairobiDate} from "../../finance.js";
// Small DOM contract shim for environments without Chromium. It exercises the
// actual component render/events and API contract, but does not assess layout.
class TestNode {
 constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.attrs={};this.style={};this.value="";this._text="";this.dataset={};this.open=false;this.classList={toggle(){}};}
 append(...children){this.children.push(...children);}
 replaceChildren(...children){this.children=children;this._text="";}
 get firstChild(){return this.children[0];} get lastChild(){return this.children.at(-1);}
 set textContent(v){this._text=String(v);this.children=[];} get textContent(){return this._text+this.children.map(c=>typeof c==="string"?c:c.textContent).join(" ");}
 setAttribute(k,v){this.attrs[k]=v;} addEventListener(){} showModal(){this.open=true;} close(){this.open=false;}
 click(){if(!this.disabled)return this.onclick?.();}
}
globalThis.Node=TestNode;
const ids=Object.fromEntries(["finance-results","finance-status","finance-month","finance-dialog","finance-dialog-form","finance-dialog-body","finance-dialog-status","finance-dialog-actions","finance-dialog-close","finance-dialog-title","finance-nav","finance-refresh"].map(k=>[k,new TestNode("div")]));
ids["finance-dialog-form"].append(ids["finance-dialog-body"]);
const tabs=["overview","sales","payments","expenses","stock","reports"].map(t=>{const n=new TestNode("button");n.dataset.financeTab=t;return n;});
globalThis.document={createElement:t=>new TestNode(t),getElementById:k=>ids[k],querySelectorAll:()=>tabs};
function walk(n){return [n,...n.children.flatMap(c=>typeof c==="string"?[]:walk(c))];}
globalThis.FormData=class{constructor(form){this.entries=walk(form).filter(n=>n.name).map(n=>[n.name,n.value]);}[Symbol.iterator](){return this.entries[Symbol.iterator]();}};
assert.equal(cash(null),"Not recorded");assert.equal(cash(0),"KES 0");assert.equal(nairobiDate(new Date("2026-01-31T21:00Z")),"2026-02-01");
let owner=true,stored=null,expense=null,retry=true,calls=[],pending=null;
const report=m=>({month:m,order_count:1,booked_sales_kes:50000,payment_count:1,received_kes:20000,total_verified_cash_in_kes:20000,initial_kes:20000,subsequent_kes:0,unclassified_kes:0,excluded_verified_receipts_kes:0,missing_order_cost_count:stored===null?1:0,known_order_cost_kes:stored??0,booked_gross_profit_kes:stored===null?null:50000-stored,expense_count:expense&&!expense.voided_at?1:0,recorded_expenses_kes:expense&&!expense.voided_at?4000:0,profit_after_recorded_expenses_kes:stored===null?null:50000-stored-4000,current_known_outstanding_kes:30000,current_unsold_items:1,current_known_stock_selling_kes:20000,current_known_stock_cost_kes:0,current_missing_stock_cost_count:1,current_stock_expected_profit_kes:null,historical_import_complete:false,expense_completeness_confirmed:false,current_incomplete_terms_count:0});
const api=async(action,payload)=>{let [a,qs]=action.split("&");let month=new URLSearchParams(qs).get("month");calls.push({a,payload});switch(a){
 case "finance_monthly":if(pending)await pending;return {report:report(month)};
 case "finance_cost_orders":return {orders:[{id:"fixture",external_order_id:"TEST-1",customer_name:"Sample Customer",showroom_product:"Example sofa",confirmed_at:"2026-01-05",quoted_total_kes:50000,production_cost_kes:stored}],more:false};
 case "finance_save_cost":stored=Number(payload.amount_kes);if(retry){retry=false;throw Error("Connection interrupted");}return {revision_id:1};
 case "finance_cost_history":return {history:[{amount_kes:stored,note:"Fabric and labour",recorded_at:"2026-01-05"}]};
 case "finance_payments":return {payments:[{external_order_id:"TEST-1",customer_name:"Sample Customer",paid_at:"2026-01-05",amount_kes:20000,payment_method:"mpesa",classification:"initial"}]};
 case "finance_expenses":return {expenses:expense?[expense]:[]};
 case "finance_record_expense":expense={id:"expense",...payload};return {id:"expense"};
 case "finance_void_expense":expense.voided_at="2026-01-05";expense.void_reason=payload.reason;return {id:"expense"};
 case "finance_cost_stock":return {stock:[{id:"stock",name:"Example chair",status:"Available",selling_price_kes:20000,production_cost_kes:null}]};
 case "finance_report_series":return {months:[report(month)],archive_months:[{month:"2026-03-01",sales_rows:2,flagged_sales_rows:1,payment_conflicts:1,source_sales_kes:123456,source_cost_kes:50000,source_cash_kes:10000,source_balance_kes:113456,source_expense_kes:2000,flagged_expense_rows:0},{month:"2027-09-01",sales_rows:0,flagged_sales_rows:0,payment_conflicts:0,source_sales_kes:null,source_cost_kes:null,source_cash_kes:null,source_balance_kes:null,source_expense_kes:500,flagged_expense_rows:1}]};
 default:throw Error(a);
}};
const ui=bindFinance({api,canAccess:()=>owner});
const root=ids["finance-results"],body=ids["finance-dialog-body"],dialog=ids["finance-dialog"],form=ids["finance-dialog-form"];
const flush=()=>new Promise(r=>setTimeout(r,0));
async function tab(name){tabs.find(t=>t.dataset.financeTab===name).click();await flush();}
function find(n,text){const b=walk(n).find(v=>v.tagName==="BUTTON"&&v.textContent===text);assert(b,"missing button "+text);return b;}
function field(name,value){const n=walk(body).find(n=>n.name===name);assert(n,name);n.value=value;}
async function submit(){form.onsubmit({preventDefault(){}});await flush();await flush();}
ui.setAccess(true);await ui.open();await flush();
assert(root.textContent.includes("KES 50,000"));assert(root.textContent.includes("Not recorded"));
await tab("sales");find(root,"Enter cost").click();field("amount","32000");field("note","Fabric and labour");await submit();
assert(ids["finance-dialog-status"].textContent.includes("Connection interrupted"));await submit();
assert.equal(dialog.open,false);assert(root.textContent.includes("KES 32,000"));const reqs=calls.filter(r=>r.a==="finance_save_cost");assert.equal(reqs[0].payload.request_id,reqs[1].payload.request_id);
find(root,"History").click();await flush();assert(body.textContent.includes("Fabric and labour"));ids["finance-dialog-close"].click();
await tab("payments");assert(root.textContent.includes("M-Pesa"));await tab("expenses");find(root,"Add expense").click();field("category","Rent");field("description","Sample rent");field("amount","4000");field("payment_method","cash");await submit();assert(root.textContent.includes("Sample rent"));
find(root,"Void").click();field("reason","Correction");await submit();assert(root.textContent.includes("Voided"));await tab("stock");assert(root.textContent.includes("Example chair"));await tab("reports");assert(root.textContent.includes("Monthly summary"));assert(root.textContent.includes("Historical records, March to November 2026 (unreconciled)"));assert(root.textContent.includes("Total March to November 2026"));assert(root.textContent.includes("(date needs review)"));assert(root.textContent.includes("KES 123,456"));
let resolve;pending=new Promise(r=>resolve=r);tabs[0].click();ui.reset();owner=false;resolve();pending=null;await flush();assert.equal(root.textContent,"");assert(ids["finance-nav"].hidden);const before=calls.length;await ui.open();assert.equal(calls.length,before);
console.log("Finance DOM contract: 6 tabs, unknown costs, retry-safe cost submission, history, expense/void, stale-response cleanup and access guard passed.");
