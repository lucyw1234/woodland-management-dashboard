const types = {custom:"Custom / New Order",ready_made:"Ready-Made Order Draft",repair:"Repair Request"};
const sources = {walk_in:"Walk-in",online:"Online",returning:"Returning Customer",referral:"Referral",other:"Other"};
const transport = {free:"Free Delivery",client:"Client Pays Transport",shared:"Shared Transport, 50/50"};
const statuses = {draft:"Draft",received:"Received","in production":"In Production",ready:"Ready",delivered:"Delivered",cancelled:"Cancelled"};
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
function table(headers,rows) {
  const wrapper = node("div");
  wrapper.className = "showroom-scroll";
  wrapper.tabIndex = 0;
  wrapper.setAttribute("role","region");
  wrapper.setAttribute("aria-label","Order results");
  const list = node("table");
  list.className = "showroom-table";
  const headings = list.createTHead().insertRow();
  for (const label of headers) {
    const cell = node("th",label);
    cell.scope = "col";
    headings.append(cell);
  }
  const body = list.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const value of row) line.insertCell().append(value instanceof Node ? value : String(value ?? "—"));
  }
  wrapper.append(list);
  return wrapper;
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
  const select=field(shell,label,name,null,{choices:{},placeholder:"Choose a result"});
  let selected=initial;
  let request=0;
  let timer;
  select.onchange=()=>{ selected=select.selectedOptions[0]?.value ? {id:select.value,label:select.selectedOptions[0].text} : null; };
  async function load() {
    const serial=++request;
    try {
      const records=await search(input.value);
      if (serial!==request) return;
      const choices=Object.fromEntries(records.map(item=>[item.id,format(item)]));
      if (selected) choices[selected.id]=selected.label;
      options(select,choices,"Choose a result");
      if (selected) select.value=selected.id;
    } catch {
      if (serial===request && !selected) options(select,{},"Search unavailable. Try again.");
    }
  }
  if (selected) {
    select.add(new Option(selected.label,selected.id));
    select.value=selected.id;
  }
  input.onfocus=load;
  input.oninput=()=>{ clearTimeout(timer); timer=setTimeout(load,250); };
  return {select,shell};
}

export function bindShowroom({api: request,money,showLegacyOrders,isEnabled,financeEnabled=()=>false}) {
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
  options(sales,types,"All sales types");
  options(filter,statuses,"All statuses");
  const get=(action,params={})=>api(action+"&"+new URLSearchParams(params));
  const say=(text)=>{message.textContent=text;};
  const errorText=(error)=>error.message || "Request could not be completed";

  function photo(id,label,preview=false) {
    const holder=node("span");
    const control=button(label,async()=>{
      control.disabled=true;
      try {
        const {url}=await get("showroom_photo",{id});
        const link=node("a",label);
        link.href=url;
        link.target="_blank";
        link.rel="noopener";
        if (preview) {
          const image=node("img");
          image.src=url;
          image.alt="Fabric photograph";
          image.className="showroom-photo";
          link.replaceChildren(image);
        }
        holder.replaceChildren(link,button("Refresh photo",()=>{ holder.replaceChildren(control); control.click(); }));
      } catch (error) {
        holder.append(node("small",errorText(error)));
      } finally {control.disabled=false;}
    });
    holder.append(control);
    return holder;
  }
  async function refresh() {
    const serial=++listRequest;
    results.replaceChildren(node("p","Loading…"));
    byId("showroom-pagination").hidden=true;
    const enabled=isEnabled();
    byId("showroom-new").disabled=!enabled;
    byId("showroom-status-label").hidden=view!=="all";
    for (const control of [search,sales,filter]) control.disabled=!enabled;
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
        ["Order","Customer","Product","Fabric code","Supplier","Photo","Quantity","Responsible staff","Purchase status"],
        rows.map(r=>[orderButton(r),r.customer_name,r.product_name,r.fabric_code,r.fabric_source,
          r.fabric_photo?photo(r.fabric_photo,"View fabric",true):"—",r.fabric_quantity,r.fabric_assignee_name,
          button("Mark bought",async (event)=>{
            event.currentTarget.disabled=true;
            try {await api("showroom_save",{id:r.id,version:r.version,operation:"fabric_bought"});await refresh();}
            catch(error){results.prepend(node("p",errorText(error)));}
          })])));
      else results.replaceChildren(table(
        ["Order","Customer","Sales type","Product","Quoted total","Outstanding balance","Status","Expected delivery","Served by"],
        rows.map(r=>[orderButton(r),r.customer_name,types[r.sales_type],r.product_name,money(r.total_payable_kes,"—"),
          money(r.balance_kes,"—"),status(r.status),nairobi(r.delivery_date),r.served_by_name])));
      byId("showroom-pagination").hidden=!page&&!data.more;
      byId("showroom-page").textContent="Page "+(page+1);
      byId("showroom-prev").disabled=page===0;
      byId("showroom-next").disabled=!data.more;
    } catch (error) {
      if (serial===listRequest) results.replaceChildren(node("p",errorText(error)),button("Retry",refresh));
    }
  }
  function orderButton(row) {
    return button(row.external_order_id || "Order "+row.id.slice(0,8),async()=>{
      if (!row.sales_type) {
        try {await showLegacyOrders(row.id);byId("showroom-legacy").scrollIntoView({block:"nearest"});}
        catch(error){results.prepend(node("p",errorText(error)));}
        return;
      }
      await openOrder(row.id);
    });
  }
  async function openOrder(id) {
    const serial=++openRequest;
    if (!dialog.open) dialog.showModal();
    editor.replaceChildren();
    dialog.scrollTop=0;
    say("Loading order…");
    try {
      const [detail,staff]=await Promise.all([get("showroom_order",{id}),api("showroom_staff")]);
      if (serial!==openRequest) return;
      say("");
      render(detail.order.sales_type,staff,detail);
    } catch(error){if(serial===openRequest)say(errorText(error));}
  }
  async function newOrder() {
    const serial=++openRequest;
    byId("showroom-dialog-title").textContent="New Order";
    editor.replaceChildren(node("h3","Choose a sales type"));
    say("");
    dialog.showModal();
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
  function render(type,staff,detail={}) {
    const enabled=isEnabled();
    const order=detail.order || {};
    const id=order.id || (enabled ? crypto.randomUUID() : null);
    const locked=Boolean(order.id && order.status!=="draft");
    const closed=locked;
    const staffOptions=Object.fromEntries(staff.staff.map(person=>[person.id,person.display_name]));
    const specs=order.customer_specifications || {};
    byId("showroom-dialog-title").textContent=order.external_order_id || types[type];
    editor.replaceChildren();
    if (order.id) editor.append(node("p",types[type]+" · "+status(order.status)+" · Created "+nairobi(order.created_at,true)));
    const form=node("form");
    editor.append(form);

    const customer=group(form,"Customer");
    const existing=lookup(customer,"Saved customer","customer_id",order.customer_id ?
      {id:order.customer_id,label:[order.customer_name,order.customer_phone].filter(Boolean).join(" · ")}:null,
      async q=>(await get("showroom_customers",{q})).customers,
      item=>[item.full_name,item.phone].filter(Boolean).join(" · "));
    const name=field(customer,"New customer name","customer_name",null,{maxLength:160});
    const phone=field(customer,"New customer phone","customer_phone",null,{type:"tel",maxLength:40});
    const updateCustomer=()=>{
      for(const input of [name,phone]){
        input.required=!existing.select.value;
        input.disabled=Boolean(existing.select.value);
        input.parentElement.hidden=Boolean(existing.select.value);
      }
    };
    existing.select.addEventListener("change",updateCustomer);
    updateCustomer();
    if(locked) existing.shell.hidden=true;
    if(locked) customer.prepend(node("p",[order.customer_name,order.customer_phone].filter(Boolean).join(" · ")));
    field(customer,"Platform source","platform_source",order.platform_source,{choices:sources,required:true});
    field(customer,"Served by","served_by",order.served_by||staff.me,{choices:staffOptions,required:true});

    const product=group(form,"Furniture");
    if(type==="ready_made"){
      const stock=lookup(product,"Stock item","ready_made_id",order.ready_made_id ?
        {id:order.ready_made_id,label:[order.item_code,order.showroom_product].filter(Boolean).join(" · ")}:null,
        async q=>(await get("showroom_stock",{q})).items,item=>[item.item_code,item.name,item.status].filter(Boolean).join(" · "));
      stock.select.required=true;
      if(locked){stock.shell.hidden=true;product.prepend(node("p",[order.item_code,order.showroom_product].filter(Boolean).join(" · ")));}
    } else {
      field(product,"Product or furniture name","showroom_product",order.showroom_product,{required:true,maxLength:180});
    }
    if(type==="repair") field(product,"Repair details","repair_details",specs.repair_details,{required:true,minLength:5,maxLength:2000,textarea:true,wide:true});
    if(type!=="ready_made"){
      field(product,"Frame description","frame",specs.frame,{maxLength:1000});
      field(product,"Stitching specifications","stitching",specs.stitching,{maxLength:1000});
      field(product,"Colour","colour",specs.colour,{maxLength:120});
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
    field(product,"Extras and special instructions","extras",specs.extras,{maxLength:2000,textarea:true,wide:true});

    const fabric=group(form,"Fabric procurement");
    const fabricRequired=field(fabric,"Fabric required","fabric_required",order.fabric_required,{type:"checkbox",wide:true});
    const fabricFields=[
      field(fabric,"Fabric bought","fabric_bought",order.fabric_bought,{type:"checkbox",wide:true}),
      field(fabric,"Fabric code","fabric_code",order.fabric_code,{maxLength:120}),
      field(fabric,"Supplier or source","fabric_source",order.fabric_source,{maxLength:180}),
      field(fabric,"Required quantity and units","fabric_quantity",order.fabric_quantity,{maxLength:100}),
      field(fabric,"Responsible staff","fabric_assignee",order.fabric_assignee,{choices:staffOptions,placeholder:"Unassigned"})
    ];

    const pricing=group(form,"Pricing and transport");
    field(pricing,"Agreed sales price (KES)","quoted_total_kes",order.quoted_total_kes,{type:"number",min:0,max:9999999999.99,step:".01",disabled:locked});
    field(pricing,"Payment arrangement","payment_arrangement",order.payment_arrangement||"full",
      {choices:{full:"Full Payment",installments:"Installments (Lipa Mdogo Mdogo)"},required:true,disabled:locked});
    field(pricing,"Transport agreement","transport_agreement",order.transport_agreement,{choices:transport,disabled:locked,placeholder:"Choose an agreement"});
    field(pricing,"Agreed transport amount (KES)","transport_amount_kes",order.transport_amount_kes,{type:"number",min:0,max:9999999999.99,step:".01",disabled:locked});
    field(pricing,"Transport notes","transport_notes",order.transport_notes,{maxLength:1000,textarea:true,wide:true,disabled:locked});

    const delivery=group(form,"Production and delivery");
    field(delivery,"Production ready","production_ready",order.production_ready,{type:"checkbox"});
    field(delivery,"Production timeline (days)","timeline_days",order.timeline_days,{type:"number",min:0,max:3650,disabled:locked});
    const expectedDate=order.delivery_date ? new Intl.DateTimeFormat("sv-SE",{
      timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"
    }).format(new Date(order.delivery_date)) : "";
    const expected=field(delivery,"Expected delivery date (Nairobi)","expected_delivery_date",expectedDate,{type:"date"});
    const scheduled=field(delivery,"Scheduled delivery time (Nairobi)","scheduled_delivery_time",order.scheduled_delivery_time,{type:"time"});
    scheduled.oninput=()=>{expected.required=Boolean(scheduled.value);};
    scheduled.oninput();
    if(order.delivery_date) delivery.append(node("p","Expected "+nairobi(order.delivery_date,Boolean(order.scheduled_delivery_time))+(order.delivery_override_reason?" · "+order.delivery_override_reason:"")));

    const media=group(form,"Photos");
    media.append(node("p","Choose JPG, PNG or WebP photos up to 4 MB each. Export HEIC photos as JPEG before uploading."));
    const files=new Map();
    for(const [kind,label] of [["inspiration","Inspiration photos"],["repair","Repair photos"],["fabric","Fabric photos"]]){
      if(kind==="repair"&&type!=="repair")continue;
      const upload=field(media,label,"",null,{type:"file",multiple:true,accept:"image/jpeg,image/png,image/webp",wide:true});
      files.set(kind,upload);
    }
    fabricRequired.onchange=()=>{
      for(const input of [...fabricFields,files.get("fabric")]){
        input.disabled=!fabricRequired.checked || closed || (!enabled && input.type==="file");
        input.parentElement.hidden=!fabricRequired.checked;
      }
    };
    fabricRequired.onchange();
    for(const attachment of detail.attachments || [])media.append(photo(attachment.id,attachment.original_name,attachment.kind==="fabric"));

    const controls=node("div");
    controls.className="showroom-actions";
    form.append(controls);
    if(closed) for(const section of form.querySelectorAll("fieldset")) section.disabled=true;
    if(!closed){
      const save=node("button",order.id?"Save changes":"Save order");
      save.type="submit";
      save.className="primary";
      controls.append(save);
      save.disabled=!enabled;
    }
    if (!enabled) {
      for (const input of form.querySelectorAll('input[type="search"], input[type="file"], select[name="customer_id"], select[name="ready_made_id"], select[name="served_by"], select[name="fabric_assignee"]')) {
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
      for(const key of Object.keys(data)) data[key]=data[key].trim()||null;
      const specification={...specs};
      for(const key of ["frame","stitching","colour","repair_details","measurement_type","dimensions","units","extras"]){
        if(data[key])specification[key]=data[key];
        else delete specification[key];
        delete data[key];
      }
      const photos=[...files].flatMap(([kind,input])=>input.disabled?[]:[...input.files].map(file=>({kind,file})));
      if(photos.some(({file})=>/\.hei[cf]$/i.test(file.name))){
        say("Export HEIC photos as JPEG, then select them again.");return;
      }
      if(photos.some(({file})=>!["image/jpeg","image/png","image/webp"].includes(file.type)||!file.size||file.size>4194304)){
        say("Choose JPG, PNG or WebP photos up to 4 MB each.");return;
      }
      for(const key of ["production_ready","fabric_required","fabric_bought"])data[key]=Boolean(data[key]);
      if(!data.fabric_required)for(const key of ["fabric_code","fabric_source","fabric_quantity","fabric_assignee"])data[key]=null;
      if(locked){delete data.customer_id;delete data.ready_made_id;}
      await run(async()=>{
        const details={...data,id,sales_type:type,customer_specifications:specification};
        const serialized=JSON.stringify(Object.entries(details).sort());
        if(serialized!==lastSavedDetails){
          savedRecord=await api("showroom_save",{...details,
            operation:order.id||savedRecord?"edit":"create",version:savedRecord?.version||order.version});
          lastSavedDetails=serialized;
          if(savedRecord.customer_id && !details.customer_id){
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
          catch(error){throw Error("Order "+savedRecord.number+" saved. "+file.name+" upload failed. Save again to retry. "+errorText(error));}
        }
        await openOrder(id);
        say("Order "+savedRecord.number+" saved.");
        await refresh();
      });
    };

    if(order.id && financeEnabled()) void showFinance(order);

    if(order.id){
      const payments=group(form,"Verified payments");
      payments.append(node("p","Verified "+money(order.verified_payments_kes,"—")+" · Balance "+money(order.balance_kes,"—")));
      if (order.total_payable_kes != null) {
        payments.append(node("p","Furniture "+money(order.quoted_total_kes)+" · Customer transport "+
          money(order.customer_transport_kes)+" · Total payable "+money(order.total_payable_kes)));
      }
    }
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
    editor.append(section);
    const call=(action,id,data)=>api((acceptance?action.replace("phase2_","phase2_qa_"):action)+"&"+new URLSearchParams({id}),data);
    const reopen=()=>acceptance?openFinanceAcceptance():openOrder(order.id);
    const save=(action,id,data,message)=>run(async()=>{
      const result=await call(action,id,data);
      await reopen();
      say(typeof message==="function"?message(result):message);
    });
    try {
      const history=await call("phase2_history",order.id);
      if (!section.isConnected) return;
      if (!order.confirmed_at && order.status==="draft" && history.can_approve) {
        section.append(button("Finalize agreed terms",()=>{
          if(confirm("Finalize the saved price and transport terms for "+order.external_order_id+"?"))
            return save("phase2_finalize_terms",order.id,{version:order.version},"Agreed terms finalized.");
        }));
      }
      if (order.confirmed_at && !["draft","cancelled"].includes(order.status.toLowerCase())) {
        const form=node("form");
        form.hidden=true;
        section.append(button("Record Payment",()=>{form.hidden=!form.hidden;}),form);
        const groupFields=group(form,"Record Payment");
        const amount=field(groupFields,"Amount received (KES)","amount",null,{type:"number",min:0.01,step:0.01,required:true});
        field(groupFields,"Payment date and time (Nairobi)","paid_at",null,{type:"datetime-local",required:true});
        field(groupFields,"Purpose","purpose",null,{choices:{deposit:"Deposit",instalment:"Lipa Mdogo instalment",partial:"Partial payment",final:"Final balance",transport:"Transport",full:"Full payment"},required:true});
        const method=field(groupFields,"Method","method",null,{choices:{mpesa:"M-Pesa",cash:"Cash",bank_transfer:"Bank transfer",other:"Other approved method"},required:true});
        const reference=field(groupFields,"Transaction reference","reference",null,{maxLength:120});
        method.onchange=()=>{reference.required=method.value!=="cash";};
        field(groupFields,"Notes","notes",null,{textarea:true,maxLength:1000});
        const submit=node("button","Save pending payment");
        submit.type="submit";
        form.append(submit);
        let requestId=crypto.randomUUID();
        form.onsubmit=event=>{
          event.preventDefault();
          if (!amount.reportValidity()) return;
          const data=Object.fromEntries(new FormData(form));
          return save("phase2_payment",order.id,{...data,paid_at:data.paid_at+"+03:00",operation:"record",id:requestId},"Payment recorded as pending.");
        };
      }
      for (const payment of history.payments) {
        const row=node("div");
        row.append(node("p",[money(payment.amount_kes),payment.purpose,payment.payment_method,payment.verification_status].filter(Boolean).join(" · ")));
        if (history.can_approve && payment.verification_status==="pending") {
          row.append(button("Verify payment",()=>{
            const reason=prompt("Record how you confirmed the funds were received.");
            if (reason && confirm("Verify that Woodland received this payment?")) return save("phase2_payment",order.id,
              {operation:"verify",id:payment.id,reason,review_confirmed:true},"Payment verified.");
          }));
        }
        if (history.can_issue && payment.verification_status==="verified" && payment.receipt_status!=="issued") {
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
          row.append(button("Download PDF",async()=>{
            try {
              const {url}=await call("phase2_download",payment.receipt_id);
              const link=node("a","Open receipt PDF");
              link.href=url;
              link.target="_blank";
              link.rel="noopener";
              row.append(link);
            } catch(error){say(errorText(error));}
          }));
          if (history.can_send && (!payment.delivery_state || (history.can_resend && ["failed","delivered"].includes(payment.delivery_state)))) {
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
      if(!history.payments.length) section.append(node("p","No Phase 2 payments recorded."));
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
  byId("showroom-new").onclick=newOrder;
  if(new URLSearchParams(location.search).get("phase2-test")==="1"){
    byId("showroom-new").after(button("Open TEST acceptance order",openFinanceAcceptance));
  }
  byId("showroom-close").onclick=()=>dialog.close();
  dialog.oncancel=event=>{if(busy)event.preventDefault();};
  dialog.onclose=()=>{++openRequest;};
  for(const tab of document.querySelectorAll("[data-order-view]")){
    tab.onclick=()=>{
      for(const other of document.querySelectorAll("[data-order-view]"))other.setAttribute("aria-pressed",String(other===tab));
      view=tab.dataset.orderView;page=0;refresh();
    };
  }
  search.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{page=0;refresh();},250);};
  sales.onchange=filter.onchange=()=>{page=0;refresh();};
  byId("showroom-prev").onclick=()=>{page--;refresh();};
  byId("showroom-next").onclick=()=>{page++;refresh();};
  return {refresh};
}
