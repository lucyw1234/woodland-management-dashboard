/* "New version available" notice for the dashboard and installed app.
   Never reloads by itself. The person chooses when to refresh, and is warned first
   if a form has unsaved information or a dialog (order, payment, expense...) is open. */

const CHECK_EVERY_MS = 5 * 60 * 1000;

// Version published in staff.html, e.g. staff.js?v=20261223-manager-access
export function publishedVersion(html) {
  const m = /staff\.js\?v=([A-Za-z0-9._-]+)/.exec(html || "");
  return m ? m[1] : null;
}

// Fields a person has typed into (inside a form or dialog) since that form was last submitted or reset.
const edited = new WeakSet();
let tracking = null;
export function trackEdits(doc = document) {
  if (tracking === doc) return;
  tracking = doc;
  const mark = e => {
    const f = e.target;
    if (!e.isTrusted || !f || !f.matches || !f.matches("input, textarea, select")) return;
    if ((f.type || "").toLowerCase() === "search" || f.closest("[data-update-ignore]")) return;
    if (f.closest("form, dialog")) edited.add(f);
  };
  const clear = e => { for (const f of e.target.querySelectorAll?.("input, textarea, select") || []) edited.delete(f); };
  doc.addEventListener("input", mark, true);
  doc.addEventListener("change", mark, true);
  doc.addEventListener("submit", clear, true);
  doc.addEventListener("reset", clear, true);
}

// True when the page holds information that a reload would lose.
export function hasUnsavedWork(doc = document) {
  if (doc.querySelector("dialog[open]")) return true;
  for (const f of doc.querySelectorAll("form input, form textarea, form select, dialog input, dialog textarea, dialog select")) {
    if (!edited.has(f) || f.disabled) continue;
    const type = (f.type || "").toLowerCase();
    if (type === "file") { if (f.files && f.files.length) return true; continue; }
    if (f.tagName === "SELECT") { if ([...f.options].some(o => o.selected !== o.defaultSelected)) return true; }
    else if (type === "checkbox" || type === "radio") { if (f.checked !== f.defaultChecked) return true; }
    else if (f.value !== f.defaultValue) return true;
  }
  return false;
}

export function watchForUpdates({
  currentVersion,
  doc = document,
  win = window,
  fetchHtml = () => fetch("/staff.html", { cache: "no-store", credentials: "same-origin" }).then(r => (r.ok ? r.text() : null)),
  reload = () => win.location.reload(),
  confirmLeave = msg => win.confirm(msg),
  intervalMs = CHECK_EVERY_MS,
} = {}) {
  if (!currentVersion) return { check: async () => false, stop() {} };
  trackEdits(doc);
  let shown = false, busy = false, timer = null;

  function banner() {
    let box = doc.getElementById("woodland-update");
    if (box) return box;
    box = doc.createElement("div");
    box.id = "woodland-update";
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    box.setAttribute("data-update-ignore", "");
    const text = doc.createElement("span");
    text.textContent = "New version available. Please refresh.";
    const refresh = doc.createElement("button");
    refresh.type = "button";
    refresh.textContent = "Refresh";
    refresh.onclick = () => {
      if (hasUnsavedWork(doc) &&
          !confirmLeave("You have unsaved information on this page. Save or finish it first, or press OK to refresh and lose it.")) return;
      reload();
    };
    const later = doc.createElement("button");
    later.type = "button";
    later.className = "woodland-update-later";
    later.textContent = "Later";
    later.setAttribute("aria-label", "Hide until the next check");
    later.onclick = () => { box.hidden = true; shown = false; };
    box.append(text, refresh, later);
    doc.body.append(box);
    return box;
  }

  async function check() {
    if (busy || doc.visibilityState === "hidden") return false;
    busy = true;
    try {
      const v = publishedVersion(await fetchHtml());
      if (v && v !== currentVersion && !shown) { banner().hidden = false; shown = true; }
      return Boolean(v && v !== currentVersion);
    } catch { return false; } finally { busy = false; }
  }

  const onVisible = () => { if (doc.visibilityState === "visible") void check(); };
  doc.addEventListener("visibilitychange", onVisible);
  win.addEventListener("online", onVisible);
  win.addEventListener("focus", onVisible);
  timer = win.setInterval(() => void check(), intervalMs);
  return {
    check,
    stop() {
      win.clearInterval(timer);
      doc.removeEventListener("visibilitychange", onVisible);
      win.removeEventListener("online", onVisible);
      win.removeEventListener("focus", onVisible);
    },
  };
}
