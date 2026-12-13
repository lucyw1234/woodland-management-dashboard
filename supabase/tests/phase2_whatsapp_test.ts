import { recipientNumber, sendReceiptDocument } from "../functions/woodland-management/phase2.ts";

Deno.test("Evolution document and conservative outcome classification", async () => {
  const original=globalThis.fetch;
  Deno.env.set("WOODLAND_EVOLUTION_URL","https://test.invalid");
  Deno.env.set("WOODLAND_EVOLUTION_KEY","synthetic");
  const bytes=new TextEncoder().encode("%PDF-synthetic");
  const number="TEST-WDL-RCP-000001";
  const recipient=recipientNumber("0755 555 010");
  let requests=0;
  try {
    for (const [status,body,expected] of [
      [201,{status:"PENDING",key:{id:"test-message"}},"accepted"],
      [422,{message:"Invalid recipient"},"failed"],
      [503,{message:"Unavailable"},"unknown"],
      [201,{},"unknown"],
    ] as const) {
      globalThis.fetch=async (input,init)=>{
        requests++;
        if (String(input)!=="https://test.invalid/message/sendMedia/Woodland") throw Error("Wrong endpoint");
        const payload=JSON.parse(String(init?.body));
        if (payload.number!=="254755555010" || payload.mediatype!=="document" || payload.mimetype!=="application/pdf"
          || payload.fileName!=="Woodland-Receipt-"+number+".pdf" || atob(payload.media)!=="%PDF-synthetic") throw Error("Wrong payload");
        return Response.json(body,{status});
      };
      const result=await sendReceiptDocument(bytes,number,recipient,"Fictional QA");
      if (result.state!==expected) throw Error("Wrong status "+String(status));
      if ((result.messageId==="test-message")!==(expected==="accepted")) throw Error("Wrong message ID");
    }
    if (requests!==4) throw Error("Unexpected retry");
  } finally {
    globalThis.fetch=original;
    Deno.env.delete("WOODLAND_EVOLUTION_URL");
    Deno.env.delete("WOODLAND_EVOLUTION_KEY");
  }
});
