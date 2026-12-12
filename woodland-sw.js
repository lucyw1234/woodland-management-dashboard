/* Offline safety only: live staff records and API responses are never cached. */
const offlinePage = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#570c20"><title>Woodland | No connection</title><style>body{margin:0;background:#f7f1ea;color:#29211f;font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh}main{margin:24px;max-width:420px;padding:24px;border:1px solid #e8ddd2;border-radius:16px;background:#fff9f5}h1{color:#570c20}a{display:inline-block;padding:12px 20px;border-radius:999px;color:white;background:#570c20;text-decoration:none;font-weight:600}</style><main><h1>No internet connection</h1><p>Reconnect to open Woodland. Customer records, orders and payments require a live connection.</p><a href="/staff.html">Try again</a></main></html>';
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || request.mode !== "navigate" ||
      url.origin !== self.location.origin || url.pathname !== "/staff.html") return;
  event.respondWith(fetch(request, { cache: "no-store" }).catch(() => new Response(offlinePage, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
  })));
});
