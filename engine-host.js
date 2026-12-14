chrome.runtime.onConnect.addListener(port => {
  if (!["wuhp-engine", "wuhp-review-full"].includes(port.name)) return;
  const build = port.name === "wuhp-review-full" ? "stockfish-19-single" : "stockfish-19-lite-single";

  let worker;
  try {
    const workerUrl = chrome.runtime.getURL("vendor/" + build + ".js");
    const wasmUrl = chrome.runtime.getURL("vendor/" + build + ".wasm");
    worker = new Worker(`${workerUrl}#${encodeURIComponent(wasmUrl)}`);
  } catch (error) {
    port.postMessage({ type: "error", message: error.message || String(error) });
    port.disconnect();
    return;
  }

  worker.onmessage = event => {
    port.postMessage({ type: "uci", data: event.data });
  };
  worker.onerror = event => {
    port.postMessage({
      type: "error",
      message: event.message || `Stockfish worker error${event.filename ? ` in ${event.filename}` : ""}`
    });
  };
  port.onMessage.addListener(message => {
    if (message?.type === "command") worker.postMessage(message.command);
  });
  port.onDisconnect.addListener(() => worker.terminate());
});
