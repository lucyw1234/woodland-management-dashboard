import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const file = join(process.argv[2],"supabase/functions/woodland-management/index.ts");
const source = await readFile(file,"utf8");
const redirect = 'return Response.redirect("https://woodland-management-dashboard.vercel.app/",302);';
const handler = 'console.error("Woodland dashboard API error:",String(e));';
const database = 'const CONNECTION=Deno.env.get("SUPABASE_DB_URL")||"";';
if (!source.includes(redirect) || !source.includes(handler) || !source.includes(database)) {
  throw Error("QA instrumentation anchors missing");
}
await writeFile(file,source.replace(redirect,'return reply({error:"QA endpoint requires an action"},404);')
  .replace(database,`
    const databaseUrl = new URL(Deno.env.get("SUPABASE_DB_URL") || "");
    const databaseHost = Deno.env.get("WOODLAND_QA_DB_HOST") || "";
    if (!/^(10\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.|192\\.168\\.)[0-9.]+$/.test(databaseHost)) {
      throw Error("QA requires an isolated Docker database address");
    }
    databaseUrl.hostname = databaseHost;
    const CONNECTION = databaseUrl.href;
  `)
  .replace(handler,`
    const failure = e as { code?: string; message?: string };
    const code = /^[A-Z0-9_]{1,18}$/.test(failure?.code || "") ? failure.code : "unknown";
    const message = String(failure?.message || e);
    const kind = /permission denied/i.test(message) ? "permission_denied"
      : /does not exist/i.test(message) ? "missing_object"
      : /tls|certificate/i.test(message) ? "tls"
      : /connect|lookup|network|socket/i.test(message) ? "connection"
      : /parameter|type/i.test(message) ? "parameter"
      : /password|authentication/i.test(message) ? "authentication"
      : "unknown";
    console.error("QA_EDGE " + code + " " + kind);
  `));
