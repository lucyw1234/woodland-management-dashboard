const types = {custom:"Custom / New Order",ready_made:"Ready-Made Order",repair:"Repair Request",deferred:"Deferred Production (on hold)"};
const sources = {walk_in:"Walk-in",online:"Online",returning:"Returning Customer",referral:"Referral",other:"Other"};
const paymentMethods = {cash:"Cash",mpesa:"M-Pesa",bank_transfer:"Bank"};
const paymentMethodLabel = value => ({...paymentMethods,other:"Other approved method"})[value] || value;
const transport = {free:"Free Delivery",client:"Client Pays Transport",shared:"Shared Transport, 50/50"};
const statuses = {draft:"Draft",received:"Received","in production":"In Production",ready:"Ready",delivered:"Delivered",cancelled:"Cancelled"};

const lifecycleLabels={received:"Received",pending:"Pending Order",production:"Pending Fabrication",fabrication:"In Fabrication",ready:"Ready to Be Delivered",delivered:"Delivered"};
const workLabels={not_required:"Not required",pending:"Pending",in_progress:"In progress",completed:"Completed"};
const frameLabels={...workLabels,completed:"Frames ready"};
const byId = (id) => document.getElementById(id);
const node = (tag,text) => {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  return item;
};
const button = (label,fn) => {
  const control = node("button",label);
  control.type = "button";
  control.onclick = fn;
  return control;
};
function options(select,values,first) {
  select.replaceChildren(new Option(first,""));
  for (const [key,label] of Object.entries(values)) select.add(new Option(label,key));
}
let disposeTableNavigation=()=>{};
function table(headers,rows,numeric=[]) {
  const section=node("div");
  section.className="showroom-table-shell";
  const wrapper = node("div");
  wrapper.className = "showroom-scroll";
  wrapper.tabIndex = 0;
  wrapper.setAttribute("role","region");
  wrapper.setAttribute("aria-label","Order results");
  const list = node("table");
  list.className = "showroom-table";
  const originalHead = list.createTHead();
  const headings = originalHead.insertRow();
  for (const [index,label] of headers.entries()) {
    const cell = node("th",label);
    cell.scope = "col";
    if(numeric.includes(index)) cell.className="showroom-money";
    headings.append(cell);
  }
  const body = list.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const [index,value] of row.entries()) {
      const cell=line.insertCell();
      if(numeric.includes(index)) cell.className="showroom-money";
      cell.append(value instanceof Node ? value : String(value ?? "—"));
    }
  }
  wrapper.append(list);

  // The page scrolls vertically while the order table scrolls horizontally.
  // An overflow ancestor prevents a normal sticky thead from following the page.
  // Keep the real table semantic and mirror just its measured header outside that ancestor.
  const sticky=node("div");
  sticky.className="showroom-sticky-heading";
  const headerViewport=node("div");
  headerViewport.className="showroom-header-viewport";
  headerViewport.hidden=true;
  headerViewport.setAttribute("aria-hidden","true");
  const headerTable=node("table");
  headerTable.className="showroom-table showroom-header-table";
  const headerColumns=node("colgroup");
  for(const _ of headers) headerColumns.append(node("col"));
  headerTable.append(headerColumns,originalHead.cloneNode(true));
  headerViewport.append(headerTable);

  // The horizontal control and column headings stay together and share the table's scroll position.
  const navigation=node("div");
  navigation.className="showroom-scroll-nav";
  navigation.hidden=true;
  navigation.setAttribute("role","group");
  navigation.setAttribute("aria-label","Scroll order columns");
  const label=node("div","Scroll columns");
  label.className="showroom-scroll-label";
  const controls=node("div");
  controls.className="showroom-scroll-controls";
  const slider=node("input");
  slider.type="range";
  slider.min="0";
  slider.max="0";
  slider.step="1";
  slider.value="0";
  slider.setAttribute("aria-label","Horizontal order table position");
  const move=direction=>{
    wrapper.scrollLeft+=direction*Math.max(40,Math.floor(wrapper.clientWidth*.8));
    sync();
  };
  const left=button("←",()=>move(-1));
  const right=button("→",()=>move(1));
  left.setAttribute("aria-label","Scroll order columns left");
  right.setAttribute("aria-label","Scroll order columns right");
  const sync=()=>{
    const max=Math.max(0,wrapper.scrollWidth-wrapper.clientWidth);
    const position=Math.min(max,Math.max(0,wrapper.scrollLeft));
    navigation.hidden=max<=1;
    slider.max=String(max);
    slider.value=String(Math.round(position));
    headerViewport.scrollLeft=position;
    slider.setAttribute("aria-valuetext",max?Math.round(position/max*100)+"% across table":"No horizontal scrolling needed");
    left.disabled=position<=1;
    right.disabled=position>=max-1;
  };
  slider.addEventListener("input",()=>{
    wrapper.scrollLeft=Number(slider.value);
    sync();
  });
  wrapper.addEventListener("scroll",sync,{passive:true});
  controls.append(left,slider,right);
  navigation.append(label,controls);
  sticky.append(navigation,headerViewport);
  section.append(sticky,wrapper);
  const syncLayout=()=>{
    const tableWidth=list.getBoundingClientRect().width;
    const headHeight=originalHead.getBoundingClientRect().height;
    // Hidden tabs can report zero width. ResizeObserver measures again when they open.
    if(tableWidth>0 && headHeight>0 && wrapper.clientWidth>0){
      headerTable.style.width=tableWidth+"px";
      headerViewport.style.width=wrapper.clientWidth+"px";
      for(const [index,cell] of Array.from(headings.cells).entries()){
        headerColumns.children[index].style.width=cell.getBoundingClientRect().width+"px";
      }
      // Overlay the original header in its normal position, without duplicating row space.
      section.style.setProperty("--showroom-heading-height",headHeight+"px");
      headerViewport.style.height=headHeight+"px";
      headerViewport.hidden=false;
    }
    sync();
  };
  const observer=new ResizeObserver(syncLayout);
  observer.observe(wrapper);
  observer.observe(list);
  observer.observe(originalHead);
  disposeTableNavigation=()=>observer.disconnect();
  return section;
}
function initialPaymentValidation({deferred,amountLocked,entered,outstanding,financeEnabled,agreedPrice}) {
  if(deferred&&!amountLocked&&entered<=0) return "Enter the deposit or payment received for deferred production.";
  if(entered>0&&(!financeEnabled||!agreedPrice||outstanding<0)) {
    return !financeEnabled?"Payment recording is disabled.":"Enter an agreed price and a payment within the total payable.";
  }
  return "";
}
function nairobi(value, includeTime = false) {
  return value ? new Intl.DateTimeFormat("en-KE",{
    dateStyle:"medium", ...(includeTime ? {timeStyle:"short"} : {}), timeZone:"Africa/Nairobi"
  }).format(new Date(value)) : "—";
}
function status(value) {
  if (value === "confirmed") return "Received";
  return statuses[value?.toLowerCase()] || value;
}

function shortOrderReference(reference) {
  return reference?.replace(/^(WDL-\d{4}-)0+(?=\d{2,}$)/, "$1");
}
function normalizedPhone(value="") {
  const compact=String(value??"").trim().replace(/[\s().-]/g,"");
  const international=compact.replace(/^00/,"+").replace(/^0([17]\d{8})$/,"+254$1").replace(/^254(?=[17]\d{8}$)/,"+254");
  if (!/^\+[1-9]\d{7,14}$/.test(international)) return null;
  if (international.startsWith("+254") && !/^\+254[1-9]\d{8}$/.test(international)) return null;
  return international;
}
function contactIcon(label) {
  const ns="http://www.w3.org/2000/svg";
  const svg=document.createElementNS(ns,"svg");
  svg.setAttribute("viewBox","0 0 24 24");
  svg.setAttribute("width","22");
  svg.setAttribute("height","22");
  svg.setAttribute("aria-hidden","true");
  svg.setAttribute("focusable","false");
  const path=document.createElementNS(ns,"path");
  const paths={
    Call:"M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.2 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.35 1.9.69 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.69A2 2 0 0 1 22 16.92z",
    WhatsApp:"M12 2a10 10 0 0 0-8.64 15.04L2 22l5.1-1.33A10 10 0 1 0 12 2zm-3.4 5.1c.25-.2.6-.3.9-.3h.5l1.2 2.8-.8 1.1c.7 1.4 2 2.6 3.5 3.2l1-1.1 2.6 1.3c.2.1.4.4.3.7-.3 1.4-1 2-2.4 2-2.3-.1-5-1.7-6.8-3.6-1.5-1.7-2.5-4.3-1-6.1z",
    SMS:"M20 3H4a2 2 0 0 0-2 2v13l4-4h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z M6 7h12 M6 10h9"
  };
  path.setAttribute("d",paths[label]);
  path.setAttribute("fill",label==="WhatsApp"?"currentColor":"none");
  if(label!=="WhatsApp") {
    path.setAttribute("stroke","currentColor");
    path.setAttribute("stroke-width","1.75");
    path.setAttribute("stroke-linecap","round");
    path.setAttribute("stroke-linejoin","round");
  }
  svg.append(path);
  return svg;
}
// The owner uses the Woodland WhatsApp Business account on Android.
// A normal wa.me link chooses the phone's default WhatsApp handler instead.
function contactActions(role=()=> "") {
  const actions=node("div");
  actions.className="showroom-contact";
  return {actions,update(value) {
    const phone=normalizedPhone(value);
    actions.replaceChildren();
    actions.hidden=!phone||role()==="sales";
    if (!phone||role()==="sales") return;
    const business=role()==="owner" && (/Android/i.test(navigator.userAgent) || navigator.userAgentData?.platform==="Android");
    const whatsapp=business
      ? "intent://send?phone="+phone.slice(1)+"#Intent;scheme=whatsapp;package=com.whatsapp.w4b;end"
      : "https://wa.me/"+phone.slice(1);
    for (const [label,href] of [["Call","tel:"+phone],["WhatsApp",whatsapp],["SMS","sms:"+phone]]) {
      const link=node("a");
      const description=label==="WhatsApp" && business ? "Open in WhatsApp Business (Woodland)" : label;
      link.href=href;
      link.setAttribute("aria-label",description);
      link.title=description;
      link.append(contactIcon(label));
      // Android intents must open from the click itself, not a new blank tab.
      if(label==="WhatsApp" && !business){link.target="_blank";link.rel="noopener noreferrer";}
      actions.append(link);
    }
  }};
}


// Compress on the device, before any upload. Keep a quality floor and do not
// enlarge small images. Order reference photos use the same conservative floor.
export async function preparePhoto(file, options = {}) {
  const target = options.targetBytes || 120 * 1024;
  const ceiling = options.maxBytes || 150 * 1024;
  const supported = ["image/jpeg","image/png","image/webp"].includes(file.type);
  if (!file.size || file.size > 40 * 1024 * 1024) throw Error("Choose a photograph under 40 MB.");
  if (supported && file.size <= ceiling) return file;
  const url = URL.createObjectURL(file);
  let image;
  try {
    image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw Error("Invalid image dimensions.");
  } catch {
    throw Error("This browser could not open the image. For HEIC, select a JPEG copy or use the camera’s Most Compatible setting.");
  } finally {
    URL.revokeObjectURL(url);
  }
  const canvas = node("canvas");
  let best = null;
  try {
    const originalSide = Math.max(image.naturalWidth,image.naturalHeight);
    for (const maxSide of [1600, 1400, 1200, 1050, 960]) {
      const scale = Math.min(1,maxSide/originalSide);
      const width = Math.max(1,Math.round(image.naturalWidth*scale));
      const height = Math.max(1,Math.round(image.naturalHeight*scale));
      if (canvas.width === width && canvas.height === height && best) continue;
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw Error("Image processing is unavailable.");
      context.fillStyle = "#fff";
      context.fillRect(0,0,width,height);
      context.drawImage(image,0,0,width,height);
      let acceptable = null;
      for (const quality of [0.86,0.80,0.74,0.68]) {
        const blob = await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",quality));
        if (!blob || !blob.size || blob.type !== "image/jpeg") continue;
        if (!best || blob.size < best.size) best = blob;
        if (blob.size <= ceiling && !acceptable) acceptable = blob;
        if (blob.size <= target) break;
      }
      if (acceptable) return new File([acceptable],file.name.replace(/\.[^.]+$/,"")+".jpg",{type:"image/jpeg"});
    }
    // Preserve legibility instead of forcing very low quality to hit a byte limit.
    if (supported && file.size <= 4194304 && (!best || best.size >= file.size)) return file;
    if (best && best.size <= 4194304) return new File([best],file.name.replace(/\.[^.]+$/,"")+".jpg",{type:"image/jpeg"});
  } finally {
    canvas.width=0;canvas.height=0;
  }
  throw Error("This photograph is too large. Choose a smaller copy.");
}

let fieldCount=0;
function field(parent,label,name,value,attributes={}) {
  const wrap=node("div");
  const caption=node("label",label);
  const {choices,placeholder,textarea,wide,...props}=attributes;
  const control=node(choices?"select":textarea?"textarea":"input");
  control.name=name;
  control.id="showroom-field-"+(++fieldCount);
  caption.htmlFor=control.id;
  Object.assign(control,props);
  if (choices) options(control,choices,placeholder||"Choose…");
  if (control.type==="checkbox") control.checked=Boolean(value);
  else if (control.type!=="file") control.value=value ?? "";
  if (wide) wrap.className="showroom-wide";
  if (control.type==="checkbox") {
    wrap.classList.add("showroom-check");
    wrap.append(control,caption);
  }
  else wrap.append(caption,control);
  parent.append(wrap);
  return control;
}
function group(form,label) {
  const section=node("fieldset");
  const grid=node("div");
  grid.className="showroom-fields";
  section.append(node("legend",label),grid);
  form.append(section);
  return grid;
}
function lookup(parent,label,name,initial,search,format) {
  const shell=node("div");
  shell.className="showroom-wide showroom-fields";
  parent.append(shell);
  const input=field(shell,"Search "+label.toLowerCase(),"",null,{type:"search"});
  input.placeholder=name==="customer_id"?"Type a customer name":"Type to search";
  const searchButton=button("Search",()=>load());
  shell.append(searchButton);
  const matches=node("div");matches.className="showroom-wide";matches.setAttribute("aria-live","polite");shell.append(matches);
  input.addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();load();}});
  const select=field(shell,label,name,null,{choices:{},placeholder:"Choose a result"});
  let selected=initial;
  let recordsById=new Map(initial ? [[initial.id,initial]] : []);
  let request=0;
  let timer;
  select.onchange=()=>{ selected=select.selectedOptions[0]?.value ? {id:select.value,label:select.selectedOptions[0].text} : null; };
  async function load() {
    const serial=++request;
    try {
      const records=name==="customer_id"&&input.value.trim().length<2?[]:await search(input.value.trim());
      if (serial!==request) return;
      for (const item of records) recordsById.set(item.id,item);
      const choices=Object.fromEntries(records.map(item=>[item.id,format(item)]));
      if (selected) choices[selected.id]=selected.label;
      options(select,choices,"Choose a result");
      if (selected) select.value=selected.id;
      matches.replaceChildren();
      if(name==="customer_id"&&input.value.trim().length>=2){
        if(!records.length)matches.append(node("p","No matching saved customers."));
        for(const item of records){
          const row=button(format(item),()=>{select.value=item.id;select.dispatchEvent(new Event("change"));matches.replaceChildren(node("p","Selected: "+format(item)));});
          row.style.display="block";row.style.width="100%";row.style.textAlign="left";matches.append(row);
        }
      }
    } catch {
      if (serial===request && !selected) options(select,{},"Search unavailable. Try again.");
    }
  }
  if (selected) {
    select.add(new Option(selected.label,selected.id));
    select.value=selected.id;
  }
  input.onfocus=()=>{if(input.value.trim().length>=2 || name!=="customer_id")load();};
  input.oninput=()=>{ clearTimeout(timer); timer=setTimeout(load,250); };
  return {select,shell,recordsById};
}

export function bindShowroom({api: request,money,showLegacyOrders,isEnabled,financeEnabled=()=>false,role=()=>""}) {
  const unavailable = "Showroom Orders is unavailable for this session.";
  const api = (action, data) => {
    if (!isEnabled()) return Promise.reject(new Error(unavailable));
    return request(action, data);
  };
  const results=byId("showroom-results");
  const dialog=byId("showroom-dialog");
  const editor=byId("showroom-editor");
  const message=byId("showroom-message");
  const search=byId("showroom-search");
  const sales=byId("showroom-type");
  const filter=byId("showroom-status");
 
  let page=0, view="all", listRequest=0, openRequest=0, timer, busy=false;
  const salesRole=()=>role()==="sales";
  options(sales,types,"All sales types");
  options(filter,{...lifecycleLabels,draft:"Draft",cancelled:"Cancelled"},"All statuses");
  const get=(action,params={})=>api(action+"&"+new URLSearchParams(params));
  const say=(text)=>{message.textContent=text;};
  const errorText=(error)=>error.message || "Request could not be completed";


  function photo(id,label) {
    const holder=node("div");
    const load=async()=>{
      holder.replaceChildren(node("span","Loading photograph…"));
      try {
        const {url}=await get("showroom_photo",{id});
        const image=node("img");
        image.alt=label;
        image.className="showroom-photo";
        image.onerror=()=>holder.replaceChildren(button("Retry "+label,()=>load()));
        const link=node("a");
        link.href=url;
        link.append(image);
        link.onclick=async event=>{
          event.preventDefault();
          const viewer=node("dialog");
          viewer.className="showroom-photo-viewer";
          const full=node("img");
          full.alt=label;
          const show=async()=>{
            full.removeAttribute("src");
            viewer.replaceChildren(button("Close photo",()=>viewer.close()),node("p","Loading photograph…"));
            try {
              const fresh=await get("showroom_photo",{id});
              full.onerror=()=>viewer.replaceChildren(button("Close photo",()=>viewer.close()),button("Retry photo",show));
              full.src=fresh.url;
              viewer.replaceChildren(button("Close photo",()=>viewer.close()),full);
            } catch {
              viewer.replaceChildren(button("Close photo",()=>viewer.close()),button("Retry photo",show));
            }
          };
          viewer.onclose=()=>viewer.remove();
          document.body.append(viewer);
          viewer.showModal();
          await show();
        };
        image.src=url;
        holder.replaceChildren(link);
        if(!salesRole()){
          const share=button("Share photo",async()=>{
            share.disabled=true;
            try{
              const fresh=await get("showroom_photo",{id});
              const response=await fetch(fresh.url);
              if(!response.ok)throw Error("Photo unavailable");
              const blob=await response.blob();
              const ext=blob.type==="image/png"?"png":blob.type==="image/webp"?"webp":"jpg";
              const file=new File([blob],"Woodland-photo."+ext,{type:blob.type});
              share.textContent="Share now";
              share.onclick=async()=>{
                if(navigator.canShare?.({files:[file]})){
                  try{await navigator.share({files:[file]});}catch(e){if(e.name!=="AbortError")alert("Sharing failed. Try again.");}
                }else{
                  const local=URL.createObjectURL(file);const a=node("a");a.href=local;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(local),60000);
                }
              };
            }catch(e){alert(errorText(e));}finally{share.disabled=false;}
          });
          holder.append(share);
        }
      } catch {
        holder.replaceChildren(button("Retry "+label,()=>load()));
      }
    };
    // Fetch signed photo URLs only when a row is visible or staff request it.
    const open=button("Load "+label,()=>{ observer?.disconnect(); void load(); });
    holder.append(open);
    let observer=null;
    if ("IntersectionObserver" in window) {
      observer=new IntersectionObserver(entries=>{
        if(entries.some(entry=>entry.isIntersecting)){observer.disconnect(); void load();}
      },{rootMargin:"0px"});
      observer.observe(holder);
    }
    return holder;
  }

  function financialSummary(order) {
    const summary=node("dl");
    summary.className="showroom-financial-summary";
    const qualifier=order.terms_confirmed ? "" : " (estimated)";
    for(const [label,value] of [
      ["Order amount"+qualifier,order.quoted_total_kes],
      ["Transport"+qualifier,order.customer_transport_kes],
      ["Total payable"+qualifier,order.total_payable_kes],
      ["Amount paid (recorded)",paymentAmounts(order).paid],
      ["Balance after recorded payments"+qualifier,paymentAmounts(order).balance],
      ...(Number(order.unrecorded_initial_payment_kes)>0?[["Saved amount not yet recorded",order.unrecorded_initial_payment_kes]]:[])
    ]) summary.append(node("dt",label),node("dd",money(value,"—")));
    return summary;
  }
  const currency=new Intl.NumberFormat("en-KE",{maximumFractionDigits:2});
  const financialColumns=["Total Sale Price (KES)","Amount Paid (recorded KES)","Balance (recorded KES)","Payment Status"];
  function paymentAmounts(order) {
    const verified=Number(order.verified_payments_kes||0);
    const pending=Number(order.pending_payments_kes||0);
    const paid=order.recorded_payments_kes==null?verified+pending:Number(order.recorded_payments_kes);
    const balance=order.recorded_balance_kes==null
      ?(order.balance_kes==null?null:Number(order.balance_kes)-pending)
      :Number(order.recorded_balance_kes);
    return {verified,pending,paid,balance};
  }
  function paymentColumns(order) {
    const {paid,balance}=paymentAmounts(order);
    const legacy=Number(order.unrecorded_initial_payment_kes||0);
    const format=value=>value==null?"—":currency.format(Number(value));
    const status=node("div",paid===0?(legacy>0?"Not recorded":"Unpaid"):balance!=null&&balance<=0
      ?"Paid":balance==null?"Recorded":"Partial");
    const detail=(parent,label)=>{
      const line=node("small",label);
      line.className="showroom-pending";
      parent.append(line);
    };
    const amountCell=node("div",format(paid));
    const balanceCell=node("div",format(balance));
    if(legacy>0) detail(status,"Saved amount not recorded: KES "+format(legacy));
    return [format(order.total_payable_kes),amountCell,balanceCell,status];
  }
  function deliveryBlockReason(row) {
    if(!row.terms_confirmed || row.total_payable_kes==null || Number(row.total_payable_kes)<=0)
      return "Confirm the agreed price and transport terms before delivery.";
    if(Number(row.balance_kes??(Number(row.total_payable_kes)-Number(row.verified_payments_kes||0)))>0)
      return "Clear the full confirmed payment balance before delivery.";
    return "";
  }
  function paymentAction(row) {
    if(!financeEnabled()||!row.sales_type||String(row.status).toLowerCase()==="cancelled")return "";
    const amounts=paymentAmounts(row);
    if(amounts.balance>0)return button("Record Payment",()=>openOrder(row.id,true));
    if(amounts.pending>0)return button("Review Payment",()=>openOrder(row.id,true));
    if(amounts.balance==null)return button("Review Payment",()=>openOrder(row.id,true));
    return "";
  }
  function quickStatus(row) {
    const current=row.display_status||row.status;
    if(row.sales_type==="deferred")return "On hold";
    const label=lifecycleLabels[current]||status(current);
    if(role()==="sales"||!row.sales_type||["delivered","cancelled"].includes(current)) return label;
    const select=node("select");
    select.setAttribute("aria-label","Order status for "+(shortOrderReference(row.external_order_id)||row.id));
    select.className="showroom-stage-select";
    // Frames ready is an action between the fabrication queue and active fabrication.
    const entries=Object.entries(lifecycleLabels);
    if(row.sales_type==="custom") entries.splice(entries.findIndex(([key])=>key==="fabrication"),0,["frames_ready","Frames ready"]);
    if(!entries.some(([key])=>key===current)) select.add(new Option(label||"Select status",current));
    const deliveryBlock=deliveryBlockReason(row);
    if(current==="ready"&&deliveryBlock)select.title=deliveryBlock;
    for(const [key,name] of entries) {
      const option=new Option(key==="delivered"&&current==="ready"&&deliveryBlock?name+" (clear payment first)":name,key);
      option.disabled=key===current || (key==="delivered"&&(current!=="ready"||Boolean(deliveryBlock))) ||
        (row.sales_type!=="custom"&&["production","fabrication"].includes(key)) ||
        (key==="frames_ready"&&(["ready","delivered","cancelled"].includes(current)||["completed","not_required"].includes(row.frame_work_status)));
      select.add(option);
    }
    select.value=current;
    select.onchange=async()=>{
      const stage=select.value;
      if(stage===current)return;
      if(stage==="delivered"&&deliveryBlock){select.value=current;return;}
      if(stage==="delivered"&&!window.confirm("Confirm this order has actually been delivered or collected by the customer.")){
        select.value=current;return;
      }
      select.disabled=true;
      try {
        if(stage==="frames_ready") {
          // The existing audited lifecycle operation updates both fields atomically.
          // It preserves the order's payments, delivery dates and consent.
          await api("showroom_save",{id:row.id,version:row.version,operation:"lifecycle",operational_status:"production",frame_work_status:"completed",fabrication_status:"in_progress"});
        } else {
          await api("showroom_quick_status",{id:row.id,version:row.version,stage,delivery_confirmed:stage==="delivered"});
        }
        await refresh();
        const notice=node("p","Order status updated.");
        notice.setAttribute("role","status");
        results.prepend(notice);
      } catch(error){
        select.value=current;
        select.disabled=false;
        const notice=node("p",errorText(error));
        notice.setAttribute("role","alert");
        results.prepend(notice,button("Refresh orders",refresh));
      }
    };
    return select;
  }
  async function refresh() {
    const serial=++listRequest;
    disposeTableNavigation();
    results.replaceChildren(node("p","Loading…"));
    byId("showroom-pagination").hidden=true;
    const enabled=isEnabled();
    byId("showroom-new").disabled=!enabled;
    byId("showroom-status-label").hidden=view!=="all";
    for (const control of [search,sales,filter]) control.disabled=!enabled;
    if(salesRole()){
      view="all";
      byId("showroom-status-label").hidden=true;
      for(const tab of document.querySelectorAll("[data-order-view]"))tab.hidden=tab.dataset.orderView!=="all";
      filter.value="";
      byId("showroom-status-label").hidden=true;
      search.placeholder="Customer name, order number or furniture";
    }else{
      for(const tab of document.querySelectorAll("[data-order-view]"))tab.hidden=false;
    }
    if (!enabled) {
      results.replaceChildren(node("p",unavailable));
      return;
    }
    try {
      const data=await get("showroom_orders",
        {q:search.value.trim(),page,view,type:sales.value,status:view==="all"?filter.value:""});
      if(serial!==listRequest) return;
      if (data.total!=null) byId("oc").textContent=data.total;
      const rows=data.orders;
      if (!rows.length) results.replaceChildren(node("p","No matching orders."));
      else if (view==="fabric") results.replaceChildren(table(
        ["Order","Customer","Product","Colour","Fabric code","Supplier","Photo","Purchase status","Status"],
        rows.map(r=>[orderCell(r),r.customer_name,r.product_name,r.colour,r.fabric_code,r.fabric_source,
          r.fabric_photo?photo(r.fabric_photo,"View fabric",true):"—",
          button("Mark purchased",async (event)=>{
            const control=event.currentTarget;
            control.disabled=true;
            try {await api("showroom_save",{id:r.id,version:r.version,operation:"fabric_bought"});await refresh();}
            catch(error){control.disabled=false;results.prepend(node("p",errorText(error)));}
          }),quickStatus(r)])));
      else if (view==="frames") results.replaceChildren(table(
        ["Order","Customer","Furniture","Frame Description","Framework status","Inspiration photos","Served by"],
        rows.map(r=>{
          const gallery=node("div");
          gallery.className="showroom-gallery";
          for(const id of r.inspiration_photos||[]) gallery.append(photo(id,"Inspiration photograph"));
          const framework=node("div");
          framework.append(quickStatus(r));
          const label=node("small",frameLabels[r.frame_work_status]||"Not specified");
          label.className="showroom-frame-note";
          framework.append(label);
          return [orderCell(r),r.customer_name,r.product_name,r.frame,framework,gallery,r.served_by_name];
        })));
      else if(view==="installments") results.replaceChildren(table(
        ["Order and payment history","Customer","Furniture",...financialColumns,"Deposit (recorded)","Payment progress (recorded)","Agreed period","Next instalment","Status"],
        rows.map(r=>{
          const payable=Number(r.total_payable_kes);
          const paid=paymentAmounts(r).paid;
          const progress=payable>0?Math.min(100,Math.round(100*paid/payable)):null;
          const progressLabel=progress===null?"—":progress===100&&paymentAmounts(r).balance===0?
            "100% · Fully paid":progress+"%";
          return [orderCell(r),r.customer_name,r.product_name,...paymentColumns(r),money(r.recorded_deposit_kes??r.verified_deposit_kes),progressLabel,r.instalment_period,r.next_instalment_date,quickStatus(r)];
        }),[3,4,5,7]));
      else results.replaceChildren(table(
        ["Order","Customer","Product",...financialColumns,"Status","Delivery arrangement","Expected delivery","Served by","Payment"],
        rows.map(r=>{
          const stage=quickStatus(r);
          return [orderCell(r),r.customer_name,r.product_name,...paymentColumns(r),stage,[r.handover_method==="collection"?"Showroom collection":r.handover_method==="delivery"?"Delivery":null,r.direct_transport==="true"?"Customer pays carrier directly":transport[r.transport_agreement]].filter(Boolean).join(" · "),
            nairobi(r.delivery_date,Boolean(r.scheduled_delivery_time)),r.served_by_name,paymentAction(r)];
        }),[3,4,5]));
      byId("showroom-pagination").hidden=!page&&!data.more;
      byId("showroom-page").textContent="Page "+(page+1);
      byId("showroom-prev").disabled=page===0;
      byId("showroom-next").disabled=!data.more;
    } catch (error) {
      if (serial===listRequest) results.replaceChildren(node("p",errorText(error)),button("Retry",refresh));
    }
  }
  function orderCell(row) {
    const cell=node("div");
    cell.className="showroom-order-cell";
    const contact=contactActions(role);
    contact.update(row.customer_phone);
    cell.append(orderButton(row),contact.actions);
    return cell;
  }
  function orderButton(row) {
    return button(shortOrderReference(row.external_order_id) || "Order "+row.id.slice(0,8),async()=>{
      if (!row.sales_type && !salesRole()) {
        try {await showLegacyOrders(row.id);byId("showroom-legacy").scrollIntoView({block:"nearest"});}
        catch(error){results.prepend(node("p",errorText(error)));}
        return;
      }
      await openOrder(row.id);
    });
  }
  async function openOrder(id,focusPayment=false) {
    const serial=++openRequest;
    if (!dialog.open) dialog.showModal();
    editor.replaceChildren();
    dialog.scrollTop=0;
    say("Loading order…");
    try {
      const [detail,staff]=await Promise.all([get("showroom_order",{id}),api("showroom_staff")]);
      if (serial!==openRequest) return;
      say("");
      if(salesRole())renderSalesOrder(detail);
      else render(detail.order.sales_type,staff,detail);
      if(focusPayment && financeEnabled()) {
        // Finance history loads asynchronously; wait for the rendered payment form.
        const focus=()=>{const target=editor.querySelector("[data-record-payment]");if(target){if(target.tagName==="BUTTON")target.click();target.scrollIntoView({block:"center"});return true;}return false;};
        if(!focus()){
          const observer=new MutationObserver(()=>{if(focus()||serial!==openRequest)observer.disconnect();});
          observer.observe(editor,{childList:true,subtree:true});
          setTimeout(()=>observer.disconnect(),8000);
        }
      }
    } catch(error){if(serial===openRequest)say(errorText(error));}
  }
  function renderSalesOrder(detail) {
    const order=detail.order;
    const specs=order.customer_specifications||{};
    byId("showroom-dialog-title").textContent=shortOrderReference(order.external_order_id)||"Order";
    editor.replaceChildren();
    const summary=node("section");
    summary.append(node("h3",order.customer_name||"Customer"),node("p",(order.showroom_product||order.product_name||"Furniture")+" · "+quickStatus(order)),
      node("p","Served by: "+(order.served_by_name||"Not recorded")),financialSummary(order));
    editor.append(summary);
    const detailSection=node("section");
    const display=group(detailSection,"Order specifications");
    for(const [label,value] of [["Frame description",specs.frame],["Stitching specifications",specs.stitching],["Repair details",specs.repair_details],["Colour",specs.colour],["Measurements",[specs.measurement_type,specs.dimensions,specs.units].filter(Boolean).join(" ")],["Extras",specs.extras],["Fabric required",order.fabric_required?"Yes":"No"],["Fabric code",order.fabric_code],["Fabric supplier",order.fabric_source],["Fabric bought",order.fabric_bought?"Yes":"No"],["Production timeline (days)",order.timeline_days],["Expected delivery",order.delivery_date?nairobi(order.delivery_date,Boolean(order.scheduled_delivery_time)):null],["Delivery arrangement",order.handover_method],["Platform source",order.platform_source]]){
      if(value!==null&&value!==undefined&&value!==""){const item=node("div");item.append(node("strong",label),node("p",String(value)));display.append(item);}
    }
    for(const [kind,label] of [["inspiration","Inspiration photos"],["fabric","Fabric photos"],["repair","Repair photos"]]){
      const items=(detail.attachments||[]).filter(a=>a.kind===kind);
      if(items.length){display.append(node("h4",label));for(const item of items)display.append(photo(item.id,label));}
    }
    editor.append(detailSection);
    if(!["delivered","cancelled"].includes(String(order.status).toLowerCase())&&order.display_status!=="delivered"){
      const form=node("form");
      const fields=group(form,"Furniture details");
      field(fields,"Colour","colour",specs.colour,{maxLength:120});
      if(order.sales_type==="custom")field(fields,"Frame description","frame",specs.frame,{maxLength:1000,textarea:true,wide:true});
      if(order.sales_type!=="ready_made")field(fields,"Stitching specifications","stitching",specs.stitching,{maxLength:1000,textarea:true,wide:true});
      if(order.sales_type==="repair")field(fields,"Repair details","repair_details",specs.repair_details,{maxLength:2000,textarea:true,wide:true});
      field(fields,"Additional details","extras",specs.extras,{maxLength:2000,textarea:true,wide:true});
      if(order.sales_type==="custom"){
        const measurement=field(fields,"Measurement type","measurement_type",specs.measurement_type||"standard",{choices:{standard:"Standard",custom:"Custom"},required:true});
        const dimensions=field(fields,"Dimensions","dimensions",specs.dimensions,{maxLength:160});
        const units=field(fields,"Units","units",specs.units,{choices:{cm:"cm",mm:"mm",m:"m",in:"in",ft:"ft"}});
        const change=()=>{for(const control of [dimensions,units]){control.disabled=measurement.value!=="custom";control.required=!control.disabled;control.parentElement.hidden=control.disabled;}};
        measurement.onchange=change;change();
      }
      const save=node("button","Save furniture details");
      save.type="submit";
      form.append(save);
      form.onsubmit=event=>{
        event.preventDefault();
        const data=Object.fromEntries(new FormData(form));
        const changes={};
        for(const [key,value] of Object.entries(data))if(value!==String(specs[key]??(key==="measurement_type"?"standard":"")))changes[key]=value;
        if(!Object.keys(changes).length){say("No changes to save.");return;}
        return run(async()=>{
          await api("showroom_save",{id:order.id,version:order.version,operation:"sales_edit",customer_specifications:changes});
          await openOrder(order.id);await refresh();say("Furniture details saved.");
        });
      };
      editor.append(form);
      if(order.sales_type && order.sales_type!=="deferred"){
        const fabricForm=node("form"); const fabric=group(fabricForm,"Edit fabric selection");
        const required=field(fabric,"Fabric required","fabric_required",order.fabric_required,{type:"checkbox",disabled:Boolean(order.fabric_bought)});
        const colour=field(fabric,"Colour","colour",specs.colour,{maxLength:120});
        const code=field(fabric,"Fabric code","fabric_code",order.fabric_code,{maxLength:120});
        const source=field(fabric,"Supplier or source","fabric_source",order.fabric_source,{maxLength:180});
        const toggle=()=>{for(const control of [code,source]){control.disabled=!required.checked;control.parentElement.hidden=!required.checked;}};
        required.onchange=toggle;toggle();
        const submit=node("button","Save fabric selection");submit.type="submit";fabricForm.append(submit);editor.append(fabricForm);
        fabricForm.onsubmit=event=>{event.preventDefault();return run(async()=>{
          await api("showroom_save",{id:order.id,version:order.version,operation:"fabric_details",fabric_required:required.checked,colour:colour.value,fabric_code:code.value,fabric_source:source.value});
          await openOrder(order.id);await refresh();say("Fabric selection saved.");
        });};
      }
      if(order.sales_type){
        const uploadSection=node("section");uploadSection.append(node("h3","Add order photos"));
        for(const [kind,label] of [["inspiration","Inspiration"],["fabric","Fabric"],["repair","Repair"]]){
          if(kind==="fabric"&&!order.fabric_required||kind==="repair"&&order.sales_type!=="repair")continue;
          const attachmentIds=new WeakMap();
          const input=field(uploadSection,label+" photos","",null,{type:"file",accept:"image/*",multiple:true});
          uploadSection.append(button("Upload "+label.toLowerCase()+" photos",()=>run(async()=>{
            if(!input.files.length){say("Choose at least one photo.");return;}
            for(const original of Array.from(input.files)){
              const file=await preparePhoto(original);
              if(!attachmentIds.has(original))attachmentIds.set(original,crypto.randomUUID());
              const data=new FormData();data.append("attachment",attachmentIds.get(original));data.append("kind",kind);data.append("photo",file);
              await api("showroom_upload&"+new URLSearchParams({id:order.id}),data);
            }
            await openOrder(order.id);say("Photos uploaded.");
          })));
        }
        editor.append(uploadSection);
      }
    }
    if(financeEnabled())void showFinance(order);
  }
  async function newOrder(stockItem=null) {
    const serial=++openRequest;
    byId("showroom-dialog-title").textContent="New Order";
    editor.replaceChildren(node("h3","Choose a sales type"));
    say("");
    dialog.showModal();
    if(stockItem&&stockItem.id) {
      try {const staff=await api("showroom_staff");if(serial===openRequest)render("ready_made",staff,{stockItem});}
      catch(error){say(errorText(error));}
      return;
    }
    for (const [type,label] of Object.entries(types)) {
      editor.append(button(label,async()=>{
        dialog.scrollTop=0;
        say("Loading staff…");
        try {
          const staff=await api("showroom_staff");
          if(serial!==openRequest)return;
          say("");
          render(type,staff);
        } catch(error){if(serial===openRequest)say(errorText(error));}
      }));
    }
  }
  function lifecycleFields(fields,order,defaultStatus=null) {
    const delivered=order.status?.toLowerCase()==="delivered"||order.operational_status==="delivered";
    const lifecycle=field(fields,"Order Status","operational_status",delivered?"delivered":order.operational_status||defaultStatus,{
      choices:Object.fromEntries(Object.entries(lifecycleLabels).filter(([key])=>key!=="fabrication"&&(order.sales_type==="custom"||key!=="production"))),placeholder:"Select status",required:!order.id
    });
    if(!delivered) lifecycle.querySelector('option[value="delivered"]').disabled=true;
    else for(const option of lifecycle.options) option.disabled=option.value!=="delivered";
    if(order.sales_type==="custom"){
      const frame=field(fields,"Framework status","frame_work_status",order.frame_work_status,{choices:frameLabels,placeholder:"Unspecified"});
      const fabrication=field(fields,"Fabrication","fabrication_status",order.fabrication_status,{choices:workLabels,placeholder:"Unspecified"});
      // Choosing Frames ready in the detail editor has the same meaning as in the queue.
      frame.addEventListener("change",()=>{
        if(frame.value==="completed"&&!delivered&&lifecycle.value!=="ready"){
          lifecycle.value="production";
          fabrication.value="in_progress";
        }
      });
    }
    if(order.sales_type==="repair"){
      field(fields,"Repair progress","repair_progress",order.repair_progress,{choices:{pending:"Repair pending",in_progress:"Repair in progress",completed:"Repair completed"},placeholder:"Unspecified"});
      field(fields,"Expected repair completion","expected_repair_date",order.expected_repair_date,{type:"date"});
    }
  }
  function render(type,staff,detail={}) {
    const enabled=isEnabled();
    const order=detail.order || {sales_type:type,quoted_total_kes:detail.stockItem?.selling_price_kes};
    const id=order.id || (enabled ? crypto.randomUUID() : null);
    const locked=Boolean(order.id && order.status!=="draft");
    const closed=locked;
    const deferred=type==="deferred";
    const staffOptions=Object.fromEntries(staff.showroom_staff.map(person=>[person.id,person.display_name]));
 
    const specs=order.customer_specifications || {};
    byId("showroom-dialog-title").textContent=shortOrderReference(order.external_order_id) || types[type];
    editor.replaceChildren();
    if(deferred) editor.append(node("p","Production on hold. A deposit or full payment can be recorded now, and the balance can be paid later. Do not start production or schedule delivery until Woodland agrees on the customer journey."));
    if (order.id) editor.append(node("p",types[type]+" · "+status(order.status)+" · Created "+nairobi(order.created_at,true)));
    const form=node("form");
    editor.append(form);

    // The order may be locked for commercial terms, but corrections have their own narrow save actions.
    if(order.id && enabled && ["owner","manager"].includes(role())){
      if(order.customer_id && order.customer_name){
        const renameForm=node("form");
        const fields=group(renameForm,"Correct customer name");
        const corrected=field(fields,"Customer name","customer_name",order.customer_name,{required:true,minLength:2,maxLength:160,wide:true});
        const nameNote=node("p","This corrects the saved customer name on all their orders. Open Receipts to generate a corrected copy of an already issued receipt. The payment stays unchanged.");
        nameNote.className="showroom-wide";
        fields.append(nameNote);
        const saveName=node("button","Save customer name");saveName.type="submit";renameForm.append(saveName);
        form.before(renameForm);
        renameForm.onsubmit=event=>{
          event.preventDefault();
          if(corrected.value.trim()===order.customer_name){say("No name changes to save.");return;}
          return run(async()=>{
            await api("showroom_save",{id:order.id,version:order.version,operation:"correct_customer_name",customer_name:corrected.value.trim(),previous_name:order.customer_name});
            await openOrder(order.id);await refresh();say("Customer name corrected.");
          });
        };
      }
      if(locked && !deferred && !["cancelled","delivered"].includes(String(order.status).toLowerCase()) && order.operational_status!=="delivered"){
        const fabricForm=node("form");
        const fields=group(fabricForm,"Edit fabric details");
        const required=field(fields,"Fabric required","fabric_required",order.fabric_required,{type:"checkbox",wide:true,disabled:Boolean(order.fabric_bought)});
        const colour=field(fields,"Colour","colour",specs.colour,{maxLength:120});
        const code=field(fields,"Fabric code","fabric_code",order.fabric_code,{maxLength:120});
        const source=field(fields,"Supplier or source","fabric_source",order.fabric_source,{maxLength:180});
        const images=field(fields,"Add fabric photos (optional)","fabric_photos",null,{type:"file",accept:"image/*",multiple:true,wide:true});
        const toggle=()=>{for(const input of [code,source,images]){input.disabled=!required.checked;input.parentElement.hidden=!required.checked;}};
        required.onchange=toggle;toggle();
        const note=node("p",order.fabric_bought?"Fabric is already marked as bought.":"Enable Fabric required when the customer selects their fabric. This does not change the payment or order status.");
        note.className="showroom-wide";fields.append(note);
        const saveFabric=node("button","Save fabric details");saveFabric.type="submit";fabricForm.append(saveFabric);
        form.before(fabricForm);
        let fabricVersion=order.version;
        const uploadedFabric=new Map();
        fabricForm.onsubmit=event=>{
          event.preventDefault();
          return run(async()=>{
            const selected=required.checked?Array.from(images.files):[];
            const prepared=[];
            for (const original of selected) prepared.push(await preparePhoto(original));
            const saved=await api("showroom_save",{id:order.id,version:fabricVersion,operation:"fabric_details",fabric_required:required.checked,colour:colour.value,fabric_code:code.value,fabric_source:source.value});
            fabricVersion=saved.version;
            for(const file of prepared){
              const digest=await crypto.subtle.digest("SHA-256",await file.arrayBuffer());
              const key=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
              if(!uploadedFabric.has(key))uploadedFabric.set(key,crypto.randomUUID());
              const data=new FormData();data.append("attachment",uploadedFabric.get(key));data.append("kind","fabric");data.append("photo",file);
              try{await api("showroom_upload&"+new URLSearchParams({id:order.id}),data);}
              catch(error){throw Error("Fabric details saved. "+file.name+" could not upload. Save again to retry. "+errorText(error));}
            }
            await openOrder(order.id);await refresh();say("Fabric details saved.");
          });
        };
      }
    }
    const customer=group(form,"Customer");
    const existing=lookup(customer,"Saved customer","customer_id",order.customer_id ?
      {id:order.customer_id,phone:order.customer_phone,label:[order.customer_name,order.customer_phone].filter(Boolean).join(" · ")}:null,
      async q=>(await get("showroom_customers",{q})).customers,
      item=>[item.full_name,item.phone].filter(Boolean).join(" · "));
    const name=field(customer,"New customer name","customer_name",null,{maxLength:160});
    const phone=field(customer,salesRole()?"Customer phone (for receipt delivery only)":"New customer phone","customer_phone",null,{type:"tel",maxLength:40});
    const updateCustomer=()=>{
      for(const input of [name,phone]){
        input.required=!existing.select.value;
        input.disabled=Boolean(existing.select.value);
        input.parentElement.hidden=Boolean(existing.select.value);
      }
    };
    const contact=contactActions(role);
    contact.actions.classList.add("showroom-wide");
    customer.append(contact.actions);
    const updateContact=()=>contact.update(existing.select.value ?
      existing.recordsById.get(existing.select.value)?.phone : phone.value);
    existing.select.addEventListener("change",updateCustomer);
    existing.select.addEventListener("change",updateContact);
    phone.addEventListener("input",updateContact);
    updateContact();
    updateCustomer();
    if(locked) existing.shell.hidden=true;
    if(locked) customer.prepend(node("p",[order.customer_name,order.customer_phone].filter(Boolean).join(" · ")));
    const permission=field(customer,"Customer agrees to receive receipts and order updates on WhatsApp","customer_updates_consent",Boolean(order.customer_updates_phone),{type:"checkbox",wide:true});
    field(customer,"Platform source","platform_source",order.platform_source,{choices:sources,required:true});
    field(customer,"Served by","showroom_staff_code",order.showroom_staff_code|| (order.served_by?"account:"+order.served_by:"") ||(!order.id&&staff.showroom_me)||"",{
      choices:staffOptions,required:!order.id||!order.served_by,
      placeholder:order.served_by_name ? "Keep "+order.served_by_name : "Choose staff"
    });

    const product=group(form,"Furniture");
    if(type==="ready_made"){
      const stock=lookup(product,"Stock item","ready_made_id",detail.stockItem?{id:detail.stockItem.id,label:[detail.stockItem.item_code,detail.stockItem.name].join(" · ")}:order.ready_made_id ?
        {id:order.ready_made_id,label:[order.item_code,order.showroom_product].filter(Boolean).join(" · ")}:null,
        async q=>(await get("showroom_stock",{q})).items,item=>[item.item_code,item.name,item.status].filter(Boolean).join(" · "));
      stock.select.required=true;
      if(locked){stock.shell.hidden=true;product.prepend(node("p",[order.item_code,order.showroom_product].filter(Boolean).join(" · ")));}
    } else {
      field(product,"Product or furniture name","showroom_product",order.showroom_product,{required:true,maxLength:180});
    }
    if(type==="repair") field(product,"Repair details","repair_details",specs.repair_details,{required:true,minLength:5,maxLength:2000,textarea:true,wide:true});
    if(type!=="ready_made") field(product,"Stitching specifications","stitching",specs.stitching,{maxLength:1000,textarea:true,rows:5,wide:true});
    if(type==="custom"){
      field(product,"Frame Description","frame",specs.frame,{maxLength:1000,textarea:true,rows:5,wide:true});
 
      const measurement=field(product,"Measurement type","measurement_type",specs.measurement_type||"standard",{choices:{standard:"Standard",custom:"Custom"},required:true});
      const dimensions=field(product,"Custom dimensions","dimensions",specs.dimensions,{maxLength:160});
      const units=field(product,"Units","units",specs.units,{choices:{cm:"cm",mm:"mm",m:"m",in:"in",ft:"ft"}});
      measurement.onchange=()=>{
        for(const input of [dimensions,units]){
          input.disabled=measurement.value!=="custom";
          input.required=!input.disabled;
          input.parentElement.hidden=input.disabled;
        }
      };
      measurement.onchange();
    }
    field(product,"Extras","extras",specs.extras,{maxLength:2000,textarea:true,rows:2,wide:true});

    const fabric=group(form,"Fabric procurement");
    field(fabric,"Colour","colour",specs.colour,{maxLength:120});
    const fabricRequired=field(fabric,"Fabric required","fabric_required",order.fabric_required,{type:"checkbox",wide:true});
    const fabricFields=[
      field(fabric,"Fabric bought","fabric_bought",order.fabric_bought,{type:"checkbox",wide:true}),
      field(fabric,"Fabric code","fabric_code",order.fabric_code,{maxLength:120}),
      field(fabric,"Supplier or source","fabric_source",order.fabric_source,{maxLength:180}),
 
 
    ];

    if(salesRole()){fabricFields[0].parentElement.hidden=true;fabricFields[0].disabled=true;}
    const pricing=group(form,"Payment");
    const stack=node("div");
    stack.className="showroom-payment-fields showroom-wide";
    pricing.append(stack);
    const numeric={type:"number",min:0,max:9999999999.99,step:".01",wide:true};
    const price=field(stack,"Agreed Sales Price (KES)","quoted_total_kes",order.quoted_total_kes,{...numeric,disabled:locked});
    const savedPaid=paymentAmounts(order).paid;
    const amountLocked=locked||Boolean(order.initial_payment_recorded)||savedPaid>0;
    const amount=field(stack,"Amount Paid (recorded KES)","initial_payment_kes",amountLocked?savedPaid:order.initial_payment_kes,
      {...numeric,disabled:amountLocked});
    const balance=field(stack,"Balance after recorded payments (KES)","",null,{readOnly:true,wide:true});
    balance.setAttribute("aria-live","polite");
    const metadata=node("div");
    metadata.className="showroom-fields showroom-wide";
    pricing.append(metadata);
    const recordedMethods=Array.isArray(order.recorded_payment_methods)?order.recorded_payment_methods:[];
    const savedMethodLabel=recordedMethods.map(paymentMethodLabel).join(", ");
    const method=amountLocked
      ? field(metadata,"Payment method","",savedMethodLabel||"No payment method recorded",{readOnly:true,wide:true})
      : field(metadata,"Payment method","initial_method",null,{choices:paymentMethods,wide:true});
    const confirmation=field(metadata,"I confirm Woodland has received the amount entered above","confirm_funds",false,{type:"checkbox",wide:true});
    const reference=field(metadata,"Transaction reference","initial_reference",null,
      {maxLength:120,pattern:"[A-Za-z0-9][A-Za-z0-9._\\x2F\\x2D]{2,119}",wide:true});
    const arrangement=field(pricing,"Payment arrangement","payment_arrangement",order.payment_arrangement||(deferred?"deposit":"full"),
      {choices:{deposit:"Deposit",full:"Full Payment",installments:"Installments (Lipa Mdogo Mdogo)"},required:true,disabled:locked});
    const period=field(pricing,"Agreed instalment period","instalment_period",order.instalment_period,{maxLength:120,disabled:locked});
    const next=field(pricing,"Next instalment date","next_instalment_date",order.next_instalment_date,{type:"date",disabled:locked});
    const updatePlan=()=>{for(const control of [period,next]) {control.parentElement.hidden=arrangement.value!=="installments";control.disabled=locked||arrangement.value!=="installments";}};
    arrangement.addEventListener("change",updatePlan);
    updatePlan();

    const transportFields=group(form,"Transport");
    const agreement=field(transportFields,"Transport agreement","transport_agreement",
      specs.direct_transport?"direct":order.transport_agreement||"free",
      {choices:{free:"Free delivery",client:"Customer pays Woodland",shared:"Customer pays Woodland 50%",direct:"Customer pays carrier directly"},disabled:locked});
    const fee=field(transportFields,"Agreed transport amount (KES)","transport_amount_kes",order.transport_amount_kes,{...numeric,wide:false,disabled:locked});
    field(transportFields,"Transport notes","transport_notes",order.transport_notes,{maxLength:1000,textarea:true,wide:true,disabled:locked});

    const cents=value=>Math.round(value*100);
    const updatePayment=()=>{
      const entered=amountLocked?savedPaid:(amount.valueAsNumber||0);
      method.disabled=amountLocked;
      method.required=!amountLocked&&entered>0;
      confirmation.parentElement.hidden=amountLocked||entered<=0;
      confirmation.disabled=amountLocked||entered<=0;
      confirmation.required=!amountLocked&&entered>0;
      if(entered<=0)confirmation.checked=false;
      const showReference=!amountLocked&&Boolean(method.value)&&method.value!=="cash";
      reference.parentElement.hidden=!showReference;
      reference.disabled=!showReference||entered<=0;
      reference.required=showReference&&entered>0;
      if(!showReference) reference.value="";
      fee.required=["client","shared"].includes(agreement.value);
      const transportFee=cents(fee.valueAsNumber||0);
      const due=cents(price.valueAsNumber||0)+(agreement.value==="client"?transportFee:
        agreement.value==="shared"?Math.round(transportFee/2):0);
      const outstanding=due-cents(entered);
      amount.required=deferred&&!amountLocked;
      amount.setCustomValidity(initialPaymentValidation({deferred,amountLocked,entered,outstanding,financeEnabled:financeEnabled(),agreedPrice:price.valueAsNumber}));
      price.setCustomValidity(!locked&&amountLocked&&outstanding<0?"Total payable cannot be below payments already recorded.":"");
      balance.value=price.value===""?"":currency.format(outstanding/100);
    };
    pricing.addEventListener("input",updatePayment);
    method.addEventListener("change",updatePayment);
    transportFields.addEventListener("input",updatePayment);
    updatePayment();

    const delivery=group(form,type==="custom"?"Production and delivery":"Delivery");
    if(type==="custom"){
      if(!salesRole())field(delivery,"Production ready","production_ready",order.production_ready,{type:"checkbox"});
      field(delivery,"Production timeline (days)","timeline_days",order.timeline_days,{type:"number",min:0,max:3650,disabled:locked});
    }
    const handover=field(delivery,"Delivery or showroom collection","handover_method",order.handover_method,{choices:{delivery:"Delivery",collection:"Showroom collection"}});
    const location=field(delivery,"Delivery location","delivery_location",order.delivery_location,{maxLength:300});
    handover.onchange=()=>{location.parentElement.hidden=handover.value==="collection";};
    handover.onchange();
    field(delivery,"Delivery notes","delivery_notes",order.delivery_notes,{maxLength:1000,textarea:true,rows:2,wide:true});
    const expectedDate=order.delivery_date ? new Intl.DateTimeFormat("sv-SE",{
      timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"
    }).format(new Date(order.delivery_date)) : "";
    const expected=field(delivery,"Expected delivery date (Nairobi)","expected_delivery_date",expectedDate,{type:"date"});
    const scheduled=field(delivery,"Scheduled delivery time (Nairobi)","scheduled_delivery_time",order.scheduled_delivery_time,{type:"time"});
    scheduled.oninput=()=>{expected.required=Boolean(scheduled.value);};
    scheduled.oninput();
    if(order.delivery_date) delivery.append(node("p","Expected "+nairobi(order.delivery_date,Boolean(order.scheduled_delivery_time))+(order.delivery_override_reason?" · "+order.delivery_override_reason:"")));


    const media=group(form,"Photos");
    
    const files=new Map();
    const fabricPhotoGroup=node("section");
    for(const [kind,label] of [["inspiration","Inspiration photos"],["repair","Repair photos"],["fabric","Fabric photos"]]){
      if(kind==="repair"&&type!=="repair")continue;
      const section=kind==="fabric"?fabricPhotoGroup:node("section");
      section.className="showroom-wide";
      section.append(node("h4",label));
      media.append(section);
      const previews=node("div");
      previews.className="showroom-gallery";
      for(const attachment of detail.attachments || []){
        if(attachment.kind===kind) previews.append(photo(attachment.id,label));
      }
      if(!closed && enabled){
        const tools=node("div");
        tools.className="showroom-actions";
        const error=node("p");
        error.setAttribute("role","status");
        const selected=[];
        files.set(kind,selected);

        for(const capture of [true,false]){
          const input=node("input");
          input.type="file";
          input.accept="image/*";
          input.hidden=true;
          input.multiple=!capture;
          if(capture) input.setAttribute("capture","environment");
          input.onchange=async()=>{
            const pending=Array.from(input.files);
            input.value="";
            error.textContent="";
            form.dataset.preparing=String(Number(form.dataset.preparing||0)+1);

            for(const original of pending){
              try {
                const file=await preparePhoto(original);
                const preview=node("div");
                const image=node("img");
                const url=URL.createObjectURL(file);
                image.onload=image.onerror=()=>URL.revokeObjectURL(url);
                image.alt="Selected "+label.toLowerCase();
                image.className="showroom-photo";
                image.src=url;
                selected.push(file);
                preview.append(image,button("Remove",()=>{
                  selected.splice(selected.indexOf(file),1);
                  preview.remove();
                }));
                previews.append(preview);
              } catch(errorDetail){error.textContent=errorText(errorDetail);}
            }
            form.dataset.preparing=String(Number(form.dataset.preparing)-1);

          };
          tools.append(input,button(capture?"Take Photo":"Upload Photos",()=>{
            try {input.click();}
            catch {error.textContent="Camera unavailable. Use Upload Photos to choose a saved photo.";}
          }));
        }
        section.append(tools,error);
      }
      section.append(previews);
    }
    fabricRequired.onchange=()=>{
      for(const input of fabricFields){
        input.disabled=!fabricRequired.checked || closed || (salesRole()&&input===fabricFields[0]);
        input.parentElement.hidden=!fabricRequired.checked || (salesRole()&&input===fabricFields[0]);
      }
      fabricPhotoGroup.hidden=!fabricRequired.checked && !(detail.attachments || []).some(item=>item.kind==="fabric");
    };
    fabricRequired.onchange();
    if(deferred){
      fabricRequired.checked=false;fabricRequired.onchange();
      fabric.closest("fieldset").hidden=true;
      delivery.closest("fieldset").hidden=true;
      for(const input of delivery.querySelectorAll("input,select,textarea")){input.disabled=true;input.required=false;}
    }

    const controls=node("div");
    controls.className="showroom-actions";
    if(closed&&!deferred&&role()!=="sales") portalLifecycle();
    else if(!closed&&!deferred&&!salesRole()) lifecycleFields(group(form,"Order progress"),order,order.id?null:"received");
    form.append(controls);
    function portalLifecycle() {
      if(!enabled || ["cancelled"].includes(order.status.toLowerCase())) return;
      const operational=node("form");
      const fields=group(operational,"Order progress");
      lifecycleFields(fields,order);
      const save=node("button","Save order progress");
      save.type="submit";
      operational.append(save);
      editor.append(operational);
      operational.onsubmit=event=>{
        event.preventDefault();
        return run(async()=>{
          const changes=Object.fromEntries([...new FormData(operational)].map(([key,value])=>[key,value||null]));
          await api("showroom_save",{...changes,id,version:order.version,operation:"lifecycle"});
          await openOrder(id);
          await refresh();
          say("Order progress saved.");
        });
      };
    }
    if(closed) for(const section of form.querySelectorAll("fieldset")) if(section!==media.closest("fieldset"))section.disabled=true;
    if(closed&&role()!=="sales"){
      const preferences=node("section");preferences.append(node("h3","Customer WhatsApp updates"));
      const checkbox=field(preferences,"Customer agrees to receive receipts and order updates on WhatsApp","",Boolean(order.customer_updates_phone),{type:"checkbox"});
      preferences.append(button("Save WhatsApp permission",()=>run(async()=>{await api("showroom_customer_updates&"+new URLSearchParams({id}),{enabled:checkbox.checked,version:order.version});await openOrder(id);say("WhatsApp permission saved.");})));
      editor.append(preferences);
    }
    if(detail.customer_updates?.length){
      const updates=node("details"); updates.append(node("summary","Customer receipts and notifications"));
      const titles={receipt:"Payment receipt",order:"Order confirmation",production:"Production update",ready:"Ready for delivery / collection",reminder:"Delivery / collection reminder",delivered:"Thank-you and review"};
      const states={queued:"Queued",claimed:"Queued",processing:"Processing",accepted:"Accepted by WhatsApp",issued_only:"PDF issued, WhatsApp not sent",failed:"Needs review",unknown:"Delivery uncertain, do not resend automatically",cancelled:"Cancelled"};
      for(const item of detail.customer_updates)updates.append(node("p",titles[item.kind]+": "+(states[item.state]||item.state)+(item.kind==="reminder"&&item.state==="queued"?" · Scheduled "+nairobi(item.due_at,true):"")));
      editor.append(updates);
    }
    if(!closed){
      const save=node("button",order.id?"Save changes":"Save order");
      save.type="submit";
      save.className="primary";
      controls.append(save);
      save.disabled=!enabled;
    }
    if (!enabled) {
      for (const input of form.querySelectorAll('input[type="search"], input[type="file"], select[name="customer_id"], select[name="ready_made_id"], select[name="showroom_staff_code"], select[name="fabric_assignee"]')) {
        input.disabled=true;
      }
    }
    let savedRecord=null;
    let lastSavedDetails;
    const uploaded=new Map();
    form.onsubmit=async(event)=>{
      event.preventDefault();
      if(!enabled || busy)return;
      const data=Object.fromEntries(new FormData(form));
      delete data[""];
      if(!data.showroom_staff_code) delete data.showroom_staff_code;
      for(const key of Object.keys(data)) data[key]=data[key].trim()||null;
      data.customer_updates_consent=permission.checked;
      data.confirm_funds=!amountLocked&&Number(data.initial_payment_kes||0)>0&&confirmation.checked;
      if(deferred){data.operational_status="pending";data.fabric_required=false;data.fabric_bought=false;}
      const specification={...specs};
      if(data.transport_agreement==="direct"){
        specification.direct_transport=true;
        data.transport_agreement="free";
      } else if(!locked) delete specification.direct_transport;
      for(const key of ["frame","stitching","colour","repair_details","measurement_type","dimensions","units","extras"]){
        if(!form.elements.namedItem(key)) continue;
        if(data[key])specification[key]=data[key];
        else delete specification[key];
        delete data[key];
      }
      if(Number(form.dataset.preparing)>0){say("Wait for the photograph previews to finish.");return;}
      const photos=[...files].flatMap(([kind,items])=>kind==="fabric"&&!fabricRequired.checked?[]:
        items.map(file=>({kind,file})));
      for(const key of ["production_ready","fabric_required","fabric_bought"])if(form.elements.namedItem(key)&&(!salesRole()||key==="fabric_required"))data[key]=Boolean(data[key]);
      if(!data.fabric_required)for(const key of ["fabric_code","fabric_source"])data[key]=null;
      if(locked){delete data.customer_id;delete data.ready_made_id;}
      if(!amountLocked&&Number(data.initial_payment_kes||0)<=0){delete data.initial_method;delete data.initial_reference;}
      if(data.initial_method==="cash")delete data.initial_reference;
      if(!locked&&data.payment_arrangement!=="installments"){data.instalment_period=null;data.next_instalment_date=null;}
      await run(async()=>{
        const details={...data,id,sales_type:type,customer_specifications:specification};
        const serialized=JSON.stringify(Object.entries(details).sort());
        if(serialized!==lastSavedDetails){
          savedRecord=await api("showroom_save",{...details,
            operation:order.id||savedRecord?"edit":"create",version:savedRecord?.version||order.version});
          lastSavedDetails=serialized;
          if(salesRole()){phone.value="";name.value="";}
          if(!salesRole() && savedRecord.customer_id && !details.customer_id){
            existing.recordsById.set(savedRecord.customer_id,{phone:phone.value});
            existing.select.add(new Option([name.value,phone.value].join(" · "),savedRecord.customer_id));
            existing.select.value=savedRecord.customer_id;
            existing.select.dispatchEvent(new Event("change"));
            delete details.customer_name;
            delete details.customer_phone;
            details.customer_id=savedRecord.customer_id;
            lastSavedDetails=JSON.stringify(Object.entries(details).sort());
          }
        }
        for(const {kind,file} of photos){
          const digest=await crypto.subtle.digest("SHA-256",await file.arrayBuffer());
          const key=kind+":"+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
          let attachment=uploaded.get(key);
          if(!attachment){attachment=crypto.randomUUID();uploaded.set(key,attachment);}
          const formData=new FormData();
          formData.append("attachment",attachment);
          formData.append("kind",kind);
          formData.append("photo",file);
          try {await api("showroom_upload&"+new URLSearchParams({id}),formData);}
          catch(error){throw Error("Order "+shortOrderReference(savedRecord.number)+" saved. "+file.name+" upload failed. Save again to retry. "+errorText(error));}
        }
        await openOrder(id);
        say("Order "+shortOrderReference(savedRecord.number)+" saved."+(savedRecord.payment_confirmed?" Payment received. Receipt will be generated automatically.":""));
        await refresh();
      });
    };

    if(order.id && financeEnabled()) void showFinance(order);

  }
  async function openFinanceAcceptance() {
    const serial=++openRequest;
    if(!dialog.open) dialog.showModal();
    byId("showroom-dialog-title").textContent="TEST ONLY - Phase 2 acceptance";
    editor.replaceChildren();
    say("Loading fictional order…");
    try {
      const {order}=await api("phase2_qa_order");
      if(serial!==openRequest)return;
      const transport=order.transport_agreement==="free"?0:Number(order.transport_amount_kes)/(order.transport_agreement==="shared"?2:1);
      const total=Number(order.quoted_total_kes)+transport;
      editor.append(node("p",order.external_order_id+" · Fictional ledger · "+order.status),
        node("p","Total "+money(total)+" · Verified "+money(order.verified)+" · Balance "+money(total-Number(order.verified))));
      say("");
      await showFinance(order,true);
    } catch(error) {
      if(serial===openRequest)say(errorText(error));
    }
  }

  async function showFinance(order,acceptance=false) {
    const section=node("section");
    section.append(node("h3","Payments and receipts"));
    if(!acceptance) {
      const details=node("details");
      details.append(node("summary","Financial breakdown"),financialSummary(order));
      section.append(details);
    }
    editor.append(section);
    const call=(action,id,data)=>api((acceptance?action.replace("phase2_","phase2_qa_"):action)+"&"+new URLSearchParams({id}),data);
    const reopen=(focus=false)=>acceptance?openFinanceAcceptance():openOrder(order.id,focus);
    const save=(action,id,data,message)=>run(async()=>{
      const result=await call(action,id,data);
      const confirmation=typeof message==="function"?message(result):message;
      await reopen(action==="phase2_finalize_terms"||(action==="phase2_payment"&&data.operation==="verify"));
      if(!acceptance) await refresh();
      say(confirmation);
    });
    try {
      const history=await call("phase2_history",order.id);
      if (!section.isConnected) return;
      if(!history.can_issue) section.append(node("p","Official receipts are currently disabled."));
      if (!order.confirmed_at && order.status==="draft" && history.can_approve && !history.payments.some(p=>p.id===order.initial_payment_id && p.verification_status==="pending")) {
        section.append(button("Finalize agreed terms",()=>{
          if(confirm("Finalize the saved price and transport terms for "+order.external_order_id+"?"))
            return save("phase2_finalize_terms",order.id,{version:order.version},"Agreed terms finalized.");
        }));
      }
      if (!order.confirmed_at && order.status==="draft") {
        const guide=node("p",history.payments.some(p=>p.id===order.initial_payment_id&&p.verification_status==="pending")
          ? "Confirm the saved initial payment below before recording another payment. If another staff member recorded it, Winnie must confirm it."
          : history.can_approve?"Finalize the saved order terms above before recording a payment.":"Ask Winnie to finalize this older order's agreed price and transport terms before recording another payment.");
        guide.dataset.recordPayment="true";
        section.append(guide);
      }
      if (order.confirmed_at && !["draft","cancelled"].includes(order.status.toLowerCase()) && (acceptance||paymentAmounts(order).balance>0)) {
        const form=node("form");
        form.hidden=true;
        const record=button("Record Payment",()=>{form.hidden=!form.hidden;});
        record.dataset.recordPayment="true";
        section.append(record,form);
        const groupFields=group(form,"Record Payment");
        const initial=(!acceptance && order.initial_payment_id && !history.payments.some(p=>p.id===order.initial_payment_id));
        const amount=field(groupFields,"Amount received (KES)","amount",initial?order.initial_payment_kes:null,{type:"number",min:0.01,step:0.01,required:true,readOnly:Boolean(initial)});
        const now=new Date();
        const local=new Date(now.getTime()+3*3600000).toISOString().slice(0,16);
        field(groupFields,"Payment date and time (Nairobi)","paid_at",local,{type:"datetime-local",required:true});
        field(groupFields,"Purpose","purpose",initial?"deposit":null,{choices:{deposit:"Deposit",instalment:"Lipa Mdogo instalment",partial:"Partial payment",final:"Final balance",transport:"Transport",full:"Full payment"},required:true});
        const projected=node("p");
        projected.className="showroom-wide";
        projected.setAttribute("aria-live","polite");
        groupFields.append(projected);
        const showProjected=()=>{
          const balance=order.recorded_balance_kes ?? order.balance_kes ?? (Number(order.quoted_total_kes)+Number(order.transport_amount_kes||0)-Number(order.verified||0));
          const entered=amount.valueAsNumber||0;
          amount.setCustomValidity(entered>Number(balance)?"Payment exceeds the remaining balance.":"");
          projected.textContent="Remaining balance after payment "+money((Math.round(Number(balance)*100)-Math.round(entered*100))/100);
        };
        if(!acceptance) amount.addEventListener("input",showProjected);
        if(!acceptance) showProjected();
        const method=field(groupFields,"Payment method","method",null,{choices:paymentMethods,required:true});
        const reference=field(groupFields,"Transaction reference","reference",null,{maxLength:120});
        method.onchange=()=>{const visible=Boolean(method.value)&&method.value!=="cash";reference.parentElement.hidden=!visible;reference.disabled=!visible;reference.required=visible;if(!visible)reference.value="";};
        method.onchange();
        field(groupFields,"Notes","notes",null,{textarea:true,maxLength:1000});
        const funds=field(groupFields,"I confirm Woodland has received this payment","confirm_funds",false,{type:"checkbox",required:!acceptance,wide:true});
        const submit=node("button",acceptance?"Save pending payment":"Save payment and issue receipt");
        submit.type="submit";
        form.append(submit);
        const requestId=initial?order.initial_payment_id:crypto.randomUUID();
        form.onsubmit=event=>{
          event.preventDefault();
          if (!amount.reportValidity()) return;
          const data=Object.fromEntries(new FormData(form));
          return save("phase2_payment",order.id,{...data,confirm_funds:!acceptance&&funds.checked,paid_at:data.paid_at+"+03:00",operation:"record",id:requestId},acceptance?"Payment recorded.":"Payment saved. Receipt will be generated automatically.");
        };
      }
      for (const payment of history.payments) {
        const row=node("div");
        row.append(node("p",[money(payment.amount_kes),nairobi(payment.paid_at,true),payment.recorded_by_name&&"Received by "+payment.recorded_by_name,payment.purpose,payment.payment_method,payment.verification_status==="pending"?"Awaiting confirmation":payment.verification_status==="verified"?"Payment received":payment.verification_status].filter(Boolean).join(" · ")));
        if ((history.can_verify??history.can_approve) && (history.can_approve||payment.own_payment) && payment.verification_status==="pending") {
          row.append(button("Confirm payment received",()=>{
            if(!acceptance && payment.id===order.initial_payment_id){
              const question=order.confirmed_at?"Confirm receipt of ":"Finalize agreed terms and confirm receipt of ";
              if(confirm(question+money(payment.amount_kes)+"?")) return save("phase2_payment",order.id,
                {operation:"verify",id:payment.id,reason:"Staff confirmed receipt of funds",review_confirmed:true,version:order.version},"Payment confirmed. Receipt will be generated automatically.");
              return;
            }
            const reason=prompt("Record how you confirmed the funds were received.");
            if (reason && confirm("Confirm that Woodland received this payment?")) return save("phase2_payment",order.id,
              {operation:"verify",id:payment.id,reason,review_confirmed:true},"Payment confirmed. Receipt will be generated automatically.");
          }));
        }
        if (role()!=="sales" && history.can_issue && payment.verification_status==="verified" && payment.receipt_status!=="issued") {
          row.append(button("Issue Receipt",()=>save("phase2_issue",payment.id,{},result=>"Issued "+result.number)));
          if(history.can_send && order.customer_phone) {
            row.append(button("Issue Receipt & Send via WhatsApp",()=>{
              if(!confirm("Issue and send this receipt to "+order.customer_phone+"?"))return;
              return run(async()=>{
                const receipt=await call("phase2_issue",payment.id,{});
                const recipient=order.customer_phone.trim().replace(/[\s().-]/g,"").replace(/^\+/,"").replace(/^0(?=[17]\d{8}$)/,"254");
                try {
                  const result=await call("phase2_send",receipt.id,{recipient});
                  await reopen();
                  say("Issued "+receipt.number+" · WhatsApp "+result.state);
                } catch(error) {
                  await reopen();
                  say("Issued "+receipt.number+". "+errorText(error));
                }
              });
            }));
          }
        }
        if (payment.receipt_status==="issued") {
          row.append(node("p",payment.receipt_number+" · WhatsApp "+(payment.delivery_state||"not sent")));
          if(!salesRole())row.append(button("Download PDF",async()=>{
            try {
              const {url}=await call("phase2_download",payment.receipt_id);
              const link=node("a","Open receipt PDF");
              link.href=url;
              link.target="_blank";
              link.rel="noopener";
              row.append(link);
            } catch(error){say(errorText(error));}
          }));
          if (!salesRole() && history.can_send && (!payment.delivery_state || (history.can_resend && ["failed","delivered"].includes(payment.delivery_state)))) {
            const resend=payment.delivery_state==="delivered";
            row.append(button(resend?"Resend Receipt":payment.delivery_state==="failed"?"Retry Delivery":"Send via WhatsApp",()=>{
              const phone=order.customer_phone;
              if (!phone || !confirm("Send this receipt to the saved number "+phone+"?")) return;
              const recipient=phone.trim().replace(/[\s().-]/g,"").replace(/^\+/,"").replace(/^0(?=[17]\d{8}$)/,"254");
              return save("phase2_send",payment.receipt_id,{recipient,resend},result=>"WhatsApp status: "+result.state);
            }));
          }
        }
        section.append(row);
      }
      if(!history.payments.length) section.append(node("p","No payments recorded."));
    } catch(error) {
      if (section.isConnected) section.append(node("p",errorText(error)));
    }
  }

  async function run(operation) {
    if(busy)return;
    busy=true;
    byId("showroom-close").disabled=true;
    editor.inert=true;
    say("Saving…");
    try {await operation();}
    catch(error){say(errorText(error));message.scrollIntoView({block:"nearest"});}
    finally{busy=false;editor.inert=false;byId("showroom-close").disabled=false;}
  }
  byId("showroom-new").onclick=()=>newOrder();
  if(new URLSearchParams(location.search).get("phase2-test")==="1"){
    const testButton=button("Open TEST acceptance order",openFinanceAcceptance);testButton.classList.add("manager-only");byId("showroom-new").after(testButton);
  }
  byId("showroom-close").onclick=()=>dialog.close();
  dialog.oncancel=event=>{if(busy)event.preventDefault();};
  dialog.onclose=()=>{++openRequest;};
  for(const tab of document.querySelectorAll("[data-order-view]")){
    tab.onclick=()=>{
      if(salesRole()&&tab.dataset.orderView!=="all")return;
      for(const other of document.querySelectorAll("[data-order-view]"))other.setAttribute("aria-pressed",String(other===tab));
      view=tab.dataset.orderView;page=0;refresh();
    };
  }
  search.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{page=0;refresh();},250);};
  sales.onchange=filter.onchange=()=>{page=0;refresh();};
  byId("showroom-prev").onclick=()=>{page--;refresh();};
  byId("showroom-next").onclick=()=>{page++;refresh();};
  return {refresh,newOrder};
}

