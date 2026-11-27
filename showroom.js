const types = {custom:"Custom / New Order",ready_made:"Ready-Made Purchase",repair:"Repair Request"};
const sources = {walk_in:"Walk-in",online:"Online",returning:"Returning Customer",referral:"Referral",other:"Other"};
const transport = {free:"Free Delivery",client:"Client Pays Transport",shared:"Shared Transport, 50/50"};
const statuses = {draft:"Draft",received:"Received","in production":"In Production",ready:"Ready",delivered:"Delivered",cancelled:"Cancelled"};
const receiptStatus = {draft:"Awaiting approval",approved:"Approved",generating:"Generating",issued:"Generated",failed:"Generation failed",cancelled:"Cancelled"};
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

export function bindShowroom({api: request,money,role,showLegacyOrders,isEnabled,isFinanceEnabled}) {
  const unavailable = "Showroom Orders is unavailable until activation.";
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
  function receiptLink(row) {
    if (row.status!=="issued" || !row.document_url) return "—";
    if(row.document_provider==="woodland-private")return button("Load PDF link",async(event)=>{
      const control=event.currentTarget;
      try {
        const {url}=await get("showroom_receipt_document",{id:row.id});
        const link=node("a","Open PDF");
        link.href=url;link.target="_blank";link.rel="noopener";control.replaceWith(link);
      } catch(error){results.prepend(node("p",errorText(error)));}
    });
    try {
      const url=new URL(row.document_url);
      if (url.protocol!=="https:") return "—";
      const link=node("a","Open PDF");
      link.href=url.href;
      link.target="_blank";
      link.rel="noopener";
      return link;
    } catch {return "—";}
  }
  function receiptAction(row){
    if(role()!=="owner" || !row.showroom_order)return "—";
    const approve=row.status==="draft";
    if(!approve && !(row.approved_showroom && ["approved","failed","generating"].includes(row.status)))return "—";
    return button(approve?"Approve receipt":"Generate PDF",async(event)=>{
      if(approve && !confirm("Approve this receipt from the verified payment?"))return;
      const control=event.currentTarget;
      control.disabled=true;
      try {await api((approve?"showroom_receipt_approve":"showroom_receipt_generate")+"&"+new URLSearchParams({id:row.id}),{});await refresh();}
      catch(error){await refresh();results.prepend(node("p",errorText(error)));}
    });
  }
  async function refresh() {
    const serial=++listRequest;
    results.replaceChildren(node("p","Loading…"));
    byId("showroom-pagination").hidden=true;
    const isReceipts=view==="receipts";
    byId("showroom-type-label").hidden=isReceipts;
    byId("showroom-status-label").hidden=view!=="all";
    search.placeholder=isReceipts?"Receipt number, order or customer":"Order number, customer or product";
    const enabled=isEnabled() && (!isReceipts || isFinanceEnabled());
    for (const control of [search,sales,filter]) control.disabled=!enabled;
    if (!enabled) {
      byId("showroom-pagination").hidden=true;
      const headers = isReceipts
        ? ["Receipt","Order","Customer","Verified payment","Status","PDF","Generation error","Action"]
        : view==="fabric"
          ? ["Order","Customer","Product","Fabric code","Supplier","Photo","Quantity","Responsible staff","Purchase status"]
          : ["Order","Customer","Sales type","Product","Total payable","Verified balance","Status","Expected delivery","Served by"];
      results.replaceChildren(node("p",isReceipts && isEnabled() ? "Showroom finance is unavailable until activation." : unavailable),table(headers,[]));
      return;
    }
    try {
      const data=await get(isReceipts?"showroom_receipts":"showroom_orders",
        {q:search.value.trim(),page,view,type:sales.value,status:view==="all"?filter.value:""});
      if(serial!==listRequest) return;
      if (data.total!=null) byId("oc").textContent=data.total;
      const rows=data.orders || data.receipts;
      if (!rows.length) results.replaceChildren(node("p",isReceipts?"No matching receipts.":"No matching orders."));
      else if (isReceipts) results.replaceChildren(table(
        ["Receipt","Order","Customer","Verified payment","Status","PDF","Generation error","Action"],
        rows.map(r=>[r.receipt_number,r.external_order_id,r.customer_name,money(r.amount_kes,"—"),receiptStatus[r.status]||r.status,receiptLink(r),r.last_error,receiptAction(r)])));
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
        ["Order","Customer","Sales type","Product","Total payable","Verified balance","Status","Expected delivery","Served by"],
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
    say(isEnabled() ? "" : "Saving, customer lookup, staff assignment and photo upload are unavailable until activation.");
    dialog.showModal();
    for (const [type,label] of Object.entries(types)) {
      editor.append(button(label,async()=>{
        dialog.scrollTop=0;
        if (!isEnabled()) {
          render(type,{staff:[]});
          return;
        }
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
    const closed=["cancelled","Delivered"].includes(order.status);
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
    field(pricing,"Sales price (KES)","quoted_total_kes",order.quoted_total_kes,{type:"number",min:0,max:9999999999.99,step:".01",disabled:locked});
    field(pricing,"Payment arrangement","payment_arrangement",order.payment_arrangement||"full",
      {choices:{full:"Full Payment",installments:"Installments (Lipa Mdogo Mdogo)"},required:true,disabled:locked});
    field(pricing,"Transport agreement","transport_agreement",order.transport_agreement,{choices:transport,disabled:locked,placeholder:"Required before confirmation"});
    field(pricing,"Agreed transport amount (KES)","transport_amount_kes",order.transport_amount_kes,{type:"number",min:0,max:9999999999.99,step:".01",disabled:locked});
    field(pricing,"Transport notes","transport_notes",order.transport_notes,{maxLength:1000,textarea:true,wide:true,disabled:locked});

    const delivery=group(form,"Production and delivery");
    field(delivery,"Production ready","production_ready",order.production_ready,{type:"checkbox"});
    field(delivery,"Timeline from confirmation (days)","timeline_days",order.timeline_days,{type:"number",min:0,max:3650,disabled:locked});
    field(delivery,"Scheduled delivery time (Nairobi)","scheduled_delivery_time",order.scheduled_delivery_time,{type:"time"});
    if(order.delivery_date) delivery.append(node("p","Expected "+nairobi(order.delivery_date)+(order.delivery_override_reason?" · "+order.delivery_override_reason:"")));

    const media=group(form,"Photos");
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
    const uploaded=new WeakMap();
    form.onsubmit=async(event)=>{
      event.preventDefault();
      if(!isEnabled() || busy)return;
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
      if(photos.some(({file})=>!["image/jpeg","image/png","image/webp"].includes(file.type)||!file.size||file.size>4194304)){
        say("Choose JPG, PNG or WebP photos up to 4 MB each.");return;
      }
      for(const key of ["production_ready","fabric_required","fabric_bought"])data[key]=Boolean(data[key]);
      if(!data.fabric_required)for(const key of ["fabric_code","fabric_source","fabric_quantity","fabric_assignee"])data[key]=null;
      if(locked){delete data.customer_id;delete data.ready_made_id;}
      await run(async()=>{
        savedRecord=await api("showroom_save",{...data,id,sales_type:type,
          operation:order.id||savedRecord?"edit":"create",version:savedRecord?.version||order.version,
          customer_specifications:specification});
        for(const {kind,file} of photos){
          let attachment=uploaded.get(file);
          if(!attachment){attachment=crypto.randomUUID();uploaded.set(file,attachment);}
          const formData=new FormData();
          formData.append("attachment",attachment);
          formData.append("kind",kind);
          formData.append("photo",file);
          try {await api("showroom_upload&"+new URLSearchParams({id}),formData);}
          catch(error){throw Error("Order "+savedRecord.number+" saved. "+file.name+" upload failed. Save again to retry. "+errorText(error));}
        }
        await openOrder(id);
        say("Order saved.");
        await refresh();
      });
    };

    function transition(label,operation,reason=false){
      controls.append(button(label,async()=>{
        const input={id,version:order.version,operation};
        if(reason){
          input.reason=prompt("Reason (5–400 characters)");
          if(input.reason===null)return;
        }
        if(!confirm(label+" for "+order.external_order_id+"?"))return;
        await run(async()=>{
          await api("showroom_save",input);
          await openOrder(id);
          await refresh();
        });
      }));
    }
    if(order.status==="draft")transition("Confirm order","confirm");
    if(order.status==="Received" && type!=="ready_made")transition("Start production","start");
    if(order.status==="In Production" || (order.status==="Received" && type==="ready_made"))transition("Mark ready","ready");
    if(order.status==="Ready")transition("Mark delivered","deliver");
    if(order.id && !closed && (order.status==="draft" || ["owner","manager"].includes(role())))transition("Cancel order","cancel",true);
    if(locked && !closed && ["owner","manager"].includes(role())){
      const override=group(form,"Delivery date override");
      const date=field(override,"New Nairobi delivery date","",null,{type:"date"});
      const reason=field(override,"Override reason","",null,{minLength:5,maxLength:400});
      override.append(button("Apply override",()=>run(async()=>{
        await api("showroom_save",{id,version:order.version,operation:"override",date:date.value||null,reason:reason.value});
        await openOrder(id);
        await refresh();
      })));
    }
    if(order.id && type!=="ready_made" && (detail.steps?.length || ["Received","In Production"].includes(order.status))){
      const section=node("section");
      section.append(node("h3","Production steps"));
      editor.append(section);
      for(const step of detail.steps || []){
        section.append(node("p",[step.step_name,step.status,step.assignee,step.target_date].filter(Boolean).join(" · ")));
      }
      if(["owner","manager"].includes(role()) && ["Received","In Production"].includes(order.status)){
        const chooser=node("select");
        chooser.setAttribute("aria-label","Select production step");
        options(chooser,Object.fromEntries((detail.steps||[]).map(step=>[step.id,step.step_name])),"New production step");
        section.append(chooser);
        const stepForm=node("form");
        section.append(stepForm);
        const stepFields=group(stepForm,"Step details");
        const stepName=field(stepFields,"Step name","name",null,{required:true,minLength:2,maxLength:120});
        const stepStaff=field(stepFields,"Assigned staff","staff",null,{choices:staffOptions,placeholder:"Unassigned"});
        const stepDate=field(stepFields,"Target date (Nairobi)","target_date",null,{type:"date"});
        const stepStatus=field(stepFields,"Step status","status","pending",{choices:{pending:"Pending",in_progress:"In progress",blocked:"Blocked",completed:"Completed"},required:true});
        const stepNotes=field(stepFields,"Step notes","notes",null,{textarea:true,maxLength:1000,wide:true});
        const saveStep=node("button","Save production step");
        saveStep.type="submit";
        stepForm.append(saveStep);
        let editing;
        chooser.onchange=()=>{
          editing=detail.steps.find(step=>step.id===chooser.value);
          stepName.value=editing?.step_name||"";
          stepStaff.value=editing?.assigned_staff_id||"";
          stepDate.value=editing?.target_date||"";
          stepStatus.value=editing?.status||"pending";
          stepNotes.value=editing?.notes||"";
        };
        stepForm.onsubmit=event=>{
          event.preventDefault();
          return run(async()=>{
            await api("showroom_step&"+new URLSearchParams({id}),{id:editing?.id,version:editing?.version,
              name:stepName.value,staff:stepStaff.value||null,target_date:stepDate.value||null,
              status:stepStatus.value,notes:stepNotes.value});
            await openOrder(id);
            say("Production step saved.");
          });
        };
      }
    }
    if(order.id){
      const payments=group(form,"Verified payments");
      payments.append(node("p","Verified "+money(order.verified_payments_kes,"—")+" · Balance "+money(order.balance_kes,"—")));
      if (order.total_payable_kes != null) {
        payments.append(node("p","Furniture "+money(order.quoted_total_kes)+" · Customer transport "+
          money(order.customer_transport_kes)+" · Total payable "+money(order.total_payable_kes)));
      }
      if(isFinanceEnabled() && order.confirmed_at && order.status!=="cancelled")payments.append(button("Download invoice PDF",async()=>{
        await run(async()=>{
          const pdf=await get("showroom_receipt_invoice",{id});
          const url=URL.createObjectURL(pdf);
          const download=node("a");
          download.href=url;
          download.download=order.external_order_id+"-invoice.pdf";
          download.click();
          setTimeout(()=>URL.revokeObjectURL(url),30000);
          say("Invoice downloaded.");
        });
      }));
      for(const payment of detail.payments||[]){
        const paymentRow=node("p",[money(payment.amount_kes),payment.payment_method,payment.external_payment_reference,payment.verification_status].filter(Boolean).join(" · "));
        if(payment.private_receipt_ready && payment.receipt_status==="issued"){
          paymentRow.append(document.createTextNode(" · "+payment.receipt_number+" "),
            receiptLink({id:payment.receipt_id,status:"issued",document_provider:"woodland-private",document_url:true}));
        }
        payments.append(paymentRow);
      }
      payments.append(button("Open Payments & Receipts",()=>{
        dialog.close();
        document.querySelector('[data-tab="payments_receipts"]').click();
      }));
    }
  }
  async function run(operation) {
    if(busy)return;
    busy=true;
    byId("showroom-close").disabled=true;
    editor.inert=true;
    say("Saving…");
    try {await operation();}
    catch(error){say(errorText(error));}
    finally{busy=false;editor.inert=false;byId("showroom-close").disabled=false;}
  }
  byId("showroom-new").onclick=newOrder;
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
