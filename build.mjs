import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, "src");
const out = path.join(root, "build", "content.js");
const ordered = [
  "00-config-state.js",
  "10-board-capture.js",
  "20-engine-recording.js",
  "21-engine-workers.js",
  "25-review-scorecard.js",
  "30-interface.js",
  "40-board-tools.js",
  "42-move-preview.js",
  "50-coach-voice.js",
  "55-training-packs.js",
  "60-lifecycle.js"
];

// Pin the local classifier data to the reviewed release at build time.
const modelFiles = {
  "tokenizer.json": "e67e803f624fb4d67dea1c730d06e1067e1b14d830e2c2202569e3ef0f70bb50",
  "model.safetensors": "f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2"
};
for (const [name, expected] of Object.entries(modelFiles)) {
  const bytes = fs.readFileSync(path.join(root, "vendor", name));
  if (createHash("sha256").update(bytes).digest("hex") !== expected)
    throw Error("Bundled classifier file differs from pinned release: " + name);
}

const segments = ordered.map(name => `\n/* ===== ${name} ===== */\n${fs.readFileSync(path.join(src, name), "utf8")}`);
const content = `/* Wuhp Chess Coach extension build. Edit src/*.js, then run npm run build. */
(async () => {
  "use strict";
  const __wuhpStorageCache = await chrome.storage.local.get(null);
  const GM_getValue = (key, fallback) => Object.hasOwn(__wuhpStorageCache, key) ? __wuhpStorageCache[key] : fallback;
  const GM_setValue = (key, value) => {
    __wuhpStorageCache[key] = value;
    chrome.storage.local.set({ [key]: value }).catch(error => console.warn("[Wuhp Chess] Chrome storage write failed", error));
  };
  function chromeNetRequest(options) {
    const id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
    const port = chrome.runtime.connect({ name: "wuhp-network" });
    let text = "";
    let status = 0;
    let settled = false;
    let rejectRequest;
    const promise = new Promise((resolve, reject) => {
      rejectRequest = reject;
      port.onMessage.addListener(message => {
        if (message.id !== id || settled) return;
        if (message.type === "headers") status = message.status;
        else if (message.type === "text") {
          text += message.data;
          try { options.onprogress?.(text, status); } catch { /* progress handlers are advisory */ }
        } else if (message.type === "done") {
          settled = true;
          port.disconnect();
          resolve({ status, text });
        } else if (message.type === "error") {
          settled = true;
          port.disconnect();
          reject(new Error(message.message || "Extension network request failed."));
        }
      });
      port.onDisconnect.addListener(() => {
        if (!settled) {
          settled = true;
          reject(new Error(chrome.runtime.lastError?.message || "Extension network connection closed."));
        }
      });
      port.postMessage({
        type: "request", id, method: options.method, rawUrl: options.url,
        headers: options.headers || {}, body: options.body,
        timeout: options.timeout || 60000
      });
    });
    promise.abort = () => {
      if (settled) return;
      settled = true;
      try { port.postMessage({ type: "abort", id }); } catch { /* port may already be closed */ }
      port.disconnect();
      const error = new Error("Request interrupted by the player.");
      error.aborted = true;
      rejectRequest(error);
    };
    return promise;
  }
${segments.join("\n")}
})().catch(error => console.error("[Wuhp Chess] Extension startup failed", error));
`;

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, content, "utf8");
console.log(`Built ${path.relative(root, out)} (${content.length.toLocaleString()} characters).`);
