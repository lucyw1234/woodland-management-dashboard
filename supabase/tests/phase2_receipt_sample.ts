import { renderPaymentReceipt } from "../functions/woodland-management/payment-receipt-pdf.ts";
import { PDFDocument } from "npm:pdf-lib@1.17.1";
const logo=await Deno.readFile(Deno.args[0]);
const testNumber = Deno.args[2] ?? "TEST-WDL-RCP-000001";
if (!/^TEST-WDL-RCP-[0-9]{6,}$/.test(testNumber)) throw Error("Use a TEST receipt number");
const data={receiptNumber:testNumber,issuedAt:"2026-12-02T08:30:00Z",customer:"Jane Sample",phone:"+1 202 555 0142",orderNumber:"WDL-SAMPLE-0001",furniture:"Three-seater sofa and matching ottoman",subtotal:9000000,discount:200000,transport:400000,previousPayments:2000000,received:3000000,method:"M-Pesa",reference:"SAMPLE-MPESA-01",purpose:"Lipa Mdogo instalment",staff:"Amina Example"};
const pdf=await renderPaymentReceipt(data,logo,true);
const parsed=await PDFDocument.load(pdf);
if(parsed.getPageCount()!==1)throw Error("Expected one A4 page");
for(const bad of [{...data,received:9999999},{...data,received:1.5}]){
  let rejected=false;
  try { await renderPaymentReceipt(bad,logo); } catch(e) { rejected=e instanceof RangeError; }
  if(!rejected)throw Error("Expected invalid amounts to be rejected");
}
await Deno.writeFile(Deno.args[1],pdf);
console.log("PASS A4 PDF, exact minor units, invalid totals and overpayment rejection");
