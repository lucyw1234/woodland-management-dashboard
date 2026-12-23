/* Woodland finance workspace. All financial records are fetched through the finance API (owner, or managers the owner approved).
   No localStorage, cached records, direct database requests or test data in production. */
const currency=new Intl.NumberFormat("en-KE",{minimumFractionDigits:0,maximumFractionDigits:2});
const dateFormat=new Intl.DateTimeFormat("en-KE",{day:"numeric",month:"short",year:"numeric",timeZone:"Africa/Nairobi"});
const monthFormat=new Intl.DateTimeFormat("en-KE",{month:"short",year:"numeric",timeZone:"UTC"});
const numeric=v=>v===null||v===undefined||v===""||!Number.isFinite(Number(v))?null:Number(v);
export const cash=v=>numeric(v)===null?"Not recorded":"KES "+currency.format(numeric(v));
export const nairobiDate=(d=new Date())=>new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
const day=v=>v?dateFormat.format(new Date(v)):"Not recorded";
const monthLabel=v=>monthFormat.format(new Date(v.slice(0,7)+"-01T00:00:00Z"));
const human=v=>({mpesa:"M-Pesa",cash:"Cash",bank:"Bank",initial:"Initial payment",subsequent:"Subsequent payment",unclassified:"Needs classification",excluded:"Needs reconciliation",other:"Other"}[v]||v||"Not recorded");
const el=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!==undefined&&txt!==null)n.textContent=String(txt);if(cls)n.className=cls;return n;};
const div=(cls,...children)=>{const n=el("div",null,cls);n.append(...children);return n;};
const button=(label,fn,cls)=>{const b=el("button",label,cls);b.type="button";b.onclick=fn;return b;};
const note=(txt,neutral=false)=>el("p",txt,"finance-note"+(neutral?" neutral":""));
const info=(v)=>el("span",v,"muted");
const numericCell=v=>({value:cash(v),number:true});
function metric(label,value,detail,emphasis=false){return div("finance-metric"+(emphasis?" emphasis":""),el("span",label,"finance-metric-label"),el("strong",typeof value==="string"?value:cash(value),value===null?"unknown":""),el("small",detail));}
function block(title,children,action){const head=div("finance-section-head",el("h3",title));if(action)head.append(action);return div("finance-block",head,...children);}
function breakdown(rows){return div("finance-breakdown",...rows.map(([label,value])=>div("finance-breakdown-row",el("span",label),el("strong",typeof value==="string"?value:cash(value)))));}
function table(headers,rows,empty="No records for this selection."){
  if(!rows.length)return el("p",empty,"finance-empty");
  const t=el("table",null,"finance-table");const head=el("thead"),tr=el("tr");
  for(const h of headers){const th=el("th",typeof h==="string"?h:h.label,typeof h==="object"&&h.number?"number":"");th.scope="col";tr.append(th);}
  head.append(tr);t.append(head);const body=el("tbody");
  for(const row of rows){const line=el("tr");for(const cell of row){const td=el("td");if(cell&&typeof cell==="object"&&"number" in cell){td.className="number";td.textContent=cell.value;}else if(cell instanceof Node){td.append(cell);}else td.textContent=cell??"Not recorded";line.append(td);}body.append(line);}
  t.append(body);return div("finance-table-wrap",t);
}
const moneyHead=label=>({label,number:true});
const unknown=v=>numeric(v)===null;
function statusTag(label,kind=""){return el("span",label,"finance-tag"+(kind?" "+kind:""));}
function costValue(r){return r.ambiguous_stock_link?null:numeric(r.production_cost_kes);}
function profitValue(r,price){const c=costValue(r),p=numeric(price);return c===null||p===null?null:p-c;}
function paymentBar(r){const bar=div("finance-bar");const values=[r.initial_kes,r.subsequent_kes,r.unclassified_kes].map(v=>Math.max(0,numeric(v)??0));const total=values.reduce((a,b)=>a+b,0);for(const v of values){const s=el("span");s.style.width=(total?v/total*100:0)+"%";bar.append(s);}return bar;}

export function bindFinance({api,canAccess,isOwner=()=>false}){
  const $=id=>document.getElementById(id),root=$("finance-results"),status=$("finance-status"),month=$("finance-month"),
    dialog=$("finance-dialog"),form=$("finance-dialog-form"),body=$("finance-dialog-body"),dialogStatus=$("finance-dialog-status"),actions=$("finance-dialog-actions"),close=$("finance-dialog-close");
  let tab="overview",page=0,epoch=0,active=false,mutationBusy=false,dialogEpoch=0,submit=null;
  const available=()=>active&&canAccess();
  const isCurrent=t=>t===epoch&&available();
  function setStatus(msg="",error=false){status.textContent=msg;status.classList.toggle("finance-error",error);}
  function closeDialog(force=false){if(mutationBusy&&!force)return;dialogEpoch++;mutationBusy=false;submit=null;if(dialog.open)dialog.close();body.replaceChildren();actions.replaceChildren();dialogStatus.textContent="";close.disabled=false;}
  function leave(){active=false;epoch++;closeDialog(true);root.replaceChildren();setStatus();}
  function reset(){leave();tab="overview";page=0;month.value="";$("finance-nav").hidden=true;$("finance-nav").setAttribute("aria-hidden","true");}
  function setAccess(enabled){$("finance-nav").hidden=!enabled;$("finance-nav").setAttribute("aria-hidden",String(!enabled));if(!enabled)reset();}
  function pager(result,token){const p=div("finance-pager",button("Previous",()=>{if(isCurrent(token)){page--;void load();}}),el("span","Page "+(page+1)),button("Next",()=>{if(isCurrent(token)){page++;void load();}}));p.firstChild.disabled=page===0;p.lastChild.disabled=!result.more;return p;}
  function setTab(next){if(!available())return;tab=next;page=0;for(const b of document.querySelectorAll("[data-finance-tab]"))b.setAttribute("aria-pressed",String(b.dataset.financeTab===tab));void load();}
  async function open(){if(!canAccess()){reset();return;}active=true;month.max=nairobiDate().slice(0,7);if(!month.value||month.value>month.max)month.value=month.max;setTab(tab);}
  function validMonth(){return /^\d{4}-\d{2}$/.test(month.value)&&month.value<=month.max;}
  function path(action,params={}){return action+"&"+new URLSearchParams(params).toString();}
  function monthNote(r){return !r.historical_import_complete?note("These figures cover live Woodland records only. Historical Excel figures are separate in Reports and still need reconciliation.",true):null;}
  function expenseDetail(r){return r.expense_completeness_confirmed?"Expenses confirmed":r.expense_count===0?"No expenses entered yet":"Expense records not yet confirmed complete";}
  function salesMetric(r){return metric("Booked furniture sales",r.order_count?Number(r.booked_sales_kes):"No records",r.order_count+" confirmed orders",true);}
  function profitMetric(r){return metric("Gross profit",r.order_count?numeric(r.booked_gross_profit_kes):null,r.missing_order_cost_count?r.missing_order_cost_count+" orders missing costs":"Booked sales less production costs");}
  function overview(r){
    const n=monthNote(r);if(n)root.append(n);
    root.append(div("finance-grid",
      salesMetric(r),metric("Total money received",r.payment_count?Number(r.received_kes):"No records",r.payment_count+" eligible confirmed payments"),
      metric("Known production costs",r.missing_order_cost_count===r.order_count?null:Number(r.known_order_cost_kes),r.missing_order_cost_count+" missing costs"),
      profitMetric(r),metric("Recorded expenses",r.expense_count?Number(r.recorded_expenses_kes):null,expenseDetail(r)),
      metric("Profit after recorded expenses",r.order_count&&r.expense_count?numeric(r.profit_after_recorded_expenses_kes):null,"Estimate; not actual cash flow")));
    if(r.incomplete_terms_count||r.ambiguous_stock_order_count||r.undated_verified_payment_count)root.append(note("Some order terms, stock links or payment dates require reconciliation. Review the affected records before relying on totals."));
    root.append(block("Payments received this month",[paymentBar(r),breakdown([["Initial payments",Number(r.initial_kes)],["Subsequent payments",Number(r.subsequent_kes)],["Needs classification",Number(r.unclassified_kes)],["Verified receipts needing reconciliation",Number(r.excluded_verified_receipts_kes)]])],button("View payments",()=>setTab("payments"))));
    root.append(block("Current balances and showroom stock",[el("p","Current snapshot, independent of the selected reporting month.","muted"),div("finance-grid",
      metric("Customer balances",Number(r.current_known_outstanding_kes),r.current_incomplete_terms_count+" orders with incomplete terms"),
      metric("Unsold stock selling value",Number(r.current_known_stock_selling_kes),r.current_unsold_items+" available or reserved items"),
      metric("Known stock investment",r.current_missing_stock_cost_count===r.current_unsold_items?null:Number(r.current_known_stock_cost_kes),r.current_missing_stock_cost_count+" missing stock costs"),
      metric("Expected stock profit",r.current_unsold_items?numeric(r.current_stock_expected_profit_kes):null,"Selling value less stock cost"))]));
    if(isOwner())root.append(accessPanel());
  }
  function accessPanel(){
    const box=block("Manager access to Finances",[el("p","Loading...","muted")]);
    void api(path("finance_access_policy")).then(d=>{const p=d.policy||{};const on=p.managers_enabled===true;
      box.lastChild.replaceChildren(el("p",on?"Managers can open Finances, view reports, record expenses and manage production costs. Each entry records who made it.":"Only the owner can open Finances. Managers are blocked.",""),
        info(p.changed_by?("Last changed by "+p.changed_by+" on "+day(p.changed_at)+(p.approval_note?": "+p.approval_note:"")):"Not changed yet"),
        div("finance-row-actions",button(on?"Turn off manager access":"Allow managers",()=>openDialog(on?"Turn off manager access":"Allow managers to use Finances",[note(on?"Managers will lose access to Finances immediately.":"All active managers will be able to view financial reports, record expenses and manage production costs."),field("Approval note","note","textarea",{maxLength:500,placeholder:"e.g. Approved by Winnie for all managers"})],"finance_set_manager_access",f=>({enabled:!on,note:f.note}),on?"Turn off":"Allow managers"))));
    }).catch(e=>box.lastChild.replaceChildren(el("p",e.message,"finance-error")));
    return box;
  }
  function sales(r,d,t){
    const n=monthNote(r);if(n)root.append(n);root.append(div("finance-grid",salesMetric(r),metric("Known production costs",r.order_count!==r.missing_order_cost_count?Number(r.known_order_cost_kes):null,r.missing_order_cost_count+" missing costs"),profitMetric(r)));
    root.append(block("Booked orders",[el("p","Enter a production cost once. Ready-made orders use the linked stock item's cost.","muted"),table(["Order / date","Customer","Furniture",moneyHead("Selling price"),moneyHead("Production cost"),moneyHead("Gross profit"),"Action"],d.orders.map(o=>[
      div("",el("strong",o.external_order_id||"Order"),info(day(o.confirmed_at))),o.customer_name||"Not recorded",o.showroom_product||"Not recorded",numericCell(o.quoted_total_kes),
      o.ambiguous_stock_link?statusTag("Check stock link"):numericCell(costValue(o)),numericCell(profitValue(o,o.quoted_total_kes)),
      div("finance-row-actions",button(o.ready_made_id?"Stock cost":unknown(o.production_cost_kes)?"Enter cost":"Edit cost",()=>editCost(o.ready_made_id?"stock":"order",o.ready_made_id||o.id,o.showroom_product||o.external_order_id,o.production_cost_kes)),button("History",()=>history(o.ready_made_id?"stock":"order",o.ready_made_id||o.id)))]),
      "No confirmed orders for this month in the current database."),pager(d,t)]));
  }
  function payments(r,d,t){
    const n=monthNote(r);if(n)root.append(n);
    root.append(div("finance-grid",metric("Total verified cash in",Number(r.total_verified_cash_in_kes),"All recorded verified receipts",true),metric("Initial payments",Number(r.initial_kes),"First payment per order"),metric("Subsequent payments",Number(r.subsequent_kes),"Later verified payments"),metric("Needs classification",Number(r.unclassified_kes),"Payment type not established")));
    if(r.excluded_verified_receipts_kes||r.undated_verified_payment_count)root.append(note("Some verified receipts require reconciliation. They are not attributed to an eligible sale."));
    root.append(block("Payment ledger",[el("p","Read-only view. Continue to record payments through Orders; receipts are handled by the existing workflow.","muted"),table(["Payment date","Order","Customer","Method","Type",moneyHead("Amount")],d.payments.map(p=>[day(p.paid_at),p.external_order_id||"Not recorded",p.customer_name||"Not recorded",human(p.payment_method),statusTag(human(p.classification),["initial","subsequent"].includes(p.classification)?"good":""),numericCell(p.amount_kes)])),pager(d,t)]));
  }
  function expenses(r,d,t){
    root.append(div("finance-grid",metric("Recorded expenses",r.expense_count?Number(r.recorded_expenses_kes):null,expenseDetail(r),true),metric("Expense entries",String(r.expense_count),"Active entries in selected month")));
    root.append(note("Record business operating expenses here. Production costs belong in Sales or Stock investment. Incomplete expense records cannot establish actual profit.",true));
    root.append(block("Expense ledger",[table(["Date","Category","Description","Method",moneyHead("Amount"),"Recorded by","Status / action"],d.expenses.map(e=>[day(e.expense_date),e.category,e.description,human(e.payment_method),numericCell(e.amount_kes),div("",el("span",e.recorded_by||"Not recorded"),info(day(e.recorded_at))),e.voided_at?div("",statusTag("Voided","void"),info(e.void_reason),info("by "+(e.voided_by||"Not recorded")+", "+day(e.voided_at))):div("finance-row-actions",statusTag("Recorded","good"),button("Void",()=>voidExpense(e)))]),"No expense records for this month."),pager(d,t)],button("Add expense",editExpense,"primary")));
  }
  function stock(r,d,t){
    root.append(note("Stock calculations are a current snapshot. Sold items remain in this list so you can enter their original production cost.",true));
    root.append(div("finance-grid",metric("Unsold stock value",Number(r.current_known_stock_selling_kes),r.current_unsold_items+" available or reserved items",true),metric("Known stock investment",r.current_missing_stock_cost_count===r.current_unsold_items?null:Number(r.current_known_stock_cost_kes),r.current_missing_stock_cost_count+" missing costs"),metric("Expected stock profit",r.current_unsold_items?numeric(r.current_stock_expected_profit_kes):null,"Current unsold stock only")));
    root.append(block("Ready-made furniture",[table(["Item","Status",moneyHead("Selling price"),moneyHead("Production cost"),moneyHead("Potential margin"),"Action"],d.stock.map(s=>[div("",el("strong",s.name),info(s.item_code||"No item code")),statusTag(s.status, s.status==="Available"?"good":""),numericCell(s.selling_price_kes),numericCell(s.production_cost_kes),numericCell(profitValue(s,s.selling_price_kes)),div("finance-row-actions",button(unknown(s.production_cost_kes)?"Enter cost":"Edit cost",()=>editCost("stock",s.id,s.name,s.production_cost_kes)),button("History",()=>history("stock",s.id)))])),pager(d,t)]));
  }
  function archiveReports(rows){
    if(!Array.isArray(rows)||!rows.length)return;
    const inRange=r=>r.month&&r.month>="2026-03-01"&&r.month<="2026-11-01";
    const sum=(list,k)=>list.some(r=>r[k]!==null&&r[k]!==undefined)?list.reduce((t,r)=>t+(Number(r[k])||0),0):null;
    const cells=(label,list)=>[label,String(list.reduce((t,r)=>t+(Number(r.sales_rows)||0),0)),numericCell(sum(list,"source_sales_kes")),numericCell(sum(list,"source_cost_kes")),numericCell(sum(list,"source_cash_kes")),numericCell(sum(list,"source_balance_kes")),numericCell(sum(list,"source_expense_kes")),
      div("",info(String(list.reduce((t,r)=>t+(Number(r.flagged_sales_rows)||0),0))+" sales / "+String(list.reduce((t,r)=>t+(Number(r.flagged_expense_rows)||0),0))+" expenses"),info(String(list.reduce((t,r)=>t+(Number(r.payment_conflicts)||0),0))+" payment conflicts"))];
    const main=rows.filter(inRange),other=rows.filter(r=>!inRange(r));
    const body=main.map(r=>cells(monthLabel(r.month),[r]));
    if(main.length)body.push(cells(el("strong","Total March to November 2026"),main));
    for(const r of other)body.push(cells(r.month?monthLabel(r.month)+" (date needs review)":"Month not recorded",[r]));
    root.append(block("Historical records, March to November 2026 (unreconciled)",[
      note("Unreconciled historical records from the original workbook, grouped by the month it recorded. They are not verified sales, payment dates or current balances, and they are never added to the live figures above. Blank amounts, duplicates and inconsistent dates are still under review.",true),
      table(["Workbook month","Sales rows",moneyHead("Source sales"),moneyHead("Source production cost"),moneyHead("Source cash"),moneyHead("Source balance"),moneyHead("Source expenses"),"Rows to review"],body),
      el("p","Read-only. Historical stock remains archived separately. No historical receipt was generated and no inventory was added.", "muted")
    ]));
  }
  function reports(d){
    root.append(note("Six-month live management report. Historical Excel figures are shown separately below. Months without records are not evidence of zero business activity. Gross profit is based on booked sales, not formal recognised revenue or cash flow.",true));
    const max=Math.max(1,...d.months.flatMap(m=>[Number(m.booked_sales_kes)||0,Number(m.received_kes)||0]));
    const chart=div("finance-chart");
    for(const m of d.months){const a=el("span"),b=el("span");a.style.width=Math.max(0,Number(m.booked_sales_kes)/max*100)+"%";b.style.width=Math.max(0,Number(m.received_kes)/max*100)+"%";chart.append(div("finance-chart-row",el("strong",monthLabel(m.month)),div("finance-chart-tracks",div("finance-chart-track",a),div("finance-chart-track secondary",b)),div("finance-chart-labels",el("span",m.order_count?cash(m.booked_sales_kes):"No records"),el("span",m.payment_count?cash(m.received_kes):"No records"))));}
    root.append(block("Sales and collections by month",[div("finance-legend",el("span","Booked sales"),el("span","Payments received")),chart]));
    root.append(block("Monthly summary",[table(["Month",moneyHead("Booked sales"),moneyHead("Payments received"),moneyHead("Known costs"),moneyHead("Gross profit"),moneyHead("Recorded expenses"),moneyHead("Profit after expenses*")],d.months.map(m=>[monthLabel(m.month),numericCell(m.order_count?m.booked_sales_kes:null),numericCell(m.payment_count?m.received_kes:null),numericCell(m.order_count>m.missing_order_cost_count?m.known_order_cost_kes:null),numericCell(m.order_count?m.booked_gross_profit_kes:null),numericCell(m.expense_count?m.recorded_expenses_kes:null),numericCell(m.order_count&&m.expense_count?m.profit_after_recorded_expenses_kes:null)])),el("p","* Estimate from recorded expenses only; no cash-outflow or refund accounting yet.","muted")]));
    archiveReports(d.archive_months);
  }
  async function load(){
    if(!available())return;
    const token=++epoch;root.replaceChildren();setStatus("Loading financial records...");
    if(!validMonth()){setStatus("Select a valid reporting month.",true);return;}
    const m=month.value+"-01";
    try{
      if(tab==="reports"){const d=await api(path("finance_report_series",{month:m}));if(!isCurrent(token))return;reports(d);}
      else{
        const operations={sales:"finance_cost_orders",payments:"finance_payments",expenses:"finance_expenses",stock:"finance_cost_stock"};
        const [r,d]=await Promise.all([api(path("finance_monthly",{month:m})),operations[tab]?api(path(operations[tab],{month:m,page:String(page)})):Promise.resolve(null)]);
        if(!isCurrent(token))return;
        ({overview,sales,payments,expenses,stock})[tab](r.report,d,token);
      }
      setStatus("");
    }catch(e){if(isCurrent(token)){root.replaceChildren();setStatus(e.message||"Unable to load financial records.",true);}}
  }
  function field(label,name,type,options={}){
    const l=el("label",label,"finance-dialog-field"),i=type==="select"?el("select"):type==="textarea"?el("textarea"):el("input");
    if(i.tagName==="INPUT")i.type=type;i.name=name;i.required=options.required!==false;
    for(const key of ["min","max","step","maxLength","placeholder","inputMode","pattern"])if(options[key]!==undefined)i[key]=options[key];
    if(type==="select")for(const [value,label] of options.choices||[]){const o=el("option",label);o.value=value;i.append(o);}
    i.value=options.value??"";l.append(i);return l;
  }
  function openDialog(title,fields,action,payloadFor,label){
    if(!available())return;closeDialog(true);const dt=++dialogEpoch;let requestId=crypto.randomUUID(),savedPayload=null;
    $("finance-dialog-title").textContent=title;body.append(...fields);dialogStatus.textContent="";
    const submitButton=el("button",label,"primary");submitButton.type="submit";actions.append(submitButton);dialog.showModal();
    submit=async()=>{
      if(!available()||mutationBusy||dt!==dialogEpoch)return;
      const payload=payloadFor(Object.fromEntries(new FormData(form)),requestId),fingerprint=JSON.stringify(payload);
      if(savedPayload&&savedPayload!==fingerprint){dialogStatus.textContent="Previous submission may have succeeded. Retry the same details or close and check the ledger before entering a new record.";return;}
      savedPayload=fingerprint;mutationBusy=true;submitButton.disabled=true;close.disabled=true;dialogStatus.textContent="Saving...";
      try{await api(action,payload);if(dt!==dialogEpoch||!available())return;closeDialog(true);setStatus("Saved.");await load();}
      catch(e){if(dt===dialogEpoch&&available()){dialogStatus.textContent=(e.message||"Unable to save")+". Check the details and retry.";if(e.status===400){savedPayload=null;requestId=crypto.randomUUID();}}}
      finally{if(dt===dialogEpoch){mutationBusy=false;submitButton.disabled=false;close.disabled=false;}}
    };
  }
  function editCost(kind,id,name,old){openDialog("Production cost",[
    el("p",name,"muted"),note("Include every material and labour cost for this item here, and do not record the same purchases again as business expenses."),field("Cost (KES)","amount","number",{min:"0",step:"0.01",value:old??"",max:"999999999999.99"}),field("Details / reason for this entry","note","textarea",{maxLength:1000,placeholder:"e.g. Fabric, timber and labour"})
  ],"finance_save_cost",(f,key)=>({request_id:key,[kind==="stock"?"ready_made_id":"order_id"]:id,amount_kes:f.amount,note:f.note}),"Save cost");}
  function editExpense(){const categories=["Rent","Salaries and wages","Electricity","Water","Internet and airtime","Taxes and licences","Marketing","Repairs and maintenance","Equipment purchases","Showroom improvements","Transport","Other"];
    openDialog("Record business expense",[
      note("Expenses are business running costs such as rent, wages, utilities and marketing. Timber, fabric, foam and carpenter or upholstery labour for a specific order or stock item belong in that item's production cost instead, so they are not counted twice."),
      field("Expense date","expense_date","date",{value:month.value===nairobiDate().slice(0,7)?nairobiDate():month.value+"-01",max:nairobiDate()}),
      field("Category","category","select",{value:"",choices:[["","Choose category"],...categories.map(c=>[c,c])]}),
      field("Description","description","textarea",{maxLength:1000}),field("Amount (KES)","amount","number",{min:".01",max:"999999999999.99",step:".01"}),
      field("Payment method","payment_method","select",{value:"",choices:[["","Choose method"],["cash","Cash"],["mpesa","M-Pesa"],["bank","Bank"],["other","Other"]]}),
      field("Reference (optional)","reference","text",{required:false,maxLength:200})],"finance_record_expense",(f,key)=>({request_id:key,expense_date:f.expense_date,category:f.category,description:f.description,amount_kes:f.amount,payment_method:f.payment_method,reference:f.reference||null}),"Save expense");}
  function voidExpense(e){openDialog("Void expense",[note("This correction excludes the expense from totals but keeps the original record."),el("p",e.category+": "+cash(e.amount_kes)),field("Reason for correction","reason","textarea",{maxLength:1000})],"finance_void_expense",f=>({expense_id:e.id,reason:f.reason}),"Void expense");}
  async function history(kind,id){
    if(!available())return;closeDialog(true);const dt=++dialogEpoch;$("finance-dialog-title").textContent="Production cost history";body.append(el("p","Loading...","muted"));dialog.showModal();
    let hp=0;async function loadHistory(){try{const d=await api(path("finance_cost_history",{kind,target:id,page:String(hp)}));if(dt!==dialogEpoch||!available())return;const rows=d.history.map(r=>[day(r.recorded_at),cash(r.amount_kes),r.note,r.recorded_by||"Not recorded"]);const nav=div("finance-pager",button("Previous",()=>{hp--;void loadHistory();}),el("span","Page "+(hp+1)),button("Next",()=>{hp++;void loadHistory();}));nav.firstChild.disabled=hp===0;nav.lastChild.disabled=!d.more;body.replaceChildren(table(["Recorded","Cost","Details","By"],rows,"No cost recorded yet."),nav);}catch(e){if(dt===dialogEpoch&&available())body.replaceChildren(el("p",e.message,"finance-error"));}}await loadHistory();
  }
  form.onsubmit=e=>{e.preventDefault();if(submit)void submit();};
  close.onclick=()=>closeDialog();
  dialog.addEventListener("cancel",e=>{e.preventDefault();closeDialog();});
  month.onchange=()=>{page=0;void load();};
  $("finance-refresh").onclick=()=>load();
  for(const b of document.querySelectorAll("[data-finance-tab]"))b.onclick=()=>setTab(b.dataset.financeTab);
  reset();return {open,leave,reset,setAccess};
}
