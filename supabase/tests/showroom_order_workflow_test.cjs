const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const source=fs.readFileSync(path.join(root,'showroom.js'),'utf8');
const html=fs.readFileSync(path.join(root,'staff.html'),'utf8');
const css=fs.readFileSync(path.join(root,'staff.css'),'utf8');
const edge=fs.readFileSync(path.join(root,'supabase/functions/woodland-management/showroom.ts'),'utf8');
class Element {
  constructor(tag,text){this.tag=tag;this.text=text||'';this.children=[];this.attributes={};this.options=[];this.value='';}
  append(...items){this.children.push(...items)}
  prepend(...items){this.children.unshift(...items)}
  replaceChildren(...items){this.children=items}
  setAttribute(k,v){this.attributes[k]=v}
  add(option){this.options.push(option)}
}
class Option {constructor(text,value){this.text=text;this.value=value;this.disabled=false;}}
const calls=[];let allow=true,staffRole='owner',failure=false,refreshCount=0;
const ctx=vm.createContext({
  Option,document:{createElement:t=>new Element(t),createElementNS:(_,t)=>new Element(t)},
  salesRole:()=>staffRole==="sales",navigator:{userAgent:'Android'},role:()=>staffRole,
  window:{confirm:()=>allow},api:async(action,data)=>{calls.push({action,data});if(failure)throw Error('Stale version');},
  refresh:async()=>{refreshCount++},results:new Element('results'),errorText:e=>e.message,
  openOrder:()=>{},showLegacyOrders:()=>{},byId:()=>{},
});
vm.runInContext(source.slice(0,source.indexOf('export async function preparePhoto')),ctx);
vm.runInContext(source.slice(source.indexOf('  function deliveryBlockReason(row)'),source.indexOf('  async function refresh()')),ctx);
vm.runInContext(source.slice(source.indexOf('  function orderCell(row)'),source.indexOf('  async function openOrder(id,')),ctx);
const base={id:'synthetic-order',external_order_id:'WDL-2026-000001',version:'v1',sales_type:'custom',display_status:'pending',frame_work_status:'pending',customer_phone:'+254700000001'};
const status=row=>{ctx.row=row;return vm.runInContext('quickStatus(row)',ctx)};
(async()=>{
 let control=status(base);
 assert.equal(control.options.map(o=>o.text).join('|'),'Received|Pending Order|Pending Fabrication|Frames ready|In Fabrication|Ready to Be Delivered|Delivered');
 assert.equal(control.options.find(o=>o.value==='delivered').disabled,true);
 control.value='production';await control.onchange();
 assert.equal(calls.at(-1).action,'showroom_quick_status');
 assert.equal(calls.at(-1).data.stage,'production');
 control=status({...base,display_status:'production'});control.value='frames_ready';await control.onchange();
 assert.equal(calls.at(-1).action,'showroom_save');
 const payload=calls.at(-1).data;
 assert.equal(payload.operation,'lifecycle');assert.equal(payload.version,'v1');assert.equal(payload.frame_work_status,'completed');assert.equal(payload.fabrication_status,'in_progress');assert.equal(payload.operational_status,'production');
 assert.equal(Object.keys(payload).length,6);
 control=status({...base,display_status:'fabrication',frame_work_status:'completed'});
 assert.equal(control.options.find(o=>o.value==='frames_ready').disabled,true);
 assert.equal(control.options.find(o=>o.value==='delivered').disabled,true);
 control=status({...base,display_status:'ready',frame_work_status:'completed',terms_confirmed:true,total_payable_kes:25000,balance_kes:5000});
 assert.equal(control.options.find(o=>o.value==='delivered').disabled,true);
 control.value='delivered';const unpaid=calls.length;await control.onchange();assert.equal(calls.length,unpaid);
 control=status({...base,display_status:'ready',frame_work_status:'completed',terms_confirmed:true,total_payable_kes:25000,balance_kes:0});
 assert.equal(control.options.find(o=>o.value==='delivered').disabled,false);
 allow=false;control.value='delivered';const before=calls.length;await control.onchange();assert.equal(calls.length,before);assert.equal(control.value,'ready');
 allow=true;control.value='delivered';await control.onchange();assert.equal(calls.at(-1).data.delivery_confirmed,true);
 assert.equal(status({...base,display_status:'delivered'}),'Delivered');
 assert.equal(status({...base,sales_type:'deferred'}),'On hold');
 control=status({...base,sales_type:'ready_made'});assert.equal(control.options.find(o=>o.value==='production').disabled,true);assert.equal(control.options.some(o=>o.value==='frames_ready'),false);
 staffRole='sales';assert.equal(status(base),'Pending Order');staffRole='owner';
 failure=true;control=status(base);control.value='production';await control.onchange();assert.equal(control.value,'pending');assert.equal(control.disabled,false);failure=false;
 ctx.row=base;const cell=vm.runInContext('orderCell(row)',ctx);
 assert.equal(cell.className,'showroom-order-cell');assert.equal(cell.children[0].textContent,'WDL-2026-01');const contacts=cell.children[1].children;
 assert.equal(contacts[0].href,'tel:+254700000001');assert.match(contacts[1].href,/com\.whatsapp\.w4b/);assert.equal(contacts[2].href,'sms:+254700000001');
 staffRole='sales';const SC=vm.runInContext('orderCell(row)',ctx);assert.equal(SC.children[1].children.length,0);staffRole='manager';const managerCell=vm.runInContext('orderCell(row)',ctx);assert.equal(managerCell.children[1].children[1].href,'https://wa.me/254700000001');
 assert.match(html,/data-order-view="production"[^>]*>Pending Fabrication<\/button>/);
 assert.match(source,/Purchase status","Status"/);assert.match(source,/Framework status","Inspiration photos"/);assert.match(source,/Next instalment","Status"/);
 assert.match(edge,/when 'production' then \(o.sales_type='custom' or o.sales_type is null\) and \$\{displayStatus\}='production'/);
 assert.match(edge,/when 'fabrication' then o.sales_type='custom' and \$\{displayStatus\}='fabrication'/);
 assert.match(css,/\.showroom-order-cell \.showroom-contact \{ flex-wrap:nowrap/);assert.match(css,/\.showroom-contact a \{ color:#167747/);assert.match(css,/@media \(pointer:coarse\)[\s\S]*min-width:44px; min-height:44px/);
 assert.ok(refreshCount>=3);console.log('PASS: consistent stage controls, frames-ready payload, delivery confirmation, stale-update handling, role guard, contact icons and queue filters');
})().catch(e=>{console.error(e);process.exitCode=1});
