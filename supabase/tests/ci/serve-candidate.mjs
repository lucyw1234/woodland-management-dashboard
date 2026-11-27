import { execFileSync, spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { join } from "node:path";

const qa = join(process.env.RUNNER_TEMP, "woodland-orders-ci");
const status = JSON.parse(execFileSync("supabase", ["--workdir", qa, "status", "--output", "json"], {
  encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
}));
const db = new URL(status.DB_URL);
if (status.API_URL !== "http://127.0.0.1:54321" ||
    db.hostname !== "127.0.0.1" || db.port !== "54322" ||
    !status.ANON_KEY || !status.SERVICE_ROLE_KEY) throw Error("Non-isolated service endpoints");

const gateway = createServer((incoming, response) => {
  const url = new URL(incoming.url, "http://127.0.0.1");
  const path = url.pathname + url.search;
  const isEdge = url.pathname === "/functions/v1/woodland-management";
  if (!isEdge && !url.pathname.startsWith("/auth/v1/") && !url.pathname.startsWith("/storage/v1/")) {
    response.writeHead(404).end();
    return;
  }
  const upstream = request({
    hostname: "127.0.0.1", port: isEdge ? 8000 : 54321, path,
    method: incoming.method, headers: incoming.headers,
  }, (result) => {
    response.writeHead(result.statusCode, result.headers);
    result.pipe(response);
  });
  upstream.on("error", () => response.writeHead(503).end());
  incoming.pipe(upstream);
});
await new Promise((resolve, reject) => {
  gateway.once("error", reject);
  gateway.listen(54329, "127.0.0.1", resolve);
});
const edge = spawn("deno", [
  "run", "--no-lock",
  "--allow-net=0.0.0.0:8000,127.0.0.1:54329,127.0.0.1:54322",
  "--allow-env",
  join(process.env.QA_CANDIDATE_PATH || "release-candidate", "supabase/functions/woodland-management/index.ts"),
], {
  env: { PATH: process.env.PATH, HOME: process.env.HOME,
    SUPABASE_URL: "http://127.0.0.1:54329", SUPABASE_DB_URL: status.DB_URL,
    SUPABASE_PUBLISHABLE_KEY: status.ANON_KEY, SUPABASE_ANON_KEY: status.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY, WOODLAND_SHOWROOM_ENABLED: process.env.QA_ORDERS ?? "true",
    ...(process.env.QA_FINANCE === "unset" ? {} : {WOODLAND_SHOWROOM_FINANCE_ENABLED: "true"}),
    WOODLAND_SHOWROOM_AUTO_RECEIPT_ENABLED: process.env.QA_AUTO_RECEIPT ?? "false",
    WOODLAND_LEAD_CONVERSION_ENABLED: ["leads","integration"].includes(process.env.QA_STAFF_FEATURE) ? "true" : "false",
    WOODLAND_OPERATIONAL_TRACKING_ENABLED: process.env.QA_STAFF_FEATURE === "operations" ? "true" : "false",
    WOODLAND_READY_MADE_CATALOG_LINK_ENABLED: ["products","integration"].includes(process.env.QA_STAFF_FEATURE) ? "true" : "false" },
  stdio: ["ignore", "ignore", "ignore"],
});
edge.once("exit", (code) => gateway.close(() => process.exit(code || 1)));
process.once("SIGTERM", () => edge.kill("SIGTERM"));
