import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { readFile } from "node:fs/promises";

export async function smoke(base, key, staff, feature = "") {
  if (base !== "http://127.0.0.1:54329") throw Error("Unexpected Auth origin");
  const deps = join(process.env.RUNNER_TEMP, "woodland-browser");
  const require = createRequire(join(deps, "package.json"));
  const { chromium } = require("playwright");
  const { build } = require("esbuild");
  const bundled = await build({
    stdin:{contents:'export {createClient} from "@supabase/supabase-js";',resolveDir:deps},
    platform:"browser",format:"esm",bundle:true,write:false,logLevel:"silent",
  });
  const assetTypes = new Map([
    ["staff.html","text/html"],["staff.css","text/css"],["staff.js","text/javascript"],
    ["showroom.js","text/javascript"],["woodland-logo.webp","image/webp"],["woodland-header.webp","image/webp"],
  ]);
  const sampleImageOrigin = "https://woodland-photo-qa.invalid";
  const server = createServer(async (request,response)=>{
    try {
      const url = new URL(request.url,"http://127.0.0.1");
      if (url.pathname === "/api/woodland" && ["GET","POST"].includes(request.method) && url.searchParams.has("action")) {
        const chunks = [];
        if(request.method === "POST") for await (const chunk of request) chunks.push(chunk);
        const upstream = await fetch(base+"/functions/v1/woodland-management"+url.search, {
          method:request.method, redirect:"error",
          headers:{Authorization:request.headers.authorization ?? "", "Content-Type":"application/json"},
          body:request.method === "POST" ? Buffer.concat(chunks) : undefined,
        });
        response.writeHead(upstream.status,{"Content-Type":upstream.headers.get("content-type") || "application/json"});
        const body = Buffer.from(await upstream.arrayBuffer());
        if (["product-sample","pagination"].includes(feature) && upstream.ok &&
            ["products","product_previews"].includes(url.searchParams.get("action"))) {
          // Keep the production frontend's HTTPS-only photo validation intact.
          // The Playwright route below serves this synthetic origin from loopback.
          response.end(body.toString().replaceAll(base+"/storage/v1/object/sign/",sampleImageOrigin+"/storage/v1/object/sign/"));
        } else response.end(body);
        return;
      }
      if (url.pathname === "/supabase-client.js") {
        response.writeHead(200,{"Content-Type":"text/javascript"});
        response.end(bundled.outputFiles[0].text);
        return;
      }
      const file=url.pathname.slice(1);
      if (!assetTypes.has(file)) {response.writeHead(404).end();return;}
      let body=await readFile(file);
      if (file==="staff.js") {
        body=body.toString().replace(/"https:\/\/esm\.sh\/[^"]+"/,'"/supabase-client.js"')
          .replace(/url:\s*"https:\/\/[^"]+"/,'url: '+JSON.stringify(base))
          .replace(/key:\s*"sb_publishable_[^"]+"/,'key: '+JSON.stringify(key));
        if (/\.supabase\.co|esm\.sh/.test(body)) throw Error("Unexpected hosted origin in preview");
      }
      response.writeHead(200,{"Content-Type":assetTypes.get(file)});
      response.end(body);
    } catch {
      response.writeHead(500).end();
    }
  });
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  let browser;
  try {
    browser=await chromium.launch();
    const origin="http://127.0.0.1:"+server.address().port;
    for (const mobile of feature && feature !== "pagination" ? [false] : [false,true]) {
      const page=await browser.newPage(mobile ? {viewport:{width:390,height:844},isMobile:true,hasTouch:true} : {});
      page.setDefaultTimeout(12000);
      const external=[];
      await page.route("**/*",async route=>{
        const url=new URL(route.request().url());
        if (url.origin===origin || url.origin===base) return route.continue();
        if (["product-sample","pagination"].includes(feature) && url.origin === sampleImageOrigin &&
            url.pathname.startsWith("/storage/v1/object/sign/woodland-product-photos/")) {
          const response=await route.fetch({url:base+url.pathname+url.search,maxRedirects:0});
          return route.fulfill({response});
        }
        external.push(url.origin);
        return route.abort();
      });
      await page.goto(origin+"/staff.html");
      await page.locator("#email").fill(staff.email);
      await page.locator("#password").fill(staff.password);
      await page.locator("#signin").click();
      if (feature === "pagination") {
        let checkpoint="open-products";
        const screen=mobile?"mobile":"desktop";
        try{
        if(mobile)await page.locator("#nav-open").click();
        await page.locator('nav [data-tab="products"]').click();
        checkpoint="first-page";
        await page.getByText("Page 1",{exact:true}).waitFor();
        if(await page.locator("#productlist article").count()!==24)throw Error("Unexpected first page size");
        checkpoint="next-page";
        await page.locator("#product-next").click();
        await page.getByText("Page 2",{exact:true}).waitFor();
        if(await page.locator("#productlist article").count()!==24)throw Error("Unexpected second page size");
        await page.locator("#product-prev").click();
        await page.getByText("Page 1",{exact:true}).waitFor();
        checkpoint="sold-request";
        const soldResponse=page.waitForResponse(response=>{
          const url=new URL(response.url());
          return url.origin===origin && url.searchParams.get("action")==="products" && url.searchParams.get("filter")==="sold";
        });
        await page.locator("#product-filter").selectOption("sold");
        const sold=await soldResponse;
        checkpoint="sold-http-"+sold.status();
        if(!sold.ok())throw Error("Sold query failed");
        const data=await sold.json();
        checkpoint="sold-api-count-"+data.products.length;
        if(data.products.length!==1 || data.products[0].name!=="QA sold catalog")throw Error("Wrong sold products");
        checkpoint="sold-render";
        await page.getByRole("heading",{name:"QA sold catalog",exact:true}).waitFor();
        await page.waitForFunction(expected=>document.querySelectorAll("#productlist article").length===expected,1);
        checkpoint="available-filter";
        await page.locator("#product-filter").selectOption("available");
        await page.getByRole("heading",{name:"QA available catalog",exact:true}).waitFor();
        await page.waitForFunction(expected=>document.querySelectorAll("#productlist article").length===expected,1);
        checkpoint="approved-filter";
        await page.locator("#product-filter").selectOption("approved");
        await page.getByRole("heading",{name:"QA sold catalog",exact:true}).waitFor();
        await page.waitForFunction(expected=>document.querySelectorAll("#productlist article").length===expected,2);
        checkpoint="archive-search";
        await page.locator("#product-filter").selectOption("draft");
        await page.locator("#product-search").fill("QA archive 130");
        await page.locator("#product-search-form").getByRole("button",{name:"Search"}).click();
        const archived=page.locator("#productlist article").filter({hasText:"QA archive 130"});
        await archived.waitFor();
        checkpoint="private-photo";
        await page.waitForFunction(()=>document.querySelector("#productlist img")?.naturalWidth>0);
        checkpoint="edit-draft";
        await archived.getByRole("button",{name:"Edit",exact:true}).click();
        if(await page.locator("#pname").inputValue()!=="QA archive 130")throw Error("Archived product edit did not open");
        checkpoint="unverified-filter";
        const unverifiedResponse=page.waitForResponse(response=>{
          const url=new URL(response.url());
          return url.origin===origin && url.searchParams.get("filter")==="unverified";
        });
        await page.locator("#product-filter").selectOption("unverified");
        const unverified=await unverifiedResponse;
        if(!unverified.ok() || (await unverified.json()).products.length!==1)throw Error("Wrong unverified products");
        await archived.waitFor();
        checkpoint="viewport";
        if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error("Catalogue exceeds the viewport");
        if(external.length)throw Error("Unexpected external request");
        }catch{throw Error("Products QA: "+screen+" "+checkpoint);}
        finally{await page.unrouteAll({behavior:"wait"});}
        await page.close();
        continue;
      }
      if (feature === "product-sample") {
        await page.locator('nav [data-tab="products"]').click();
        for(const ref of ["photo_1","photo_2","photo_3"]){
          await page.locator("#productlist").getByText("QA sample "+ref,{exact:true}).waitFor();
        }
        await page.waitForFunction(()=>Array.from(document.querySelectorAll("#productlist img")).filter(image=>image.complete&&image.naturalWidth>0).length===3);
        if(external.length)throw Error("Unexpected external request");
        await page.close();
        return;
      }
      if (feature === "operations") {
        const responses=[];
        page.on("response",response=>{
          const url=new URL(response.url());
          const action=url.searchParams.get("action");
          if(url.origin===origin&&url.pathname==="/api/woodland"&&/^(fundi_management|deliveries|operations_order_options|assign_fundi|schedule_order_delivery)$/.test(action ?? "")){
            responses.push(action+":"+response.status());
          }
        });
        let check="open Fundi";
        try {
        await page.locator('nav [data-tab="fundi_management"]').click();
        check="fill assignment";
        const assignment=page.locator("#fundi_management-list form");
        check="select assignment order";
        await assignment.getByLabel("Order",{exact:true}).selectOption({label:"QA-OPERATION"});
        check="fill worker";
        await assignment.getByLabel("Worker name").fill("QA Worker");
        check="fill responsibility";
        await assignment.getByLabel("Production responsibility").fill("Seat upholstery");
        check="select production step";
        await assignment.getByLabel("Production step").selectOption({label:"QA upholstery"});
        check="save assignment";
        await assignment.getByRole("button",{name:"Save assignment"}).click();
        await page.locator("#fundi_management-list").getByText("QA Worker",{exact:true}).waitFor();
        check="open Deliveries";
        await page.locator('nav [data-tab="deliveries"]').click();
        check="fill delivery";
        const delivery=page.locator("#deliveries-list form");
        await delivery.getByLabel("Order",{exact:true}).selectOption({label:"QA-OPERATION"});
        const future=new Date(Date.now()+3*86400000).toISOString().slice(0,16);
        await delivery.getByLabel("Delivery date and time (Nairobi)").fill(future);
        check="save delivery";
        await delivery.getByRole("button",{name:"Save delivery"}).click();
        await page.locator("#deliveries-list article").getByText("QA-OPERATION",{exact:true}).waitFor();
        } catch { throw Error("Ops QA: "+check+" | "+responses.join(",")); }
        if(external.length) throw Error("External browser request blocked");
        await page.close();
        continue;
      }
      if (feature === "leads") {
        await page.locator('nav [data-tab="customers_leads"]').click();
        const card=page.locator("#customers_leads-list article").filter({hasText:"QA lead conversion"}).first();
        page.once("dialog",dialog=>dialog.accept());
        await card.getByRole("button",{name:"Convert to customer"}).click();
        await card.getByText("Linked to customer",{exact:true}).waitFor();
        if(external.length) throw Error("External browser request blocked");
        await page.close();
        continue;
      }
      if (feature === "products") {
        await page.locator('nav [data-tab="ready_mades"]').click();
        const card=page.locator("#ready-list article").filter({hasText:"QA open stock"}).first();
        await card.getByLabel("Approved catalog product").selectOption({label:"QA approved catalog"});
        page.once("dialog",dialog=>dialog.accept());
        await card.getByRole("button",{name:"Link catalog product"}).click();
        await card.getByText("Linked catalog product: QA approved catalog",{exact:true}).waitFor();
        if(external.length) throw Error("External browser request blocked");
        await page.close();
        continue;
      }
      if(mobile) await page.locator("#nav-open").click();
      await page.locator('nav [data-tab="customers_leads"]').click();
      await page.locator("#customers_leads").waitFor({state:"visible"});
      if(mobile) await page.locator("#nav-open").click();
      await page.locator('nav [data-tab="orders"]').click();
      await page.locator("#showroom-results").getByRole("table").waitFor();
      await page.locator("#showroom-legacy summary").click();
      await page.locator("#orders-list").getByText("QA-LEGACY", {exact:true}).waitFor();
      await page.locator("#showroom-search").fill("QA");
      await page.locator("#showroom-results").getByRole("table").waitFor();
      await page.getByRole("button",{name:"Fabric to Buy",exact:true}).click();
      await page.getByText("No matching orders.",{exact:true}).waitFor();
      await page.getByRole("button",{name:"New Order",exact:true}).click();
      await page.getByRole("button",{name:"Custom / New Order",exact:true}).click();
      await page.getByLabel("Measurement type").selectOption("custom");
      await page.getByLabel("Custom dimensions").waitFor();
      if (external.length) throw Error("External browser request blocked");
      await page.close();
    }
  } finally {
    try {await browser?.close();}
    finally {await new Promise(resolve=>server.close(resolve));}
  }
}
