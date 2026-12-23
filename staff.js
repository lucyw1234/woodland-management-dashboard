import { bindFinance } from "./finance.js?v=20261223-manager-access";
import { bindShowroom, preparePhoto } from "./showroom.js?v=20261219-photo-120kb";
import { watchForUpdates } from "./woodland-update.js?v=20261223-update-notice";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
const config = {
    url: "https://xwhxvzlsawfktnezogng.supabase.co",
    key: "sb_publishable_aC6bFukDLeMSKBDrdr8LMg_12q08JTw",
  },
  sb = createClient(config.url, config.key),
  $ = (id) => document.getElementById(id);
let current = null,
  staffRole = "",
  financeFoundationEnabled = false,
  showroomOrdersEnabled = false,
  phase2FinanceEnabled = false,
  showroomManualPaymentsEnabled = false,
  editingProductId = null;
let sessionRefresh;
let authEpoch=0;
let activeStaffUserId=null;
function showSignIn(message) {
  authEpoch++;
  current=null;
  staffRole="";
  financeFoundationEnabled=false;
  activeStaffUserId=null;
  financeUI.reset();
  document.body.classList.remove("sales-profile");
  showroomOrdersEnabled=false;
  phase2FinanceEnabled=false;
  showroomManualPaymentsEnabled=false;
  resetProductForm();
  $("showroom-dialog").close();
  $("app").classList.add("hide");
  $("login").classList.remove("hide");
  $("authmsg").textContent=message;
}

async function requestSession(rejectedToken) {
  const {data,error}=await sb.auth.getSession();
  if(error && (error.status===0 || error.status===429 || error.status>=500 || error.name==="AuthRetryableFetchError")) {
    throw Error("Could not check your session. Check your connection and retry.");
  }
  let session=data.session;
  if(rejectedToken && session?.access_token===rejectedToken){
    const epoch=authEpoch;
    sessionRefresh ??= sb.auth.refreshSession().finally(()=>{sessionRefresh=undefined;});
    const refreshed=await sessionRefresh;
    if(refreshed.error && (refreshed.error.status===0 || refreshed.error.status===429 ||
      refreshed.error.status>=500 || refreshed.error.name==="AuthRetryableFetchError")) {
      throw Error("Could not refresh your session. Check your connection and retry.");
    }
    session=epoch===authEpoch ? refreshed.data.session : null;
  }
  if(session && activeStaffUserId && session.user?.id!==activeStaffUserId){
    showSignIn("The staff account changed. Sign in again to continue.");
    throw Error("The staff account changed. Sign in again to continue.");
  }
  if(session) return session;
  const message="Your session ended. Sign in again to continue.";
  if($("recovery-panel").classList.contains("hide")) showSignIn(message);
  throw Error(message);
}

async function api(action, data) {
  const session=await requestSession();
  const u = new URL("/api/woodland", location.origin);
  const chunks = action.split("&");
  u.searchParams.set("action", chunks[0]);
  for (const [key, value] of new URLSearchParams(chunks.slice(1).join("&"))) {
    u.searchParams.set(key, value);
  }
  const multipart = data instanceof FormData;
  const send = (token) => fetch(u, {
    method: data ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      ...(multipart ? {} : { "Content-Type": "application/json" }),
    },
    body: multipart ? data : data ? JSON.stringify(data) : undefined,
  });
  let r=await send(session.access_token);
  // The management API checks credentials before dispatching reads or writes.
  if(r.status===401) {
    const renewed=await requestSession(session.access_token);
    if(renewed.user.id!==session.user.id) throw Error("The signed-in account changed. Retry your request.");
    r=await send(renewed.access_token);
    if(r.status===401 && $("recovery-panel").classList.contains("hide")) {
      const latest=(await sb.auth.getSession()).data.session;
      if(!latest || latest.access_token===renewed.access_token) {
        showSignIn("The dashboard could not verify this session. Sign in again with your verified staff account.");
      }
    }
  }
  const j = await r.json();
  if (!r.ok) { const error=Error(j.error || "Request failed"); error.status=r.status; throw error; }
  return j;
}
async function uploadPhoto(productId, file) {
  if(staffRole==="sales")throw Error("Catalogue photos can only be managed by authorized managers.");
  const form = new FormData();
  form.append("product_id", productId);
  form.append("photo", file);
  return api("upload_photo",form);
}

const stateLabels = {
  active: "Active",
  ai_active: "Active",
  needs_human: "Needs Human",
  ai_paused: "Needs Human",
  human_handling: "Human Handling",
  resolved: "Resolved",
};
let handoffs = [];
let conversationFilter = "all";
let conversationRequest = 0;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function titleCase(value) {
  return String(value || "Unknown")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function pill(value, title = titleCase(value)) {
  const node = element("span", title, "status-pill");
  node.dataset.state = String(value || "").toLowerCase();
  return node;
}

function money(value, empty = "Price not set") {
  return value == null ? empty : "KES " + Number(value).toLocaleString("en-KE");
}

function displayDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? ""
    : new Intl.DateTimeFormat("en-KE", {
        dateStyle: "medium",
        timeZone: "Africa/Nairobi",
      }).format(date);
}

function details(values) {
  const list = element("dl", null, "record-details");
  for (const [key, value] of values) {
    if (value == null || value === "") continue;
    const cell = element("div");
    cell.append(element("dt", key), element("dd", value));
    list.append(cell);
  }
  return list;
}

function showError(error) {
  $("status").textContent = error.message;
}

async function loadSection(render, listId, message) {
  try {
    await render();
  } catch (error) {
    $(listId).replaceChildren(element("p", message, "alert"));
    showError(error);
  }
}

const salesTabs=new Set(["overview","orders","products","ready_mades"]);
let salesDisplayName="";
function applySalesProfile(data){
  const sales=staffRole==="sales";
  document.body.classList.toggle("sales-profile",sales);
  salesDisplayName=sales?data.display_name||"Woodland staff":"";
  // Keep catalogue management controls unavailable even if a stylesheet is stale.
  for(const id of ["addproduct","ready-form"]){
    const form=$(id);
    form.hidden=sales;
    form.inert=sales;
  }
  for(const b of document.querySelectorAll("nav button[data-tab]")){
    b.hidden=sales&&!salesTabs.has(b.dataset.tab);
    if(b.dataset.tab==="products")b.querySelector("span").textContent=sales?"Design Catalogue":"Products";
    if(b.dataset.tab==="ready_mades")b.querySelector("span").textContent=sales?"Showroom Catalogue":"Ready Mades";
  }
  $("sales-overview").hidden=!sales;
  $("sales-profiles-admin").hidden=staffRole!=="owner";
  if(sales){
    $("sales-greeting").textContent="Welcome, "+salesDisplayName;
    $("sales-order-count").textContent=data.orders??"";
    $("sales-design-count").textContent=data.products??"";
    $("sales-stock-count").textContent=data.available_stock??"";
    for(const b of document.querySelectorAll("[data-sales-tab]"))b.onclick=()=>selectTab(b.dataset.salesTab);
    if(!salesTabs.has(document.querySelector("nav button.on")?.dataset.tab))selectTab("overview");
    $("showroom-search").placeholder="Customer name, order number or furniture";
    $("product-filter").value="all";
  }
}
function restrictSalesPhoto(holder) {
  if(staffRole!=="sales")return;
  holder.classList.add("sales-protected-image");
  holder.dataset.watermark=salesDisplayName+" · Woodland staff";
  holder.addEventListener("contextmenu",event=>event.preventDefault());
  holder.addEventListener("dragstart",event=>event.preventDefault());
  for(const img of holder.querySelectorAll("img"))img.draggable=false;
}
const woodlandStaffLogin="https://app.woodlandfurnitures.shop/staff.html";
function salespersonInvitation(profile) {
  return `Hi ${profile.display_name}, Winnie has approved your Woodland staff access.

Open ${woodlandStaffLogin}
Select Continue with Google and choose ${profile.email} (the exact approved email).

If you do not have a Google account for that email, use Create staff login on the same page and follow the email verification instructions.

You do not need an invitation code. Your salesperson profile links automatically after your first successful sign-in.`;
}
function invitationControls(profile) {
  const controls=element("div",null,"sales-invitation-controls");
  const copy=element("button","Copy invitation");
  copy.type="button";
  const email=element("a","Email invitation");
  email.href="mailto:"+encodeURIComponent(profile.email)+"?subject="+encodeURIComponent("Your Woodland salesperson access")+"&body="+encodeURIComponent(salespersonInvitation(profile));
  const feedback=element("p",null,"muted");
  feedback.setAttribute("role","status");
  copy.onclick=async()=>{
    try {
      await navigator.clipboard.writeText(salespersonInvitation(profile));
      feedback.textContent="Invitation copied. Paste it into WhatsApp or email and send it to the salesperson.";
    } catch {
      const manual=element("textarea",null);
      manual.readOnly=true;
      manual.rows=8;
      manual.value=salespersonInvitation(profile);
      manual.setAttribute("aria-label","Invitation message to copy");
      feedback.replaceChildren(element("p","Select and copy this invitation:"),manual);
      manual.focus();
      manual.select();
    }
  };
  controls.append(copy,email,feedback);
  return controls;
}
async function loadSalesProfiles(){
  if(staffRole!=="owner")return;
  const target=$("sales-profile-list");
  target.replaceChildren(element("p","Loading profiles…"));
  try{
    const {profiles}=await api("sales_profiles");
    target.replaceChildren();
    if(!profiles.length)target.append(element("p","No salesperson profiles yet.","muted"));
    for(const profile of profiles){
      const card=element("article",null,"item");
      card.append(element("strong",profile.display_name),element("p",profile.email),pill(profile.active?"Active":"Disabled"),element("p",profile.linked?"Account linked":"Awaiting first sign-in (no automatic email sent)","muted"));
      const toggle=element("button",profile.active?"Disable access":"Restore access");
      toggle.type="button";
      toggle.onclick=async()=>{if(!confirm((profile.active?"Disable":"Restore")+" dashboard access for "+profile.display_name+"?"))return;
        toggle.disabled=true;
        try{await api("sales_profiles",{operation:"set_active",id:profile.id,active:!profile.active});await loadSalesProfiles();}
        catch(error){showError(error);toggle.disabled=false;}
      };
      card.append(toggle);
      if(profile.active&&!profile.linked)card.append(invitationControls(profile));
      target.append(card);
    }
  }catch(error){target.replaceChildren(element("p",error.message,"alert"));}
}
$("sales-profile-form").onsubmit=async event=>{
  event.preventDefault();
  if(staffRole!=="owner")return;
  const submit=event.target.querySelector("button[type=submit]");
  submit.disabled=true;
  try{
    await api("sales_profiles",{operation:"create",display_name:$("sales-profile-name").value,email:$("sales-profile-email").value});
    event.target.reset();$("status").textContent="Salesperson authorised. Use Copy invitation or Email invitation below to send the sign-in instructions. No automatic email was sent.";await loadSalesProfiles();
  }catch(error){showError(error);}
  finally{submit.disabled=false;}
};

async function refresh() {
  try {
    const epoch=authEpoch;
    const data = await api("overview");
    const {
      data: { session },
    } = await sb.auth.getSession();
    if (epoch!==authEpoch || !session || !$("recovery-panel").classList.contains("hide")) return;
    activeStaffUserId=session.user?.id||null;
    staffRole = data.role || "";
    showroomOrdersEnabled = data.showroom_orders_enabled === true;
    phase2FinanceEnabled = data.phase2_finance_enabled === true;
    showroomManualPaymentsEnabled = data.showroom_manual_payments_enabled === true;
    $("pc").textContent = data.products ?? "—";
    if (data.orders != null) { $("oc").textContent = data.orders; $("orders-detail").textContent = (data.confirmed_orders ?? 0) + " confirmed · all order types"; }
    $("hc").textContent = data.handoffs ?? "—";
    $("nav-count").textContent = data.handoffs ?? "";
    $("all-attention").textContent =
      data.handoffs == null
        ? "View All →"
        : "View All (" + data.handoffs + ") →";
    $("nav-count").classList.toggle("hide", !(data.handoffs > 0));
    $("notification-dot").classList.toggle("hide", !(data.handoffs > 0));
    $("profile-role").textContent = staffRole ? titleCase(staffRole) : "Staff";
    $("staff-role").textContent = $("profile-role").textContent;
    $("staff-email").textContent = session.user?.email || "";
    $("login").classList.add("hide");
    $("app").classList.remove("hide");
    applySalesProfile(data);
    financeFoundationEnabled=["owner","manager"].includes(staffRole) && data.finance_foundation_enabled===true;
    financeUI.setAccess(financeFoundationEnabled);
    if(!financeFoundationEnabled && !$("finances").classList.contains("hide"))selectTab("overview");
    if(staffRole==="sales"){
      await Promise.all([loadSection(showProducts,"productlist","Unable to load the design catalogue."),loadSection(showReadyMades,"ready-list","Unable to load the showroom catalogue.")]);
      if(!$("orders").classList.contains("hide"))await showroom.refresh();
      return;
    }
    if (!$("orders").classList.contains("hide")) void showroom.refresh();
    await Promise.all([
      loadSection(showHandoffs, "handofflist", "Unable to load handoffs.").then(
        () => {
          if ($("handofflist").querySelector(".alert")) {
            for (const id of ["attention-preview", "conversation-preview"]) {
              $(id).replaceChildren(
                element("p", "Unable to load handoffs.", "alert"),
              );
            }
          }
        },
      ),
      loadSection(
        showProducts,
        "productlist",
        "Unable to load the product catalogue.",
      ),
      loadSection(showReadyMades, "ready-list", "Unable to load inventory."),
      loadSection(showOrders, "orders-list", "Unable to load orders."),
      loadSection(
        showWorkflowStatus,
        "workflow-list",
        "Unable to load provider actions.",
      ),
    ]);
  } catch (error) {
    if ($("app").classList.contains("hide"))
      $("authmsg").textContent = error.message==="Account not authorised for Woodland staff access"
        ? "This email is not approved for Woodland staff access. Choose Continue with Google again and select the exact email Winnie approved."
        : error.message;
    else showError(error);
  }
}

function handoffRow(handoff, avatar = false) {
  const name = handoff.customer_name || "Customer";
  const row = element("button", null, "preview-row");
  row.type = "button";
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  const marker = element(
    "span",
    avatar ? initials : "",
    avatar ? "avatar" : "avatar preview-symbol",
  );
  if (!avatar) marker.append($("handoff-icon").content.cloneNode(true));
  marker.setAttribute("aria-hidden", "true");
  const copy = element("span", null, "preview-copy");
  copy.append(
    element("strong", name),
    element("small", handoff.reason || "Customer handoff"),
  );
  const meta = element("span", null, "preview-meta");
  const date = displayDate(handoff.created_at || handoff.updated_at);
  if (date) meta.append(element("span", date), document.createElement("br"));
  meta.append(pill(handoff.control_state, stateLabels[handoff.control_state]));
  const assigned = handoff.assigned_to;
  if (assigned)
    meta.append(document.createElement("br"), element("span", assigned));
  row.append(marker, copy, meta);
  row.onclick = () => {
    selectTab("handoffs");
    conversation(handoff).catch(showError);
  };
  return row;
}

function renderHandoffList(id, records, empty, avatar = false) {
  $(id).replaceChildren(...records.map((record) => handoffRow(record, avatar)));
  if (!records.length) $(id).append(element("p", empty, "muted"));
}

function renderConversationPreview() {
  const state = stateLabels[conversationFilter];
  if (conversationFilter === "active" || conversationFilter === "resolved") {
    $("conversation-preview").replaceChildren(
      element(
        "p",
        state + " conversations are unavailable in the staff handoff feed.",
        "muted",
      ),
    );
    return;
  }
  const records = handoffs.filter(
    (item) => !state || stateLabels[item.control_state] === state,
  );
  renderHandoffList(
    "conversation-preview",
    records.slice(0, 3),
    "No conversations in this view.",
    true,
  );
}

async function showHandoffs() {
  const data = await api("handoffs");
  handoffs = data.handoffs;
  renderHandoffList("handofflist", handoffs, "No pending handoffs.");
  renderHandoffList(
    "attention-preview",
    handoffs.slice(0, 4),
    "No handoffs need your attention.",
  );
  renderConversationPreview();
}

async function conversation(handoff) {
  const request = ++conversationRequest;
  current = null;
  $("chatname").textContent = handoff.customer_name || "Customer";
  $("chatname").focus();
  $("messages").replaceChildren(element("p", "Loading conversation…", "muted"));
  $("replybox").classList.add("hide");
  let data;
  try {
    data = await api(
      "conversation&id=" + encodeURIComponent(handoff.conversation_id),
    );
  } catch (error) {
    if (request === conversationRequest)
      $("messages").replaceChildren(element("p", error.message, "alert"));
    return;
  }
  if (request !== conversationRequest) return;
  current = handoff;
  $("messages").replaceChildren();
  for (const message of data.messages || []) {
    const bubble = element("div", null, "msg");
    const direction = String(message.direction || "").toLowerCase();
    const customer = ["inbound", "incoming", "customer"].includes(direction);
    bubble.dataset.kind = customer ? "customer" : "internal";
    const sender = customer ? "Customer" : message.sender_kind === "ai" ? "Woodland AI" : message.sender_kind === "staff" ? "Woodland staff" : "Outgoing message";
    bubble.append(element("strong", sender));
    if (message.message_type === "image" && typeof message.media_url === "string" &&
        /^https:\/\/xwhxvzlsawfktnezogng\.supabase\.co\/storage\/v1\/object\/public\/woodland-approved-product-photos\/[a-zA-Z0-9/_-]+\.(?:jpg|jpeg|png|webp)$/.test(message.media_url)) {
      const photo = element("img", null, "conversation-photo");
      photo.src = message.media_url;
      photo.alt = "Product photograph sent on WhatsApp";
      photo.loading = "lazy";
      photo.style.display = "block";
      photo.style.maxWidth = "min(100%, 260px)";
      photo.style.height = "auto";
      photo.style.borderRadius = "10px";
      photo.style.margin = "8px 0";
      bubble.append(photo);
    }
    bubble.append(document.createTextNode(message.message_text || ""));
    const stamp = new Date(message.event_timestamp || message.created_at);
    const time = Number.isFinite(stamp.getTime()) ? stamp.toLocaleString("en-KE", { timeZone: "Africa/Nairobi", dateStyle: "medium", timeStyle: "short" }) : "";
    const status = !customer && message.processing_status === "accepted" ? " · Accepted by WhatsApp gateway" : "";
    const meta = element("small", time + status, "muted");
    meta.style.display = "block";
    meta.style.marginTop = "6px";
    bubble.append(meta);
    $("messages").append(bubble);
  }
  if (!data.messages?.length)
    $("messages").append(element("p", "No messages recorded.", "muted"));
  if (["needs_human", "ai_paused"].includes(handoff.control_state)) {
    const button = element("button", "Take Over", "primary");
    button.type = "button";
    button.onclick = async () => {
      button.disabled = true;
      try {
        await api("takeover", { conversation_id: handoff.conversation_id });
        $("status").textContent = "Human takeover saved. AI paused.";
        if (request === conversationRequest)
          await conversation({ ...handoff, control_state: "human_handling" });
        await refresh();
      } catch (error) {
        showError(error);
      } finally {
        button.disabled = false;
      }
    };
    $("messages").prepend(button);
  }
  if (handoff.control_state === "human_handling") {
    $("handoff-notes").value = "";
    $("replybox").classList.remove("hide");
  }
}

let editingProductVersion=null, editingProductSnapshot=null, productSaving=false;
const removedProductPhotos=new Set();
const pendingProductPhotos=[];
function renderPendingProductPhotos() {
  const list=$("pending-product-photos");
  list.replaceChildren();
  if(!pendingProductPhotos.length)return;
  list.append(element("strong",pendingProductPhotos.length+" photo(s) queued"));
  for(const item of pendingProductPhotos) {
    const row=element("div",null,"pending-product-photo");
    row.append(element("span",item.original.name+(item.error?" — "+item.error:"")));
    const remove=element("button","Remove");
    remove.type="button";
    remove.disabled=productSaving;
    remove.onclick=()=>{pendingProductPhotos.splice(pendingProductPhotos.indexOf(item),1);renderPendingProductPhotos();};
    row.append(remove);list.append(row);
  }
}
$("pphotos").addEventListener("change",()=>{
  for(const file of $("pphotos").files){
    const key=JSON.stringify([file.name,file.size,file.lastModified,file.type]);
    if(!pendingProductPhotos.some(item=>item.key===key))pendingProductPhotos.push({key,original:file});
  }
  $("pphotos").value="";
  renderPendingProductPhotos();
});
function resetProductForm() {
  editingProductId = null;
  editingProductVersion=null;
  editingProductSnapshot=null;
  removedProductPhotos.clear();
  pendingProductPhotos.length=0;
  renderPendingProductPhotos();
  $("addproduct").reset();
  $("product-form-title").textContent = "Add draft product";
  $("cancel-product-edit").classList.add("hide");
  $("existing-product-photos").replaceChildren();
  $("existing-product-photos").classList.add("hide");
}

function photoList(value) {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(value)
    ? value
        .filter((item) => typeof item === "string" && item.trim())
        .map((item) => item.trim())
    : [];
}

const productPhotoSources=new WeakMap();
function productPhotoSource(product) {
  if(productPhotoSources.has(product)) return productPhotoSources.get(product);
  const normalize=items=>Array.isArray(items)?items.map(item=>typeof item==="string"&&/^https:\/\//i.test(item)?item:null):[];
  let urls=normalize(product.catalog_approved?product.published_image_urls:product.preview_image_urls);
  let revision=0;
  let refreshing;
  const source={
    count:Math.max(urls.length,photoList(product.catalog_approved?product.published_image_urls:product.image_urls).length),
    private:!product.catalog_approved,
    get revision(){return revision;},
    url:index=>urls[index],
    refresh(stale){
      if(stale!==revision) return Promise.resolve();
      refreshing ??= api("product_photos&"+new URLSearchParams({id:product.id})).then(result=>{
        urls=normalize(result.urls);
        revision++;
      }).finally(()=>{refreshing=undefined;});
      return refreshing;
    }
  };
  productPhotoSources.set(product,source);
  return source;
}

function productPhotoLoader(source){
  const retry=element("button","Retry Photo","product-photo-retry");
  retry.type="button";
  retry.hidden=true;
  const failed=new Set();
  const load=(image,index)=>{
    const current=Symbol();
    image.photoLoad=current;
    let attempted=false;
    const again=async revision=>{
      attempted=true;
      try {await source.refresh(revision);}
      catch {if(image.photoLoad===current) showFailure();}
      if(image.photoLoad===current && !failed.has(reload)) draw();
    };
    const reload=()=>{
      failed.delete(reload);
      updateRetry();
      attempted=true;
      return again(source.revision);
    };
    const showFailure=()=>{
      failed.add(reload);
      updateRetry();
    };
    const draw=()=>{
      const revision=source.revision;
      const url=source.url(index);
      image.onload=()=>{failed.delete(reload);updateRetry();};
      image.onerror=()=>{
        if(image.photoLoad!==current) return;
        if(!attempted && source.private) void again(revision);
        else showFailure();
      };
      if(url){
        if(image.getAttribute("src")===url) image.removeAttribute("src");
        image.src=url;
      }else if(!attempted) void again(revision);
      else showFailure();
    };
    image.clearPhotoFailure?.();
    image.clearPhotoFailure=()=>{failed.delete(reload);updateRetry();};
    draw();
  };
  const updateRetry=()=>{retry.hidden=!failed.size;};
  retry.onclick=()=>{
    for(const reload of [...failed]) void reload();
  };
  return {load,retry};
}


function openProductPhotoViewer(urls, initialIndex, productName, source=null) {
  const dialog = document.createElement("dialog");
  dialog.className = "product-photo-dialog";
  const close = element("button", "Close photo viewer", "photo-dialog-close");
  close.type = "button";
  const image = element("img", null, "photo-dialog-image");
  image.alt = productName;
  const counter = element("span", "", "photo-counter");
  const nav = element("div", null, "product-gallery-nav");
  const previous = element("button", "Previous photo");
  const next = element("button", "Next photo");
  const count=source?.count??urls.length;
  const loader=source?productPhotoLoader(source):null;
  let index = initialIndex;
  function update() {
    if(loader) loader.load(image,index); else image.src = urls[index];
    image.alt = productName + ", photo " + (index + 1) + " of " + count;
    counter.textContent = "Photo " + (index + 1) + " of " + count;
    previous.disabled = count < 2;
    next.disabled = count < 2;
  }
  previous.type = next.type = "button";
  previous.onclick = () => { index = (index + count - 1) % count; update(); };
  next.onclick = () => { index = (index + 1) % count; update(); };
  close.onclick = () => dialog.close();
  nav.append(previous, counter, next);
  dialog.append(close, image, nav);
  restrictSalesPhoto(dialog);
  if(loader) dialog.append(loader.retry);
  dialog.onclose = () => dialog.remove();
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") previous.click();
    if (event.key === "ArrowRight") next.click();
  });
  document.body.append(dialog);
  update();
  dialog.showModal();
}

function renderProductPhoto(card, product) {
  const source=productPhotoSource(product);
  const loader=productPhotoLoader(source);
  const gallery=element("div",null,"product-gallery");
  if(!source.count){
    gallery.append(element("div","No product photo","photo-empty"));
    card.append(gallery);
    return;
  }
  let currentIndex=0;
  const main=element("button",null,"product-gallery-main");
  main.type="button";
  main.title="Open photo gallery";
  const photo=element("img",null,"product-photo");
  photo.alt=product.name;
  photo.loading="lazy";
  photo.referrerPolicy="no-referrer";
  main.append(photo);
  restrictSalesPhoto(main);
  main.onclick=()=>openProductPhotoViewer([],currentIndex,product.name,source);
  const strip=element("div",null,"product-gallery-thumbnails");
  const thumbs=[];
  if(source.count>1)for(let index=0;index<source.count;index++){
    const thumb=element("button",null,"product-gallery-thumb");
    thumb.type="button";
    thumb.setAttribute("aria-label","View photo "+(index+1)+" of "+source.count);
    const image=element("img");
    image.alt=product.name+" photo "+(index+1);
    image.loading="lazy";
    image.referrerPolicy="no-referrer";
    thumb.append(image);
    restrictSalesPhoto(thumb);
    thumb.onclick=()=>select(index);
    loader.load(image,index);
    strip.append(thumb);
    thumbs.push(thumb);
  }
  const counter=element("span","","photo-counter");
  const nav=element("div",null,"product-gallery-nav");
  const previous=element("button","Previous photo");
  const next=element("button","Next photo");
  previous.type=next.type="button";
  previous.disabled=next.disabled=source.count<2;
  previous.onclick=()=>select((currentIndex+source.count-1)%source.count);
  next.onclick=()=>select((currentIndex+1)%source.count);
  nav.append(previous,counter,next);
  gallery.append(main,nav,strip,loader.retry);
  card.append(gallery);
  function select(index) {
    currentIndex=index;
    loader.load(photo,index);
    thumbs.forEach((thumb,i)=>thumb.setAttribute("aria-pressed",String(i===index)));
    counter.textContent="Photo "+(index+1)+" of "+source.count;
  }
  select(0);
}

function renderEditProductPhotos(product) {
  const container=$("existing-product-photos");
  container.replaceChildren();
  const source=productPhotoSource(product);
  const loader=productPhotoLoader(source);
  container.classList.remove("hide");
  editingProductSnapshot=product;
  const paths=photoList(product.image_urls);
  container.append(element("strong","Current product photos ("+(paths.length-removedProductPhotos.size)+")"));
  const grid=element("div",null,"edit-product-photo-grid");
  for(let index=0;index<source.count;index++){
    const button=element("button",null,"edit-product-photo");
    button.type="button";
    button.title="Open existing photo "+(index+1);
    const image=element("img");
    image.alt=product.name+", current photo "+(index+1);
    image.loading="lazy";
    image.referrerPolicy="no-referrer";
    loader.load(image,index);
    button.append(image);
    button.onclick=()=>openProductPhotoViewer([],index,product.name,source);
    const wrap=element("div",null,"edit-product-photo-tile");
    // Never offer removal against a mismatched public/private gallery.
    const path=paths.length===source.count?paths[index]:null;
    const removing=removedProductPhotos.has(path);
    if(removing)wrap.classList.add("photo-pending-removal");
    wrap.append(button);
    if(path&&["owner","manager"].includes(staffRole)){
      const remove=element("button",removing?"Undo removal":"Remove photo","photo-remove");
      remove.type="button";
      remove.disabled=productSaving;
      remove.setAttribute("aria-label",(removing?"Undo removal of photo ":"Remove photo ")+(index+1));
      remove.onclick=()=>{
        if(removedProductPhotos.has(path))removedProductPhotos.delete(path);
        else removedProductPhotos.add(path);
        renderEditProductPhotos(product);
      };
      wrap.append(remove);
    }
    grid.append(wrap);
  }
  container.append(grid,loader.retry,element("p","Changes to existing photos take effect only when you save the draft. New files are added to the remaining photos.","muted"));
}

let productPage = 1;
let productSearch = "";
let productRequest = 0;
async function showProducts() {
  const request = ++productRequest;
  const params = new URLSearchParams({page:String(productPage),q:productSearch,filter:$("product-filter").value,category:$("product-category").value});
  const data = await api("products&"+params);
  if (request !== productRequest) return;
  if (!Number.isInteger(data.page)) throw Error("Product search is unavailable.");
  if (!data.products.length && productPage > 1) {
    productPage = 1;
    return showProducts();
  }
  $("rc").textContent = data.draft_count;
  $("review-detail").textContent = "Catalogue drafts";
  const categorySelect=$("product-category"), selected=categorySelect.value;
  if(Array.isArray(data.category_counts)){
    categorySelect.replaceChildren(new Option("All categories ("+data.total_count+")","all"));
    for(const {category,total} of data.category_counts){
      const label=({bed:"Beds",sofa:"Sofas",chair:"Chairs"})[category]||titleCase(category);
      categorySelect.add(new Option(label+" ("+total+")",category));
    }
    categorySelect.value=Array.from(categorySelect.options).some(o=>o.value===selected)?selected:"all";
    $("product-counts").textContent=data.total_count+" products in catalogue · "+data.matched_count+" matching · Showing "+(data.products.length?((data.page-1)*24+1):0)+"–"+((data.page-1)*24+data.products.length);
  }else $("product-counts").textContent="Showing "+data.products.length+" products";
  $("product-page-label").textContent = "Page "+data.page+(Number.isInteger(data.matched_count)?" of "+Math.max(1,Math.ceil(data.matched_count/24)):"");
  $("product-prev").disabled = data.page <= 1;
  $("product-next").disabled = !data.has_more;
  $("product-pages").classList.toggle("hide", data.page <= 1 && !data.has_more);
  $("productlist").replaceChildren();
  for (const product of data.products) {
    const card = element("article", null, "item");
    renderProductPhoto(card, product);
    card.append(
      element("h3", product.name),
      element("p", product.category || "Uncategorised", "muted"),
    );
    if (product.description) card.append(element("p", product.description));
    card.append(
      details([
        ["Starting price", money(product.starting_price_kes)],
        ["Availability", staffRole==="sales"?"Design reference, confirm with showroom":titleCase(product.availability)],
      ]),
      ...(staffRole==="sales"?[]:[pill(product.catalog_approved ? "approved" : "draft")]),
    );
    if (
      !product.catalog_approved &&
      (staffRole === "owner" ||
        (staffRole === "manager" &&
          product.id === "0e1e127c-480c-4c4c-99b8-f0347ae203f5"))
    ) {
      const approve = element(
        "button",
        staffRole === "manager"
          ? "Confirm Winnie approval (test sofa)"
          : "Approve for AI",
      );
      approve.onclick = async () => {
        if(productSaving)return;
        if (
          !confirm(
            "Approve this product, price and photographs for customer-facing AI use?",
          )
        )
          return;
        approve.disabled = true;
        try {
          await api("approve_product", {
            product_id: product.id,
            owner_confirmed: staffRole === "manager",
          });
          $("status").textContent = "Product approved.";
          await showProducts();
        } catch (error) {
          showError(error);
        } finally {
          approve.disabled = false;
        }
      };
      card.append(document.createElement("br"), approve);
    } else card.append(document.createElement("br"));
    if(staffRole==="sales"){$("productlist").append(card);continue;}
    const edit = element("button", "Edit");
    edit.onclick = () => {
      if(productSaving)return;
      if((pendingProductPhotos.length||removedProductPhotos.size)&&!confirm("Discard unsaved photo changes?"))return;
      resetProductForm();
      editingProductId = product.id;
      editingProductVersion=product.version??null;
      $("pname").value = product.name;
      $("pcategory").value = product.category || "";
      $("pdescription").value = product.description || "";
      $("pprice").value = product.starting_price_kes ?? "";
      $("pavail").value = product.availability;
      $("product-form-title").textContent = "Edit " + product.name;
      renderEditProductPhotos(product);
      $("cancel-product-edit").classList.remove("hide");
      $("pname").focus();
    };
    card.append(edit);
    $("productlist").append(card);
  }
  if (!data.products.length)
    $("productlist").append(element("p", "No matching products.", "muted"));
}
$("product-search-form").addEventListener("submit", event => {
  event.preventDefault();
  productSearch = $("product-search").value.trim();
  productPage = 1;
  void showProducts().catch(showError);
});
for(const id of ["product-filter","product-category"]){
  $(id).addEventListener("change", () => {
    productPage = 1;
    void showProducts().catch(showError);
  });
}
for (const [id,delta] of [["product-prev",-1],["product-next",1]]) {
  $(id).addEventListener("click", () => {
    productPage += delta;
    $("product-prev").disabled = $("product-next").disabled = true;
    void showProducts().catch(error => {
      productPage -= delta;
      $("product-prev").disabled = productPage <= 1;
      $("product-next").disabled = false;
      showError(error);
    });
  });
}
function readyPhotoPicker(container) {
  let pending=0;
  const staged=[];
  const previews=element("div",null,"showroom-gallery");
  const tools=element("div",null,"showroom-actions");
  function control(capture) {
    const input=document.createElement("input");
    input.type="file";
    input.accept="image/*";
    input.hidden=true;
    input.multiple=!capture;
    if(capture) input.setAttribute("capture","environment");
    const choose=element("button",capture?"Take Photo":"Upload Photos");
    choose.type="button";
    choose.onclick=()=>input.click();
    input.onchange=async()=>{
      const files=[...input.files];
      input.value="";
      pending++;
      try {
        for(const source of files) {
          const file=await preparePhoto(source);
          const item={id:crypto.randomUUID(),file};
          staged.push(item);
          const wrap=element("div");
          const thumbnail=element("img",null,"showroom-photo");
          thumbnail.alt="Stock photo preview";
          const url=URL.createObjectURL(file);
          thumbnail.onload=thumbnail.onerror=()=>URL.revokeObjectURL(url);
          thumbnail.src=url;
          const remove=element("button","Remove");
          remove.type="button";
          remove.onclick=()=>{staged.splice(staged.indexOf(item),1);wrap.remove();};
          wrap.append(thumbnail,remove);
          previews.append(wrap);
        }
      } catch(error){showError(error);}
      finally{pending--;}
    };
    tools.append(input,choose);
  }
  control(true);
  control(false);
  container.append(tools,previews);
  return {
    get busy(){return pending>0;},
    async save(id){
      for(const {id:attachment,file} of staged){
        const form=new FormData();
        form.append("attachment",attachment);
        form.append("photo",file);
        await api("showroom_stock_upload&"+new URLSearchParams({id}),form);
      }
      staged.length=0;
      previews.replaceChildren();
    }
  };
}

function readyPhotoPanel(card,record) {
  const gallery=element("div",null,"showroom-gallery");
  const text=element("p");
  const query="showroom_stock_media&"+new URLSearchParams({id:record.id});
  const reload=async()=>{
    try {
      const {photos}=await api(query);
      gallery.replaceChildren();
      text.textContent="";
      photos.forEach((url,index)=>{
        const open=element("button");
        open.type="button";
        const thumbnail=element("img",null,"showroom-photo");
        thumbnail.alt=record.name+" photo "+(index+1);
        thumbnail.loading="lazy";
        thumbnail.src=url;
        thumbnail.onerror=()=>{text.textContent="Some previews expired. Refresh photos to retry.";};
        open.onclick=async()=>{
          try {
            const fresh=await api(query);
            if(fresh.photos.length) openProductPhotoViewer(fresh.photos,Math.min(index,fresh.photos.length-1),record.name);
          } catch(error){showError(error);}
        };
        open.append(thumbnail);
        restrictSalesPhoto(open);
        gallery.append(open);
      });
    } catch(error){text.textContent=error.message;}
  };
  const refreshPhotos=element("button","Refresh photos");
  refreshPhotos.type="button";
  let stockObserver=null;
  refreshPhotos.onclick=()=>{stockObserver?.disconnect(); return reload();};
  card.append(gallery,text,refreshPhotos);
  refreshPhotos.hidden=!record.photo_count;
  if(record.photo_count && "IntersectionObserver" in window){
    stockObserver=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){stockObserver.disconnect(); void reload();}
    },{rootMargin:"0px"});
    stockObserver.observe(refreshPhotos);
  }
  if(staffRole==="sales")return;
  const edit=element("details");
  edit.append(element("summary","Add stock photos"));
  const picker=readyPhotoPicker(edit);
  const save=element("button","Save photos");
  save.type="button";
  save.onclick=async()=>{
    if(picker.busy){text.textContent="Wait for the previews to finish.";return;}
    save.disabled=true;
    try {
      await picker.save(record.id);
      refreshPhotos.hidden=false;
      await reload();
      text.textContent="Stock photos saved.";
    } catch(error){text.textContent=error.message+" Select Save photos again to retry.";}
    finally{save.disabled=false;}
  };
  edit.append(save);
  card.append(edit);
}

async function showReadyMades() {
  const { ready_mades: records } = await api("ready_mades");
  $("ready-list").replaceChildren();
  if(staffRole==="sales"){
    for(const record of records){
      const card=element("article",null,"item sales-stock-card");
      card.append(element("h3",record.name),pill(record.status),details([["Stock code",record.item_code],["Colour",record.colour],["Price",money(record.selling_price_kes)]]));
      if(record.photo_count)readyPhotoPanel(card,record);
      if(record.status==="Available"){
        const order=element("button","Create order for this item","primary");
        order.type="button";order.onclick=()=>{selectTab("orders");void showroom.newOrder(record);};
        card.append(order);
      }else card.append(element("p","Reserved. Ask the manager before accepting an order.","muted"));
      $("ready-list").append(card);
    }
    if(!records.length)$("ready-list").append(element("p","No showroom items are currently available.","muted"));
    return;
  }
  for (const record of records) {
    const card = element("article", null, "item");
    const test = record.source === "dashboard_pilot_test";
    card.append(
      element("h3", (record.item_code || "Stock code pending") + " · " + record.name),
      pill(record.status),
    );
    if (test) card.append(element("p", "Historical pilot item", "muted"));
    card.append(details([
      ["Stock code", record.item_code],
      ["Colour", record.colour],
      ["Selling price", money(record.selling_price_kes)],
      ["Date added", displayDate(record.date_added)],
      ["Date sold", displayDate(record.date_sold)],
      ["Reservation reference", record.reservation_reference],
      ["Airtable ID", record.airtable_record_id],
    ]));
    if(showroomOrdersEnabled && !test) readyPhotoPanel(card,record);
    if (record.status === "Sold") {
      card.append(element("p", "Sold items are locked. Corrections require a separate authorized process.", "muted"));
      $("ready-list").append(card);
      continue;
    }
    const panel = element("div", null, "ready-stock-controls");
    const label = element("label", "Change this individual item’s status");
    const select = element("select");
    const options = {
      Available: ["Reserved","Sold","Unavailable"],
      Reserved: ["Sold","Available","Unavailable"],
      Unavailable: ["Available"],
    };
    select.append(element("option", "Choose next status"));
    select.options[0].value = "";
    for (const status of options[record.status] || []) {
      const option = element("option", status);
      option.value = status;
      select.append(option);
    }
    label.append(select);
    const paymentCheck = element("label", null, "ready-payment-check");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.style.width = "auto";
    paymentCheck.append(check, document.createTextNode("Winnie has checked the payment or approved reservation evidence"));
    const reference = element("input");
    reference.placeholder = "Order or customer reference";
    reference.maxLength = 180;
    reference.setAttribute("aria-label","Order or customer reference");
    const reason = element("textarea");
    reason.placeholder = "Reason for releasing this reservation";
    reason.setAttribute("aria-label","Reason for stock status change");
    const soldLabel = element("label","Date sold");
    const soldDate = element("input");
    soldDate.type = "date";
    soldLabel.append(soldDate);
    const saleConfirmation = element("label",null,"ready-sale-check");
    const soldCheck = document.createElement("input");
    soldCheck.type = "checkbox";
    soldCheck.style.width = "auto";
    saleConfirmation.append(soldCheck,document.createTextNode("Confirm this exact physical item was sold"));
    const save = element("button","Save stock change");
    save.type = "button";
    function updateFields() {
      const target = select.value;
      paymentCheck.classList.toggle("hide",target !== "Reserved");
      reference.classList.toggle("hide",!(target === "Reserved" || target === "Sold"));
      soldLabel.classList.toggle("hide",target !== "Sold");
      saleConfirmation.classList.toggle("hide",target !== "Sold");
      reason.classList.toggle("hide",!(record.status === "Reserved" && target === "Available"));
      save.disabled = !target;
    }
    select.onchange = updateFields;
    save.onclick = async () => {
      const status = select.value;
      if (!status) return;
      if (status === "Reserved" && (!check.checked || reference.value.trim().length < 3)) {
        $("status").textContent = "Winnie must confirm the payment check and enter a reference.";
        return;
      }
      if (status === "Sold" && (!soldCheck.checked || !soldDate.value || (record.status === "Available" && reference.value.trim().length < 3))) {
        $("status").textContent = "Confirm this exact sale, its date and a reference for a direct sale.";
        return;
      }
      if (record.status === "Reserved" && status === "Available" && reason.value.trim().length < 5) {
        $("status").textContent = "Enter the reason for releasing this reservation.";
        return;
      }
      if (!confirm("Change only " + (record.item_code || record.name) + " from " + record.status + " to " + status + "? No Excel or customer notification will run.")) return;
      save.disabled = true;
      try {
        const result = await api("update_ready_made", {
          id: record.id,
          expected_status: record.status,
          expected_updated_at: record.updated_at,
          status,
          date_sold: soldDate.value || null,
          reservation_reference: reference.value,
          payment_confirmed: check.checked,
          sale_confirmed: soldCheck.checked,
          reason: reason.value,
        });
        $("status").textContent = "Saved " + result.item_code + " as " + result.status + " in Supabase. Excel remains on hold.";
        await showReadyMades();
      } catch (error) {
        showError(error);
        await showReadyMades();
      } finally {
        save.disabled = false;
      }
    };
    panel.append(label,paymentCheck,reference,soldLabel,saleConfirmation,reason,save);
    updateFields();
    card.append(panel);
    $("ready-list").append(card);
  }
  if (!records.length) $("ready-list").append(element("p","No ready-made inventory imported yet. Create one marked pilot test item below.","muted"));
}

let editingCustomer = null;
let editingDraftOrder = null;

function resetCustomerEditor() {
  editingCustomer = null;
  $("customer-form").reset();
  $("customer-form-title").textContent = "Add customer";
  $("cancel-customer-edit").classList.add("hide");
}
function resetOrderEditor() {
  editingDraftOrder = null;
  $("order-draft-form").reset();
  $("order-form-title").textContent = "Create order draft";
  $("cancel-order-edit").classList.add("hide");
}
function fillSelect(select, records, label, chosen) {
  select.replaceChildren();
  const first = element("option",label);
  first.value = "";
  select.append(first);
  for (const record of records) {
    const option = element("option",record.name);
    option.value = record.id;
    select.append(option);
  }
  if (chosen) select.value = chosen;
}
async function loadOrderFormOptions() {
  if (!["owner","manager"].includes(staffRole)) {
    $("order-draft-form").classList.add("hide");
    return;
  }
  $("order-draft-form").classList.remove("hide");
  const [customerData,productData] = await Promise.all([api("customers_leads"),api("products")]);
  const chosenCustomer = $("order-customer").value;
  const chosenProduct = $("order-product").value;
  fillSelect($("order-customer"),(customerData.customers||[]).map(x=>({id:x.id,name:x.full_name+(x.phone ? " ("+x.phone+")" : "")})),"Choose a saved customer",chosenCustomer);
  fillSelect($("order-product"),(productData.products||[]).map(x=>({id:x.id,name:x.name})),"No product selected",chosenProduct);
}
async function showOrders() {
  // The Orders total comes from overview (all order types); this list only shows legacy untyped orders.
  const data = await api("orders");
  $("orders-list").replaceChildren();
  for (const order of data.orders) {
    const card = element("article",null,"item");
    card.append(element("h3",order.external_order_id || "Order "+order.id.slice(0,8)),pill(order.status),
      details([
        ["Customer",order.customer_name || "Legacy customer link not available"],
        ["Proposed / agreed price",money(order.total_price_kes,"Not set")],
        ["Verified payments",money(order.verified_payments_kes,"Unavailable")],
        ["Outstanding balance",money(order.balance_kes,"Unknown")],
        ["Delivery date",displayDate(order.delivery_date)],
        ["Requirements",order.customer_specifications?.notes]
      ]));
    if (order.status === "draft" && ["owner","manager"].includes(staffRole) && order.customer_id) {
      const edit=element("button","Edit draft");
      edit.type="button";
      edit.onclick=async()=>{
        await loadOrderFormOptions();
        editingDraftOrder={id:order.id,updated_at:order.updated_at};
        $("order-customer").value=order.customer_id;
        $("order-product").value=order.product_id||"";
        $("order-total").value=order.total_price_kes??"";
        $("order-specification").value=order.customer_specifications?.notes || "";
        $("order-form-title").textContent="Edit order draft";
        $("cancel-order-edit").classList.remove("hide");
        $("order-customer").focus();
      };
      card.append(edit);
      const confirmOrder = element("button","Confirm order");
      confirmOrder.type="button";
      confirmOrder.className="order-confirm-action";
      confirmOrder.onclick=async()=>{
        if (!order.customer_id || !(Number(order.total_price_kes)>0) ||
            (!order.product_id && String(order.customer_specifications?.notes||"").trim().length<10)) {
          $("status").textContent="Before confirmation, save a customer, a positive agreed price and a product or meaningful furniture requirements.";
          return;
        }
        if (!confirm("Confirm "+(order.external_order_id||"this draft order")+" for "+order.customer_name+" at "+money(order.total_price_kes)+"? This does NOT verify payment, reserve furniture, send a message or generate a receipt.")) return;
        confirmOrder.disabled=true;
        try{
          const result=await api("confirm_order",{id:order.id,expected_updated_at:order.updated_at,confirm_details:true});
          $("status").textContent="Confirmed "+result.external_order_id+" in Supabase. Payments, receipts and notifications remain separate.";
          await showOrders();
        }catch(e){showError(e);await showOrders();}
        finally{confirmOrder.disabled=false;}
      };
      const cancelOrder = element("button","Cancel draft");
      cancelOrder.type="button";
      cancelOrder.onclick=async()=>{
        const reason=prompt("Reason for cancelling this draft (5-400 characters):");
        if(reason===null)return;
        if(reason.trim().length<5 || reason.trim().length>400) {
          $("status").textContent="Provide a cancellation reason between 5 and 400 characters.";
          return;
        }
        if(!confirm("Cancel this DRAFT order only? This will not alter payments, stock or Excel."))return;
        cancelOrder.disabled=true;
        try{
          await api("cancel_order_draft",{id:order.id,expected_updated_at:order.updated_at,reason:reason.trim()});
          $("status").textContent="Draft cancelled in Supabase. No external sync was triggered.";
          await showOrders();
        }catch(e){showError(e);await showOrders();}
        finally{cancelOrder.disabled=false;}
      };
      card.append(confirmOrder,cancelOrder);
    }
    $("orders-list").append(card);
  }
  if (!data.orders.length)
    $("orders-list").append(element("p","No orders in Supabase. Historical orders remain in Airtable.","muted"));
  await loadOrderFormOptions();
}

$("cancel-customer-edit").onclick=resetCustomerEditor;
$("cancel-order-edit").onclick=resetOrderEditor;
$("customer-form").onsubmit=async (event)=>{
  event.preventDefault();
  const save=event.currentTarget.querySelector('button[type="submit"]');
  save.disabled=true;
  try {
    const payload={full_name:$("customer-name").value,phone:$("customer-phone").value,email:$("customer-email").value,notes:$("customer-notes").value};
    if (editingCustomer) {
      payload.id=editingCustomer.id;
      payload.expected_updated_at=editingCustomer.updated_at;
    }
    await api(editingCustomer?"update_customer":"create_customer",payload);
    resetCustomerEditor();
    $("status").textContent="Customer saved in Supabase. No message or Excel update was triggered.";
    await showOperationsSection("customers_leads");
    await loadOrderFormOptions();
  } catch (e) { showError(e); }
  finally {save.disabled=false;}
};
$("order-draft-form").onsubmit=async (event)=>{
  event.preventDefault();
  const save=event.currentTarget.querySelector('button[type="submit"]');
  save.disabled=true;
  try {
    const payload={customer_id:$("order-customer").value,product_id:$("order-product").value || null,
      quoted_total_kes:$("order-total").value || null,specification:$("order-specification").value};
    if (editingDraftOrder) {
      payload.id=editingDraftOrder.id;
      payload.expected_updated_at=editingDraftOrder.updated_at;
    }
    await api(editingDraftOrder?"update_order_draft":"create_order_draft",payload);
    resetOrderEditor();
    $("status").textContent="Draft order saved in Supabase. No payment, receipt, stock reservation or notification was triggered.";
    await showOrders();
  } catch (e) {showError(e);}
  finally {save.disabled=false;}
};

const operationsViews = {
  customers_leads: {
    action: "customers_leads",
    key: "records",
    heading: (x) => x.customer_name || "Unnamed enquiry",
    fields: (x) => [["Phone",x.phone_e164],["Stage",x.stage],["Source",x.source],["Assigned to",x.assigned_to],["Received",displayDate(x.created_at)]],
    summary: "No customer leads have been recorded in Supabase. Airtable's Clients, Leads and interaction history have not been migrated."
  },
  payments_receipts: {
    action: "payments_receipts",
    special: "finance",
    summary: "No payment or receipt records are currently present in Supabase. Historical Airtable amounts are not verified transactions."
  },
  production: {
    action: "production",
    key: "records",
    heading: (x) => x.step_name || "Production step",
    fields: (x) => [["Order",x.external_order_id || x.order_id],["Status",x.status],["Target date",displayDate(x.target_date)],["Completed",displayDate(x.completed_at)],["Notes",x.notes]],
    summary: "No production steps are recorded in Supabase. The Airtable production structure has not been migrated."
  },
  fundi_management: {
    action: "fundi_management",
    key: "records",
    heading: (x) => x.worker_name || "Fundi assignment",
    fields: (x) => [["Order",x.external_order_id || x.order_id],["Responsibility",x.role],["Production step",x.step_name],["Status",x.status],["Notes",x.notes]],
    summary: "No fundi assignments exist yet in Supabase. Payment details are restricted pending approval."
  },
  deliveries: {
    action: "deliveries",
    key: "records",
    heading: (x) => x.external_order_id || "Order scheduled for delivery",
    fields: (x) => [["Order status",x.status],["Expected delivery",displayDate(x.delivery_date)]],
    summary: "No Supabase orders currently have scheduled delivery dates. A dedicated delivery and dispatch module still needs approved business rules."
  },
  materials_inventory: {
    action: "materials_inventory",
    key: "records",
    heading: (x) => x.name || "Material",
    fields: () => [],
    summary: "Not configured: Woodland has historical Airtable materials and recipes, but the Supabase material master, stock ledger and approved costing rules are not built."
  }
};

async function loadPaymentOrderOptions() {
  if(!["owner","manager","accounts"].includes(staffRole))return;
  const data=await api("orders");
  const select=$("payment-order");
  const selected=select.value;
  fillSelect(select,(data.orders||[]).filter(x=>x.status==="confirmed").map(x=>({
    id:x.id,name:(x.external_order_id||x.id.slice(0,8))+" · "+(x.customer_name||"Customer")+" · "+money(x.total_price_kes)
  })),"Choose confirmed order",selected);
}
$("payment-form").onsubmit=async event=>{
  event.preventDefault();
  const button=event.currentTarget.querySelector('button[type="submit"]');
  button.disabled=true;
  try{
    const payload={
      order_id:$("payment-order").value,
      reference:$("payment-ref").value,
      method:$("payment-method").value,
      amount_kes:$("payment-amount").value,
      payment_date:$("payment-date").value,
      notes:$("payment-notes").value
    };
    if(!confirm("Submit "+money(payload.amount_kes)+" as a PENDING payment for review? It will NOT reduce the order balance until verified."))return;
    await api("submit_payment",payload);
    $("payment-form").reset();
    $("status").textContent="Payment submitted as pending. The order balance has not changed.";
    await showOperationsSection("payments_receipts");
  }catch(error){showError(error);}
  finally{button.disabled=false;}
};

async function operationalTrackingForm(id, target, fundis=[]) {
  const fundi=id==="fundi_management";
  const {orders,steps}=await api("operations_order_options&mode="+(fundi?"fundi":"delivery"));
  if(!orders.length)return;
  const form=element("form",null,"item");
  const order=element("select");
  order.required=true;
  fillSelect(order,orders,"Choose an order");
  const worker=element("select");
  worker.required=true;
  if(fundi)fillSelect(worker,fundis.filter(f=>f.active),"Choose a registered fundi");
  const responsibility=element("input");
  responsibility.required=true;
  responsibility.maxLength=200;
  const step=element("select");
  const date=element("input");
  date.type="datetime-local";
  date.required=true;
  const field=(text,control,key)=>{
    const holder=element("div");
    const label=element("label",text);
    control.id=id+"-"+key;
    label.htmlFor=control.id;
    holder.append(label,control);
    return holder;
  };
  form.append(element("h3",fundi?"Assign fundi":"Schedule delivery"),field("Order",order,"order"));
  if(fundi){
    const available=()=>fillSelect(step,steps.filter(row=>row.order_id===order.value),"No linked production step");
    order.addEventListener("change",available);
    available();
    form.append(field("Registered fundi",worker,"worker"),field("Production responsibility",responsibility,"responsibility"),field("Production step",step,"step"));
  }else{
    form.append(field("Delivery date and time (Nairobi)",date,"date"));
  }
  const save=element("button",fundi?"Save assignment":"Save delivery");
  save.type="submit";
  form.append(save);
  const requestId=crypto.randomUUID();
  form.onsubmit=async event=>{
    event.preventDefault();
    if(save.disabled)return;
    const selected=orders.find(row=>row.id===order.value);
    if(!selected)return;
    save.disabled=true;
    try{
      await api(fundi?"assign_fundi":"schedule_order_delivery",fundi
        ? {order_id:selected.id,request_id:requestId,fundi_id:worker.value,responsibility:responsibility.value,step_id:step.value||null}
        : {order_id:selected.id,version:selected.version,scheduled_at:date.value+"+03:00"});
      $("status").textContent=fundi?"Fundi assignment recorded.":"Delivery scheduled.";
      await showOperationsSection(id);
    }catch(error){showError(error);save.disabled=false;}
  };
  target.prepend(form);
}

async function showOperationsSection(id) {
  const config = operationsViews[id];
  if (!config) return;
  const target = $(id + "-list");
  if (!target) return;
  target.replaceChildren(element("p","Loading current Supabase records…","muted"));
  try {
    const data = await api(config.action);
    target.replaceChildren();
    if (data.mode === "not_configured") {
      target.append(element("p",data.reason || config.summary,"alert"));
      return;
    }
    if(data.operations_write_enabled && (id==="fundi_management"||id==="deliveries")){
      await operationalTrackingForm(id,target,data.fundis||[]);
    }
    if(id==="fundi_management"&&data.operations_write_enabled){
      const fundis=data.fundis||[];
      const registration=element("form",null,"item");
      registration.append(element("h3","Register fundi"));
      const name=element("input"),specialty=element("input"),phone=element("input");
      name.required=specialty.required=true;name.maxLength=160;specialty.maxLength=200;phone.maxLength=40;phone.type="tel";
      for(const [label,control] of [["Full name",name],["Specialization",specialty],["Phone (optional)",phone]]){
        const holder=element("label",label);holder.append(control);registration.append(holder);
      }
      const save=element("button","Register fundi");save.type="submit";registration.append(save);
      const requestId=crypto.randomUUID();
      registration.onsubmit=async event=>{
        event.preventDefault();if(save.disabled)return;save.disabled=true;
        try{await api("register_fundi",{request_id:requestId,name:name.value,specialization:specialty.value,phone:phone.value});$("status").textContent="Fundi registered.";await showOperationsSection(id);}
        catch(error){showError(error);save.disabled=false;}
      };
      if(["owner","manager"].includes(staffRole))target.prepend(registration);
      target.append(element("h3","Registered fundis ("+fundis.length+" shown)"));
      if(!fundis.length)target.append(element("p","Register a fundi before assigning work.","muted"));
      for(const fundi of fundis){
        const card=element("article",null,"item");
        card.append(element("h3",fundi.name),details([["Specialization",fundi.specialization],["Phone",fundi.phone],["Active assignments",fundi.active_jobs],["Completed jobs",fundi.completed_jobs]]));
        target.append(card);
      }
      target.append(element("h3","Assignment history"));
      for(const job of data.records||[]){
        const card=element("article",null,"item");
        card.append(element("h3",job.worker_name),pill(job.status),details(config.fields(job)));
        const next={assigned:"in_progress",in_progress:"completed"}[job.status];
        if(next&&["owner","manager"].includes(staffRole)){
          const advance=element("button",next==="in_progress"?"Start work":"Mark completed");advance.type="button";
          advance.onclick=async()=>{if(!confirm("Update this assignment status?"))return;advance.disabled=true;
            try{await api("update_fundi_assignment_status",{assignment_id:job.id,expected:job.status,status:next});$("status").textContent="Assignment updated.";await showOperationsSection(id);}
            catch(error){showError(error);advance.disabled=false;}
          };card.append(advance);
        }
        target.append(card);
      }
      if(!(data.records||[]).length)target.append(element("p","No fundi assignments yet.","muted"));
      return;
    }
    if(id==="materials_inventory"){
      const materials=data.records||[],recipes=data.recipes||[],movements=data.movements||[];
      target.append(element("p","Historical Airtable stock is not current stock. Verify physical quantities before recording movements. Automatic deductions remain disabled.","alert"));
      target.append(element("h3",materials.length+" materials · "+materials.filter(m=>m.current_stock===null).length+" unverified · "+materials.filter(m=>m.stock_status==="low_stock").length+" low stock"));
      const form=element("form",null,"item"),name=element("input"),category=element("input"),unit=element("input"),min=element("input");
      let editing=null,requestId=crypto.randomUUID();
      name.required=category.required=unit.required=min.required=true;name.maxLength=160;category.maxLength=100;unit.maxLength=40;min.type="number";min.min="0";min.max="1000000000";min.step="any";
      const heading=element("h3","Register material");form.append(heading);
      for(const [label,control] of [["Material name",name],["Category",category],["Unit",unit],["Reorder level",min]]){
        const holder=element("label",label);holder.append(control);form.append(holder);
      }
      const save=element("button","Save material"),cancel=element("button","Cancel edit");save.type="submit";cancel.type="button";cancel.hidden=true;form.append(save,cancel);
      cancel.onclick=()=>{editing=null;requestId=crypto.randomUUID();form.reset();unit.readOnly=false;heading.textContent="Register material";cancel.hidden=true;};
      form.onsubmit=async event=>{event.preventDefault();if(save.disabled)return;save.disabled=true;
        try{await api("save_material",{request_id:requestId,material_id:editing,name:name.value,category:category.value,unit:unit.value,reorder_level:Number(min.value)});$("status").textContent="Material saved.";await showOperationsSection(id);}
        catch(error){showError(error);save.disabled=false;}
      };
      target.append(form);
      for(const m of materials){
        const card=element("article",null,"item");
        card.append(element("h3",m.name),pill(m.stock_status),details([["Category",m.category],["Unit",m.unit],["Historical stock",m.historical_stock??"Not recorded"],["Verified stock",m.current_stock??"Not verified"],["Reorder level",m.reorder_level],["Last physical count",displayDate(m.stock_verified_at)]]));
        const edit=element("button","Edit material");edit.type="button";
        edit.onclick=()=>{editing=m.id;requestId=crypto.randomUUID();name.value=m.name;category.value=m.category;unit.value=m.unit;unit.readOnly=true;min.value=m.reorder_level;heading.textContent="Edit "+m.name;cancel.hidden=false;name.focus();};
        const move=element("form",null,"item"),kind=element("select"),qty=element("input"),reason=element("input");
        const choices=m.current_stock===null?[["opening","Verify opening stock"]]:[["received","Receive stock"],["consumed","Record consumption"],["adjustment","Adjust to physical count"]];
        for(const [value,label] of choices){const option=element("option",label);option.value=value;kind.append(option);}
        qty.type="number";qty.min="0";qty.max="1000000000";qty.step="any";qty.required=true;reason.required=true;reason.minLength=3;reason.maxLength=500;
        for(const [label,control] of [["Movement",kind],["Quantity ("+m.unit+")",qty],["Reason / reference",reason]]){const holder=element("label",label);holder.append(control);move.append(holder);}
        const submit=element("button","Record stock movement");submit.type="submit";move.append(submit);
        const movementId=crypto.randomUUID();
        move.onsubmit=async event=>{event.preventDefault();if(submit.disabled)return;if(!confirm("Record this stock movement for "+m.name+"?"))return;submit.disabled=true;
          try{await api("record_material_movement",{request_id:movementId,material_id:m.id,kind:kind.value,amount:Number(qty.value),expected_stock:m.current_stock===null?null:Number(m.current_stock),reason:reason.value});$("status").textContent="Stock movement recorded.";await showOperationsSection(id);}
          catch(error){showError(error);submit.disabled=false;}
        };
        card.append(edit,move);target.append(card);
      }
      target.append(element("h3","Original product recipes ("+recipes.length+")"),element("p","Review only. Catalogue mapping and approval are pending. No stock deductions use these recipes.","muted"));
      const filter=element("select"),recipeList=element("div");
      const all=element("option","All original product names");all.value="";filter.append(all);
      for(const product of [...new Set(recipes.map(r=>r.original_product_name).filter(Boolean))].sort()){const opt=element("option",product);opt.value=product;filter.append(opt);}
      function renderRecipes(){recipeList.replaceChildren();for(const r of recipes.filter(r=>!filter.value||r.original_product_name===filter.value)){const card=element("article",null,"item");card.append(element("h3",r.original_product_name||"Unnamed recipe"),details([["Material",r.material_name||"Missing / ambiguous"],["Quantity",r.quantity_required??"Not recorded"],["Unit",r.unit],["Review",r.review_status]]));recipeList.append(card);}}
      filter.onchange=renderRecipes;target.append(filter,recipeList);renderRecipes();
      target.append(element("h3","Recent stock movements (up to 200)"));
      if(!movements.length)target.append(element("p","No verified stock movements yet.","muted"));
      for(const m of movements){const card=element("article",null,"item");card.append(element("h3",m.material_name+" · "+m.movement_type),details([["Quantity change",m.quantity_delta],["Balance",m.balance_after],["Unit",m.unit],["Reason",m.reason],["Recorded by",m.recorded_by],["Date",displayDate(m.created_at)]]));target.append(card);}
      return;
    }
    if (id === "customers_leads") {
      const customers=data.customers || [];
      const leads=data.records || [];
      $("customer-form").classList.toggle("hide",!["owner","manager"].includes(staffRole));
      target.append(element("h3","Customers ("+customers.length+" shown)"));
      if (!customers.length) target.append(element("p","No direct customers saved yet. Add one using the form.","muted"));
      for (const customer of customers) {
        const card=element("article",null,"item");
        card.append(element("h3",customer.full_name),details([["Phone",customer.phone],["Email",customer.email],["Notes",customer.notes],["Source",customer.source]]));
        if (["owner","manager"].includes(staffRole)) {
          const edit=element("button","Edit customer");
          edit.type="button";
          edit.onclick=()=>{
            editingCustomer={id:customer.id,updated_at:customer.updated_at};
            $("customer-name").value=customer.full_name||"";
            $("customer-phone").value=customer.phone||"";
            $("customer-email").value=customer.email||"";
            $("customer-notes").value=customer.notes||"";
            $("customer-form-title").textContent="Edit customer";
            $("cancel-customer-edit").classList.remove("hide");
            $("customer-name").focus();
          };
          card.append(edit);
        }
        target.append(card);
      }
      target.append(element("h3","WhatsApp leads ("+leads.length+" shown)"));
      if (!leads.length) target.append(element("p","No WhatsApp leads in Supabase.","muted"));
      for (const lead of leads) {
        const card=element("article",null,"item");
        card.append(element("h3",lead.customer_name||"Unnamed enquiry"),
          details([["Phone",lead.phone_e164],["Stage",lead.stage],["Source",lead.source],["Assigned to",lead.assigned_to],["First message",lead.first_message]]));
        if (lead.customer_id) {
          card.append(element("p","Linked to customer","muted"));
        } else if (data.lead_conversion_enabled && ["owner","manager"].includes(staffRole)) {
          const convert=element("button","Convert to customer");
          convert.type="button";
          convert.disabled=!lead.phone_e164;
          convert.onclick=async()=>{
            if(!confirm("Link this lead to the matching customer or create a new customer record?"))return;
            convert.disabled=true;
            try {
              await api("convert_lead",{lead_id:lead.id});
              $("status").textContent="Lead linked to customer.";
              await showOperationsSection("customers_leads");
            } catch(error) {
              showError(error);
              convert.disabled=false;
            }
          };
          card.append(convert);
        }
        target.append(card);
      }
      return;
    }
    if (config.special === "finance") {
      const canSubmit = !phase2FinanceEnabled && ["owner","manager","accounts"].includes(staffRole);
      const canReview = !phase2FinanceEnabled && ["owner","accounts"].includes(staffRole);
      $("payment-form").classList.toggle("hide",!canSubmit);
      if(canSubmit)await loadPaymentOrderOptions();
      target.append(element("h3","Payment records ("+(data.payments||[]).length+" shown)"));
      if (!(data.payments||[]).length) target.append(element("p","No payment records yet in Supabase. Do not enter real payments unless Accounts has reviewed the workflow.","muted"));
      for (const p of data.payments || []) {
        const card=element("article",null,"item");
        card.append(element("h3",p.external_payment_reference||"Payment"),pill(p.verification_status),
          details([["Order",p.external_order_id||p.order_id],["Amount",money(p.amount_kes)],["Method",p.payment_method],
            ["Paid date",displayDate(p.payment_date)],["Notes",p.notes],["Reviewed",displayDate(p.verified_at)]]));
        if(canReview && p.verification_status==="pending") {
          const verify=element("button","Verify payment"),reject=element("button","Reject payment");
          verify.type="button";reject.type="button";
          const review=async decision=>{
            const reason=prompt(decision==="verified"?"Describe the independent payment evidence you checked (5-500 characters):":"Enter the rejection reason (5-500 characters):");
            if(reason===null)return;
            if(reason.trim().length<5||reason.trim().length>500){$("status").textContent="Enter a review reason between 5 and 500 characters.";return;}
            if(!confirm(decision==="verified"?"Confirm payment "+p.external_payment_reference+" for "+money(p.amount_kes)+" has been independently verified? This changes the order balance.":"Reject this pending payment?"))return;
            verify.disabled=reject.disabled=true;
            try{
              await api("review_payment",{payment_id:p.id,decision,reason:reason.trim(),review_confirmed:true});
              $("status").textContent="Payment "+decision+" in Supabase. No receipt or message was issued.";
              await showOperationsSection("payments_receipts");await showOrders();
            }catch(e){showError(e);await showOperationsSection("payments_receipts");}
          };
          verify.onclick=()=>void review("verified");reject.onclick=()=>void review("rejected");
          card.append(verify,reject);
        }
        if(canReview && p.verification_status==="verified") {
          const request=element("button","Request receipt draft");
          request.type="button";
          request.onclick=async()=>{
            if(!confirm("Create one internal, unissued receipt draft for "+p.external_payment_reference+"? No document or customer message will be generated."))return;
            request.disabled=true;
            try{await api("request_receipt",{payment_id:p.id});$("status").textContent="Internal receipt draft requested. Not issued or sent.";await showOperationsSection("payments_receipts");}
            catch(e){showError(e);await showOperationsSection("payments_receipts");}
          };
          card.append(request);
        }
        target.append(card);
      }
      target.append(element("h3","Receipt requests ("+(data.receipts||[]).length+" shown)"));
      if(!(data.receipts||[]).length)target.append(element("p","No receipt requests yet. Automated document generation remains disabled.","muted"));
      for(const receipt of data.receipts||[]){
        const card=element("article",null,"item");
        card.append(element("h3",receipt.receipt_number||"Unissued receipt draft"),pill(receipt.status),
          details([["Order",receipt.external_order_id||receipt.order_id],["Status",receipt.status],["Created",displayDate(receipt.created_at)],["Generated",displayDate(receipt.generated_at)]]));
        target.append(card);
      }
    } else {
      const records = data[config.key] || [];
      if (!records.length) {
        target.append(element("p",config.summary,"muted"));
      } else {
        target.append(element("p",records.length+" record(s) in the latest Supabase results. Historical Airtable records are excluded.","muted"));
        for (const record of records) {
          const card = element("article",null,"item");
          card.append(element("h3",config.heading(record)),details(config.fields(record)));
          target.append(card);
        }
      }
    }
  } catch (error) {
    target.replaceChildren(element("p",error.message || "Could not load this section.","alert"));
  }
}

async function showWorkflowStatus() {
  const {
    actions,
    events,
    provider_delivery_enabled: enabled,
  } = await api("workflow_status");
  $("provider-status").textContent =
    enabled === false
      ? "Live provider delivery is disabled."
      : "Provider delivery status is unavailable.";
  const eventList = $("event-summary");
  eventList.replaceChildren();
  for (const event of events || []) {
    const item = element("li");
    item.append(
      pill(event.status),
      document.createTextNode("  " + event.total + " event(s)"),
    );
    eventList.append(item);
  }
  if (!eventList.children.length)
    eventList.append(element("li", "No business events recorded.", "muted"));
  $("workflow-list").replaceChildren();
  const groups = new Map();
  for (const action of actions) {
    if (!groups.has(action.action_type)) groups.set(action.action_type, []);
    groups.get(action.action_type).push(action);
  }
  for (const [type, entries] of groups) {
    const card = element("article", null, "item");
    card.append(element("h3", titleCase(type)));
    for (const action of entries) {
      const row = element("p");
      row.append(
        pill(action.status),
        document.createTextNode("  " + action.total + " action(s)"),
      );
      card.append(row);
    }
    $("workflow-list").append(card);
  }
  if (!actions.length)
    $("workflow-list").append(
      element("p", "No business actions recorded yet.", "muted"),
    );
}
const readyCreatePhotos=readyPhotoPicker($("ready-create-photos"));
let readyCreateRequest=crypto.randomUUID();
let savedStock=null;
$("ready-form").onsubmit = async (e) => {
  e.preventDefault();
  if(staffRole==="sales")return;
  const submit = e.currentTarget.querySelector("[type=submit]");
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    const payload = {
      name: $("ready-name").value,
      colour: $("ready-colour").value,
      selling_price_kes: $("ready-price").value || null,
      status: "Available",
      date_added: $("ready-date-added").value || null,
      request_id:readyCreateRequest,
    };
    if(readyCreatePhotos.busy){$("status").textContent="Wait for the previews to finish.";return;}
    savedStock ??= await api("create_ready_made",payload);
    await readyCreatePhotos.save(savedStock.id);
    e.target.reset();
    $("status").textContent="Created stock item "+savedStock.item_code+".";
    savedStock=null;
    readyCreateRequest=crypto.randomUUID();
    await showReadyMades();
  } catch (e) {
    $("status").textContent = savedStock?"Stock item saved. "+e.message+" Submit again to retry the photos.":e.message;
  } finally {
    submit.disabled = false;
  }
};
function setDrawer(open, restoreFocus = true) {
  $("sidebar").classList.toggle("is-open", open);
  $("nav-backdrop").classList.toggle("hide", !open);
  $("nav-open").setAttribute("aria-expanded", String(open));
  if (open) document.querySelector("nav button.on")?.focus();
  else if (restoreFocus) $("nav-open").focus();
}

async function showLegacyOrders() {
  $("showroom-legacy").open = true;
  await showOrders();
}

let receiptSearchVersion=0;
async function searchIssuedReceipts() {
  const version=++receiptSearchVersion;
  const target=$("phase2-receipt-results");
  target.replaceChildren(element("p","Loading receipts…"));
  try {
    const {receipts}=await api("phase2_receipts&"+new URLSearchParams({q:$("phase2-receipt-query").value}));
    if(version!==receiptSearchVersion)return;
    target.replaceChildren();
    if(!receipts.length)target.append(element("p","No matching showroom receipts."));
    for(const receipt of receipts){
      const card=element("article",null,"item");
      card.append(element("h4",receipt.receipt_number),details([
        ["Customer",receipt.customer],["Order",receipt.external_order_id],["Amount",money(receipt.amount_kes)],
        ["Issued",displayDate(receipt.generated_at)],["WhatsApp",receipt.delivery_state||"Not sent"]
      ]));
      const download=element("button","Download receipt PDF");
      download.onclick=async()=>{try{const {url}=await api("phase2_download&"+new URLSearchParams({id:receipt.id}));const a=element("a");a.href=url;a.target="_blank";a.rel="noopener";a.click();}catch(error){alert(error.message);}};
      card.append(download);
      if(receipt.corrected_copy){
        const corrected=element("button","Download corrected receipt");
        corrected.onclick=async()=>{try{const {url}=await api("phase2_corrected_download&"+new URLSearchParams({id:receipt.id}));const a=element("a");a.href=url;a.target="_blank";a.rel="noopener";a.click();}catch(error){alert(error.message);}};
        card.append(element("p","Corrected copy: "+receipt.current_customer),corrected);
      }
      if(!receipt.corrected_copy&&receipt.current_customer&&receipt.current_customer!==receipt.customer){
        card.append(element("p","Saved name: "+receipt.current_customer));
        const correct=element("button","Correct receipt name");
        correct.onclick=async()=>{
          if(!confirm("Correct "+receipt.receipt_number+" from "+receipt.customer+" to "+receipt.current_customer+"? No payment or receipt number will change. The corrected PDF can be downloaded and forwarded manually."))return;
          correct.disabled=true;
          try{await api("phase2_correct_name&"+new URLSearchParams({id:receipt.id}),{previous_name:receipt.customer,current_name:receipt.current_customer});await searchIssuedReceipts();alert("Corrected receipt ready. Download the PDF and forward it to the customer.");}catch(error){alert(error.message);correct.disabled=false;}
        };
        card.append(correct);
      }
      target.append(card);
    }
  } catch(error) {
    if(version===receiptSearchVersion)target.replaceChildren(element("p",error.message));
  }
}
$("phase2-receipt-search").onsubmit=event=>{event.preventDefault();void searchIssuedReceipts();};

function selectTab(tab) {
  if(staffRole==="sales"&&!salesTabs.has(tab))return;
  if(tab==="finances" && (!["owner","manager"].includes(staffRole)||!financeFoundationEnabled))return;
  if(tab!=="finances")financeUI.leave();
  for (const button of document.querySelectorAll("nav button")) {
    const active = button.dataset.tab === tab;
    button.classList.toggle("on", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  for (const panel of document.querySelectorAll(".tab"))
    panel.classList.toggle("hide", panel.id !== tab);
  $("status").textContent = "";
  if (tab === "orders") void showroom.refresh();
  if (tab === "finances") void financeUI.open();
  if (tab === "ready_mades" && staffRole==="sales")void showReadyMades();
  if (tab === "settings" && staffRole==="owner")void loadSalesProfiles();
  if (tab === "payments_receipts") {
    const enabled=phase2FinanceEnabled && ["owner","manager"].includes(staffRole);
    $("phase2-receipts").classList.toggle("hide",!enabled);
    $("legacy-finance-instructions").classList.toggle("hide",phase2FinanceEnabled);
    if(enabled)void searchIssuedReceipts();
  }
  if (operationsViews[tab]) void showOperationsSection(tab);
  if ($("sidebar").classList.contains("is-open")) setDrawer(false);
  window.scrollTo(0, 0);
}

const financeUI=bindFinance({api,canAccess:()=>["owner","manager"].includes(staffRole)&&financeFoundationEnabled,isOwner:()=>staffRole==="owner"});
for (const button of document.querySelectorAll("nav button"))
  button.onclick = () => selectTab(button.dataset.tab);
const showroom = bindShowroom({ api, money, showLegacyOrders, isEnabled: () => showroomOrdersEnabled, financeEnabled: () => showroomManualPaymentsEnabled, role:()=>staffRole });
for (const id of ["all-attention", "open-conversations", "notifications"])
  $(id).onclick = () => selectTab("handoffs");
$("nav-open").onclick = () =>
  setDrawer(!$("sidebar").classList.contains("is-open"));
$("nav-backdrop").onclick = () => setDrawer(false);
window.matchMedia("(max-width: 800px)").addEventListener("change", (event) => {
  if (!event.matches) setDrawer(false, false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && $("sidebar").classList.contains("is-open"))
    setDrawer(false);
});
for (const button of document.querySelectorAll(".segments button")) {
  button.onclick = () => {
    conversationFilter = button.dataset.state;
    for (const segment of document.querySelectorAll(".segments button")) {
      segment.setAttribute("aria-pressed", String(segment === button));
    }
    if (!$("handofflist").querySelector(".alert")) renderConversationPreview();
  };
}
$("cancel-product-edit").onclick = resetProductForm;
function togglePassword(id, button) {
  const input = $(id);
  const visible = input.type === "text";
  input.type = visible ? "password" : "text";
  $(button).textContent = visible ? "Show" : "Hide";
  $(button).setAttribute("aria-pressed", String(!visible));
}
$("toggle-password").onclick = () =>
  togglePassword("password", "toggle-password");
$("toggle-new-password").onclick = () =>
  togglePassword("new-password", "toggle-new-password");
$("forgot-password").onclick = async () => {
  const email = $("email").value.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    $("authmsg").textContent = "Enter your registered email address first.";
    return;
  }
  $("authmsg").textContent = "Requesting a password reset email…";
  try {
    const { error } = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: location.origin + "/staff.html",
    });
    $("authmsg").textContent = error
      ? "Unable to request reset: " + error.message
      : "If this email has an account, a password reset link will arrive in your inbox. Check Spam too.";
  } catch (e) {
    $("authmsg").textContent = "Reset request failed. Please try again.";
  }
};
const hash = new URLSearchParams(location.hash.slice(1));
const query = new URLSearchParams(location.search);
if (hash.has("error") || query.has("error")) {
  $("authmsg").textContent = "Sign-in link failed. Return to your sign-in method and try again.";
}
if (hash.get("type") === "recovery")
  $("recovery-panel").classList.remove("hide");
sb.auth.onAuthStateChange((event,session) => {
  if(session && activeStaffUserId && session.user?.id!==activeStaffUserId)showSignIn("Staff account changed. Checking access.");
  if (event==="SIGNED_OUT" && $("recovery-panel").classList.contains("hide")) {
    showSignIn("Sign in again to continue.");
  }
  if (session && (event==="INITIAL_SESSION" || event==="SIGNED_IN") &&
      $("recovery-panel").classList.contains("hide") && $("app").classList.contains("hide")) {
    // Run outside the auth callback so SDK session calls can acquire its lock.
    setTimeout(()=>{
      if ($("recovery-panel").classList.contains("hide") && $("app").classList.contains("hide")) void refresh();
    },0);
  }
  if (event === "PASSWORD_RECOVERY") {
    financeFoundationEnabled=false;
    financeUI.reset();
    $("app").classList.add("hide");
    $("login").classList.remove("hide");
    $("recovery-panel").classList.remove("hide");
    $("authmsg").textContent =
      "Recovery verified. Choose your new password below.";
  }
});
$("save-new-password").onclick = async () => {
  const password = $("new-password").value;
  if (password.length < 12) {
    $("recovery-status").textContent = "Please use at least 12 characters.";
    return;
  }
  const { error } = await sb.auth.updateUser({ password });
  if (error) {
    $("recovery-status").textContent = error.message;
    return;
  }
  $("recovery-status").textContent = "Password updated. You may now sign in.";
  $("recovery-panel").classList.add("hide");
  $("new-password").value = "";
  await sb.auth.signOut();
  $("authmsg").textContent =
    "Your password was changed. Sign in using your new password.";
};
$("signin").onclick = async () => {
  const { error } = await sb.auth.signInWithPassword({
    email: $("email").value,
    password: $("password").value,
  });
  if (error) {
    $("authmsg").textContent = error.message;
    return;
  }
};
$("signin-google").onclick = async () => {
  const button = $("signin-google");
  button.disabled = true;
  $("authmsg").textContent = "";
  try {
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: new URL("/staff.html", location.origin).href,
        queryParams: { prompt: "select_account" },
      },
    });
    if (error) throw error;
  } catch {
    $("authmsg").textContent = "Unable to start Google sign-in. Try again or sign in with your password.";
    button.disabled = false;
  }
};
$("register").onclick = async () => {
  const email = $("email").value.trim().toLowerCase(),
    password = $("password").value;
  if (!email || password.length < 12) {
    $("authmsg").textContent =
      "Enter your approved staff email and a password of at least 12 characters.";
    return;
  }
  const { error } = await sb.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: location.origin },
  });
  $("authmsg").textContent = error
    ? error.message
    : "Registration requested. Check your email for a verification link, then return here and sign in. If you already have an account, use Sign in.";
};
$("logout").onclick = async () => {
  await sb.auth.signOut();
  location.reload();
};
$("resume-ai").onclick = async () => {
  if (!current || current.control_state !== "human_handling") return;
  if (
    !confirm(
      "Have you finished speaking with this customer on WhatsApp? Resume AI for this conversation?",
    )
  )
    return;
  const btn = $("resume-ai");
  btn.disabled = true;
  try {
    const r = await api("resume_ai", {
      conversation_id: current.conversation_id,
      notes: $("handoff-notes").value,
    });
    $("status").textContent = r.pilot_active
      ? "Human handoff closed. AI resumed for the active pilot session."
      : "Human handoff closed. AI marked ready, but normal replies remain disabled unless a pilot session is active.";
    $("replybox").classList.add("hide");
    current = null;
    conversationRequest++;
    $("messages").replaceChildren();
    $("chatname").textContent = "Select a customer";
    await showHandoffs();
    await refresh();
  } catch (e) {
    $("status").textContent = e.message;
  } finally {
    btn.disabled = false;
  }
};
$("addproduct").onsubmit = async (event) => {
  event.preventDefault();
  if(staffRole==="sales")return;
  const form = event.currentTarget;
  const submit = form.querySelector("[type=submit]");
  if (productSaving) return;
  const removalPaths=[...removedProductPhotos];
  const payload = {
    name: $("pname").value,
    category: $("pcategory").value,
    description: $("pdescription").value,
    starting_price_kes: $("pprice").value || null,
    availability: $("pavail").value,
  };
  if(editingProductId){
    payload.product_id=editingProductId;
    payload.expected_version=editingProductVersion;
    payload.remove_photo_paths=removalPaths;
  }
  productSaving=true;
  submit.disabled=true;
  $("cancel-product-edit").disabled=true;
  $("pphotos").disabled=true;
  if(editingProductSnapshot)renderEditProductPhotos(editingProductSnapshot);
  renderPendingProductPhotos();
  let saved=null,uploaded=0;
  try {
    saved=await api(editingProductId?"update_product":"create_product",payload);
    editingProductId=saved.id;
    editingProductVersion=saved.version;
    removedProductPhotos.clear();
    for(const item of [...pendingProductPhotos]){
      try{
        item.error="";
        item.prepared??=await preparePhoto(item.original);
        const result=await uploadPhoto(saved.id,item.prepared);
        editingProductVersion=result.version;
        pendingProductPhotos.splice(pendingProductPhotos.indexOf(item),1);
        uploaded++;
      }catch(error){item.error=error.message||"Upload failed";}
      renderPendingProductPhotos();
    }
    if(pendingProductPhotos.length){
      $("product-form-title").textContent="Edit "+payload.name;
      $("cancel-product-edit").classList.remove("hide");
      const {product}=await api("product_detail&"+new URLSearchParams({id:saved.id}));
      editingProductVersion=product.version;
      renderEditProductPhotos(product);
      $("status").textContent="Draft saved. "+uploaded+" photo(s) added; "+pendingProductPhotos.length+" failed. Review the failed files and save again to retry.";
    } else {
      resetProductForm();
      $("status").textContent="Product draft saved. "+uploaded+" photo(s) added; "+removalPaths.length+" removed. Review and approve before AI visibility.";
    }
    await showProducts();
  }catch(error){
    if(saved){
      $("product-form-title").textContent="Edit "+payload.name;
      $("cancel-product-edit").classList.remove("hide");
      editingProductSnapshot=null;
      $("existing-product-photos").replaceChildren(element("p","Reopen the product to refresh saved photos.","muted"));
      $("status").textContent="Draft saved. "+error.message+" Reopen the product if its photos cannot be refreshed.";
    }else showError(error);
  }finally{
    productSaving=false;
    submit.disabled=false;
    $("cancel-product-edit").disabled=false;
    $("pphotos").disabled=false;
    if(editingProductSnapshot)renderEditProductPhotos(editingProductSnapshot);
    renderPendingProductPhotos();
  }
};

// Tell people when a newer dashboard is published; never reloads by itself.
watchForUpdates({ currentVersion: new URL(import.meta.url).searchParams.get("v") });
