import { fetchDrivePhoto } from "../functions/woodland-product-import/drive.ts";
const folder="approved_folder_test", id="selected_file_test", other="outside_folder_test";
const item={id,name:"Owner's sofa.jpg",mimeType:"image/jpeg",size:"3",trashed:false,capabilities:{canDownload:true}};
async function check(meta: Record<string,unknown>, pages: Response[], expected: string[]) {
  const original=globalThis.fetch;
  const calls:string[]=[];
  globalThis.fetch=async input=>{
    const url=new URL(String(input));
    if(url.searchParams.has("alt")){calls.push("download");return new Response(new Uint8Array([255,216,255]));}
    if(url.pathname.endsWith("/"+id)){calls.push("metadata");return Response.json(meta);}
    if(url.pathname.endsWith("/"+folder)){
      calls.push("folder");
      return Response.json({id:folder,mimeType:"application/vnd.google-apps.folder"});
    }
    calls.push(url.searchParams.has("pageToken")?"next":"list");
    if(url.searchParams.get("q")!=="'"+folder+"' in parents and trashed = false and name = 'Owner\\'s sofa.jpg'")throw Error("Query mismatch");
    return pages.shift() ?? new Response(null,{status:500});
  };
  try{
    let success=false;
    try{success=(await fetchDrivePhoto(id,folder,"synthetic",new AbortController().signal)).mime==="image/jpeg";}
    catch(error){if(!(error instanceof Error)||!error.message.includes("inside the approved folder"))throw error;}
    if(success!==expected.includes("download") || JSON.stringify(calls)!==JSON.stringify(expected))throw Error("Unexpected membership result or requests");
  }finally{globalThis.fetch=original;}
}
Deno.test("explicit approved parent",()=>check({...item,parents:[folder]},[],["metadata","download"]));
Deno.test("omitted parent, exact child on subsequent page",()=>check(item,[Response.json({files:[{id:other}],nextPageToken:"2"}),Response.json({files:[{id}]})],["metadata","folder","list","next","download"]));
Deno.test("explicit outside, empty or null parent fails closed",async()=>{
  for(const parents of [[other],[],null])await check({...item,parents},[],["metadata"]);
});
Deno.test("listing same name without exact ID denies access",()=>check(item,[Response.json({files:[{id:other}]})],["metadata","folder","list"]));
Deno.test("failed, malformed and incomplete listings deny access",async()=>{
  for(const page of [new Response(null,{status:403}),new Response("invalid"),Response.json({incompleteSearch:true,files:[{id}]})]){
    await check(item,[page],["metadata","folder","list"]);
  }
});
Deno.test("download capability required before membership fallback",()=>check({...item,capabilities:{canDownload:false}},[],["metadata"]));