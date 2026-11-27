import { issueVerifiedShowroomReceipt, makeReceipt } from "../functions/woodland-management/receipts.ts";

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error("Unexpected receipt result");
}

Deno.test("auto-issues a private receipt after approval and reuses it on replay", async () => {
  let status = "draft";
  const actions: string[] = [];
  const query = async () => [{id:"receipt-a",status}];
  const act = async (action: string, id: string) => {
    equal(id,"receipt-a");
    actions.push(action);
    status = action.endsWith("approve") ? "approved" : "issued";
    return new Response(null,{status:200});
  };
  const owner = {id:"staff-a",role:"owner"};
  equal(await issueVerifiedShowroomReceipt("payment-a",owner,query,act),"issued");
  equal(await issueVerifiedShowroomReceipt("payment-a",owner,query,act),"issued");
  equal(actions,["showroom_receipt_approve","showroom_receipt_generate"]);
});

Deno.test("generation failure remains retryable, using the same approved receipt", async () => {
  let status = "approved";
  const ids: string[] = [];
  const query = async () => [{id:"receipt-b",status}];
  const act = async (action: string, id: string) => {
    equal(action,"showroom_receipt_generate");
    ids.push(id);
    status = status === "approved" ? "failed" : "issued";
    return new Response(null,{status:status === "failed" ? 502 : 200});
  };
  const owner = {id:"staff-a",role:"owner"};
  equal(await issueVerifiedShowroomReceipt("payment-b",owner,query,act),"failed");
  equal(await issueVerifiedShowroomReceipt("payment-b",owner,query,act),"issued");
  equal(ids,["receipt-b","receipt-b"]);
});

Deno.test("unpaid or ineligible orders and unauthorized staff cannot issue a receipt", async () => {
  const unexpected = async () => { throw Error("Unexpected call"); };
  equal(await issueVerifiedShowroomReceipt("payment-c",{id:"staff-b",role:"manager"},unexpected,unexpected),"unavailable");
  equal(await issueVerifiedShowroomReceipt("payment-c",{id:"staff-a",role:"owner"},async()=>[],unexpected),"unavailable");
});

Deno.test("overlapping calls honor the existing PDF claim", async () => {
  let reads = 0;
  const query = async () => [{id:"receipt-d",status:++reads===1?"generating":"issued"}];
  const act = async () => new Response(null,{status:409});
  equal(await issueVerifiedShowroomReceipt("payment-d",{id:"staff-a",role:"owner"},query,act),"issued");
});

Deno.test("existing renderer generates a PDF using the verified payment snapshot", async () => {
  const pdf = await makeReceipt("RCPT-QA",{
    order_number:"QA-1",customer:"Synthetic Customer",payment_date:"2026-11-27",
    amount:1000,reference:"QA PAYMENT 1",method:"Cash",furniture_price:3500,
    transport:"shared",transport_amount:1000,customer_transport:500,total_payable:4000,balance:3000,
  },"2026-11-27T09:00:00Z");
  equal(new TextDecoder().decode(pdf.subarray(0,5)),"%PDF-");
  if(pdf.length<500)throw Error("PDF is unexpectedly small");
});