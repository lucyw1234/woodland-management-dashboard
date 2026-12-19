// Fail closed: newly added management actions are not available to sales by default.
const readActions = new Set(["overview","products","product_detail","product_photos","ready_mades",
  "showroom_orders","showroom_order","showroom_customers","showroom_staff","showroom_stock","showroom_stock_media","showroom_photo","phase2_history"]);
const writeActions = new Set(["showroom_save","showroom_upload","phase2_payment"]);
export function salesMayUse(method:string,action:string|null) {
  return !!action && (method==="GET"?readActions.has(action):method==="POST"?writeActions.has(action):false);
}

// Sales records use explicit projections, never a blacklist of secret fields.
const orderKeys = ["id","external_order_id","status","display_status","sales_type","created_at","customer_name",
  "product_name","showroom_product","item_code","ready_made_id","served_by_name","quoted_total_kes","customer_transport_kes",
  "total_payable_kes","verified_payments_kes","pending_payments_kes","recorded_payments_kes","balance_kes","recorded_balance_kes",
  "terms_confirmed","unrecorded_initial_payment_kes","confirmed_at","initial_payment_id","initial_payment_recorded",
  "initial_payment_kes","payment_arrangement","handover_method","transport_agreement","delivery_date","scheduled_delivery_time",
  "version","fabric_required","fabric_bought","fabric_code","fabric_source","timeline_days","frame_work_status","fabrication_status","platform_source","production_ready","repair_progress","expected_repair_date"];
// Historical free-text order fields may contain customer contacts. Remove recognizable phone and email patterns.
export function scrubContact(value:unknown):unknown {
  if(typeof value!=="string")return value;
  return value.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,"[contact hidden]")
    .replace(/(?:\+?\d[\s().-]*){8,15}/g,"[contact hidden]");
}
export function salesOrder(row:Record<string,any>) {
  const out:Record<string,any>={};
  for(const key of orderKeys) if(Object.hasOwn(row,key)) out[key]=
    ["customer_name","product_name","showroom_product","served_by_name","fabric_code","fabric_source"].includes(key)?scrubContact(row[key]):row[key];
  // Only customer-facing furniture specifications, never free-form internal delivery notes.
  const specs= row.customer_specifications||{};
  out.customer_specifications={};
  for (const key of ["colour","measurement_type","dimensions","units","extras","frame","stitching","repair_details"]) {
    if(typeof specs[key]==="string")out.customer_specifications[key]=scrubContact(specs[key]);
  }
  return out;
}

const createKeys=new Set(["id","operation","sales_type","customer_id","customer_name","customer_phone","customer_updates_consent",
  "platform_source","ready_made_id","showroom_product","customer_specifications","quoted_total_kes","initial_payment_kes",
  "initial_method","initial_reference","confirm_funds","payment_arrangement","instalment_period","next_instalment_date",
  "transport_agreement","transport_amount_kes","transport_notes","handover_method","delivery_location","delivery_notes",
  "expected_delivery_date","scheduled_delivery_time","timeline_days","fabric_required","fabric_code","fabric_source"]);
export function salesCreate(payload:Record<string,any>,actor:string) {
  const data:Record<string,any>={};
  for(const key of createKeys) if(Object.hasOwn(payload,key))data[key]=payload[key];
  data.served_by=actor;
  data.operational_status=data.sales_type==="deferred"?"pending":"received";
  if(data.sales_type==="custom"){
    data.frame_work_status="pending"; data.fabrication_status="pending";
  }else{
    data.frame_work_status="not_required"; data.fabrication_status="not_required";
  }
  const original=data.customer_specifications;
  data.customer_specifications={};
  for(const key of ["frame","stitching","colour","repair_details","measurement_type","dimensions","units","extras","direct_transport"]){
    if(original&&Object.hasOwn(original,key))data.customer_specifications[key]=original[key];
  }
  data.fabric_bought=false;
  data.production_ready=false;
  return data;
}

export function salesEdit(payload:Record<string,any>) {
  // Deliberately narrow: customer-facing specification changes only. Financial terms,
  // original serving staff, contacts and every production/delivery field remain untouched.
  const permitted=new Set(["id","operation","version","customer_specifications"]);
  if(Object.keys(payload).some(key=>!permitted.has(key)))return null;
  const specs=payload.customer_specifications;
  if(!specs||typeof specs!=="object"||Array.isArray(specs)||typeof payload.version!=="string")return null;
  const limits:Record<string,number>={colour:120,frame:1000,stitching:1000,repair_details:2000,extras:2000,measurement_type:16,dimensions:160,units:4};
  const data:Record<string,string>={};
  for(const [key,value] of Object.entries(specs)){
    if(!Object.hasOwn(limits,key)||typeof value!=="string"||value.length>limits[key]||scrubContact(value)!==value)return null;
    if(key==="measurement_type"&&!["standard","custom"].includes(value))return null;
    if(key==="units"&&!["","cm","mm","m","in","ft"].includes(value))return null;
    data[key]=value.trim();
  }
  return Object.keys(data).length?data:null;
}

