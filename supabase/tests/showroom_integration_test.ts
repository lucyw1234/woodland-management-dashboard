import { assert, assertEquals } from "jsr:@std/assert@1.0.17";

const production = new Set([
  "xwhxvzlsawfktnezogng.supabase.co",
  "woodland-management-dashboard.vercel.app",
]);
const fixturePhoto = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPz8AAAAASUVORK5CYII="),
  (value) => value.charCodeAt(0),
);
const required = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw Error("Missing QA configuration: " + name);
  return value;
};

Deno.test("isolated showroom flow with manager and owner sessions", async () => {
  const edge = new URL(required("WOODLAND_QA_EDGE_URL"));
  const expectedStorage = new URL(required("WOODLAND_QA_SUPABASE_URL"));
  const local = Deno.env.get("WOODLAND_QA_ALLOW_LOOPBACK") === "1" &&
    edge.hostname === "127.0.0.1" && edge.protocol === "http:" && Boolean(edge.port);
  const hosted = edge.protocol === "https:" && !edge.port &&
    /^[a-z0-9]{20}\.supabase\.co$/.test(edge.hostname);
  if ((!local && !hosted) ||
      production.has(edge.hostname) || production.has(expectedStorage.hostname) ||
      edge.origin !== expectedStorage.origin ||
      edge.username || edge.password ||
      expectedStorage.username || expectedStorage.password ||
      edge.pathname !== "/functions/v1/woodland-management") {
    throw Error("Use the Edge Function directly on an isolated Supabase QA project or opted-in loopback stack");
  }

  const manager = required("WOODLAND_QA_MANAGER_TOKEN");
  const owner = required("WOODLAND_QA_OWNER_TOKEN");
  const ordersOff = Deno.env.get("WOODLAND_QA_ORDERS_OFF") === "1";
  const financeOff = ordersOff || Deno.env.get("WOODLAND_QA_FINANCE_OFF") === "1";
  const call = async (action: string, token: string | null, data?: object, id?: string, expected = 200, filters: Record<string,string> = {}) => {
    const url = new URL(edge);
    url.searchParams.set("action", action);
    if (id) url.searchParams.set("id", id);
    for (const [name, value] of Object.entries(filters)) url.searchParams.set(name, value);
    const headers = new Headers(token ? { Authorization: "Bearer " + token } : {});
    if (data && !(data instanceof FormData)) headers.set("Content-Type", "application/json");
    const response = await fetch(url, {
      method: data ? "POST" : "GET",
      redirect: "error",
      headers,
      body: data instanceof FormData ? data : data ? JSON.stringify(data) : undefined,
    });
    const bytes = await response.arrayBuffer();
    assertEquals(response.status, expected, action);
    return new Response(bytes.byteLength ? bytes : null, {
      status: response.status,
      headers: response.headers,
    });
  };
  const checkPrivate = async (url: string, bucket: string, contentType: string) => {
    const signed = new URL(url);
    assertEquals(signed.origin, expectedStorage.origin);
    assert(signed.pathname.startsWith("/storage/v1/object/sign/" + bucket + "/"));
    const publicUrl = new URL(signed);
    publicUrl.pathname = publicUrl.pathname.replace("/object/sign/", "/object/public/");
    publicUrl.search = "";
    const plain = await fetch(publicUrl, { redirect: "error" });
    assert(!plain.ok, "Storage object was publicly readable");
    await plain.body?.cancel();
    const permitted = await fetch(signed, { redirect: "error" });
    assertEquals(permitted.status, 200);
    assert(permitted.headers.get("Content-Type")?.startsWith(contentType));
    return new Uint8Array(await permitted.arrayBuffer());
  };
  const detail = async (id: string) => await (await call("showroom_order", manager, undefined, id)).json();

  await call("showroom_staff", null, undefined, undefined, 401);
  const managerOverview = await (await call("overview", manager)).json();
  assertEquals(managerOverview.role, "manager");
  assertEquals(managerOverview.showroom_enabled, !ordersOff);
  assertEquals(managerOverview.showroom_finance_enabled, !financeOff);
  if (ordersOff) {
    await call("orders", manager);
    await call("showroom_staff", manager, undefined, undefined, 503);
    await call("showroom_receipts", owner, undefined, undefined, 503);
    return;
  }
  assertEquals((await (await call("overview", owner)).json()).role, "owner");
  const {me} = await (await call("showroom_staff", manager)).json();
  const id = crypto.randomUUID();
  const qa = "QA " + id;
  const saved = await (await call("showroom_save", manager, {
    id, operation: "create", sales_type: "custom", customer_name: qa,
    customer_phone: "+120255501" + String(Math.floor(Math.random() * 100)).padStart(2, "0"),
    platform_source: "walk_in", served_by: me, showroom_product: qa,
    payment_arrangement: "installments", quoted_total_kes: 1000, transport_agreement: "shared",
    transport_amount_kes: 101.01, fabric_required: true, customer_specifications: {},
  })).json();
  const edited = await (await call("showroom_save", manager, {
    id, operation: "edit", version: saved.version, fabric_code: "QA-FABRIC",
  })).json();
  assertEquals((await detail(id)).order.fabric_code, "QA-FABRIC");

  const attachments = { inspiration: crypto.randomUUID(), fabric: crypto.randomUUID() };
  for (const kind of ["inspiration", "fabric"] as const) {
    const attachment = attachments[kind];
    const form = new FormData();
    form.append("kind", kind);
    form.append("attachment", attachment);
    form.append("photo", new File([fixturePhoto], "qa.png", { type: "image/png" }));
    await call("showroom_upload", manager, form, id);
    await call("showroom_photo", null, undefined, attachment, 401);
    const {url} = await (await call("showroom_photo", manager, undefined, attachment)).json();
    assertEquals(await checkPrivate(url, "woodland-order-photos", "image/png"), fixturePhoto);
  }
  const fabricQueue = async () => (await (await call(
    "showroom_orders", manager, undefined, undefined, 200, { view: "fabric", q: qa },
  )).json()).orders as { id: string; fabric_photo: string }[];
  assertEquals((await fabricQueue()).find(order => order.id === id)?.fabric_photo, attachments.fabric);
  const bought = await (await call("showroom_save", manager, {
    id, operation: "fabric_bought", version: edited.version,
  })).json();
  assertEquals((await detail(id)).order.fabric_bought, true);
  assert(!(await fabricQueue()).some(order => order.id === id), "Bought fabric stayed in the procurement queue");
  await call("showroom_save", manager, {id, operation:"confirm", version:bought.version});
  const step = await (await call("showroom_step", manager, {
    name: "QA frame assembly",
    status: "pending",
    staff: me,
  }, id)).json();
  const storedStep = (await detail(id)).steps.find((item: {id:string}) => item.id === step.id);
  assertEquals(storedStep?.step_name, "QA frame assembly");
  assertEquals(storedStep?.assigned_staff_id, me);
  const deposit = {
    order_id:id, reference:qa, method:"Cash", amount_kes:250,
    payment_date:new Intl.DateTimeFormat("sv-SE",{timeZone:"Africa/Nairobi"}).format(new Date()),
  };
  if (financeOff) {
    await call("orders", manager);
    await call("showroom_customers", manager, undefined, undefined, 200, {q:qa});
    await call("submit_payment", owner, deposit, undefined, 409);
    assertEquals((await detail(id)).payments.length, 0);
    for (const action of ["showroom_receipts","showroom_receipt_invoice","showroom_receipt_document"]) {
      await call(action, owner, undefined, id, 503);
    }
    for (const action of ["showroom_receipt_approve","showroom_receipt_generate"]) {
      await call(action, owner, {}, id, 503);
    }
    return;
  }
  await call("submit_payment", manager, deposit);
  let result = await detail(id);
  const [payment] = result.payments;
  const review = {payment_id:payment.id, decision:"verified", reason:"QA fixture verified", review_confirmed:true};
  assertEquals(payment.verification_status, "pending");
  assertEquals(Number(result.order.balance_kes), 1050.51);
  await call("review_payment", manager, review, undefined, 403);
  const accounts = Deno.env.get("WOODLAND_QA_ACCOUNTS_TOKEN");
  if (accounts) {
    await call("review_payment", accounts, review, undefined, 409);
    const legacyId = required("WOODLAND_QA_LEGACY_ORDER");
    await call("submit_payment", accounts, {...deposit, order_id:legacyId, reference:qa+" legacy"});
    const legacy = await (await call("payments_receipts", accounts)).json();
    const legacyPayment = legacy.payments.find((item: {order_id:string}) => item.order_id === legacyId);
    assert(legacyPayment);
    await call("review_payment", accounts, {...review, payment_id:legacyPayment.id});
    await call("request_receipt", accounts, {payment_id:legacyPayment.id});
  }
  const autoReceipt = Deno.env.get("WOODLAND_QA_AUTO_RECEIPT") === "1";
  const verification = await (await call("review_payment", owner, review)).json();
  if (autoReceipt) {
    assertEquals(verification.receipt_issued, true);
    assertEquals(verification.customer_notified, false);
    const retried = await (await call("review_payment", owner, review)).json();
    assertEquals(retried.receipt_status, "issued");
  }
  result = await detail(id);
  assertEquals(Number(result.order.balance_kes), 800.51);
  assertEquals(Number(result.order.total_payable_kes), 1050.51);
  assertEquals(Number(result.order.customer_transport_kes), 50.51);
  assertEquals(result.order.transport_agreement, "shared");
  const invoice = await call("showroom_receipt_invoice", manager, undefined, id);
  assert(invoice.headers.get("Content-Type")?.startsWith("application/pdf"));
  await invoice.body?.cancel();

  const receipt = result.payments[0].receipt_id;
  assert(receipt);
  await call("showroom_receipt_approve", manager, {}, receipt, 403);
  if (autoReceipt) {
    assertEquals(result.payments[0].receipt_status, "issued");
    assertEquals(result.payments[0].private_receipt_ready, true);
  } else {
    await call("showroom_receipt_generate", owner, {}, receipt, 409);
    await call("showroom_receipt_approve", owner, {}, receipt);
    await call("showroom_receipt_generate", manager, {}, receipt, 403);
    await call("showroom_receipt_generate", owner, {}, receipt);
  }
  await call("showroom_receipt_generate", owner, {}, receipt, 409);
  await call("showroom_receipt_document", null, undefined, receipt, 401);
  const {url} = await (await call("showroom_receipt_document", manager, undefined, receipt)).json();
  const pdf = await checkPrivate(url, "woodland-order-receipts", "application/pdf");
  assertEquals(new TextDecoder().decode(pdf.subarray(0, 5)), "%PDF-");
  const repeat = await (await call("showroom_receipt_document", owner, undefined, receipt)).json();
  assertEquals(new URL(repeat.url).pathname, new URL(url).pathname);
  assertEquals(await checkPrivate(repeat.url, "woodland-order-receipts", "application/pdf"), pdf);
});
