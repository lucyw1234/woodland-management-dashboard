(() => {
  "use strict";
  const controls = [...document.querySelectorAll(".pwa-install-button")];
  const help = document.getElementById("woodland-install-help");
  const instructions = document.getElementById("woodland-install-instructions");
  const standalone = window.matchMedia("(display-mode: standalone)");
  let deferredPrompt = null;
  let installed = false;
  let prompting = false;

  function syncControls() {
    const hide = installed || standalone.matches || navigator.standalone === true;
    for (const button of controls) {
      button.hidden = hide;
      button.disabled = prompting;
    }
  }

  function showInstallHelp() {
    const ua = navigator.userAgent || "";
    const appleMobile = /iPhone|iPad|iPod/i.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const platform = navigator.userAgentData?.platform || "";
    const message = appleMobile
      ? "Open this page in Safari. Tap Share, choose Add to Home Screen, turn on Open as Web App if shown, then tap Add."
      : /Android/i.test(ua) || platform === "Android"
        ? "Open this page in Chrome. Tap the three-dot menu and choose Install app or Add to Home screen, then Install."
        : "In Chrome, open the three-dot menu, choose Cast, save and share, then Install page as app. In Microsoft Edge, use the Apps menu to install this site as an app.";
    instructions.textContent = message;
    if (typeof help.showModal === "function") {
      if (!help.open) help.showModal();
    } else {
      window.alert(message);
    }
  }

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredPrompt = event;
    syncControls();
  });

  window.addEventListener("appinstalled", () => {
    installed = true;
    deferredPrompt = null;
    syncControls();
  });

  if (typeof standalone.addEventListener === "function") standalone.addEventListener("change", syncControls);
  else if (typeof standalone.addListener === "function") standalone.addListener(syncControls);

  for (const button of controls) {
    button.addEventListener("click", async () => {
      if (prompting) return;
      if (!deferredPrompt) {
        showInstallHelp();
        return;
      }
      const prompt = deferredPrompt;
      deferredPrompt = null;
      prompting = true;
      syncControls();
      try {
        await prompt.prompt();
        const choice = await prompt.userChoice;
        if (choice?.outcome === "accepted") installed = true;
      } catch {
        showInstallHelp();
      } finally {
        prompting = false;
        syncControls();
      }
    });
  }
  syncControls();

  // The service worker never caches dashboard content, customer data or API responses.
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("/woodland-sw.js", { scope: "/", updateViaCache: "none" })
      .catch(() => { /* The regular web dashboard remains available. */ });
  }
})();
