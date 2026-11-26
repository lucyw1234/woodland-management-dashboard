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

Deno.test("isolated hosted showroom flow with manager and owner sessions", async () => {
  const edge = new URL(required("WOODLAND_QA_EDGE_URL"));
  const expectedStorage = new URL(required("WOODLAND_QA_SUPABASE_URL"));
  if (edge.protocol !== "https:" || expectedStorage.protocol !== "https:" ||
      production.has(edge.hostname) || production.has(expectedStorage.hostname) ||
      edge.origin !== expectedStorage.origin ||
      edge.pathname !== "/functions/v1/woodland-management") {
    throw Error("Use the Edge Function directly on the isolated Supabase QA project");
  }

  const manager = required("WOODLAND_QA_MANAGER_TOKEN");
  const owner = required("WOODLAND_QA_OWNER_TOKEN");
  const call = async (action: string, token: string | null, data?: object, id?: string, expected = 200) => {
    const url = new URL(edge);
    url.searchParams.set("action", action);
    if (id) url.searchParams.set("id", id);
    const headers = new Headers(token ? { Authorization: "Bearer " + token } : {});
    if (data && !(data instanceof FormData)) headers.set("Content-Type", "application/json");
    const response = await fetch(url, {
      method: data ? "POST" : "GET",
      headers,
      body: data instanceof FormData ? data : data ? JSON.stringify(data) : undefined,
    });
    assertEquals(response.status, expected, action);
    return response;
  };
  const checkPrivate = async (url: string, bucket: string, contentType: string) => {
    const signed = new URL(url);
    assertEquals(signed.origin, expectedStorage.origin);
    assert(signed.pathname.startsWith("/storage/v1/object/sign/" + bucket + "/"));
    const publicUrl = new URL(signed);
    publicUrl.pathname = publicUrl.pathname.replace("/object/sign/", "/object/public/");
    publicUrl.search = "";
    const plain = await fetch(publicUrl);
    assert(!plain.ok, "Storage object was publicly readable");
    await plain.body?.cancel();
    const permitted = await fetch(signed);
    assertEquals(permitted.status, 200);
    assert(permitted.headers.get("Content-Type")?.startsWith(contentType));
    return new Uint8Array(await permitted.arrayBuffer());
  };
  const detail = async (id: string) => await (await call("showroom_order", manager, undefined, id)).json();

  await call("showroom_staff", null, undefined, undefined, 401);
  assertEquals((await (await call("overview", manager)).json()).role, "manager");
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

  for (const kind of ["inspiration", "fabric"]) {
    const attachment = crypto.randomUUID();
    const form = new FormData();
    form.append("kind", kind);
    form.append("attachment", attachment);
    form.append("photo", new File([fixturePhoto], "qa.png", { type: "image/png" }));
    await call("showroom_upload", manager, form, id);
    await call("showroom_photo", null, undefined, attachment, 401);
    const {url} = await (await call("showroom_photo", manager, undefined, attachment)).json();
    assertEquals(await checkPrivate(url, "woodland-order-photos", "image/png"), fixturePhoto);
  }
  await call("showroom_save", manager, {id, operation:"confirm", version:edited.version});
  await call("submit_payment", manager, {
    order_id:id, reference:qa, method:"Cash", amount_kes:250, payment_date:new Intl.DateTimeFormat("sv-SE",{timeZone:"Africa/Nairobi"}).format(new Date()),
  });
  let result = await detail(id);
  const [payment] = result.payments;
  const review = {payment_id:payment.id, decision:"verified", reason:"QA fixture verified", review_confirmed:true};
  assertEquals(payment.verification_status, "pending");
  assertEquals(Number(result.order.balance_kes), 1050.51);
  await call("review_payment", manager, review, undefined, 403);
  await call("review_payment", owner, review);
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
  await call("showroom_receipt_generate", owner, {}, receipt, 409);
  await call("showroom_receipt_approve", owner, {}, receipt);
  await call("showroom_receipt_generate", manager, {}, receipt, 403);
  await call("showroom_receipt_generate", owner, {}, receipt);
  await call("showroom_receipt_generate", owner, {}, receipt, 409);
  await call("showroom_receipt_document", null, undefined, receipt, 401);
  const {url} = await (await call("showroom_receipt_document", manager, undefined, receipt)).json();
  const pdf = await checkPrivate(url, "woodland-order-receipts", "application/pdf");
  assertEquals(new TextDecoder().decode(pdf.subarray(0, 5)), "%PDF-");
});
