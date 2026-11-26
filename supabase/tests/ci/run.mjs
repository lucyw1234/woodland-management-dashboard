import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const base = "http://127.0.0.1:54321";
const qa = join(process.env.RUNNER_TEMP ?? "", "woodland-orders-ci");
const report = { stack: "ready", migrations: "applied by Supabase CLI" };
const browserMode = process.argv.includes("--browser");
const resultFile = browserMode ? "qa-report/browser.json" : "qa-report/integration.json";
let stage = "verify local stack";
try {
  const status = JSON.parse(execFileSync("supabase", ["--workdir", qa, "status", "--output", "json"],
    { encoding:"utf8", stdio:["ignore","pipe","ignore"] }));
  if (status.API_URL !== base || !status.ANON_KEY || !status.SERVICE_ROLE_KEY) throw Error();
  const container = "supabase_db_woodland-orders-ci";
  const postgres = (sql) => execFileSync("docker", ["exec","-i",container,"psql","-U","postgres","-d","postgres","-At","-v","ON_ERROR_STOP=1"], {
    input:sql, encoding:"utf8", stdio:["pipe","pipe","pipe"],
  }).trim();
  if (postgres("select count(*) from storage.buckets where id in ('woodland-order-photos','woodland-order-receipts') and not public;") !== "2") throw Error();
  stage = "create synthetic staff in local Auth";
  const suffix = randomBytes(8).toString("hex");
  const staff = [];
  for (const role of browserMode ? ["manager"] : ["owner","manager"]) {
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
    stage = "browser sign-in and order screens";
    const { smoke } = await import("./browser.mjs");
    await smoke(base, status.ANON_KEY, staff[0]);
    report.browser = "passed: local Auth sign-in, orders register, search, new order and Fabric to Buy";
  } else {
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

    stage = "adapt candidate suite to runner loopback";
    const source = await readFile("supabase/tests/showroom_integration_test.ts","utf8");
    const guard = 'edge.protocol !== "https:" || expectedStorage.protocol !== "https:"';
    const hostnameGuard = '      !/^[a-z0-9]{20}\\.supabase\\.co$/.test(edge.hostname) ||\n      edge.username || edge.password || edge.port ||';
    if (!source.includes(guard) || !source.includes(hostnameGuard)) throw Error();
    const adapted = source.replace(guard,
      'edge.origin !== "http://127.0.0.1:54321" || expectedStorage.origin !== "http://127.0.0.1:54321"')
      .replace(hostnameGuard,'      edge.username || edge.password ||')
      .replace('    assertEquals(signed.origin, expectedStorage.origin);',`
        if (["http://kong:8000","http://supabase_kong_woodland-orders-ci:8000"].includes(signed.origin)) {
          signed.host = expectedStorage.host;
        }
        assertEquals(signed.origin, expectedStorage.origin);
      `)
      .replace('    assertEquals(response.status, expected, action);',
        '    console.log("QA_HTTP", action, response.status, expected);\n    assertEquals(response.status, expected, action);');
    const test = join(qa,"showroom_integration_test.ts");
    await writeFile(test, adapted);
    const allowed = "WOODLAND_QA_EDGE_URL,WOODLAND_QA_SUPABASE_URL,WOODLAND_QA_OWNER_TOKEN,WOODLAND_QA_MANAGER_TOKEN";
    stage = "execute authenticated API and Storage suite";
    const run = spawnSync("deno", ["test","--no-lock","--allow-net=127.0.0.1:54321","--allow-env="+allowed,test], {
      env:{...process.env,WOODLAND_QA_EDGE_URL:base+"/functions/v1/woodland-management",
        WOODLAND_QA_SUPABASE_URL:base,WOODLAND_QA_OWNER_TOKEN:tokens.owner,WOODLAND_QA_MANAGER_TOKEN:tokens.manager},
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
      const edgeLog = spawnSync("docker", ["logs","--tail","150","supabase_edge_runtime_woodland-orders-ci"], {
        encoding:"utf8", stdio:["ignore","pipe","pipe"], maxBuffer: 1024 * 1024,
      });
      const edge = ((edgeLog.stderr || "") + "\n" + (edgeLog.stdout || ""))
        .match(/QA_EDGE (?:[A-Z0-9_]+|unknown) (?:[a-z_]+|unknown)/g);
      if (edge?.length) report.edgeDiagnostics = [...new Set(edge)].slice(-8);
      throw Error();
    }
    stage = "verify notifications stayed held";
    if (postgres("select count(*) from woodland.delivery_attempts where status <> 'held';") !== "0") throw Error();
    report.integration = "passed: create, edit, signed private images, fabric queue, verification RBAC, transport balance, approved PDF and repeated retrieval";
    report.notifications = "held";
  }
} catch {
  report.failure = stage;
  process.exitCode = 1;
}
await writeFile(resolve(resultFile),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));
