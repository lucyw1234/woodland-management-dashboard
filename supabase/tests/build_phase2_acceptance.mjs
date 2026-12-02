import {copyFile,mkdir,readFile,writeFile} from "node:fs/promises";
import {resolve} from "node:path";

const production="xwhxvzlsawfktnezogng";
const [ref,publicKey,output]=process.argv.slice(2);
if(!ref||ref===production||!/^[a-z0-9]{20}$/.test(ref)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publicKey||"")||!output) {
  throw Error("Supply an isolated Supabase project ref, its publishable key, and a new output directory");
}
const directory=resolve(output);
await mkdir(directory);
for(const file of ["staff.css","showroom.js","woodland-logo.webp","woodland-header.webp"])await copyFile(file,resolve(directory,file));
const html=await readFile("staff.html","utf8");
await writeFile(resolve(directory,"staff.html"),html.replace("<title>Woodland Management</title>","<title>Woodland Management - TEST ONLY</title>"));
const js=await readFile("staff.js","utf8");
const configured=js.replaceAll(production,ref)
  .replace(/sb_publishable_[A-Za-z0-9_-]+/,publicKey);
if(configured.includes(production))throw Error("Acceptance frontend still references production");
await writeFile(resolve(directory,"staff.js"),configured);
await writeFile(resolve(directory,"vercel.json"),JSON.stringify({rewrites:[{
  source:"/api/woodland",destination:"https://"+ref+".supabase.co/functions/v1/woodland-management"
}]},null,2));
console.log("Created isolated TEST dashboard assets in "+directory);
