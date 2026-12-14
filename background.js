const API_HOSTS = new Set([
  "generativelanguage.googleapis.com",
  "api.groq.com",
  "lichess.org",
  "explorer.lichess.org"
]);

const ENGINE_HOST_PATH = "engine-host.html";
let creatingEngineHost = null;

async function ensureEngineHost() {
  const documentUrl = chrome.runtime.getURL(ENGINE_HOST_PATH);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [documentUrl]
  });
  if (contexts.length) return;

  if (!creatingEngineHost) {
    creatingEngineHost = chrome.offscreen.createDocument({
      url: ENGINE_HOST_PATH,
      reasons: ["WORKERS"],
      justification: "Run bundled Stockfish in an extension-origin worker so Chess.com page restrictions cannot block analysis."
    }).finally(() => { creatingEngineHost = null; });
  }
  await creatingEngineHost;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || message?.type !== "wuhp-ensure-engine-host") return;
  ensureEngineHost().then(
    () => sendResponse({ ok: true }),
    error => sendResponse({ ok: false, error: error.message || String(error) })
  );
  return true;
});

function requestAllowed(method, url) {
  if (url.protocol !== "https:" || !API_HOSTS.has(url.hostname)) return false;
  if (url.hostname === "lichess.org") {
    return method === "GET" && (
      url.pathname === "/api/account" ||
      url.pathname === "/api/puzzle/activity" ||
      url.pathname.startsWith("/api/puzzle/batch/") ||
      url.pathname.startsWith("/api/puzzle/")
    );
  }
  if (url.hostname === "explorer.lichess.org") {
    return method === "GET" && ["/lichess", "/masters", "/player"].includes(url.pathname);
  }
  if (url.hostname === "generativelanguage.googleapis.com") {
    return (method === "GET" && url.pathname === "/v1beta/models") ||
      (method === "POST" && url.pathname.startsWith("/v1beta/models/") && /:generateContent$|:streamGenerateContent$/.test(url.pathname));
  }
  if (url.hostname === "api.groq.com") {
    return method === "POST" && url.pathname === "/openai/v1/chat/completions";
  }
  return false;
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== "wuhp-network") return;
  const controllers = new Map();
  let disconnected = false;
  port.onDisconnect.addListener(() => {
    disconnected = true;
    for (const controller of controllers.values()) controller.abort();
    controllers.clear();
  });

  port.onMessage.addListener(async message => {
    if (message?.type === "abort") {
      controllers.get(message.id)?.abort();
      return;
    }
    if (message?.type !== "request") return;

    const { id, method, rawUrl, headers, body, timeout } = message;
    let url;
    try {
      url = new URL(rawUrl);
      if (!requestAllowed(method, url)) throw new Error("This extension does not permit that network request.");
    } catch (error) {
      port.postMessage({ type: "error", id, message: error.message });
      return;
    }

    const controller = new AbortController();
    controllers.set(id, controller);
    const timer = setTimeout(() => controller.abort(), Math.min(Math.max(timeout || 60000, 1000), 120000));
    try {
      const response = await fetch(url.href, {
        method,
        headers: headers || {},
        body: method === "GET" ? undefined : body,
        signal: controller.signal,
        redirect: "error"
      });
      if (!API_HOSTS.has(new URL(response.url || url.href).hostname)) {
        throw new Error("The request redirected to a host this extension does not permit.");
      }
      if (!disconnected) port.postMessage({ type: "headers", id, status: response.status });

      if (response.body) {
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        while (!disconnected) {
          const { done, value } = await reader.read();
          if (done || disconnected) break;
          if (value) port.postMessage({ type: "text", id, data: value });
        }
      }
      if (!disconnected) port.postMessage({ type: "done", id });
    } catch (error) {
      if (!disconnected) port.postMessage({
        type: "error", id,
        message: controller.signal.aborted ? "Request aborted or timed out." : error.message
      });
    } finally {
      clearTimeout(timer);
      controllers.delete(id);
    }
  });
});

let reviewWrites = Promise.resolve();
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message?.type !== "wuhp-save-review") return;
  const card = message.card;
  reviewWrites = reviewWrites.then(async () => {
    const { wuhpRecentReviews = [] } = await chrome.storage.local.get("wuhpRecentReviews");
    const existing = wuhpRecentReviews.find(item => item.id === card.id);
    if (existing) card.date = existing.date;
    const cards = [card, ...wuhpRecentReviews.filter(item => item.id !== card.id)]
      .sort((a,b) => b.date-a.date).slice(0,12);
    await chrome.storage.local.set({wuhpRecentReviews: cards});
    reply({ok:true,cards});
  }).catch(() => reply({ok:false}));
  return true;
});
