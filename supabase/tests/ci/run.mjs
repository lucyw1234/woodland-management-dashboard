import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const stack = "http://127.0.0.1:54321";
const base = "http://127.0.0.1:54329";
const qa = join(process.env.RUNNER_TEMP ?? "", "woodland-orders-ci");
const report = { stack: "ready", migrations: "applied by Supabase CLI" };
const browserMode = process.argv.includes("--browser");
const resultFile = browserMode ? "qa-report/browser.json"
  : process.env.WOODLAND_QA_ORDERS_OFF ? "qa-report/orders-off.json"
  : process.env.WOODLAND_QA_FINANCE_OFF ? "qa-report/finance-off.json"
  : process.env.WOODLAND_QA_AUTO_RECEIPT ? "qa-report/automatic-receipt-integration.json" : "qa-report/integration.json";
let stage = "verify local stack";
try {
  const status = JSON.parse(execFileSync("supabase", ["--workdir", qa, "status", "--output", "json"],
    { encoding:"utf8", stdio:["ignore","pipe","ignore"] }));
  if (status.API_URL !== stack || !status.ANON_KEY || !status.SERVICE_ROLE_KEY) throw Error();
  const container = "supabase_db_woodland-orders-ci";
  const postgres = (sql) => execFileSync("docker", ["exec","-i",container,"psql","-U","postgres","-d","postgres","-At","-v","ON_ERROR_STOP=1"], {
    input:sql, encoding:"utf8", stdio:["pipe","pipe","pipe"],
  }).trim();
  if (postgres("select count(*) from storage.buckets where id in ('woodland-order-photos','woodland-order-receipts') and not public;") !== "2") throw Error();
  stage = "create synthetic staff in local Auth";
  const suffix = randomBytes(8).toString("hex");
  const staff = [];
  for (const role of browserMode ? ["manager"] : ["owner","manager","accounts"]) {
    const email = "qa-"+role+"-"+suffix+"@example.test";
    const password = randomBytes(24).toString("hex");
    const response = await fetch(base+"/auth/v1/admin/users", {
      method:"POST", redirect:"error",
      headers:{ apikey:status.SERVICE_ROLE_KEY, Authorization:"Bearer "+status.SERVICE_ROLE_KEY, "Content-Type":"application/json" },
      body:JSON.stringify({email,password,email_confirm:true}),
    });
    if (!response.ok) throw Error();
    const user = await response.json();
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(user.id)) throw Error();
    postgres("insert into woodland.staff_accounts(auth_user_id,email,display_name,role,active) values ('"+
      user.id+"'::uuid,'"+email+"','QA "+role+"','"+role+"',true);");
    staff.push({role,email,password});
  }
  if (browserMode) {
    const feature = process.env.QA_STAFF_FEATURE || "";
    if(feature === "operations") {
      const order=postgres("insert into woodland.orders(external_order_id,status,quoted_total_kes) values ('QA-OPERATION','confirmed',1200) returning id;").split("\n")[0];
      postgres("insert into woodland.production_steps(order_id,step_name) values ('" + order + "','QA upholstery');");
    } else if(feature === "leads") {
      const lead=postgres("insert into woodland.leads(customer_name,phone_e164,whatsapp_jid) values ('QA lead conversion','0712345678','73301@lid') returning id;").split("\n")[0];
      postgres("insert into woodland.customers(full_name,phone) values ('QA existing customer','+254712345678');"
        + "insert into woodland.orders(external_order_id,status,lead_id) values ('QA-LEAD-ORDER','draft','" + lead + "');");
    } else if(feature === "pagination") {
      const archivedId=crypto.randomUUID();
      const photo=archivedId+"/private.png";
      const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPz8AAAAASUVORK5CYII=","base64");
      const inserted=await fetch(base+"/storage/v1/object/woodland-product-photos/"+photo,{
        method:"POST",headers:{Authorization:"Bearer "+status.SERVICE_ROLE_KEY,apikey:status.SERVICE_ROLE_KEY,"Content-Type":"image/png"},body:png,
      });
      if(!inserted.ok)throw Error("Private fixture upload failed");
      await inserted.body?.cancel();
      postgres(`insert into woodland.products(id,name,availability,updated_at,image_urls) select case when i=130 then '${archivedId}'::uuid else gen_random_uuid() end, 'QA archive '||i,'unverified',now()-i*interval '1 minute',
        case when i=130 then jsonb_build_array('${photo}'::text) else '[]'::jsonb end from generate_series(1,130) i;
        insert into woodland.products(name,availability,catalog_approved) values ('QA available catalog','available',true),('QA sold catalog','available',true);
        insert into woodland.ready_mades(name,status,product_id) select 'QA sold fixture','Sold',id from woodland.products where name='QA sold catalog';`);
    } else if(feature === "products") {
      postgres("insert into woodland.products(name,availability,catalog_approved) values ('QA approved catalog','available',true);"
        + "insert into woodland.ready_mades(name,status) values ('QA open stock','Reserved');");
    } else {
      postgres("insert into woodland.orders(external_order_id,status,quoted_total_kes) values ('QA-LEGACY','draft',1200);");
    }
    stage = "browser sign-in and order screens";
    const { smoke } = await import("./browser.mjs");
    await smoke(base, status.ANON_KEY, staff[0], feature);
    if(feature === "operations") {
      const linked=postgres("select count(*) from woodland.fundi_assignments f join woodland.production_steps s on s.id=f.production_step_id and s.order_id=f.order_id join woodland.orders o on o.id=f.order_id where o.external_order_id='QA-OPERATION' and f.worker_name='QA Worker' and o.delivery_date is not null and o.status='confirmed' and f.agreed_amount_kes is null and f.advances_kes=0;");
      if(linked!=="1") throw Error("Operational records did not link or affected finance");
      if(postgres("select count(*) from woodland.operations_change_audit where operation in ('fundi_assigned','delivery_scheduled');")!=="2") throw Error("Missing operational audit rows");
      if(postgres("select count(*) from woodland.delivery_attempts where status <> 'held';")!=="0") throw Error("Notification delivery was not held");
    }
    if(feature === "leads" && postgres("select count(*) from woodland.leads l join woodland.orders o on o.lead_id=l.id and o.customer_id=l.customer_id join woodland.customers c on c.id=l.customer_id where o.external_order_id='QA-LEAD-ORDER' and c.full_name='QA existing customer';") !== "1") throw Error("Lead linkage missing");
    if(feature === "products" && postgres("select count(*) from woodland.ready_mades s join woodland.products p on p.id=s.product_id where s.name='QA open stock' and s.status='Reserved' and p.name='QA approved catalog';") !== "1") throw Error("Stock linkage missing");
    report.browser = feature==="pagination" ? "passed: desktop and mobile pagination, search, catalogue filters, private photo and edit form" : feature ? "passed: isolated staff sign-in and " + feature + " relationship through dashboard" : "passed: local Auth sign-in, orders register, search, new order and Fabric to Buy";
  } else {
    const legacy = postgres("insert into woodland.orders(status,quoted_total_kes) values ('confirmed',1200) returning id;").split("\n")[0];
    stage = "sign synthetic staff in through local Auth";
    const tokens = {};
    for (const {role,email,password} of staff) {
      const response = await fetch(base+"/auth/v1/token?grant_type=password", {
        method:"POST", redirect:"error", headers:{ apikey:status.ANON_KEY,"Content-Type":"application/json" },
        body:JSON.stringify({email,password}),
      });
      if (!response.ok) throw Error();
      const {access_token} = await response.json();
      if (!access_token) throw Error();
      tokens[role] = access_token;
    }

    const test = "supabase/tests/showroom_integration_test.ts";
    const allowed = "WOODLAND_QA_EDGE_URL,WOODLAND_QA_SUPABASE_URL,WOODLAND_QA_OWNER_TOKEN,WOODLAND_QA_MANAGER_TOKEN,WOODLAND_QA_ALLOW_LOOPBACK,WOODLAND_QA_ACCOUNTS_TOKEN,WOODLAND_QA_LEGACY_ORDER,WOODLAND_QA_FINANCE_OFF,WOODLAND_QA_ORDERS_OFF,WOODLAND_QA_AUTO_RECEIPT";
    stage = "execute authenticated API and Storage suite";
    const run = spawnSync("deno", ["test","--no-lock","--allow-net=127.0.0.1:54329","--allow-env="+allowed,test], {
      env:{...process.env,WOODLAND_QA_EDGE_URL:base+"/functions/v1/woodland-management",
        WOODLAND_QA_ALLOW_LOOPBACK:"1",WOODLAND_QA_SUPABASE_URL:base,WOODLAND_QA_OWNER_TOKEN:tokens.owner,WOODLAND_QA_MANAGER_TOKEN:tokens.manager,
        WOODLAND_QA_ACCOUNTS_TOKEN:tokens.accounts,WOODLAND_QA_LEGACY_ORDER:legacy},
      encoding:"utf8", stdio:["ignore","pipe","pipe"],
    });
    if (run.status !== 0) {
      const output = ((run.stderr || "") + "\n" + (run.stdout || "")).replace(/\x1b\[[0-9;]*m/g,"");
      const match = output.match(/showroom_integration_test\.ts:(\d+):\d+/g);
      if (match?.length) report.testLocations = [...new Set(match)].slice(0,8);
      const http = output.match(/QA_HTTP [a-z_]+ [1-5][0-9]{2} [1-5][0-9]{2}/g);
      if (http?.length) report.recentHttp = http.slice(-8);
      const diagnostics = [
        ["test resource or operation leak", /Leaks detected|leaked|resource sanitizer/i],
        ["module load or type error", /Could not find module|Import .* failed|TS\d{4}|Module not found/i],
        ["loopback connection failure", /Connection refused|error sending request|client error/i],
        ["network permission denied", /NotCapable|Requires net access/i],
        ["assertion failed", /AssertionError/],
        ["isolated endpoint guard", /Use the Edge Function directly on the isolated Supabase QA project/],
      ];
      report.diagnostic = diagnostics.find(([,pattern])=>pattern.test(output))?.[0] || "unclassified test failure";
      throw Error();
    }
    if (!process.env.WOODLAND_QA_ORDERS_OFF && !process.env.WOODLAND_QA_FINANCE_OFF) {
      stage = "verify legacy balances and receipt compatibility";
      const legacyFinance = postgres("select total_price_kes=1200 and balance_kes=950 from woodland.verified_order_balances where order_id='" + legacy + "'::uuid;");
      if (legacyFinance !== "t") throw Error("Legacy balance changed");
      postgres("update woodland.receipts set status='issued', approved_at=now(), approved_by=(select id from woodland.staff_accounts where role='owner' limit 1) where order_id='" + legacy + "'::uuid; "
        + "update woodland.receipts set status='failed' where order_id='" + legacy + "'::uuid;");
      if (postgres("select status from woodland.receipts where order_id='" + legacy + "'::uuid;") !== "failed") throw Error("Legacy issued receipt behavior changed");
      postgres(`do $$ begin
        if not exists(select 1 from woodland.receipts where status='issued' and showroom_snapshot is not null) then
          raise exception 'Missing issued showroom receipt';
        end if;
        begin
          update woodland.receipts set document_url='qa-should-not-change' where status='issued' and showroom_snapshot is not null;
          raise exception 'Showroom issued receipt was mutable';
        exception when check_violation then null;
        end;
      end $$;`);
      report.legacyFinance = "passed: furniture-only legacy balance, legacy receipt update, immutable showroom receipt";
      stage = "verify shared customer, ready-made stock and repair relationships";
      const api = async (action, query = {}, body) => {
        const response = await fetch(base + "/functions/v1/woodland-management?" + new URLSearchParams({action, ...query}), {
          method: body ? "POST" : "GET", redirect: "error",
          headers: {Authorization: "Bearer " + tokens.manager, "Content-Type": "application/json"},
          body: body ? JSON.stringify(body) : undefined,
        });
        if (!response.ok) {
          report.relationshipFailure = action + " HTTP " + response.status;
          await response.body?.cancel();
          throw Error("Relationship API request failed");
        }
        return response.json();
      };
      const {me} = await api("showroom_staff");
      const customerName = "QA relationship " + suffix;
      const stockName = "QA stock " + suffix;
      const stock = postgres("insert into woodland.ready_mades(name) values ('" + stockName + "') returning id;").split("\n")[0];
      const baseOrder = {operation:"create", platform_source:"walk_in", served_by:me, payment_arrangement:"full", customer_specifications:{}};
      const custom = await api("showroom_save", {}, {...baseOrder,id:crypto.randomUUID(),sales_type:"custom",customer_name:customerName,customer_phone:"+1202556"+String(Number.parseInt(suffix.slice(0,8),16)%10000).padStart(4,"0"),showroom_product:"QA custom frame"});
      const {order: customOrder} = await api("showroom_order", {id:custom.id});
      const {customers} = await api("showroom_customers", {q:customerName});
      if (!customers.some(item=>item.id===customOrder.customer_id)) throw Error("Customer lookup did not return linked customer");
      const {items} = await api("showroom_stock", {q:stockName});
      if (!items.some(item=>item.id===stock)) throw Error("Available stock missing");
      const ready = await api("showroom_save", {}, {...baseOrder,id:crypto.randomUUID(),sales_type:"ready_made",customer_id:customOrder.customer_id,ready_made_id:stock});
      const repair = await api("showroom_save", {}, {...baseOrder,id:crypto.randomUUID(),sales_type:"repair",customer_id:customOrder.customer_id,showroom_product:"QA repair",customer_specifications:{repair_details:"Replace damaged frame section"}});
      const {order: readyOrder} = await api("showroom_order", {id:ready.id});
      const {order: repairOrder} = await api("showroom_order", {id:repair.id});
      if (readyOrder.ready_made_id!==stock || readyOrder.showroom_product!==stockName ||
          readyOrder.customer_id!==customOrder.customer_id || repairOrder.customer_id!==customOrder.customer_id ||
          repairOrder.customer_specifications.repair_details!=="Replace damaged frame section") throw Error("Stored relationship mismatch");
      report.relationships = "passed: Custom, Ready-Made and Repair linked to the same customer";
    }
    stage = "verify notifications stayed held";
    if (postgres("select count(*) from woodland.delivery_attempts where status <> 'held';") !== "0") throw Error();
    report.integration = process.env.WOODLAND_QA_ORDERS_OFF ? "passed: Orders off, finance requested, legacy available"
      : process.env.WOODLAND_QA_FINANCE_OFF ? "passed: Orders on, finance off, finance endpoints denied"
      : "passed: full Orders, legacy Accounts authorization, showroom Owner authorization, receipt PDF";
    report.notifications = "held";
  }
} catch (error) {
  if (/^Ops QA: [a-z A-Z]+ \| [a-z_:0-9,]*$/.test(error?.message ?? "")) report.browserDiagnostic=error.message;
  if (/^Products QA: (desktop|mobile) [a-z0-9-]+$/.test(error?.message ?? "")) report.browserDiagnostic=error.message;
  report.failure = stage;
  process.exitCode = 1;
}
await writeFile(resolve(resultFile),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));
