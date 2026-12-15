/* Wuhp Chess Coach extension build. Edit src/*.js, then run npm run build. */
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

/* ===== 00-config-state.js ===== */
console.log("[Wuhp Chess] Chrome extension started");

    if (window.__wuhpChessRecorderV04) return;
    window.__wuhpChessRecorderV04 = true;

    // ------------------------------------------------------------
    // Configuration
    // ------------------------------------------------------------

    const VERSION = "1.36.0";
    const INITIAL_FEN =
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    const SETTINGS_KEY = "wuhpChessRecorderSettings";

    // The API key is stored separately from settings so it can never end
    // up in an exported JSON file.
    const GEMINI_KEY_STORAGE = "wuhpGeminiApiKey";
    const GROQ_KEY_STORAGE = "wuhpGroqApiKey";
    const COACH_MEMORY_STORAGE = "wuhpCoachMemoryV1";
    const COACH_USAGE_STORAGE = "wuhpCoachUsageV1";
    const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
    const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
    const GROQ_MODEL = "qwen/qwen3.8-27b";
    const MAX_TOOL_ROUNDS = 3;
    const MAX_TOOL_CALLS_PER_ROUND = 4;
    const MAX_COACH_OUTPUT_TOKENS = 320;

    // Built-in fallback list, used until the live list (GET /models) loads.
    // Checked against ai.google.dev/gemini-api/docs/models and /deprecations.
    // The picker replaces this with the live list from your API key.
    const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

    const GEMINI_FALLBACK_MODELS = [
        { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (fastest)" },
        { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash (fast)" },
        { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (balanced)" },
        { id: "gemini-4-argon", label: "Gemini 4 Argon (most capable, slower)" },
        { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro (preview, slowest)" }
    ];

    // Never offered in the picker, per Google's deprecations page:
    //  - shut down:   gemini-3-pro-preview, gemini-3.1-flash-lite-preview
    //  - shutdown announced (May 2027): gemini-3.1-flash-lite
    //  - superseded, the endpoint silently routes to the newer model:
    //    gemini-3.7-flash -> 3.8, gemini-3.5-flash -> 3.6,
    //    gemini-3-flash-preview -> 3.6
    // Gemini 2.5 models are also left out: Google now limits them to
    // accounts that already used them and they need a different thinking API.
    const GEMINI_LEGACY = new Set([
        "gemini-3-pro-preview",
        "gemini-3.1-flash-lite-preview",
        "gemini-3.1-flash-lite",
        "gemini-3.7-flash",
        "gemini-3.5-flash",
        "gemini-3-flash-preview"
    ]);

    // Non-chat models (media, audio, embeddings, agents...) that the live
    // list can contain but which cannot run a text coaching conversation.
    const GEMINI_EXCLUDE =
        /(tts|live|image|embed|transcribe|omni|robotics|computer-use|audio|translate|banana|deep-research|antigravity|learnlm|aqa|veo|imagen|lyria)/i;

    const MAX_HISTORY_MESSAGES = 8;

    const DEFAULT_SETTINGS = {
        settingsVersion: 4,
        autoAnalyze: false,
        analysisDepth: 12,
        reviewEngine: "lite",
        reviewWriter: "",
        multiPV: 3,
        showLegalMoves: false,
        showThreats: false,
        previewTrades: false,
        previewBlunders: false,
        showUncovered: false,
        showEngineArrows: true,
        inspectOpponent: false,
        detectMate: true,
        mateSearchMoves: 1,
        detectChecks: false,
        checkDetectionSide: "player",
        autoHint: false,
        autoHintReveal: false,
        engineProfile: "balanced",
        geminiModel: DEFAULT_GEMINI_MODEL,
        ttsEnabled: true,
        ttsVoice: "",
        ttsRate: 1,
        sttLang: "",
        coachReplyStyle: "normal",
        activeTab: "game"
    };

    // Engine profiles. All share the same lite binary (no extra download).
    //  movetime: ms per search (null = use the depth setting)
    //  hash:     transposition table size in MB
    //  multiPV:  forced line count (null = use the Multi-PV setting)
    const ENGINE_PROFILES = {
        balanced: { label: "Balanced", movetime: null, hash: 32, multiPV: null },
        bullet:   { label: "Bullet (fast)", movetime: 250, hash: 16, multiPV: 1 },
        strong:   { label: "Strong (10 min)", movetime: 2500, hash: 64, multiPV: 1 }
    };

    const newId = () =>
        (crypto.randomUUID ? crypto.randomUUID() : "game-" + Date.now());

    const state = {
        gameId: newId(),
        startedAt: new Date().toISOString(),
        updatedAt: null,

        moves: [],
        snapshots: [],
        events: [],
        analysis: [],
        positions: [INITIAL_FEN],
        closed: false,

        initialBoardSignature: null,
        lastBoardSignature: null,
        lastMoveSignature: "",

        gameEnded: false,
        paused: false,
        initialized: false,
        chessErrorLogged: false,

        settings: loadSettings(),

        engine: {
            worker: null,
            status: "Not loaded",
            ready: false,
            loading: false,
            error: null,
            initPromise: null,
            lastInfo: null,
            currentAnalysis: {},
            currentAnalysisResult: null,
            analysisRunning: false,
            stopRequested: false,
            searching: false,
            searchDone: null,
            searchFen: null,
            sideToMove: "w",
            hash: null,
            needNewGame: true
        }
    };

    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

    function getProfile() {
        return ENGINE_PROFILES[state.settings.engineProfile] || ENGINE_PROFILES.balanced;
    }

    function loadSettings() {
        try {
            const saved = typeof GM_getValue === "function"
                ? GM_getValue(SETTINGS_KEY, {})
                : {};
            const merged = { ...DEFAULT_SETTINGS, ...saved };

            // An older version may have saved a model Google has retired
            // or superseded. Move to the current default.
            if (GEMINI_LEGACY.has(String(merged.geminiModel || "").replace(/^models\//, ""))) {
                merged.geminiModel = DEFAULT_GEMINI_MODEL;
            }

            // v1.1 defaults to the fastest model; move people who were
            // still on the old default.
            if ((saved.settingsVersion || 0) < 2) {
                if (merged.geminiModel === "gemini-3.8-flash") {
                    merged.geminiModel = DEFAULT_GEMINI_MODEL;
                }
            }

            if (!new Set(["player", "opponent", "both"]).has(merged.checkDetectionSide)) {
                merged.checkDetectionSide = "player";
            }
            const mateMoves = Number(merged.mateSearchMoves);
            merged.mateSearchMoves = Number.isInteger(mateMoves)
                ? Math.max(1, Math.min(6, mateMoves))
                : 1;
            merged.settingsVersion = 4;

            return merged;
        } catch {
            return { ...DEFAULT_SETTINGS };
        }
    }

    function saveSettings() {
        try {
            if (typeof GM_setValue === "function") {
                GM_setValue(SETTINGS_KEY, state.settings);
            }
        } catch (error) {
            console.warn("[Wuhp Chess] Settings save failed", error);
        }
    }

    function logEvent(type, data = {}) {
        state.events.push({ timestamp: new Date().toISOString(), type, ...data });
        state.updatedAt = new Date().toISOString();
    }

    function log(message, type = "info") {
        const line = `[${new Date().toLocaleTimeString()}] ${message}`;

        console[type === "error" ? "error" : "log"]("[Wuhp Chess]", line);

        const output = $("#wcr-log");

        if (output) {
            const item = document.createElement("div");
            item.textContent = line;
            item.dataset.type = type;
            output.prepend(item);

            while (output.children.length > 80) output.lastChild.remove();
        }
    }


/* ===== 10-board-capture.js ===== */
// ------------------------------------------------------------
    // Board extraction
    // ------------------------------------------------------------

    function squareToAlgebraic(square) {
        const match = String(square).match(/^square-(\d)(\d)$/);
        if (!match) return null;

        const file = Number(match[1]);
        const rank = Number(match[2]);

        if (file < 1 || file > 8 || rank < 1 || rank > 8) return null;

        return String.fromCharCode(96 + file) + rank;
    }

    function findBoardElement() {
        return $("#board-play-computer") ||
            $("wc-chess-board.board") ||
            $("wc-chess-board");
    }

    function readBoard() {
        const board = findBoardElement();
        if (!board) return null;

        const pieces = {};

        for (const element of $$(".piece", board)) {
            const classes = [...element.classList];
            const pieceClass = classes.find(v => /^[wb][pnbrqk]$/.test(v));
            const squareClass = classes.find(v => /^square-\d\d$/.test(v));

            if (!pieceClass || !squareClass) continue;

            const square = squareToAlgebraic(squareClass);
            if (!square) continue;

            pieces[square] = pieceClass;
        }

        return {
            pieces,
            signature: JSON.stringify(
                Object.entries(pieces).sort(([a], [b]) => a.localeCompare(b))
            ),
            timestamp: new Date().toISOString()
        };
    }

    function captureBoard(reason = "board_change") {
        if (state.paused) return;

        const board = readBoard();
        if (!board) return;

        if (!state.initialBoardSignature) {
            state.initialBoardSignature = board.signature;
        }

        if (board.signature === state.lastBoardSignature) return;

        // Chess.com can reset the board after a completed game.
        if (state.gameEnded && board.signature === state.initialBoardSignature) {
            state.lastBoardSignature = board.signature;
            return;
        }

        state.lastBoardSignature = board.signature;

        const snapshot = {
            index: state.snapshots.length,
            timestamp: board.timestamp,
            reason,
            pieces: board.pieces,
            moveCountAtCapture: state.moves.length,
            lastPlyAtCapture: state.moves.length
                ? state.moves[state.moves.length - 1].ply
                : 0,
            moveListSignatureAtCapture: state.lastMoveSignature
        };

        state.snapshots.push(snapshot);

        logEvent("board_snapshot", {
            snapshotIndex: snapshot.index,
            moveCount: snapshot.moveCountAtCapture
        });

        updateUI();
    }

    // ------------------------------------------------------------
    // Move-list extraction
    // ------------------------------------------------------------

    function extractSan(node) {
        if (!node) return "";

        const figurine = node.querySelector("[data-figurine]");
        const figurineLetter = figurine
            ? figurine.getAttribute("data-figurine")
            : "";

        let text = node.textContent || "";

        if (figurine) text = text.replace(figurine.textContent || "", "");

        text = text
            .replace(/\s+/g, "")
            .replace(/[♔♕♖♗♘♙♚♛♜♝♞♟]/g, "")
            .trim();

        if (figurineLetter) text = figurineLetter.toUpperCase() + text;

        return text;
    }

    function readMoves() {
        const container = $("wc-simple-move-list");
        if (!container) return [];

        const result = [];

        for (const row of $$(".move-list-row", container)) {
            const moveNumber = Number(
                row.getAttribute("data-whole-move-number") || 0
            );

            for (const node of $$(".main-line-ply", row)) {
                const nodeId = node.getAttribute("data-node") || "";

                const color = node.classList.contains("white-move")
                    ? "white"
                    : node.classList.contains("black-move")
                        ? "black"
                        : null;

                if (!color) continue;

                const san = extractSan(node);
                if (!san) continue;

                const plyMatch = nodeId.match(/-(\d+)$/);

                result.push({
                    ply: plyMatch ? Number(plyMatch[1]) + 1 : result.length + 1,
                    moveNumber,
                    color,
                    san,
                    nodeId
                });
            }
        }

        return result.sort((a, b) => a.ply - b.ply);
    }

    // ------------------------------------------------------------
    // SAN -> UCI and FEN reconstruction using chess.js (0.10.x API)
    // ------------------------------------------------------------

    function getChessConstructor() {
        if (typeof Chess !== "undefined") return Chess;
        if (typeof window.Chess !== "undefined") return window.Chess;

        throw new Error("chess.js did not load. Check the @require line.");
    }

    function reconstructMoves(moves) {
        const ChessConstructor = getChessConstructor();
        const chess = new ChessConstructor();

        const reconstructed = [];
        const positions = [chess.fen()];

        for (let index = 0; index < moves.length; index++) {
            const original = moves[index];

            let result = null;

            try {
                result = chess.move(original.san);
            } catch {
                result = null;
            }

            if (!result) {
                reconstructed.push({
                    ...original,
                    uci: null,
                    from: null,
                    to: null,
                    piece: null,
                    captured: null,
                    fenBefore: positions[index],
                    fenAfter: null,
                    reconstructionError: "Could not parse SAN"
                });
                break;
            }

            reconstructed.push({
                ...original,
                uci: result.from + result.to + (result.promotion || ""),
                from: result.from,
                to: result.to,
                piece: result.piece,
                captured: result.captured || null,
                promotion: result.promotion || null,
                sanCanonical: result.san,
                fenBefore: positions[index],
                fenAfter: chess.fen(),
                reconstructionError: null
            });

            positions.push(chess.fen());
        }

        return {
            moves: reconstructed,
            positions,
            complete: reconstructed.length === moves.length &&
                reconstructed.every(move => !move.reconstructionError)
        };
    }

    // Safe wrapper: never throws, returns null if chess.js is unavailable.
    function safeReconstruct(moves) {
        try {
            return reconstructMoves(moves);
        } catch (error) {
            if (!state.chessErrorLogged) {
                state.chessErrorLogged = true;
                log(error.message, "error");
            }
            return null;
        }
    }

    function renderMoveChatTag(move) {
        if (!move || move.reconstructionError || !move.from || !move.to) return;
        const side = move.color === "white" ? "White" : "Black";
        const piece = PIECE_NAMES[move.piece] || "piece";
        const notation = `${move.moveNumber || ""}${move.color === "white" ? "." : "..."}${move.sanCanonical || move.san}`;
        let detail = `${piece} ${move.from} → ${move.to}`;
        if (move.captured) {
            const captured = PIECE_NAMES[move.captured] || "piece";
            detail += `, capturing ${captured} on ${move.to}`;
        }
        if (move.promotion) detail += `, promotes to ${PIECE_NAMES[move.promotion] || "queen"}`;
        if (String(move.san).includes("#")) detail += ", checkmate";
        else if (String(move.san).includes("+")) detail += ", check";
        coachLog("tool", `${side} · ${notation} · ${detail}`);
    }

    function logNewMoveTags(previousMoves, nextMoves, hadPreviousSnapshot) {
        if (!hadPreviousSnapshot) return;
        let common = 0;
        while (common < previousMoves.length && common < nextMoves.length) {
            const before = previousMoves[common];
            const after = nextMoves[common];
            const same = before.uci && after.uci
                ? before.uci === after.uci
                : before.ply === after.ply && before.color === after.color && before.san === after.san;
            if (!same) break;
            common++;
        }
        for (const move of nextMoves.slice(common)) renderMoveChatTag(move);
    }

    function syncMoves() {
        if (state.paused) return;

        const rawMoves = readMoves();

        const signature = JSON.stringify(
            rawMoves.map(m => [m.ply, m.color, m.san, m.nodeId])
        );

        if (signature === state.lastMoveSignature) return;

        const reconstructed = safeReconstruct(rawMoves);

        // chess.js missing: keep raw moves so the recorder still works.
        if (!reconstructed) {
            state.lastMoveSignature = signature;
            state.moves = rawMoves;
            updateUI();
            return;
        }

        const previousMoves = state.moves;
        const hadPreviousSnapshot = Boolean(state.lastMoveSignature);
        const previousCount = state.moves.length;
        const previousMoveKey = state.moves.map(move => move.uci || move.san).join(" ");
        const nextMoveKey = reconstructed.moves.map(move => move.uci || move.san).join(" ");
        if (previousMoveKey !== nextMoveKey) {
            if (deepReviewBusy) stopDeepGameReview("The game changed; run the review again when it is ready.");
            state.analysis = [];
            $("#wcr-current-card")?.replaceChildren();
            const report = $("#wcr-game-review-output");
            if (report && !deepReviewBusy) report.textContent = "The game changed. Run a new review to refresh this breakdown.";
        }

        // Fewer moves than before means a new game started: reset the hash.
        if (reconstructed.moves.length < previousCount) {
            state.engine.needNewGame = true;
        }

        state.lastMoveSignature = signature;
        state.moves = reconstructed.moves;
        state.positions = reconstructed.positions;
        logNewMoveTags(previousMoves, state.moves, hadPreviousSnapshot);

        const resultNode = $("wc-simple-move-list")?.textContent || "";
        state.gameEnded = /\b(1-0|0-1|1\/2-1\/2)\b/.test(resultNode);
        updateLearningPlanForMoves();

        if (previousCount !== state.moves.length) {
            log(`Move list updated: ${state.moves.length} plies`);
            logEvent("move_list_updated", { moveCount: state.moves.length });
        }

        if (!reconstructed.complete && rawMoves.length) {
            const failed = reconstructed.moves.find(m => m.reconstructionError);

            if (failed) {
                log(
                    `Move reconstruction stopped at ply ${failed.ply}: ${failed.san}`,
                    "error"
                );
            }
        }

        updateUI();
        scheduleAutoHint();
        scheduleCoachPrefetch();

        if (
            state.settings.autoAnalyze &&
            reconstructed.complete &&
            state.moves.length
        ) {
            scheduleCurrentPositionAnalysis();
        }
    }


/* ===== 20-engine-recording.js ===== */
// ------------------------------------------------------------
    // Stockfish engine
    // ------------------------------------------------------------

    // Message waiters: lets async code await a specific engine reply.
    const engineWaiters = [];

    function waitForMessage(test, timeoutMs, label) {
        return new Promise((resolve, reject) => {
            let timer;
            const waiter = {
                test,
                resolve: message => {
                    clearTimeout(timer);
                    resolve(message);
                },
                reject: error => {
                    clearTimeout(timer);
                    const i = engineWaiters.indexOf(waiter);
                    if (i >= 0) engineWaiters.splice(i, 1);
                    reject(error);
                }
            };

            timer = setTimeout(() => {
                const i = engineWaiters.indexOf(waiter);
                if (i >= 0) engineWaiters.splice(i, 1);
                reject(new Error(`${label} timed out.`));
            }, timeoutMs);

            engineWaiters.push(waiter);
        });
    }

    // Extension network requests are proxied through the MV3 service worker,
    // which owns the host permissions and streams text responses.
    function gmFetch(url, headers = {}) {
        return chromeNetRequest({ method: "GET", url, headers, timeout: 60000 })
            .then(response => {
                if (response.status < 200 || response.status >= 300) {
                    const error = new Error(`HTTP ${response.status}`);
                    error.status = response.status;
                    error.body = response.text || "";
                    throw error;
                }
                return response.text;
            });
    }

    // POST JSON through Tampermonkey (bypasses page CSP / CORS).
    // Resolves with { status, text } for any HTTP status.
    function gmPostJson(url, body, headers = {}, onprogress = null, timeout = 90000, requestOwner = null) {
        const request = chromeNetRequest({
            method: "POST", url, headers: { "Content-Type": "application/json", ...headers },
            body: JSON.stringify(body), timeout, onprogress
        });
        if (requestOwner) requestOwner.request = request;
        return request.then(response => ({ status: response.status, text: response.text || "" }))
            .finally(() => {
                if (requestOwner?.request === request) requestOwner.request = null;
            });
    }

    async function createEngineWorker(full = false) {
        const host = await chrome.runtime.sendMessage({ type: "wuhp-ensure-engine-host" });
        if (!host?.ok) throw new Error(host?.error || "Could not start the Stockfish extension worker host.");

        const port = chrome.runtime.connect({ name: full ? "wuhp-review-full" : "wuhp-engine" });
        let pendingWorkerError = null;
        const worker = {
            onmessage: null,
            _onerror: null,
            get onerror() { return this._onerror; },
            set onerror(handler) {
                this._onerror = handler;
                if (handler && pendingWorkerError) handler(pendingWorkerError);
            },
            closed: false,
            postMessage(command) {
                port.postMessage({ type: "command", command });
            },
            terminate() {
                this.closed = true;
                port.disconnect();
            }
        };
        port.onMessage.addListener(message => {
            if (message?.type === "uci") worker.onmessage?.({ data: message.data });
            else if (message?.type === "error") {
                pendingWorkerError = { message: message.message };
                worker.onerror?.(pendingWorkerError);
            }
        });
        port.onDisconnect.addListener(() => {
            if (!worker.closed) {
                pendingWorkerError = { message: chrome.runtime.lastError?.message || "Stockfish worker host disconnected." };
                worker.onerror?.(pendingWorkerError);
            }
        });

        log("Stockfish worker connected through the extension host.");
        return worker;
    }

    function engineSend(command) {
        if (!state.engine.worker) throw new Error("Engine is not initialized.");
        state.engine.worker.postMessage(command);
    }

    function handleEngineMessage(message) {
        // Resolve any waiters first.
        for (let i = engineWaiters.length - 1; i >= 0; i--) {
            if (engineWaiters[i].test(message)) {
                const [waiter] = engineWaiters.splice(i, 1);
                waiter.resolve(message);
            }
        }

        if (message.startsWith("info ")) parseEngineInfo(message);
    }

    function decodeEngineInfo(message, side) {
        const score = message.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
        if (!score) return;

        const depth = message.match(/\bdepth\s+(\d+)/);
        const multipv = message.match(/\bmultipv\s+(\d+)/);
        const nodes = message.match(/\bnodes\s+(\d+)/);
        const nps = message.match(/\bnps\s+(\d+)/);
        const pv = message.match(/\bpv\s+(.+)$/);

        // UCI scores are from the side-to-move's view. Normalize to White.
        const sign = side === "b" ? -1 : 1;

        const info = {
            depth: depth ? Number(depth[1]) : 0,
            multipv: multipv ? Number(multipv[1]) : 1,
            scoreType: score[1],
            score: sign * Number(score[2]),
            nodes: nodes ? Number(nodes[1]) : 0,
            nps: nps ? Number(nps[1]) : 0,
            pv: pv ? pv[1].trim().split(/\s+/) : [],
            raw: message
        };

        return info;
    }

    function parseEngineInfo(message) {
        const info = decodeEngineInfo(message, state.engine.sideToMove);
        if (!info) return;
        // Quiet searches (the coach's background analysis) must not touch what
        // the Engine tab and board arrows are showing.
        if (state.engine.quiet) {
            state.engine.quietAnalysis[info.multipv] = info;
            return;
        }

        state.engine.lastInfo = info;
        state.engine.currentAnalysis[info.multipv] = info;

        updateUI();
    }

    async function initializeEngine() {
        if (state.engine.ready) return;

        if (!state.engine.initPromise) {
            state.engine.initPromise = (async () => {
                state.engine.status = "Loading";
                state.engine.loading = true;
                state.engine.error = null;
                updateUI();

                const worker = await createEngineWorker();
                state.engine.worker = worker;

                worker.onmessage = event => {
                    handleEngineMessage(
                        typeof event.data === "string"
                            ? event.data
                            : String(event.data)
                    );
                };

                worker.onerror = event => {
                    state.engine.error = event.message ||
                        `Worker error${event.filename ? ` in ${event.filename}` : ""}${event.lineno ? `:${event.lineno}` : ""}`;
                    for (const waiter of [...engineWaiters]) waiter.reject(new Error(state.engine.error));
                    state.engine.status = "Engine error";
                    log(state.engine.error, "error");
                    updateUI();
                };
                if (state.engine.error) throw new Error(state.engine.error);

                const uciok = waitForMessage(
                    m => m === "uciok", 45000, "Stockfish UCI handshake"
                );
                worker.postMessage("uci");
                await uciok;

                engineSend("setoption name Threads value 1");
                engineSend(
                    `setoption name MultiPV value ${state.settings.multiPV}`
                );

                const readyok = waitForMessage(
                    m => m === "readyok", 15000, "Engine ready check"
                );
                engineSend("isready");
                await readyok;

                state.engine.ready = true;
                state.engine.loading = false;
                state.engine.status = "Ready";
                state.engine.hash = null;
                state.engine.needNewGame = true;
                log("Stockfish is ready.");
                updateUI();
            })().catch(error => {
                state.engine.initPromise = null;
                state.engine.loading = false;
                state.engine.ready = false;
                state.engine.status = "Failed";
                state.engine.error = error.message;

                if (state.engine.worker) {
                    state.engine.worker.terminate();
                    state.engine.worker = null;
                }

                log("Engine failed: " + error.message, "error");
                updateUI();
                throw error;
            });
        }

        return state.engine.initPromise;
    }

    function stopEngineSearch() {
        if (!state.engine.worker || !state.engine.searching) return;
        engineSend("stop");
    }

    function scoreToWhitePawns(info) {
        if (!info) return null;

        if (info.scoreType === "mate") {
            return {
                mate: info.score,
                text: `Mate in ${Math.abs(info.score)} (${info.score > 0 ? "White" : "Black"})`
            };
        }

        return {
            cp: info.score,
            pawns: info.score / 100,
            text: (info.score >= 0 ? "+" : "") + (info.score / 100).toFixed(2)
        };
    }

    function linesFromStore(store) {
        return Object.values(store || {})
            .sort((a, b) => a.multipv - b.multipv)
            .map(info => ({ ...info, evaluation: scoreToWhitePawns(info) }));
    }

    function getCurrentEngineLines() {
        return linesFromStore(state.engine.currentAnalysis);
    }

    // ------------------------------------------------------------
    // Engine position analysis
    // ------------------------------------------------------------

    async function analyzeFen(fen, options = {}) {
        await initializeEngine();

        // Stop any running search and wait for it to finish.
        if (state.engine.searching) {
            if (options.dontInterrupt) throw new Error("Stockfish became busy; mate search will retry.");
            engineSend("stop");
            try { await state.engine.searchDone; } catch { /* ignore */ }
        }

        const profile = getProfile();
        const useDepth = Boolean(options.depth);
        const depth = Number(options.depth || state.settings.analysisDepth);
        const mateMoves = Math.max(0, Math.min(6, Math.floor(Number(options.mateMoves) || 0)));
        const multiPV = Number(
            options.multiPV || profile.multiPV || state.settings.multiPV
        );
        const movetime = Number(options.movetime) ||
            (!useDepth ? profile.movetime : null);

        const quiet = Boolean(options.quiet);
        state.engine.quiet = quiet;

        if (quiet) {
            state.engine.quietAnalysis = {};
        } else {
            state.engine.currentAnalysis = {};
            state.engine.lastInfo = null;
            state.engine.searchFen = fen;
        }

        state.engine.sideToMove = fen.split(" ")[1] === "b" ? "b" : "w";

        if (state.engine.hash !== profile.hash) {
            engineSend(`setoption name Hash value ${profile.hash}`);
            state.engine.hash = profile.hash;
        }

        engineSend(`setoption name MultiPV value ${multiPV}`);

        // Only reset the hash for a genuinely new game.
        if (state.engine.needNewGame) {
            engineSend("ucinewgame");
            state.engine.needNewGame = false;
        }

        const readyok = waitForMessage(
            m => m === "readyok", 15000, "Engine ready check"
        );
        engineSend("isready");
        await readyok;

        const done = waitForMessage(
            m => m.startsWith("bestmove "), 10 * 60 * 1000, "Search"
        );

        state.engine.searching = true;
        state.engine.searchDone = done;

        engineSend("position fen " + fen);

        if (mateMoves) {
            engineSend(`go mate ${mateMoves}`);
        } else if (movetime) {
            engineSend(`go movetime ${movetime}`);
        } else {
            engineSend(`go depth ${depth}`);
        }

        let message;
        let mateSearchTimer = null;
        let mateSearchTimedOut = false;

        try {
            if (mateMoves) {
                const timeout = Math.max(500, Number(options.mateTimeout) || 2500);
                mateSearchTimer = setTimeout(() => {
                    if (state.engine.searching && state.engine.searchDone === done) {
                        mateSearchTimedOut = true;
                        try { engineSend("stop"); } catch { /* worker may have failed */ }
                    }
                }, timeout);
            }
            message = await done;
        } finally {
            clearTimeout(mateSearchTimer);
            state.engine.searching = false;
        }

        const match = message.match(/^bestmove\s+(\S+)(?:\s+ponder\s+(\S+))?/);

        if (!mateMoves && state.settings.detectMate) {
            const store = quiet ? state.engine.quietAnalysis : state.engine.currentAnalysis;
            recordMateEvidence(fen, {lines: [store?.[1]]});
        }

        if (quiet) {
            const store = state.engine.quietAnalysis;
            state.engine.quiet = false;

            return {
                bestMove: match?.[1] || null,
                ponder: match?.[2] || null,
                info: store[1] || null,
                lines: linesFromStore(store),
                mateSearchTimedOut
            };
        }

        return {
            bestMove: match?.[1] || null,
            ponder: match?.[2] || null,
            // Line 1 is the best line; lastInfo could be a lower PV line.
            info: state.engine.currentAnalysis[1] || state.engine.lastInfo,
            lines: getCurrentEngineLines(),
            mateSearchTimedOut
        };
    }

    async function analyzeCurrentPosition() {
        if (state.engine.analysisRunning) {
            state.engine.stopRequested = true;
            stopEngineSearch();
            return;
        }

        syncMoves();

        let fen = INITIAL_FEN;

        if (state.moves.length) {
            const reconstructed = safeReconstruct(state.moves);

            if (!reconstructed || !reconstructed.complete) {
                log(
                    "Cannot analyze: the move list could not be fully reconstructed.",
                    "error"
                );
                return;
            }

            fen = reconstructed.positions[reconstructed.positions.length - 1];
        }

        state.engine.analysisRunning = true;
        state.engine.stopRequested = false;
        state.engine.status = "Analyzing";
        updateUI();

        try {
            const result = await analyzeFen(fen);

            state.engine.currentAnalysisResult = {
                fen,
                result,
                timestamp: new Date().toISOString()
            };

            log(
                "Best move: " + (result.bestMove || "Unavailable") +
                " | " + (result.info?.raw || "No evaluation")
            );

            logEvent("position_analyzed", {
                fen,
                bestMove: result.bestMove,
                info: result.info
            });
        } catch (error) {
            log("Position analysis failed: " + error.message, "error");
        } finally {
            state.engine.analysisRunning = false;
            state.engine.stopRequested = false;
            state.engine.status = state.engine.ready
                ? "Ready"
                : state.engine.status;
            updateUI();
        }
    }

    // ------------------------------------------------------------
    // Full game analysis
    // ------------------------------------------------------------

    function classifyMove(loss) {
        if (loss >= 3.0) return "blunder";
        if (loss >= 1.0) return "mistake";
        if (loss >= 0.5) return "inaccuracy";
        return "normal";
    }

    // Scores are already White-perspective; convert to the mover's view.
    function moverPerspective(score, color) {
        if (!score) return null;

        let cp;

        if (score.cp !== undefined) cp = score.cp;
        else if (score.mate !== undefined) cp = score.mate > 0 ? 10000 : -10000;
        else return null;

        return color === "white" ? cp : -cp;
    }

    async function analyzeGame(options = {}) {
        if (state.engine.analysisRunning) {
            log("Analysis is already running.");
            return false;
        }

        syncMoves();

        if (!state.moves.length) {
            log("No moves available to analyze.", "error");
            return false;
        }

        const reconstruction = safeReconstruct(state.moves);

        if (!reconstruction || !reconstruction.complete) {
            log("Game analysis stopped because move reconstruction failed.", "error");
            return false;
        }

        const requestedDepth = Number(options.depth);
        const depth = Number.isFinite(requestedDepth) && requestedDepth > 0
            ? Math.max(6, Math.min(20, Math.floor(requestedDepth)))
            : state.settings.analysisDepth;
        const requestedMultiPV = Number(options.multiPV);
        const multiPV = Number.isFinite(requestedMultiPV) && requestedMultiPV > 0
            ? Math.max(1, Math.min(5, Math.floor(requestedMultiPV)))
            : state.settings.multiPV;

        state.engine.analysisRunning = true;
        state.engine.stopRequested = false;
        state.engine.status = "Analyzing game";
        updateUI();

        const results = [];
        state.analysis = [];
        const model = options.model === "full" ? "full" : "lite";
        const workerName = "review-" + model;
        const game = new (getChessConstructor())();
        const search = fen => auxiliarySearch(workerName, fen, {
            depth, multiPV, current: () => !state.engine.stopRequested
        });
        try {
            // Share one evaluation across adjacent plies at identical search settings.
            let before = await search(reconstruction.positions[0]);
            for (let i = 0; i < reconstruction.moves.length; i++) {
                if (state.engine.stopRequested) break;
                const move = reconstruction.moves[i];
                const forced = game.moves().length === 1;
                const played = game.move(move.san);
                if (!played) throw Error("Could not replay ply " + move.ply);
                const matePlayed = game.in_checkmate();
                const draw = !matePlayed && i === reconstruction.moves.length - 1 && game.in_draw();
                const after = matePlayed || draw ? null : await search(reconstruction.positions[i + 1]);
                if (state.engine.stopRequested) break;
                const beforeScore = scoreToWhitePawns(before.info);
                const afterScore = matePlayed ? {mate: played.color === "w" ? 1 : -1}
                    : draw ? {cp:0, pawns:0, text:"Draw"} : scoreToWhitePawns(after?.info);
                if (!beforeScore || !afterScore || !before.bestMove) throw Error("Missing engine evaluation on ply " + move.ply);
                const color = played.color === "w" ? "white" : "black";
                const metrics = reviewMoveMetrics(beforeScore, afterScore, color,
                    forced || matePlayed || move.uci === before.bestMove);
                results.push({
                    ply: move.ply,
                    moveNumber: move.moveNumber,
                    color,
                    san: played.san,
                    uci: move.uci,
                    from: move.from,
                    to: move.to,
                    piece: move.piece,

                    evaluationBefore: beforeScore,
                    evaluationAfter: afterScore,

                    bestMove: before.bestMove,
                    reviewLine: pvToSan(reconstruction.positions[i], before.lines[0]?.pv || [], 3),
                    bestMoveSan: before.bestMove
                        ? pvToSan(reconstruction.positions[i], [before.bestMove], 1)[0] || null
                        : null,
                    topMoves: before.lines.slice(0, 3).map(line => line.pv?.[0]).filter(Boolean),
                    ponder: before.ponder,

                    ...metrics, forced, model, multiPV, depth
                });
                before = after;

                state.analysis = results;
                if (deepReviewBusy) {
                    setDeepReviewStatus(`Stockfish: ${i + 1}/${reconstruction.moves.length} plies`, "busy");
                }
                if (typeof options.onProgress === "function") {
                    try { options.onProgress(i + 1, reconstruction.moves.length); } catch { /* progress UI is advisory */ }
                }
                updateUI();
            }

            state.analysis = results;

            const complete = results.length === reconstruction.moves.length && !state.engine.stopRequested;
            log(complete
                ? `Game analysis finished: ${results.length} moves analyzed.`
                : `Game analysis stopped early: ${results.length}/${reconstruction.moves.length} moves analyzed.`);
            if (complete) logEvent("game_analysis_completed", { analyzedMoves: results.length, depth });
            return complete;
        } catch (error) {
            log("Game analysis error: " + error.message, "error");
            if (deepReviewBusy) throw error;
            return false;
        } finally {
            auxiliaryWorkers.get(workerName)?.close?.();
            auxiliaryWorkers.delete(workerName);
            state.engine.analysisRunning = false;
            state.engine.stopRequested = false;
            state.engine.status = state.engine.ready
                ? "Ready"
                : "Idle";
            updateUI();
        }
    }

    let deepReviewBusy = false;
    let deepReviewRunId = 0;
    let deepReviewRequestOwner = null;

    function setDeepReviewStatus(text, kind = "idle") {
        const status = $("#wcr-game-review-status");
        if (status) {
            status.textContent = text;
            status.dataset.state = kind;
        }
        const run = $("#wcr-run-game-review");
        const stop = $("#wcr-stop-game-review");
        for (const id of ["wcr-review-engine","wcr-review-depth","wcr-depth","wcr-multipv","wcr-review-writer"]) {
            const control = $("#" + id);
            if (control) control.disabled = deepReviewBusy;
        }
        if (run) run.disabled = deepReviewBusy;
        if (stop) stop.disabled = !deepReviewBusy;
    }

    function gameAnalysisMatchesCurrentMoves() {
        return state.analysis.length === state.moves.length &&
            state.analysis.every((item, index) => item.uci && item.uci === state.moves[index]?.uci && item.depth === state.settings.analysisDepth && item.model === state.settings.reviewEngine && item.multiPV === state.settings.multiPV);
    }

    function buildDeepGameReviewData() {
        const ctx = getLiveContext();
        if (!ctx) throw new Error("Open a game board before running a game review.");

        const playerColor = ctx.userColor === "b" ? "black" : "white";
        const statsFor = color => {
            const moves = state.analysis.filter(item => item.color === color && Number.isFinite(item.evaluationLoss));
            const counts = { blunder: 0, mistake: 0, inaccuracy: 0, miss: 0 };
            for (const move of moves) if (counts[move.classification] !== undefined) counts[move.classification]++;
            const bestHits = moves.filter(move => move.uci === move.bestMove).length;
            const topHits = moves.filter(move => (move.topMoves || [move.bestMove]).includes(move.uci)).length;
            const averageLoss = moves.length
                ? Number((moves.reduce((sum, move) => sum + move.evaluationLoss, 0) / moves.length).toFixed(2))
                : null;
            return { moves: moves.length, ...counts, bestHits, topHits, averageLoss };
        };

        const playerMoves = state.analysis.filter(item => item.color === playerColor && Number.isFinite(item.evaluationLoss));
        const strongMoves = playerMoves
            .filter(move => move.evaluationLoss <= 0.25 && (move.topMoves || [move.bestMove]).includes(move.uci))
            .slice(0, 4)
            .map(move => ({ ply: move.ply, played: move.san, loss: Number(move.evaluationLoss.toFixed(1)) }));
        const playerEval = score => score?.mate != null
            ? (moverPerspective(score,playerColor) > 0 ? "mate for player in " : "mate against player in ") + Math.abs(score.mate)
            : Number((moverPerspective(score,playerColor)/100).toFixed(1));
        const turningPoints = state.analysis
            .filter(move => isReviewError(move))
            .sort((a, b) => b.chanceLoss - a.chanceLoss)
            .slice(0, 8)
            .map(move => ({
                ply: move.ply,
                side: move.color,
                played: move.san,
                grade: move.classification,
                loss: Number(move.evaluationLoss.toFixed(1)),
                chanceLostPoints: +move.chanceLoss.toFixed(1),
                playerEvalBefore: playerEval(move.evaluationBefore),
                playerEvalAfter: playerEval(move.evaluationAfter),
                engineChoice: move.bestMoveSan || undefined
            }));

        const reconstruction = safeReconstruct(state.moves);
        let finalPosition = "not determined";
        if (reconstruction?.complete) {
            try {
                const chess = new (getChessConstructor())();
                chess.load(reconstruction.positions.at(-1));
                if (chess.in_checkmate()) {
                    const last = state.moves.at(-1);
                    finalPosition = `checkmate after ${last?.san || "the final move"} by ${last?.color || "unknown side"}; ${chess.turn() === "w" ? "White" : "Black"} is mated`;
                } else if (state.gameEnded) finalPosition = "game ended; no checkmate in the recorded final position";
            } catch { /* keep the neutral status */ }
        }

        const resultMatch = String($("wc-simple-move-list")?.textContent || "").match(/\b(?:1-0|0-1|1\/2-1\/2)\b/);
        const depth = state.analysis[0]?.depth || state.settings.analysisDepth;
        return {
            player: playerColor,
            result: resultMatch?.[0] || "not shown",
            finalPosition,
            analyzedPlies: state.analysis.length,
            depth,
            playerStats: statsFor(playerColor),
            opponentStats: statsFor(playerColor === "white" ? "black" : "white"),
            strongExamples: strongMoves,
            turningPoints,
            openingSequence: movesToText(state.moves.slice(0, 16)),
            finalSequence: movesToText(state.moves.slice(-10))
        };
    }

    function stopDeepGameReview(message = "Review stopped.") {
        if (!deepReviewBusy) return;
        deepReviewRunId++;
        deepReviewBusy = false;
        if (state.engine.analysisRunning) {
            state.engine.stopRequested = true;
            auxiliaryWorkers.get("review-" + state.settings.reviewEngine)?.close?.();
        }
        const owner = deepReviewRequestOwner;
        deepReviewRequestOwner = null;
        if (owner?.request?.abort) {
            try { owner.request.abort(); } catch { /* run id prevents stale output */ }
        }
        setDeepReviewStatus(message, "idle");
    }

    function escapeReviewHtml(text) {
        return String(text || "").replace(/[&<>"']/g, char => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
        })[char]);
    }

    function formatReviewInline(text) {
        return escapeReviewHtml(text)
            .replace(/`([^`]+)`/g, "<code>$1</code>")
            .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
            .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    }

    function renderReviewMarkdown(markdown) {
        const source = String(markdown || "")
            .replace(/^\s*```(?:markdown|md)?\s*/i, "")
            .replace(/\s*```\s*$/, "")
            .replace(/\r\n?/g, "\n");
        const lines = source.split("\n").map(line => line.replace(/\\(?=[#*])/g, ""));
        const html = [];
        let paragraph = [];
        let inList = false;
        const flushParagraph = () => {
            if (!paragraph.length) return;
            html.push(`<p>${formatReviewInline(paragraph.join(" "))}</p>`);
            paragraph = [];
        };
        const closeList = () => {
            if (!inList) return;
            html.push("</ul>");
            inList = false;
        };

        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) {
                flushParagraph();
                closeList();
                continue;
            }
            const heading = line.match(/^(#{1,3})\s+(.+)$/);
            const boldHeading = !heading && line.match(/^\*\*(Game overview|Strengths|Areas to improve|Turning points|Training focus):?\*\*$/i);
            if (heading || boldHeading) {
                flushParagraph();
                closeList();
                const level = heading ? (heading[1].length === 1 ? 2 : 3) : 3;
                const title = heading ? heading[2] : boldHeading[1];
                html.push(`<h${level}>${formatReviewInline(title.replace(/:$/, ""))}</h${level}>`);
                continue;
            }
            const bullet = line.match(/^(?:[-+*])\s+(.+)$/);
            if (bullet) {
                flushParagraph();
                if (!inList) { html.push("<ul>"); inList = true; }
                html.push(`<li>${formatReviewInline(bullet[1])}</li>`);
                continue;
            }
            closeList();
            paragraph.push(line);
        }
        flushParagraph();
        closeList();
        return html.join("");
    }

    async function runDeepGameReview() {
        setTab("analysis");
        if (deepReviewBusy) return;
        if (state.engine.analysisRunning) {
            setDeepReviewStatus("Stockfish is busy. Wait for it to finish, then retry.", "busy");
            return;
        }

        syncMoves();
        if (!state.moves.length) {
            setDeepReviewStatus("No recorded moves to review yet.", "error");
            return;
        }

        deepReviewBusy = true;
        const runId = ++deepReviewRunId;
        const owner = { request: null };
        deepReviewRequestOwner = owner;
        setDeepReviewStatus("Preparing Stockfish review…", "busy");

        try {
            if (!gameAnalysisMatchesCurrentMoves()) {
                const complete = await analyzeGame({model: state.settings.reviewEngine});
                if (runId !== deepReviewRunId) return;
                if (!complete || !gameAnalysisMatchesCurrentMoves()) {
                    throw new Error("Stockfish analysis did not finish. Retry the review or check the log for details.");
                }
            }

            const payload = buildDeepGameReviewData();
            const card = makeReviewCard(payload);
            payload.playerStats.accuracy = card.sides[payload.player].accuracy;
            payload.opponentStats.accuracy = card.sides[payload.player === "white" ? "black" : "white"].accuracy;
            renderScorecard($("#wcr-current-card"), card);
            const finished = state.gameEnded || /checkmate after/.test(payload.finalPosition) ||
                new (getChessConstructor())(state.positions.at(-1)).game_over();
            if (finished) {
                const saved = await chrome.runtime.sendMessage({type: "wuhp-save-review", card});
                if (runId !== deepReviewRunId) return;
                if (!saved?.ok) throw Error("Could not save this game review locally.");
                renderReviewHistory(saved.cards);
                const reviewedAt = saved.cards.find(row => row.id === card.id)?.date || card.date;
                const previous = saved.cards.filter(row => row.date < reviewedAt && sameReviewSettings(row, card) &&
                    row.sides[row.player].accuracy != null).slice(0, 5);
                if (previous.length) {
                    const mean = previous.reduce((n, r) => n + r.sides[r.player].accuracy, 0) / previous.length;
                    payload.recentProgress = {games: previous.length, previousMeanAccuracy: +mean.toFixed(1),
                        currentAccuracy: card.sides[card.player].accuracy};
                }
            }
            if (state.settings.reviewWriter === "local") {
                $("#wcr-game-review-output").textContent = "Engine only. Choose a writer above to add commentary.";
                setDeepReviewStatus("Review ready", "ready");
                return;
            }
            if (!coach.apiKey && !coach.groqApiKey) {
                $("#wcr-game-review-output").textContent = "Add a model key for a written coaching breakdown.";
                setDeepReviewStatus("Stockfish review ready", "ready");
                return;
            }
            setDeepReviewStatus("Coach is writing the breakdown…", "busy");
            const result = await requestDeepGameReview(payload, owner);
            if (runId !== deepReviewRunId) return;

            const output = $("#wcr-game-review-output");
            if (output) setHTML(output, renderReviewMarkdown(result.text));
            setDeepReviewStatus(`${result.provider} · ${result.outputTokens} output tokens`, "ready");
            log(`Deep game review: ${result.provider}, ${payload.analyzedPlies} plies, ${result.outputTokens} output tokens.`);
        } catch (error) {
            if (runId !== deepReviewRunId || error?.aborted) return;
            setDeepReviewStatus(error.message || "Game review failed.", "error");
            const output = $("#wcr-game-review-output");
            if (output) output.textContent = "The review did not finish. Fix the reported issue and run it again.";
            log("Deep game review failed: " + error.message, "error");
        } finally {
            if (runId === deepReviewRunId) {
                deepReviewBusy = false;
                deepReviewRequestOwner = null;
                const status = $("#wcr-game-review-status");
                setDeepReviewStatus(status?.textContent || "Ready", status?.dataset.state || "idle");
            }
        }
    }

    // ------------------------------------------------------------
    // Optional analysis scheduling
    // ------------------------------------------------------------

    let autoAnalysisTimer = null;

    function scheduleCurrentPositionAnalysis() {
        clearTimeout(autoAnalysisTimer);

        autoAnalysisTimer = setTimeout(() => {
            if (!state.engine.analysisRunning) analyzeCurrentPosition();
        }, 1500);
    }

    // ------------------------------------------------------------
    // Export
    // ------------------------------------------------------------

    function buildExport() {
        syncMoves();

        const reconstruction = safeReconstruct(state.moves) ||
            { positions: [], complete: false };

        return {
            application: "Wuhp Chess Recorder",
            version: VERSION,

            gameId: state.gameId,
            startedAt: state.startedAt,
            exportedAt: new Date().toISOString(),
            updatedAt: state.updatedAt,

            metadata: {
                site: "Chess.com",
                page: location.href,
                title: document.title,
                userAgent: navigator.userAgent
            },

            game: {
                initialFen: INITIAL_FEN,
                finalFen: reconstruction.positions.at(-1) || null,
                gameEnded: state.gameEnded,
                reconstructionComplete: reconstruction.complete
            },

            moves: state.moves,
            positions: reconstruction.positions,
            snapshots: state.snapshots,
            analysis: state.analysis || [],
            currentPositionAnalysis: state.engine.currentAnalysisResult || null,

            events: [
                ...state.events,
                { timestamp: new Date().toISOString(), type: "json_exported" }
            ],

            // The Gemini API key is stored separately and is never exported.
            settings: state.settings,

            engine: {
                name: "Stockfish",
                version: ENGINE_VERSION,
                build: "lite-single",
                profile: state.settings.engineProfile,
                status: state.engine.status
            }
        };
    }

    function exportJSON() {
        const data = buildExport();

        const blob = new Blob(
            [JSON.stringify(data, null, 2)],
            { type: "application/json" }
        );

        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;
        link.download = `wuhp-chess-${state.gameId}.json`;

        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(url), 1000);

        log("JSON export created.");
    }

    // ------------------------------------------------------------
    // UI
    // ------------------------------------------------------------


/* ===== 21-engine-workers.js ===== */
    // Each port owns one WASM worker in the offscreen host. A worker processes
    // one UCI exchange at a time, including its readiness handshake.
    const auxiliaryWorkers = new Map();

    function closeAuxiliaryWorkers() {
        for (const slot of auxiliaryWorkers.values()) slot.close?.();
        auxiliaryWorkers.clear();
    }

    function auxiliarySearch(name, fen, options) {
        let slot = auxiliaryWorkers.get(name);
        if (!slot) {
            slot = {tail:Promise.resolve(), worker:null, close:null};
            auxiliaryWorkers.set(name,slot);
        }
        const search = async () => {
            const valid = () => !state.closed && auxiliaryWorkers.get(name) === slot && (!options.current || options.current());
            if (!valid()) return {lines:[],bestMove:null};
            const store = {};
            let timer, stopped = false;
            const side = fen.split(" ")[1];
            try {
                if (!slot.worker) {
                    const worker = await createEngineWorker(name === "review-full");
                    if (!valid()) { worker.terminate(); return {lines:[],bestMove:null}; }
                    slot.worker = worker;
                    slot.close = () => {
                        slot.worker = null;
                        worker.terminate();
                        slot.reject?.(new Error("Stockfish worker closed."));
                    };
                    worker.onerror = e => {
                        slot.failure = e.message || "Worker disconnected";
                        slot.close();
                    };
                    await exchange("uci","uciok",45000);
                    worker.postMessage("setoption name Hash value 16");
                }
                const worker = slot.worker;
                worker.postMessage("setoption name MultiPV value "+options.multiPV);
                await exchange("isready","readyok",15000);
                if (!valid()) return {lines:[],bestMove:null};
                worker.postMessage("position fen "+fen);
                const go = options.mateMoves ? "mate "+options.mateMoves+" movetime "+options.mateTimeout :
                    options.movetime ? "movetime "+options.movetime : "depth "+options.depth;
                const started = performance.now();
                if (options.current) timer = setInterval(() => {
                    if (!stopped && !valid() && slot.worker) { stopped=true; slot.worker.postMessage("stop"); }
                },150);
                const restrict = options.searchMove;
                if (restrict && !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(restrict)) throw Error("Invalid candidate square");
                const message = await exchange("go "+go+(restrict ? " searchmoves "+restrict : ""),"bestmove ",options.mateTimeout ? options.mateTimeout+10000 : 120000);
                const result = {bestMove:message.split(" ")[1],info:store[1],ponder:message.split(" ponder ")[1],lines:linesFromStore(store),
                    mateSearchTimedOut:Boolean(options.mateMoves && performance.now()-started >= options.mateTimeout-50)};
                if (!restrict && !options.mateMoves && state.settings.detectMate) recordMateEvidence(fen,result);
                return result;
            } catch (error) {
                slot.close?.();
                throw error;
            } finally { clearInterval(timer); }

            function exchange(command, prefix, timeout) {
                return new Promise((resolve,reject) => {
                    const worker = slot.worker;
                    if (!worker) return reject(new Error(slot.failure || "Worker unavailable"));
                    const deadline=setTimeout(()=>finish(new Error("Stockfish timed out on "+command)),timeout);
                    function finish(error, value) {
                        clearTimeout(deadline); worker.onmessage=null; slot.reject=null;
                        if (error) reject(error); else resolve(value);
                    }
                    slot.reject=finish;
                    worker.onmessage=({data})=>{
                        if (data.startsWith(prefix)) finish(null,data);
                        else if (data.startsWith("info ")) {
                            const line=decodeEngineInfo(data,side);
                            if (line && !/\b(upperbound|lowerbound)\b/.test(data)) store[line.multipv]=line;
                        }
                    };
                    try { worker.postMessage(command); } catch(error) { finish(error); }
                });
            }
        };
        const job=slot.tail.then(search);
        slot.tail=job.catch(()=>{});
        return job;
    }


/* ===== 25-review-scorecard.js ===== */
    // Lichess win% and move accuracy curves. Thresholds and aggregation are local estimates.
    function reviewChance(cp) {
        return 100 / (1 + Math.exp(-0.00368208 * cp));
    }

    function reviewMoveMetrics(before, after, color, optimal) {
        const a = moverPerspective(before, color), b = moverPerspective(after, color);
        const chanceLoss = optimal ? 0 : Math.max(0, reviewChance(a) - reviewChance(b));
        const cap = cp => Math.max(-1000, Math.min(1000, cp));
        const evaluationLoss = optimal ? 0 : Math.max(0, cap(a) - cap(b)) / 100;
        const missedMate = !optimal && before.mate != null && a > 0 && !(after.mate != null && b > 0);
        const classification = chanceLoss >= 20 ? "blunder" : chanceLoss >= 10 ? "mistake" :
            chanceLoss >= 5 ? "inaccuracy" : missedMate && chanceLoss >= 1 ? "miss" : "normal";
        const accuracy = Math.min(100, Math.max(0, 103.1668 * Math.exp(-0.04354 * chanceLoss) - 3.1669));
        return {evaluationLoss, chanceLoss, classification, accuracy, missedMate};
    }

    function isReviewError(move) {
        return ["inaccuracy","mistake","blunder","miss"].includes(move.classification);
    }

    function sameReviewSettings(a,b) {
        return a.method === b.method && a.model === b.model && a.depth === b.depth && a.multiPV === b.multiPV;
    }

    function reviewSummary(moves) {
        if (!moves.length) return {};
        const total = moves.reduce((n,m) => n+m.weight,0);
        const weighted = moves.reduce((n,m) => n+m.weight*m.score,0) / total;
        const harmonic = moves.length / moves.reduce((n,m) => n+1/Math.max(1,m.score),0);
        const accuracy = +((weighted + harmonic)/2).toFixed(1);
        const acpl = Math.round(moves.reduce((n,m) => n+m.cp,0)/moves.length);
        // Conservative single-game estimate. Accuracy alone overstates strength,
        // especially in converted positions, so shrink harder and use a lower slope.
        const decisions = moves.filter(m => !m.forced && m.chance >= 5 && m.chance <= 95);
        const quality = decisions.reduce((n,m) => n + m.score,0);
        const adjusted = (quality + 12*70)/(decisions.length+12);
        const rawElo = 850 + 35*(adjusted-70);
        const elo = decisions.length < 5 ? null : 50*Math.round(Math.max(100, rawElo)/50);
        return {accuracy, acpl, elo, decisions:decisions.length};
    }

    function makeReviewCard(payload) {
        const sides = {};
        const chances = [reviewChance(moverPerspective(state.analysis[0].evaluationBefore,"white")),
            ...state.analysis.map(m => reviewChance(moverPerspective(m.evaluationAfter,"white")))];
        const windowSize = Math.max(2,Math.min(8,Math.floor(state.analysis.length/10)));
        const labels = ["Brilliant candidate", "Best", "Excellent", "Good", "Inaccuracy", "Mistake", "Miss", "Blunder"];
        const moments = [];
        for (const side of ["white", "black"]) {
            const grades = Object.fromEntries(labels.map(label => [label, 0]));
            const skills = {};
            const moves = [];
            for (const [i, m] of state.analysis.entries()) {
                if (m.color !== side || !Number.isFinite(m.evaluationLoss)) continue;
                const before = moverPerspective(m.evaluationBefore, side);
                const after = moverPerspective(m.evaluationAfter, side);
                if (before === null || after === null) continue;
                const best = m.uci === m.bestMove || m.san.includes("#");
                const score = m.accuracy;
                const sample = chances.slice(Math.max(0,i+2-windowSize),i+2);
                const mean = sample.reduce((n,x)=>n+x,0)/sample.length;
                const deviation = Math.sqrt(sample.reduce((n,x)=>n+(x-mean)**2,0)/sample.length);
                moves.push({score, weight:Math.max(0.5,Math.min(12,deviation)),cp:m.evaluationLoss*100,
                    chance:reviewChance(before),forced:m.forced});
                const next = state.moves[i+1];
                const value = {p:1,n:3,b:3,r:5,q:9,k:0};
                const sacrifice = best && next?.captured && next.to === m.to &&
                    value[m.piece] - (value[state.moves[i]?.captured] || 0) >= 3 && before >= 0 &&
                    !state.moves[i+2]?.captured && !m.san.includes("#");
                const grade = sacrifice ? "Brilliant candidate" : best ? "Best" :
                    isReviewError(m) ? m.classification[0].toUpperCase()+m.classification.slice(1) :
                    m.chanceLoss <= 1.5 ? "Excellent" : "Good";
                grades[grade]++;
                m.reviewGrade = grade;
                const material = (state.positions[i].split(" ")[0].match(/[qrbn]/gi) || []).reduce((n,p) => n+value[p.toLowerCase()],0);
                const phase = material <= 14 ? "Endgame" : i < 20 ? "Opening" : "Strategy";
                const tactical = /[x+#]/.test(m.san) || /[x+#]/.test(m.bestMoveSan || "");
                for (const area of tactical ? [phase, "Tactics"] : [phase]) {
                    const metric = skills[area] ||= {sum:0, n:0};
                    metric.sum += score; metric.n++;
                }
                {
                    moments.push({fen:state.positions[i], line:m.reviewLine, ply:i+1, move:m.san, best:m.bestMoveSan, grade,
                        before:+reviewChance(before).toFixed(1), after:+reviewChance(after).toFixed(1),
                        weight:m.san.includes("#") ? 101 : sacrifice ? 5 : Math.min(99,m.chanceLoss)});
                }
            }
            sides[side] = {...reviewSummary(moves), grades,
                skills:Object.fromEntries(Object.entries(skills).map(([k,v]) => [k,Math.round(v.sum/v.n)]))};
        }
        const game = location.pathname.match(/\/game\/(?:live|daily)\/(\d+)/);
        let hash = 2166136261;
        for (const c of state.moves.map(m=>m.uci).join(" ")) hash = Math.imul(hash ^ c.charCodeAt(0),16777619);
        return {id:game ? game[0] : "moves-"+(hash>>>0), date:Date.now(), player:payload.player, depth:payload.depth, method:2, model:state.analysis[0].model, multiPV:state.analysis[0].multiPV,
            sides, result:payload.result === "not shown" && state.moves.at(-1)?.san.includes("#")
                ? (state.moves.at(-1).color === "white" ? "1-0" : "0-1") : payload.result, plies:payload.analyzedPlies,
            fullHistory:true, moments:moments.sort((a,b)=>a.ply-b.ply)};
    }

    function renderScorecard(target, card) {
        if (!target) return;
        const table = document.createElement("table");
        table.className = "review-table";
        function row(...values) {
            const tr = table.insertRow();
            values.forEach((v,i) => {
                const cell = document.createElement(i === 0 || table.rows.length === 1 ? "th" : "td");
                cell.textContent = v ?? "—"; tr.append(cell);
            });
            return tr;
        }
        const sides = [card.sides.white, card.sides.black];
        row("Game review", card.player === "white" ? "White · you" : "White", card.player === "black" ? "Black · you" : "Black");
        row("Accuracy", ...sides.map(s=>s.accuracy == null ? "—" : s.accuracy+"%"));
        if (card.method === 2) {
            row("Game Elo (est.)", ...sides.map(s=>s.elo == null ? "—" : "≈"+s.elo));
            row("Avg. centipawn loss", ...sides.map(s=>s.acpl));
        }
        row("Performance", ...sides.map(s => s.accuracy == null ? "—" :
            s.accuracy >= 90 ? "Precise" : s.accuracy >= 75 ? "Solid" : s.accuracy >= 55 ? "Uneven" : "Costly errors"));
        const browser = renderMomentBrowser(card);
        for (const label of Object.keys(sides[0].grades)) {
            const tr = row(label,...sides.map(s=>s.grades[label]));
            if (!browser) continue;
            for (const [column, side] of ["White","Black"].entries()) {
                const matches = card.moments.filter(m => m.grade === label && (m.ply-1)%2 === column);
                if (!matches.length) continue;
                const count = tr.cells[column+1];
                const name = side + " · " + label;
                const total = count.textContent;
                const available = matches.length === Number(total) ? total : matches.length + "/" + total;
                const button = reviewLink(available, "Review " + name, () => browser.show(matches,name));
                count.replaceChildren(button);
            }
            const both = card.moments.filter(m => m.grade === label);
            if (both.length) tr.cells[0].replaceChildren(reviewLink(label, "Review both sides · " + label,
                () => browser.show(both, "Both sides · " + label)));
        }
        for (const label of ["Opening","Tactics","Strategy","Endgame"]) row(label+" accuracy",...sides.map(s=>s.skills[label]));
        const note = document.createElement("div");
        note.className = "wcr-sub";
        if (card.method === 2) {
            note.textContent = "Result "+card.result+" · Stockfish 19 "+card.model+" · Depth "+card.depth+" · "+card.multiPV+" line(s).";
            const help = document.createElement("details"), title = document.createElement("summary");
            title.textContent = "How these estimates work";
            help.append(title, "Grades reflect lost winning chances. Inaccuracy starts at 5 percentage points, mistake at 10 and blunder at 20. Miss marks a smaller lost mating opportunity. ACPL caps evaluations at ±1,000 cp. Game Elo is an uncalibrated estimate from non-forced moves with 5–95% winning chances. It needs five such moves. White had "+sides[0].decisions+" and Black had "+sides[1].decisions+". It is separate from your account rating.");
            note.append(help);
        } else note.textContent = "Result "+card.result+" · Local estimates at depth "+card.depth+". Brilliant candidates flag accepted engine-approved sacrifices. A miss flags a lost forced mate. Tactics covers checks and captures; strategy covers middlegame play.";
        const hint = document.createElement("div");
        hint.className = "wcr-sub";
        hint.textContent = card.fullHistory
            ? "Choose a grade for both sides or a number for one player."
            : "Older review · Only saved highlights are available. Run the review again for every move.";
        target.replaceChildren(hint,table,note);
        if (browser) target.append(browser.panel);
        if (browser && card.fullHistory) renderReviewMoves(target,card,browser);
    }

    function reviewLink(text, title, action) {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "wcr-review-link";
        link.textContent = text;
        link.title = title;
        link.setAttribute("aria-label",title + " (" + text + ")");
        link.onclick = action;
        return link;
    }

    function renderReviewMoves(target,card,browser) {
        const detail = document.createElement("details");
        const title = document.createElement("summary");
        title.textContent = "All moves · winning chances";
        const hint = document.createElement("div");
        hint.className = "wcr-sub";
        hint.textContent = "Before and after each move, from the mover’s side. Engine choices and forced moves receive full credit even if the search shifts.";
        const table = document.createElement("table");
        table.className = "review-table";
        const header = table.insertRow();
        for (const label of ["Move","Grade","Win %","Best"]) {
            const cell = document.createElement("th");
            cell.textContent = label;
            header.append(cell);
        }
        for (const [index,m] of card.moments.entries()) {
            const row = table.insertRow();
            const move = Math.ceil(m.ply/2) + (m.ply%2 ? "." : "...") + m.move;
            const open = () => browser.show(card.moments,"All moves",index);
            row.insertCell().append(reviewLink(move,"Review move " + move,open));
            row.insertCell().append(reviewLink(m.grade,"Review " + move,open));
            row.insertCell().textContent = m.before+" → "+m.after;
            row.insertCell().textContent = m.best || "—";
        }
        detail.append(title,hint,table);
        target.append(detail);

    }

    function renderReviewHistory(cards) {
        const host = $("#wcr-review-history");
        if (!host) return;
        const list = document.createElement("details"), heading = document.createElement("summary");
        heading.textContent = "Recent completed reviews ("+cards.length+"/12)";
        list.append(heading);
        if (cards.length >= 2) {
            const latest = cards[0], prior = cards.slice(1).filter(c=>sameReviewSettings(c,latest) && c.sides[c.player].accuracy!=null);
            if (prior.length && latest.sides[latest.player].accuracy!=null) {
                const mean = prior.reduce((n,c)=>n+c.sides[c.player].accuracy,0)/prior.length;
                const trend = document.createElement("p");
                trend.textContent = "Your latest accuracy: "+latest.sides[latest.player].accuracy+" · prior "+prior.length+" with matching settings: "+mean.toFixed(1);
                list.append(trend);
            }
        }
        for (const card of cards) {
            const item=document.createElement("details"), title=document.createElement("summary"), body=document.createElement("div");
            title.textContent=new Date(card.date).toLocaleDateString()+" · "+card.player+" · "+card.plies+" plies · "+(card.sides[card.player].accuracy ?? "—")+" accuracy";
            item.append(title,body);
            item.ontoggle=()=>{if(item.open && !body.childNodes.length) renderScorecard(body,card);};
            list.append(item);
        }
        host.replaceChildren(list);
    }

    function readReviewTheme() {
        const board = findBoardElement() || document.querySelector("wc-chess-board,chess-board,#board-single,#board-play-computer,#board-vs-personalities");
        const pieces = new Map();
        if (!board) return {pieces};
        function imageURL(element) {
            for (const pseudo of [null, "::before", "::after"]) {
                const value = getComputedStyle(element, pseudo).backgroundImage;
                const match = /^url\(["']?(https?:\/\/[^"')]+)["']?\)$/.exec(value);
                if (match) return match[1];
            }
        }
        for (const node of (board.shadowRoot || board).querySelectorAll(".piece")) {
            const code = [...node.classList].find(name => /^[wb][pnbrqk]$/.test(name));
            if (!code || pieces.has(code)) continue;
            const url = imageURL(node);
            if (url) pieces.set(code, url);
        }
        // Captured pieces can still appear in an earlier review position.
        for (const [code, url] of [...pieces]) {
            const template = new URL(url);
            if (!template.pathname.endsWith("/" + code + ".png")) continue;
            for (const color of "wb") for (const type of "pnbrqk") {
                const key = color + type;
                if (!pieces.has(key)) {
                    const sibling = new URL(template);
                    sibling.pathname = sibling.pathname.replace(/[^/]+$/, key + ".png");
                    pieces.set(key, sibling.href);
                }
            }
            break;
        }
        return {board: imageURL(board), pieces};
    }

    function paintBoardTheme(grid, theme) {
        // Layer the texture above a fallback checkerboard and below all pieces.
        grid.style.background = "repeating-conic-gradient(#d5deea 0% 25%,#70859a 0% 50%) 0 0 / 25% 25%";
        if (theme.board) {
            const texture = document.createElement("img");
            texture.alt = "";
            texture.draggable = false;
            texture.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
            texture.onerror = () => texture.remove();
            texture.src = theme.board;
            grid.append(texture);
        }
    }

    function paintBoardPiece(cell, piece, theme) {
        if(piece) {
            const glyph=document.createElement("span");
            glyph.textContent="♟♞♝♜♛♚"["pnbrqk".indexOf(piece.type)]+"︎";
            const white=piece.color==="w";
            glyph.style.cssText="font:10cqw/1 'Segoe UI Symbol',serif;color:"+
                (white?"#fffdf5":"#101927")+";-webkit-text-stroke:1px "+(white?"#243249":"#cad6e4");
            cell.append(glyph);
            const url = theme.pieces.get(piece.color + piece.type);
            if (url) {
                const sprite = document.createElement("img");
                sprite.alt = "";
                sprite.draggable = false;
                sprite.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none";
                sprite.onload = () => { glyph.hidden = true; };
                sprite.onerror = () => sprite.remove();
                sprite.src = url;
                cell.append(sprite);
            }
        }
    }

    function renderMomentBrowser(card) {
        if (!card.moments?.length) return;
        const highlights = [...card.moments].sort((a,b)=>b.weight-a.weight).slice(0,4).sort((a,b)=>a.ply-b.ply);
        let sequence = highlights;
        const panel = document.createElement("section"), grid = document.createElement("div");
        panel.className = "wcr-review-browser";
        panel.tabIndex = -1;
        const heading = document.createElement("strong");
        heading.textContent = "Highlights";
        const reset = reviewLink("Highlights","Return to highlights",()=>show(highlights,"Highlights"));
        const header = document.createElement("div");
        header.className = "wcr-review-nav";
        header.append(heading,reset);
        const caption = document.createElement("p"), controls = document.createElement("div");
        controls.className = "wcr-review-nav";
        const position = document.createElement("span");
        grid.style.cssText = "display:grid;grid-template-columns:repeat(8,1fr);position:relative;width:min(100%,320px);margin:10px auto;container-type:inline-size;border:2px solid #29354c;border-radius:4px;overflow:hidden";
        caption.setAttribute("aria-live","polite");
        let index = 0;
        const buttons = [-1,1].map(step => {
            const button = document.createElement("button");
            button.className = "wcr-btn";
            button.textContent = step < 0 ? "← Previous" : "Next →";
            button.onclick = () => { index += step; draw(); };
            if (step === 1) controls.append(position);
            controls.append(button);
            return button;
        });
        function draw() {
            const m = sequence[index];
            position.textContent = (index+1)+" / "+sequence.length;
            reset.hidden = sequence === highlights;
            grid.replaceChildren();
            if (m.fen) {
                const chess = new (getChessConstructor())(m.fen);
                const played = chess.move(m.move);
                if (played) chess.undo();
                const preferred = m.best && chess.move(m.best);
                if (preferred) chess.undo();
                const theme = readReviewTheme();
                paintBoardTheme(grid, theme);
                for (let i=0;i<64;i++) {
                    const n = card.player === "black" ? 63-i : i;
                    const file=n%8, rank=8-Math.floor(n/8);
                    const sq="abcdefgh"[file]+rank, piece=chess.get(sq);
                    const cell=document.createElement("span");
                    cell.style.cssText="position:relative;display:grid;place-items:center;aspect-ratio:1";
                    if (sq===played?.to) cell.style.boxShadow="inset 0 0 0 3px #e59a21";
                    if (sq===preferred?.to) cell.style.boxShadow="inset 0 0 0 3px #00855f";
                    cell.title=sq+(piece ? " · "+(piece.color==="w"?"White ":"Black ")+PIECE_NAMES[piece.type] : "");
                    paintBoardPiece(cell, piece, theme);
                    if (i%8===0 || i>=56) {
                        const coord=document.createElement("small");
                        coord.style.cssText="position:absolute;bottom:1px;left:2px;font:700 9px/1 system-ui;color:#102034";
                        coord.textContent=(i>=56 ? sq[0] : "")+(i%8===0 ? rank : "");
                        cell.append(coord);
                    }
                    grid.append(cell);
                }
                const overlay=svgEl("svg",{viewBox:"0 0 800 800","aria-hidden":"true"});
                overlay.style.cssText="position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
                const same=played && preferred && played.san===preferred.san;
                if (played && !same) drawArrow(overlay,played.from,played.to,card.player==="black","#e19a23",12,0.82);
                if (preferred) drawArrow(overlay,preferred.from,preferred.to,card.player==="black","#007956",15,0.88);
                grid.append(overlay);
            }
            caption.textContent=(m.ply%2?"White":"Black")+" · "+Math.ceil(m.ply/2)+(m.ply%2?". ":"... ")+m.move+" · "+m.grade+
                (m.best && m.move!==m.best ? ". Stockfish preferred "+m.best+"." : ".")+
                (m.before != null ? " Winning chances "+m.before+"% → "+m.after+"%." : "")+
                (m.fen ? m.best === m.move ? " Green shows the played move, also Stockfish’s choice." : " Amber shows the played move."+ (m.best ? " Green shows Stockfish’s choice." : "") : "")+
                (m.line?.length>1 ? " Engine line: "+m.line.join(" ")+"." : "");
            buttons[0].disabled=index===0; buttons[1].disabled=index===sequence.length-1;
        }
        function show(moves, title, start=0) {
            sequence = moves;
            index = start;
            heading.textContent = title;
            draw();
            panel.focus({preventScroll:true});
            panel.scrollIntoView({block:"start",inline:"nearest"});
        }
        panel.addEventListener("keydown", event => {
            if (!["ArrowLeft","ArrowRight"].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            buttons[event.key==="ArrowLeft" ? 0 : 1].click();
        });
        panel.append(header,grid,controls,caption);
        draw();
        return {panel,show};
    }


/* ===== 30-interface.js ===== */
// Chess.com may enforce Trusted Types; fall back to a policy if so.
    function setHTML(element, html) {
        try {
            element.innerHTML = html;
            return;
        } catch (firstError) {
            try {
                const policy = window.__wcrPolicy || (window.__wcrPolicy =
                    window.trustedTypes.createPolicy(
                        "wuhp-chess-recorder",
                        { createHTML: value => value }
                    ));
                element.innerHTML = policy.createHTML(html);
            } catch (secondError) {
                console.error(
                    "[Wuhp Chess] Could not render UI (Trusted Types?)",
                    firstError,
                    secondError
                );
                throw secondError;
            }
        }
    }

    const ICONS = {
        knight: '<path d="M5 21h15v-3H5zm2-3c0-4 6-4 6-10l-5 5-5-2 6-7V2l4 2c5 0 7 5 6 14M9 8h.1"/>',
        expand: '<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',
        collapse: '<path d="M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6"/>',
        trophy: '<path d="M7 3h10v6a5 5 0 0 1-10 0zM7 5H3q0 6 4 6m10-6h4q0 6-4 6m-5 3v6m-5 1h10"/>',
        target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
        list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
        cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
        chat: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z"/>',
        grid: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
        terminal: '<path d="M4 17l6-6-6-6M12 19h8"/>',
        send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/>',
        mic: '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8"/>',
        sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
        volumeX: '<path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M23 9l-6 6M17 9l6 6"/>',
        volume: '<path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
        trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
        refresh: '<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.5 9a9 9 0 0 1 15-3.4L23 10M1 14l4.5 4.4A9 9 0 0 0 20.5 15"/>',
        bulb: '<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.3h6c0-1 .4-1.8 1-2.3A7 7 0 0 0 12 2z"/>',
        x: '<path d="M18 6L6 18M6 6l12 12"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        minus: '<path d="M5 12h14"/>',
        download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
        pause: '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>',
        play: '<path d="M5 3l14 9-14 9V3z"/>',
        pen: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/>',
        zap: '<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>',
        key: '<path d="M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>',
        check: '<path d="M20 6L9 17l-5-5"/>',
        chart: '<path d="M3 3v18h18"/><path d="M8 15l4-4 4 3 5-7"/>'
    };

    function icon(name, size = 16) {
        return `<svg class="wcr-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
    }

    const toggleRow = (id, title, desc) => `
        <label class="wcr-toggle">
            <span class="wcr-toggle-text">${title}<small>${desc}</small></span>
            <input type="checkbox" id="${id}">
            <span class="wcr-slider"></span>
        </label>`;

    const TABS = [
        ["game", "Game", "list"],
        ["engine", "Engine", "cpu"],
        ["analysis", "Review", "chart"],
        ["training", "Training", "bulb"],
        ["coach", "Coach", "chat"],
        ["helper", "Board", "grid"],
        ["log", "Log", "terminal"],
        ["config", "Config", "key"]
    ];

    const QUICK_PROMPTS = [
        ["Best move?", "What should I play here?"],
        ["Any threats?", "Am I in any danger right now? What is the opponent threatening?"],
        ["Last move", "Explain the last move that was played."],
        ["Who's better?", "Who is better in this position and why?"],
        ["Alternatives", "Besides your best move, what other good moves do I have?"],
        ["My plan", "What is a good plan for me from here?"]
    ];

    function createUI() {
        if ($("#wuhp-chess-recorder")) return;

        const panel = document.createElement("div");
        panel.id = "wuhp-chess-recorder";

        const tabButtons = TABS.map(([id, label, ico]) => `
            <button class="wcr-tab" data-tab="${id}" title="${label}">
                ${icon(ico, 13)}<span>${label}</span>
            </button>`).join("");

        const quickChips = QUICK_PROMPTS.map(([label, prompt]) =>
            `<button class="wcr-quick" data-q="${prompt}">${label}</button>`
        ).join("");

        setHTML(panel, `
            <div id="wcr-header">
                <div class="wcr-brand">
                    <span class="wcr-logo">${icon("knight",20)}</span>
                    <div class="wcr-brand-text">
                        <strong>Wuhp Chess</strong>
                        <small>v${VERSION}</small>
                    </div>
                </div>

                <div class="wcr-header-actions">
                    <span id="wcr-pill" class="wcr-pill" data-state="idle">Idle</span>
                    <button id="wcr-minimize" class="wcr-icon-btn" title="Minimize">${icon("minus")}</button>
                    <button id="wcr-close" class="wcr-icon-btn" title="Close">${icon("x")}</button>
                </div>
            </div>

            <nav id="wcr-tabs">${tabButtons}</nav>

            <div id="wcr-body">

                <!-- ============ GAME ============ -->
                <section class="wcr-pane" data-pane="game">
                    <div class="wcr-hero">
                        <div class="wcr-hero-top">
                            <span class="wcr-live-dot"></span>
                            <div>
                                <div id="wcr-recorder-status" class="wcr-hero-title">Waiting for game</div>
                                <div id="wcr-reconstruction-status" class="wcr-sub">Waiting for moves</div>
                            </div>
                        </div>

                        <div class="wcr-stats">
                            <div><strong id="wcr-move-count">0</strong><span>Plies</span></div>
                            <div><strong id="wcr-snapshot-count">0</strong><span>Snapshots</span></div>
                        </div>

                        <div class="wcr-btn-row">
                            <button id="wcr-pause" class="wcr-btn">${icon("pause", 14)}<span id="wcr-pause-label">Pause</span></button>
                            <button id="wcr-export" class="wcr-btn wcr-primary">${icon("download", 14)}Export</button>
                            <button id="wcr-clear" class="wcr-btn wcr-ghost-danger">${icon("trash", 14)}Clear</button>
                        </div>
                    </div>

                    <div class="wcr-card">
                        <div class="wcr-card-title"><span>Moves</span></div>
                        <div id="wcr-recent-moves" class="wcr-moves"></div>
                    </div>
                </section>

                <!-- ============ ENGINE ============ -->
                <section class="wcr-pane" data-pane="engine">
                    <div class="wcr-card">
                        <div class="wcr-card-title">
                            <span>Stockfish</span>
                            <span id="wcr-engine-status" class="wcr-chip" data-state="idle">Not loaded</span>
                        </div>
                        <div id="wcr-engine-error" class="wcr-error" hidden></div>

                        <div class="wcr-btn-row">
                            <button id="wcr-load-engine" class="wcr-btn">${icon("zap", 14)}Load engine</button>
                            <button id="wcr-analyze-position" class="wcr-btn wcr-primary">Analyze position</button>
                        </div>
                    </div>

                    <div class="wcr-card">
                        <div class="wcr-card-title"><span>Evaluation</span></div>
                        <div id="wcr-engine-results"></div>
                    </div>

                    <details class="wcr-card wcr-details">
                        <summary>Engine settings</summary>

                        <div class="wcr-field">
                            <label for="wcr-profile">Profile</label>
                            <select id="wcr-profile">
                                <option value="balanced">Balanced</option>
                                <option value="bullet">Bullet (fast)</option>
                                <option value="strong">Strong (10 min)</option>
                            </select>
                        </div>

                        <div class="wcr-field">
                            <label for="wcr-depth">Analysis depth</label>
                            <select id="wcr-depth">
                                <option value="8">8</option>
                                <option value="10">10</option>
                                <option value="12">12</option>
                                <option value="15">15</option>
                                <option value="18">18</option>
                                <option value="20">20</option>
                            </select>
                        </div>

                        <div class="wcr-field">
                            <label for="wcr-multipv">Lines (Multi-PV)</label>
                            <select id="wcr-multipv">
                                <option value="1">1</option>
                                <option value="2">2</option>
                                <option value="3">3</option>
                                <option value="4">4</option>
                                <option value="5">5</option>
                            </select>
                        </div>

                        ${toggleRow("wcr-auto-analysis", "Auto-analyze", "Analyze after every move")}
                    </details>
                </section>

                <!-- ============ GAME REVIEW ============ -->
                <section class="wcr-pane" data-pane="analysis">
                    <div class="wcr-card">
                        <div class="wcr-card-title">
                            <span>Game analysis</span>
                            <span id="wcr-game-review-status" class="wcr-chip" data-state="idle">Ready</span>
                        </div>
                        <div class="wcr-sub">
                            Full uses a larger local network and more memory. Depth and lines follow Engine settings.
                        </div>
                        <div class="wcr-field">
                            <label for="wcr-review-engine">Review engine</label>
                            <select id="wcr-review-engine">
                                <option value="lite">Stockfish 19 Lite</option>
                                <option value="full">Stockfish 19 Full</option>
                            </select>
                        </div>
                        <div class="wcr-field">
                            <label for="wcr-review-depth">Search depth</label>
                            <select id="wcr-review-depth"></select>
                        </div>
                        <div class="wcr-field">
                            <label for="wcr-review-writer">Written review</label>
                            <select id="wcr-review-writer"><option value="">Coach default</option></select>
                        </div>
                        <div class="wcr-btn-row">
                            <button id="wcr-run-game-review" class="wcr-btn wcr-primary">Run full review</button>
                            <button id="wcr-stop-game-review" class="wcr-btn wcr-ghost-danger" disabled>Stop</button>
                        </div>
                        <div id="wcr-current-card"></div>
                        <div id="wcr-review-history"></div>
                    </div>
                    <div class="wcr-card">
                        <div class="wcr-card-title"><span>Coach breakdown</span></div>
                        <div id="wcr-game-review-output" class="wcr-review-report">Run a review after the game to see an engine-backed breakdown.</div>
                    </div>
                </section>

                <section class="wcr-pane" data-pane="config">
                    <div class="wcr-card wcr-training-hero">
                        <div class="wcr-card-title">Credentials <button id="wcr-import" class="wcr-btn wcr-primary">${icon("download",14)} Import JSON</button></div>
                        <div class="wcr-sub">Include any of these fields. Omitted keys stay saved. Lichess verifies its token when imported.</div>
                        <code style="display:block;white-space:pre;margin:8px 0">{
  "geminiApiKey": "...",
  "groqApiKey": "...",
  "lichessToken": "..."
}</code>
                        <div id="wcr-import-status" class="wcr-sub" role="status"></div>
                    </div>
                        <div class="wcr-card">
                            <div class="wcr-card-title"><span>Gemini API key</span></div>
                            <div id="wcr-key-status" class="wcr-sub">No API key saved.</div>
                            <div class="wcr-input-row">
                                <input type="password" id="wcr-gemini-key"
                                       placeholder="Paste your API key"
                                       autocomplete="off" spellcheck="false">
                            </div>
                            <div class="wcr-btn-row">
                                <button id="wcr-key-save" class="wcr-btn wcr-primary">Save</button>
                                <button id="wcr-key-test" class="wcr-btn">Test</button>
                                <button id="wcr-key-clear" class="wcr-btn wcr-ghost-danger">Remove</button>
                            </div>
                            <div class="wcr-sub">
                                Get a key at aistudio.google.com/apikey. It stays in extension storage and is only sent to generativelanguage.googleapis.com.
                            </div>
                        </div>

                        <div class="wcr-card">
                            <div class="wcr-card-title"><span>Groq fallback · Qwen 3.8 27B</span></div>
                            <div id="wcr-groq-key-status" class="wcr-sub">No Groq key saved.</div>
                            <div class="wcr-input-row">
                                <input type="password" id="wcr-groq-key"
                                       placeholder="Paste your Groq API key"
                                       autocomplete="off" spellcheck="false">
                            </div>
                            <div class="wcr-btn-row">
                                <button id="wcr-groq-key-save" class="wcr-btn wcr-primary">Save</button>
                                <button id="wcr-groq-key-test" class="wcr-btn">Test</button>
                                <button id="wcr-groq-key-clear" class="wcr-btn wcr-ghost-danger">Remove</button>
                            </div>
                            <div class="wcr-sub">
                                Used automatically when Gemini times out, is rate-limited, or is unavailable.
                                The key is stored separately from exported game data.
                            </div>
                        </div>

                    <div class="wcr-card">
                        <div class="wcr-card-title">
                            <span>Lichess connection</span>
                            <span id="wcr-lichess-status" class="wcr-chip" data-state="idle">Not linked</span>
                        </div>
                        <div id="wcr-lichess-account" class="wcr-sub">Link your account to build packs and sync puzzle results. Nothing syncs in the background.</div>
                        <div id="wcr-link-status" class="wcr-sub" role="status"></div>
                        <div class="wcr-field">
                            <label for="wcr-lichess-token">Personal access token · puzzle:read</label>
                            <input type="password" id="wcr-lichess-token" class="wcr-input" autocomplete="off" spellcheck="false" placeholder="Paste a Lichess token">
                        </div>
                        <div class="wcr-btn-row">
                            <a class="wcr-btn" href="https://lichess.org/account/oauth/token/create?scopes%5B%5D=puzzle%3Aread&description=Wuhp%20Chess%20Coach" target="_blank" rel="noopener">Create token</a>
                            <button id="wcr-lichess-connect" class="wcr-btn wcr-primary">Link account</button>
                            <button id="wcr-lichess-disconnect" class="wcr-btn wcr-ghost-danger">Unlink</button>
                        </div>
                        <div class="wcr-sub">The token stays in this browser’s extension storage. Use only the puzzle:read permission. You can revoke it from Lichess.</div>
                    </div>

                </section>
                <!-- ============ TRAINING PACKS ============ -->
                <section class="wcr-pane" data-pane="training">
                    <div id="wcr-training-profile" class="wcr-card wcr-training-hero"></div>

                    <div class="wcr-card wcr-training-hero wcr-builder">
                        <div class="wcr-card-title"><span>${icon("target")} Build a training pack</span><button class="wcr-btn wcr-small" id="wcr-config-link">${icon("key",13)} Config</button></div>
                        <div class="wcr-field">
                            <label for="wcr-training-kind">Choose your focus</label>
                            <select id="wcr-training-kind" class="wcr-select-full">
                                <option value="bestFit">Best fit for this game</option>
                                <option value="mistakes">Tactics from this game’s mistakes</option>
                                <option value="mate">Checkmate patterns</option>
                                <option value="fork">Forks</option>
                                <option value="pin">Pins and skewers</option>
                                <option value="endgame">Endgame technique</option>
                                <option value="opening">Opening practice from this game</option>
                            </select>
                        </div>
                        <div class="wcr-btn-row">
                            <button id="wcr-training-create" class="wcr-btn wcr-primary">${icon("plus",14)}Create pack</button>
                            <button id="wcr-training-sync" class="wcr-btn">${icon("refresh",14)}Sync results</button>
                        </div>
                        <div id="wcr-training-status" class="wcr-sub" aria-live="polite">Best fit reviews this game locally when you ask, then creates a matching pack.</div>
                    </div>
                    <div id="wcr-training-session"></div>
                    <div id="wcr-training-packs"></div>
                </section>

                <!-- ============ COACH ============ -->
                <section class="wcr-pane" data-pane="coach">
                    <div class="wcr-coach-bar">
                        <span class="wcr-avatar">${icon("knight",20)}</span>
                        <div class="wcr-coach-id">
                            <strong>Coach</strong>
                            <small id="wcr-coach-model-label">${state.settings.geminiModel}</small>
                        </div>
                        <span id="wcr-coach-status" class="wcr-chip" data-state="idle">No key</span>
                        <button id="wcr-stop-speech" class="wcr-icon-btn" title="Stop voice">${icon("volumeX")}</button>
                        <button id="wcr-coach-clear-draw" class="wcr-icon-btn" title="Clear drawings on board">${icon("pen")}</button>
                        <button id="wcr-coach-clear-chat" class="wcr-icon-btn" title="New conversation">${icon("plus")}</button>
                        <button id="wcr-coach-settings-btn" class="wcr-icon-btn" title="Coach settings">${icon("sliders")}</button>
                    </div>

                    <div id="wcr-coach-chat"></div>

                    <div id="wcr-quick-row">${quickChips}</div>

                    <div class="wcr-composer">
                        <div class="wcr-composer-box">
                            <button id="wcr-mic" class="wcr-round" title="Speak (Alt+M)">${icon("mic", 16)}</button>
                            <input type="text" id="wcr-coach-input"
                                   placeholder="Message your coach..."
                                   autocomplete="off" spellcheck="false">
                            <button id="wcr-coach-send" class="wcr-round wcr-round-primary" title="Send">${icon("send", 15)}</button>
                        </div>
                    </div>

                    <!-- settings sheet -->
                    <div id="wcr-coach-settings" class="wcr-sheet" hidden>
                        <div class="wcr-sheet-head">
                            <strong>Coach settings</strong>
                            <button id="wcr-settings-close" class="wcr-icon-btn" title="Close">${icon("x")}</button>
                        </div>

                        <div class="wcr-card">
                            <div class="wcr-card-title"><span>Coach memory</span></div>
                            <div id="wcr-memory-status" class="wcr-sub">No saved player memories.</div>
                            <div class="wcr-btn-row">
                                <button id="wcr-memory-clear" class="wcr-btn wcr-ghost-danger">Clear saved memory</button>
                            </div>
                            <div class="wcr-sub">
                                The coach can search saved preferences, goals, and opening plans. It saves only when you explicitly ask it to remember something.
                            </div>
                        </div>

                        <div class="wcr-card">
                            <div class="wcr-card-title">
                                <span>Model</span>
                                <button id="wcr-models-refresh" class="wcr-btn wcr-small">${icon("refresh", 12)}Refresh</button>
                            </div>
                            <select id="wcr-gemini-model" class="wcr-select-full"></select>
                            <div id="wcr-model-note" class="wcr-sub">Built-in list.</div>
                        </div>

                        <div class="wcr-card">
                            <div class="wcr-card-title"><span>Voice</span></div>

                            ${toggleRow("wcr-tts-enabled", "Speak answers", "Read the coach's replies aloud")}

                            <div class="wcr-field">
                                <label for="wcr-tts-voice">Voice</label>
                                <select id="wcr-tts-voice"></select>
                            </div>

                            <div class="wcr-field">
                                <label for="wcr-tts-rate">Speed</label>
                                <select id="wcr-tts-rate">
                                    <option value="0.8">0.8x</option>
                                    <option value="0.9">0.9x</option>
                                    <option value="1">1.0x</option>
                                    <option value="1.1">1.1x</option>
                                    <option value="1.25">1.25x</option>
                                    <option value="1.5">1.5x</option>
                                </select>
                            </div>

                            <div class="wcr-btn-row">
                                <button id="wcr-tts-test" class="wcr-btn">${icon("volume", 14)}Test voice</button>
                            </div>

                            <div class="wcr-sub">
                                Alt+M starts or pauses a voice conversation. The coach listens
                                after each reply; press the mic while it speaks to interrupt.
                                Speech recognition uses your browser's built-in service
                                (Chrome sends audio to Google).
                                The coach can only look and draw on your own screen. It cannot
                                move pieces or touch the game.
                            </div>
                        </div>

                        <div class="wcr-card">
                            <div class="wcr-card-title"><span>Model usage</span></div>
                            <div class="wcr-usage-row">
                                <strong id="wcr-usage-gemini-title">Gemini</strong>
                                <span id="wcr-usage-gemini" class="wcr-sub">0 requests · ~0 tokens</span>
                            </div>
                            <div class="wcr-usage-row">
                                <strong id="wcr-usage-groq-title">Groq</strong>
                                <span id="wcr-usage-groq" class="wcr-sub">0 requests · ~0 tokens</span>
                            </div>
                            <div class="wcr-btn-row">
                                <button id="wcr-usage-reset" class="wcr-btn wcr-ghost-danger">Reset usage totals</button>
                            </div>
                            <div class="wcr-sub">Tracks chat, game reviews, and key tests. Request totals include failed calls. Token counts use provider usage when available and rough text estimates otherwise. Totals are stored locally in userscript data.</div>
                        </div>
                    </div>
                </section>

                <!-- ============ BOARD HELPER ============ -->
                <section class="wcr-pane" data-pane="helper">
                    <div class="wcr-card">
                        <div class="wcr-card-title"><span>Hint</span></div>

                        <button id="wcr-hint" class="wcr-btn wcr-primary wcr-block">${icon("bulb", 15)}<span id="wcr-hint-label">Get hint</span></button>
                        <div id="wcr-hint-text" class="wcr-sub">Press Hint for a suggested move.</div>

                        ${toggleRow("wcr-auto-hint", "Auto hint", "Suggest a move on your turn")}
                        ${toggleRow("wcr-auto-reveal", "Reveal full move", "With auto hint, show the move, not just the piece")}
                    </div>

                    <div class="wcr-card">
                        <div class="wcr-card-title"><span>Overlays</span></div>

                        ${toggleRow("wcr-legal-moves", "Legal moves", "Click one of your pieces")}
                        ${toggleRow("wcr-inspect-opp", "Inspect opponent", "Click an opponent piece to see its moves")}
                        ${toggleRow("wcr-trades", "W/L/N trades", "Right-drag a capture to estimate its material exchange on that square.")}
                        ${toggleRow("wcr-blunders", "Blunder preview", "Right-click your piece, then right-click its destination. Pawn promotions preview a queen.")}
                        <details class="wcr-sub"><summary>How blunder previews are scored</summary>
                            Best is Stockfish’s first choice. Other moves are graded by estimated evaluation lost from your side, in pawns:
                            OK under 0.50 · Inaccuracy 0.50 to under 1 · Mistake 1 to under 3 · Blunder 3 or more. Mate lines are labeled separately.
                        </details>
                        <div id="wcr-preview-status" class="wcr-sub" aria-live="polite"></div>
                        ${toggleRow("wcr-uncovered", "Uncovered pieces", "Mark undefended pieces and pawns on either side")}
                        ${toggleRow("wcr-threats", "Take detection", "Flag hanging and losing-trade pieces")}
                        ${toggleRow("wcr-detect-mate", "Checkmate detection", "Find forced mates within the selected limit")}
                        <div class="wcr-field">
                            <label for="wcr-mate-moves">Search mate up to</label>
                            <select id="wcr-mate-moves">
                                <option value="1">1 move</option>
                                <option value="2">2 moves</option>
                                <option value="3">3 moves</option>
                                <option value="4">4 moves</option>
                                <option value="5">5 moves</option>
                                <option value="6">6 moves</option>
                            </select>
                        </div>
                        <div id="wcr-mate-limit" class="wcr-sub"></div>
                        ${toggleRow("wcr-detect-checks", "Check detection", "Show available checking moves")}
                        <div class="wcr-field">
                            <label for="wcr-check-side">Detect checks for</label>
                            <select id="wcr-check-side">
                                <option value="player">Player</option>
                                <option value="opponent">Opponent</option>
                                <option value="both">Both</option>
                            </select>
                        </div>
                        <div id="wcr-tactical-status" class="wcr-sub" aria-live="polite"></div>
                        ${toggleRow("wcr-arrows", "Engine arrows", "Draw Stockfish's top lines (run an analysis)")}

                        <div class="wcr-btn-row">
                            <button id="wcr-clear-overlay" class="wcr-btn">Clear overlay</button>
                        </div>
                    </div>

                    <div class="wcr-card">
                        <div class="wcr-card-title"><span>Legend</span></div>
                        <div class="wcr-legend">
                            <div><i style="background:#ff453a"></i>Your piece: free to take</div>
                            <div><i style="background:#ff9f0a"></i>Your piece: losing trade</div>
                            <div><i style="background:#00c7be"></i>Opponent: free to take</div>
                            <div><i style="background:none;border:2px dashed #ffcc80"></i>Dashed outline: uncovered piece</div>
                            <div><i style="background:#64d2ff"></i>Opponent: losing trade</div>
                            <div><i class="line" style="background:#32d74b"></i>Mate found</div>
                            <div><i class="line" style="background:#bf5af2"></i>Player gives check</div>
                            <div><i class="line" style="background:#ff375f"></i>Opponent gives check</div>
                            <div><i class="line" style="background:#f8fafc"></i>Stockfish best line</div>
                            <div><i class="line" style="background:#64748b"></i>Stockfish alternatives</div>
                            <div><i class="dot" style="background:#0a84ff"></i>Your legal moves</div>
                            <div><i class="dot" style="background:#d946ef"></i>Opponent legal moves</div>
                            <div><i class="line" style="background:#ffd60a"></i>Hint</div>
                        </div>
                    </div>
                </section>

                <!-- ============ LOG ============ -->
                <section class="wcr-pane" data-pane="log">
                    <div class="wcr-card">
                        <div class="wcr-card-title">
                            <span>Activity log</span>
                            <button id="wcr-log-clear" class="wcr-btn wcr-small">Clear</button>
                        </div>
                        <div id="wcr-log"></div>
                    </div>
                </section>

            </div>
        `);

        const style = document.createElement("style");

        style.textContent = `
            #wuhp-chess-recorder {
                --bg: #0f1115;
                --surface: #161920;
                --surface-2: #1d212a;
                --surface-3: #272c37;
                --line: rgba(255,255,255,.07);
                --line-strong: rgba(255,255,255,.13);
                --text: #eef0f4;
                --muted: #8b93a3;
                --accent: #1850f5;
                --accent-hover: #3b6fff;
                --accent-ink: #ffffff;
                --accent-soft: rgba(24,80,245,.16);
                --danger: #f0605a;
                --warn: #f6b73c;
                --info: #7cb2ff;

                position: fixed;
                top: 72px;
                right: 20px;
                width: 380px;
                height: min(660px, calc(100vh - 96px));
                display: flex;
                flex-direction: column;
                overflow: hidden;
                z-index: 2147483647;
                background: var(--bg);
                color: var(--text);
                color-scheme: dark;
                border: 1px solid var(--line-strong);
                border-radius: 18px;
                box-shadow: 0 24px 60px rgba(0,0,0,.55), 0 0 0 1px rgba(0,0,0,.45);
                font: 13px/1.5 Inter, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
                letter-spacing: -.005em;
            }

            #wuhp-chess-recorder * { box-sizing: border-box; }
            #wuhp-chess-recorder [hidden] { display: none !important; }
            #wuhp-chess-recorder .wcr-ico { flex: none; }

            #wuhp-chess-recorder ::-webkit-scrollbar { width: 8px; height: 8px; }
            #wuhp-chess-recorder ::-webkit-scrollbar-thumb { background: var(--surface-3); border-radius: 8px; }
            #wuhp-chess-recorder ::-webkit-scrollbar-track { background: transparent; }

            /* ---- header ---- */
            #wuhp-chess-recorder #wcr-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 12px 14px 10px;
                cursor: move;
                user-select: none;
            }

            #wuhp-chess-recorder .wcr-brand { display: flex; align-items: center; gap: 10px; min-width: 0; }

            #wuhp-chess-recorder .wcr-logo {
                display: grid;
                place-items: center;
                flex: none;
                width: 32px;
                height: 32px;
                border-radius: 10px;
                background: linear-gradient(135deg, #7ea1ff, #1850f5);
                color: #ffffff;
                font-size: 19px;
                line-height: 1;
            }

            #wuhp-chess-recorder .wcr-brand-text { display: flex; flex-direction: column; min-width: 0; line-height: 1.2; }
            #wuhp-chess-recorder .wcr-brand-text strong { font-size: 14px; font-weight: 650; }
            #wuhp-chess-recorder .wcr-brand-text small { color: var(--muted); font-size: 10.5px; }

            #wuhp-chess-recorder .wcr-header-actions { display: flex; align-items: center; gap: 4px; flex: none; }

            #wuhp-chess-recorder .wcr-pill {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                margin-right: 4px;
                padding: 3px 10px 3px 8px;
                border-radius: 999px;
                background: var(--surface-2);
                color: var(--muted);
                font-size: 11px;
                font-weight: 600;
                white-space: nowrap;
            }

            #wuhp-chess-recorder .wcr-pill::before {
                content: "";
                width: 7px;
                height: 7px;
                border-radius: 50%;
                background: var(--muted);
            }

            #wuhp-chess-recorder .wcr-pill[data-state="recording"] { color: #bfe3a2; }
            #wuhp-chess-recorder .wcr-pill[data-state="recording"]::before {
                background: var(--accent);
                animation: wcr-blink 1.6s ease-in-out infinite;
            }
            #wuhp-chess-recorder .wcr-pill[data-state="paused"] { color: var(--warn); }
            #wuhp-chess-recorder .wcr-pill[data-state="paused"]::before { background: var(--warn); }
            #wuhp-chess-recorder .wcr-pill[data-state="done"] { color: var(--info); }
            #wuhp-chess-recorder .wcr-pill[data-state="done"]::before { background: var(--info); }

            @keyframes wcr-blink { 0%, 100% { opacity: 1; } 50% { opacity: .3; } }

            #wuhp-chess-recorder .wcr-icon-btn {
                display: grid;
                place-items: center;
                width: 28px;
                height: 28px;
                padding: 0;
                border: 0;
                border-radius: 8px;
                background: transparent;
                color: var(--muted);
                cursor: pointer;
                transition: background .15s, color .15s;
            }

            #wuhp-chess-recorder .wcr-icon-btn:hover { background: var(--surface-2); color: var(--text); }
            #wuhp-chess-recorder .wcr-icon-btn.active { background: var(--accent-soft); color: var(--accent); }

            /* ---- tabs ---- */
            #wuhp-chess-recorder #wcr-tabs {
                display: grid;
                grid-template-columns: repeat(4, minmax(0, 1fr));
                gap: 3px;
                margin: 0 12px 10px;
                padding: 3px;
                background: var(--surface);
                border: 1px solid var(--line);
                border-radius: 12px;
            }

            #wuhp-chess-recorder .wcr-tab {
                min-width: 0;
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 5px;
                padding: 7px 4px;
                border: 0;
                border-radius: 9px;
                background: transparent;
                color: var(--muted);
                font: inherit;
                font-size: 11px;
                font-weight: 600;
                line-height: 1.1;
                white-space: nowrap;
                cursor: pointer;
                transition: background .15s, color .15s;
            }

            #wuhp-chess-recorder .wcr-tab:hover { color: var(--text); }
            #wuhp-chess-recorder .wcr-tab.active { background: var(--surface-3); color: var(--text); }
            #wuhp-chess-recorder .wcr-tab.active .wcr-ico { color: var(--accent); }

            /* ---- body / panes ---- */
            #wuhp-chess-recorder #wcr-body { position: relative; flex: 1; min-height: 0; }

            #wuhp-chess-recorder .wcr-pane {
                display: none;
                height: 100%;
                overflow-y: auto;
                padding: 2px 12px 14px;
            }

            #wuhp-chess-recorder .wcr-pane.active { display: block; }

            #wuhp-chess-recorder .wcr-pane[data-pane="coach"] { position: relative; padding: 0; overflow: hidden; }
            #wuhp-chess-recorder .wcr-pane[data-pane="coach"].active { display: flex; flex-direction: column; }

            #wuhp-chess-recorder .wcr-card {
                margin-bottom: 10px;
                padding: 13px;
                background: var(--surface);
                border: 1px solid var(--line);
                border-radius: 14px;
            }

            #wuhp-chess-recorder .wcr-card:last-child { margin-bottom: 0; }

            #wuhp-chess-recorder .wcr-card-title {
                display: flex;
                align-items: center;
                justify-content: space-between;
                min-height: 20px;
                margin-bottom: 10px;
                color: var(--muted);
                font-size: 11px;
                font-weight: 650;
                letter-spacing: .06em;
                text-transform: uppercase;
            }

            #wuhp-chess-recorder .wcr-sub { margin: 8px 0 2px; color: var(--muted); font-size: 12px; }
            #wuhp-chess-recorder .wcr-muted { padding: 4px 0; color: var(--muted); }

            /* ---- game hero ---- */
            #wuhp-chess-recorder .wcr-hero {
                margin-bottom: 10px;
                padding: 14px;
                background: linear-gradient(160deg, rgba(127,193,90,.13), rgba(127,193,90,.02) 60%), var(--surface);
                border: 1px solid var(--line);
                border-radius: 14px;
            }

            #wuhp-chess-recorder .wcr-hero-top { display: flex; align-items: center; gap: 12px; }
            #wuhp-chess-recorder .wcr-hero-title { font-size: 17px; font-weight: 650; line-height: 1.2; }
            #wuhp-chess-recorder .wcr-hero .wcr-sub { margin: 2px 0 0; }

            #wuhp-chess-recorder .wcr-live-dot {
                flex: none;
                width: 10px;
                height: 10px;
                border-radius: 50%;
                background: var(--accent);
                box-shadow: 0 0 0 4px var(--accent-soft);
            }

            #wuhp-chess-recorder .wcr-stats { display: flex; gap: 8px; margin: 14px 0 2px; }

            #wuhp-chess-recorder .wcr-stats > div {
                flex: 1;
                display: flex;
                flex-direction: column;
                padding: 9px 12px;
                background: rgba(0,0,0,.25);
                border-radius: 10px;
            }

            #wuhp-chess-recorder .wcr-stats strong { font-size: 22px; font-weight: 650; line-height: 1.15; }
            #wuhp-chess-recorder .wcr-stats span { color: var(--muted); font-size: 11px; }

            /* ---- buttons ---- */
            #wuhp-chess-recorder .wcr-btn-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
            #wuhp-chess-recorder .wcr-btn-row:first-child { margin-top: 0; }
            #wuhp-chess-recorder .wcr-btn-row .wcr-btn { flex: 1; }

            #wuhp-chess-recorder .wcr-btn {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 7px;
                padding: 8px 12px;
                border: 1px solid var(--line-strong);
                border-radius: 10px;
                background: var(--surface-2);
                color: var(--text);
                font: 600 12px/1.2 inherit;
                cursor: pointer;
                transition: background .15s, border-color .15s, transform .05s;
            }

            #wuhp-chess-recorder .wcr-btn:hover { background: var(--surface-3); }
            #wuhp-chess-recorder .wcr-btn:active { transform: translateY(1px); }
            #wuhp-chess-recorder .wcr-btn:disabled { opacity: .45; cursor: not-allowed; }

            #wuhp-chess-recorder .wcr-btn.wcr-primary {
                background: var(--accent);
                border-color: var(--accent);
                color: var(--accent-ink);
            }

            #wuhp-chess-recorder .wcr-btn.wcr-primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
            #wuhp-chess-recorder .wcr-btn.wcr-ghost-danger { color: #ff8f89; }
            #wuhp-chess-recorder .wcr-btn.wcr-ghost-danger:hover { background: rgba(240,96,90,.12); border-color: rgba(240,96,90,.35); }
            #wuhp-chess-recorder .wcr-btn.wcr-block { display: flex; width: 100%; padding: 11px 12px; font-size: 13px; }
            #wuhp-chess-recorder .wcr-btn.wcr-small { padding: 4px 9px; font-size: 11px; letter-spacing: 0; text-transform: none; border-radius: 8px; }

            /* ---- form controls ---- */
            #wuhp-chess-recorder .wcr-field {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding: 7px 0;
            }

            #wuhp-chess-recorder .wcr-field label { color: #c9ced8; }

            #wuhp-chess-recorder select {
                min-width: 90px;
                max-width: 200px;
                padding: 6px 8px;
                border: 1px solid var(--line-strong);
                border-radius: 8px;
                background: var(--surface-2);
                color: var(--text);
                font-size: 12px;
            }

            #wuhp-chess-recorder select.wcr-select-full { width: 100%; max-width: none; padding: 9px 10px; border-radius: 10px; }
            #wuhp-chess-recorder #wcr-tactical-status[data-alert="true"] { color: #b7c9ff; font-weight: 650; }

            #wuhp-chess-recorder input[type="text"],
            #wuhp-chess-recorder input[type="password"] {
                flex: 1;
                min-width: 0;
                padding: 9px 11px;
                border: 1px solid var(--line-strong);
                border-radius: 10px;
                background: var(--surface-2);
                color: var(--text);
                font-size: 12.5px;
            }

            #wuhp-chess-recorder input:focus,
            #wuhp-chess-recorder select:focus { outline: 2px solid rgba(24,80,245,.65); outline-offset: -1px; }

            #wuhp-chess-recorder .wcr-training-pack { margin-top: 10px; }
            #wuhp-chess-recorder .wcr-training-pack .wcr-card-title { align-items: center; }
            #wuhp-chess-recorder .wcr-training-task {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 9px 0;
                border-top: 1px solid var(--line);
            }
            #wuhp-chess-recorder .wcr-training-task-info { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 3px; }
            #wuhp-chess-recorder .wcr-training-task-info strong { font-size: 12px; }
            #wuhp-chess-recorder .wcr-training-task-info small { color: var(--muted); font-size: 10.5px; overflow-wrap: anywhere; }
            #wuhp-chess-recorder .wcr-training-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 5px; }
            #wuhp-chess-recorder .wcr-training-state { color: var(--muted); font-size: 10px; white-space: nowrap; }
            #wuhp-chess-recorder .wcr-training-state.complete { color: #71d899; }
            #wuhp-chess-recorder .wcr-training-state.attempted { color: var(--warn); }
            #wuhp-chess-recorder .wcr-training-hero { padding: 14px; border: 1px solid var(--line); border-radius: 14px; background: linear-gradient(135deg, rgba(24,80,245,.18), var(--surface-2) 65%); }
            #wuhp-chess-recorder .wcr-training-hero h3 { margin: 0 0 4px; font-size: 16px; }
            #wuhp-chess-recorder .wcr-training-stats { display: flex; gap: 12px; flex-wrap: wrap; margin: 10px 0; color: var(--muted); font-size: 11px; }
            #wuhp-chess-recorder .wcr-training-stats b { color: var(--text); }
            #wuhp-chess-recorder .wcr-training-progress { height: 7px; overflow: hidden; border-radius: 99px; background: var(--surface-3); }
            #wuhp-chess-recorder .wcr-training-progress i { display: block; height: 100%; border-radius: inherit; background: #1850f5; transition: width .25s ease; }
            #wuhp-chess-recorder .wcr-training-pack-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
            #wuhp-chess-recorder .wcr-training-play { display:grid; grid-template-columns:minmax(0, 1fr); gap:10px; }
            #wuhp-chess-recorder .wcr-training-board { display:grid; grid-template-columns:repeat(8,1fr); width:min(100%,340px); aspect-ratio:1; border:2px solid #26354d; border-radius:7px; overflow:hidden; margin:0 auto; }
            #wuhp-chess-recorder .wcr-training-square { display:grid; place-items:center; border:0; border-radius:0; padding:0; aspect-ratio:1; font-size:clamp(22px,7vw,38px); line-height:1; cursor:pointer; color:#172033; }
            #wuhp-chess-recorder .wcr-training-feedback { min-height:20px; color:var(--muted); font-size:12px; text-align:center; }
            #wuhp-chess-recorder .wcr-training-pack { overflow:hidden; }
            #wuhp-chess-recorder .wcr-training-pack-progress { min-width:90px; }
            #wuhp-chess-recorder .wcr-training-hero { background:radial-gradient(ellipse at top right,#1850f533,transparent 72%),var(--surface); border-color:#38559180; }
            #wuhp-chess-recorder .wcr-training-hero h3, #wuhp-chess-recorder .wcr-builder .wcr-card-title span, #wuhp-chess-recorder .wcr-training-stats span { display:flex; align-items:center; gap:6px; color:var(--text); }
            #wuhp-chess-recorder .wcr-training-hero .wcr-ico { color:#90baff; }
            #wuhp-chess-recorder .wcr-primary .wcr-ico { color:white; }
            #wuhp-chess-recorder #wcr-training-profile h3 .wcr-ico { color:#ffce6b; }
            #wuhp-chess-recorder #wcr-training-profile small { color:#a8c6ff; font-size:11px; }
            #wuhp-chess-recorder .wcr-training-progress { margin:9px 0; }
            #wuhp-chess-recorder .wcr-training-progress i { background:linear-gradient(90deg,#1850f5,#5ec9ff); }
            #wuhp-chess-recorder .wcr-builder .wcr-field { display:grid; gap:5px; padding:0; }
            #wuhp-chess-recorder .wcr-builder .wcr-field label { color:var(--muted); font-size:11px; }
            #wuhp-chess-recorder .wcr-builder .wcr-btn-row button { flex:1; white-space:nowrap; }
            #wuhp-chess-recorder .wcr-training-pack-head > span { font-weight:700; min-width:0; overflow-wrap:anywhere; }
            #wuhp-chess-recorder .wcr-training-details summary { cursor:pointer; color:#a8c6ff; font-size:12px; font-weight:600; }
            #wuhp-chess-recorder .wcr-training-task { display:grid; grid-template-columns:34px minmax(0,1fr) auto; gap:9px; margin-top:8px; padding:10px; background:var(--surface-2); border:1px solid var(--line); border-radius:11px; }
            #wuhp-chess-recorder .wcr-stage-index { display:grid; justify-items:center; gap:2px; background:var(--accent-soft); border-radius:9px; padding:5px; color:#a8c6ff; font:700 11px/1.2 monospace; }
            #wuhp-chess-recorder .wcr-training-task-info strong { text-transform:capitalize; overflow-wrap:anywhere; }
            #wuhp-chess-recorder .wcr-training-task > .wcr-training-state { padding:2px 6px; border-radius:12px; background:var(--bg); }
            #wuhp-chess-recorder .wcr-training-task .wcr-training-actions { grid-column:1/-1; justify-content:flex-start; }
            #wuhp-chess-recorder .wcr-training-actions .wcr-training-state { white-space:normal; flex-basis:100%; overflow-wrap:anywhere; }
            #wuhp-chess-recorder .wcr-training-task .wcr-btn { padding:5px 7px; font-size:11px; }
            #wuhp-chess-recorder #wcr-training-session:not(:empty) { margin-bottom:10px; }
            #wuhp-chess-recorder #wcr-training-session:fullscreen { background:var(--bg); overflow:auto; padding:12px; margin:0; }
            #wuhp-chess-recorder #wcr-training-session:fullscreen .wcr-training-hero { margin:auto; width:min(100%,max(520px,calc(100dvh - 230px))); }
            #wuhp-chess-recorder #wcr-training-session:fullscreen .wcr-training-board { width:min(100%,max(240px,calc(100dvh - 290px))); }
            #wuhp-chess-recorder .wcr-training-board { position:relative; container-type:inline-size; grid-template-rows:repeat(8,minmax(0,1fr)); grid-template-columns:repeat(8,minmax(0,1fr)); margin-top:8px; }
            #wuhp-chess-recorder .wcr-training-square { position:relative; background:transparent; width:100%; height:100%; min-width:0; min-height:0; }
            #wuhp-chess-recorder .wcr-training-square.legal-move::after,
            #wuhp-chess-recorder .wcr-training-square.legal-capture::after {
                content:""; position:absolute; inset:35%; border-radius:50%; pointer-events:none; background:rgba(0,0,0,.32);
            }
            #wuhp-chess-recorder .wcr-training-square.legal-capture::after {
                inset:1%; background:transparent; border:1cqw solid rgba(0,0,0,.32);
            }
            #wuhp-chess-recorder .wcr-field:has(#wcr-lichess-token) { display: block; }
            #wuhp-chess-recorder #wcr-lichess-token { display: block; box-sizing: border-box; width: 100%; margin-top: 6px; }

            #wuhp-chess-recorder .wcr-input-row { display: flex; gap: 6px; margin-top: 10px; }

            #wuhp-chess-recorder .wcr-toggle {
                position: relative;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 14px;
                padding: 10px 0;
                cursor: pointer;
            }

            #wuhp-chess-recorder .wcr-toggle + .wcr-toggle,
            #wuhp-chess-recorder .wcr-field + .wcr-toggle,
            #wuhp-chess-recorder .wcr-sub + .wcr-toggle { border-top: 1px solid var(--line); }

            #wuhp-chess-recorder .wcr-toggle-text { display: flex; flex-direction: column; min-width: 0; font-weight: 600; }
            #wuhp-chess-recorder .wcr-toggle-text small { color: var(--muted); font-size: 11.5px; font-weight: 400; }

            #wuhp-chess-recorder .wcr-toggle input { position: absolute; opacity: 0; pointer-events: none; }

            #wuhp-chess-recorder .wcr-slider {
                position: relative;
                flex: none;
                width: 38px;
                height: 22px;
                border-radius: 22px;
                background: #3a404c;
                transition: background .2s;
            }

            #wuhp-chess-recorder .wcr-slider::after {
                content: "";
                position: absolute;
                top: 3px;
                left: 3px;
                width: 16px;
                height: 16px;
                border-radius: 50%;
                background: #fff;
                transition: transform .2s;
            }

            #wuhp-chess-recorder .wcr-toggle input:checked + .wcr-slider { background: var(--accent); }
            #wuhp-chess-recorder .wcr-toggle input:checked + .wcr-slider::after { transform: translateX(16px); }
            #wuhp-chess-recorder .wcr-toggle input:focus-visible + .wcr-slider { outline: 2px solid var(--info); outline-offset: 2px; }

            #wuhp-chess-recorder .wcr-details > summary {
                list-style: none;
                cursor: pointer;
                color: var(--muted);
                font-size: 11px;
                font-weight: 650;
                letter-spacing: .06em;
                text-transform: uppercase;
            }

            #wuhp-chess-recorder .wcr-details > summary::-webkit-details-marker { display: none; }
            #wuhp-chess-recorder .wcr-details > summary::after { content: "＋"; float: right; }
            #wuhp-chess-recorder .wcr-details[open] > summary::after { content: "－"; }
            #wuhp-chess-recorder .wcr-details[open] > summary { margin-bottom: 6px; }

            /* ---- chips / engine ---- */
            #wuhp-chess-recorder .wcr-chip {
                padding: 2px 9px;
                border-radius: 999px;
                background: var(--surface-2);
                color: var(--muted);
                font-size: 11px;
                font-weight: 600;
                letter-spacing: 0;
                text-transform: none;
                white-space: nowrap;
            }

            #wuhp-chess-recorder .wcr-chip[data-state="ready"] { background: var(--accent-soft); color: #b7c9ff; }
            #wuhp-chess-recorder .wcr-chip[data-state="busy"] { background: rgba(246,183,60,.14); color: var(--warn); }
            #wuhp-chess-recorder .wcr-chip[data-state="error"] { background: rgba(240,96,90,.14); color: #ff8f89; }

            #wuhp-chess-recorder .wcr-error {
                margin-bottom: 10px;
                padding: 8px 10px;
                border-radius: 10px;
                background: rgba(240,96,90,.12);
                color: #ff8f89;
                font-size: 12px;
                overflow-wrap: anywhere;
            }

            #wuhp-chess-recorder .wcr-evalhead { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
            #wuhp-chess-recorder .wcr-evalnum { font-size: 26px; font-weight: 700; letter-spacing: -.02em; }
            #wuhp-chess-recorder .wcr-evalmeta { color: var(--muted); font-size: 11.5px; text-align: right; }

            #wuhp-chess-recorder .wcr-evalbar {
                position: relative;
                height: 8px;
                margin: 8px 0 12px;
                overflow: hidden;
                border-radius: 8px;
                background: #2a2f3a;
            }

            #wuhp-chess-recorder .wcr-evalfill {
                position: absolute;
                inset: 0 auto 0 0;
                background: #f2f4f8;
                transition: width .25s ease;
            }

            #wuhp-chess-recorder .wcr-line {
                display: flex;
                gap: 10px;
                padding: 8px 0;
                border-top: 1px solid var(--line);
                font-size: 12px;
            }

            #wuhp-chess-recorder .wcr-line-eval {
                flex: none;
                min-width: 54px;
                padding: 1px 7px;
                align-self: flex-start;
                border-radius: 6px;
                background: var(--surface-2);
                font: 600 11.5px/1.6 Consolas, "SF Mono", monospace;
                text-align: center;
            }

            #wuhp-chess-recorder .wcr-line-pv {
                color: #c9ced8;
                font: 11.5px/1.6 Consolas, "SF Mono", monospace;
                overflow-wrap: anywhere;
            }

            #wuhp-chess-recorder .wcr-review { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-top: 12px; }

            #wuhp-chess-recorder .wcr-review > div {
                display: flex;
                flex-direction: column;
                padding: 8px 10px;
                border-radius: 10px;
                background: var(--surface-2);
            }

            #wuhp-chess-recorder .wcr-review strong { font-size: 18px; line-height: 1.2; }
            #wuhp-chess-recorder .wcr-review span { color: var(--muted); font-size: 11px; }
            #wuhp-chess-recorder .wcr-review .bad strong { color: #ff8f89; }
            #wuhp-chess-recorder .wcr-review .mid strong { color: var(--warn); }
            #wuhp-chess-recorder .wcr-review .ok strong { color: #bfe3a2; }

            #wuhp-chess-recorder .review-table {width:100%; border-collapse:collapse; margin:10px 0; font-variant-numeric:tabular-nums}
            #wuhp-chess-recorder .review-table th,#wuhp-chess-recorder .review-table td {padding:4px; text-align:right; border-bottom:1px solid #ffffff22}
            #wuhp-chess-recorder .review-table th:first-child {text-align:left}
            #wuhp-chess-recorder .wcr-review-link {
                appearance:none; background:transparent; border:0; border-radius:6px; cursor:pointer;
                color:#9fc1ff; font:inherit; padding:3px 5px; text-align:inherit; min-width:26px;
            }
            #wuhp-chess-recorder td .wcr-review-link { background:var(--accent-soft); text-align:center; }
            #wuhp-chess-recorder .wcr-review-link:hover,
            #wuhp-chess-recorder .wcr-review-link:focus-visible { background:var(--accent); color:white; }
            #wuhp-chess-recorder .wcr-review-browser { margin:12px 0; scroll-margin-top:6px; }
            #wuhp-chess-recorder .wcr-review-nav { display:flex; align-items:center; justify-content:space-between; gap:4px; font-variant-numeric:tabular-nums; }
            #wuhp-chess-recorder .wcr-review-browser p { margin:9px 0; font-size:12px; line-height:1.5; }
            #wuhp-chess-recorder details .review-table { font-size:11px; overflow-wrap:anywhere; }
            #wuhp-chess-recorder #wcr-review-history details {margin-top:10px}
            #wuhp-chess-recorder .wcr-review-report {
                color: var(--text);
                font-size: 12px;
                line-height: 1.65;
                overflow-wrap: anywhere;
                white-space: normal;
            }

            #wuhp-chess-recorder .wcr-review-report h2,
            #wuhp-chess-recorder .wcr-review-report h3 {
                margin: 16px 0 7px;
                color: #fff;
                line-height: 1.3;
            }

            #wuhp-chess-recorder .wcr-review-report h2 { font-size: 15px; }
            #wuhp-chess-recorder .wcr-review-report h3 { font-size: 13px; }
            #wuhp-chess-recorder .wcr-review-report p { margin: 6px 0 10px; }
            #wuhp-chess-recorder .wcr-review-report ul { margin: 5px 0 12px; padding-left: 19px; }
            #wuhp-chess-recorder .wcr-review-report li { margin: 4px 0; padding-left: 2px; }
            #wuhp-chess-recorder .wcr-review-report code {
                padding: 1px 4px;
                border-radius: 4px;
                background: var(--surface-2);
                color: #b8c9ff;
            }

            #wuhp-chess-recorder .wcr-usage-row {
                display: flex;
                flex-direction: column;
                gap: 3px;
                margin: 9px 0;
            }

            #wuhp-chess-recorder .wcr-usage-row strong { font-size: 12px; }
            #wuhp-chess-recorder .wcr-usage-row .wcr-sub { margin: 0; font-variant-numeric: tabular-nums; }

            /* ---- moves ---- */
            #wuhp-chess-recorder .wcr-moves { max-height: 280px; overflow-y: auto; font: 12.5px/1.4 Consolas, "SF Mono", monospace; }

            #wuhp-chess-recorder .wcr-move-row {
                display: grid;
                grid-template-columns: 34px 1fr 1fr;
                gap: 6px;
                padding: 4px 6px;
                border-radius: 7px;
            }

            #wuhp-chess-recorder .wcr-move-row:nth-child(odd) { background: rgba(255,255,255,.025); }
            #wuhp-chess-recorder .wcr-move-row.last { background: var(--accent-soft); }
            #wuhp-chess-recorder .wcr-move-row .n { color: var(--muted); }

            /* ---- coach ---- */
            #wuhp-chess-recorder .wcr-coach-bar {
                display: flex;
                align-items: center;
                gap: 4px;
                padding: 4px 10px 10px 12px;
                border-bottom: 1px solid var(--line);
            }

            #wuhp-chess-recorder .wcr-avatar {
                display: grid;
                place-items: center;
                flex: none;
                width: 28px;
                height: 28px;
                margin-right: 6px;
                border-radius: 50%;
                background: linear-gradient(135deg, #7ea1ff, #1850f5);
                color: #ffffff;
                font-size: 16px;
                line-height: 1;
            }

            #wuhp-chess-recorder .wcr-coach-id { display: flex; flex-direction: column; flex: 1; min-width: 0; line-height: 1.2; }
            #wuhp-chess-recorder .wcr-coach-id strong { font-size: 13px; }

            #wuhp-chess-recorder .wcr-coach-id small {
                overflow: hidden;
                color: var(--muted);
                font-size: 10.5px;
                text-overflow: ellipsis;
                white-space: nowrap;
            }

            #wuhp-chess-recorder .wcr-coach-bar .wcr-chip { margin-right: 4px; }

            #wuhp-chess-recorder #wcr-coach-chat {
                flex: 1;
                display: flex;
                flex-direction: column;
                gap: 8px;
                min-height: 0;
                overflow-y: auto;
                padding: 14px 12px;
                scroll-behavior: smooth;
            }

            #wuhp-chess-recorder .wcr-msg {
                position: relative;
                max-width: 88%;
                padding: 9px 12px;
                border-radius: 16px;
                font-size: 13px;
                line-height: 1.5;
                overflow-wrap: anywhere;
                white-space: pre-wrap;
                animation: wcr-pop .18s ease-out;
            }

            @keyframes wcr-pop { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }

            #wuhp-chess-recorder .wcr-msg[data-role="user"] {
                align-self: flex-end;
                border-bottom-right-radius: 5px;
                background: var(--accent);
                color: var(--accent-ink);
                font-weight: 500;
            }

            #wuhp-chess-recorder .wcr-msg[data-role="assistant"] {
                align-self: flex-start;
                padding-right: 30px;
                border-bottom-left-radius: 5px;
                background: var(--surface-2);
                border: 1px solid var(--line);
            }

            #wuhp-chess-recorder .wcr-msg[data-role="error"] {
                align-self: stretch;
                max-width: none;
                background: rgba(240,96,90,.12);
                border: 1px solid rgba(240,96,90,.3);
                color: #ff9993;
                font-size: 12px;
            }

            #wuhp-chess-recorder .wcr-msg[data-role="system"] {
                align-self: center;
                max-width: 95%;
                padding: 2px 8px;
                color: var(--muted);
                font-size: 11px;
                text-align: center;
            }

            #wuhp-chess-recorder .wcr-msg[data-role="tool"] {
                align-self: flex-start;
                display: inline-flex;
                align-items: center;
                gap: 6px;
                padding: 3px 10px;
                border: 1px solid var(--line);
                border-radius: 999px;
                background: transparent;
                color: var(--muted);
                font-size: 11px;
            }

            #wuhp-chess-recorder .wcr-msg[data-role="tool"]::before {
                content: "";
                width: 6px;
                height: 6px;
                border-radius: 50%;
                background: var(--info);
            }

            #wuhp-chess-recorder .wcr-replay {
                position: absolute;
                top: 6px;
                right: 6px;
                display: grid;
                place-items: center;
                width: 22px;
                height: 22px;
                padding: 0;
                border: 0;
                border-radius: 6px;
                background: transparent;
                color: var(--muted);
                cursor: pointer;
                opacity: 0;
                transition: opacity .15s, background .15s;
            }

            #wuhp-chess-recorder .wcr-msg:hover .wcr-replay { opacity: 1; }
            #wuhp-chess-recorder .wcr-replay:hover { background: var(--surface-3); color: var(--text); }

            #wuhp-chess-recorder .wcr-typing {
                align-self: flex-start;
                display: flex;
                gap: 4px;
                padding: 12px 14px;
                border: 1px solid var(--line);
                border-radius: 16px;
                border-bottom-left-radius: 5px;
                background: var(--surface-2);
            }

            #wuhp-chess-recorder .wcr-typing i {
                width: 6px;
                height: 6px;
                border-radius: 50%;
                background: var(--muted);
                animation: wcr-bounce 1.1s ease-in-out infinite;
            }

            #wuhp-chess-recorder .wcr-typing i:nth-child(2) { animation-delay: .15s; }
            #wuhp-chess-recorder .wcr-typing i:nth-child(3) { animation-delay: .3s; }

            @keyframes wcr-bounce { 0%, 60%, 100% { transform: translateY(0); opacity: .5; } 30% { transform: translateY(-4px); opacity: 1; } }

            #wuhp-chess-recorder .wcr-empty {
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 6px;
                margin: auto 0;
                padding: 10px 24px;
                color: var(--muted);
                text-align: center;
            }

            #wuhp-chess-recorder .wcr-empty strong { color: var(--text); font-size: 15px; }
            #wuhp-chess-recorder .wcr-empty p { margin: 0 0 6px; font-size: 12.5px; }

            #wuhp-chess-recorder .wcr-empty-icon {
                display: grid;
                place-items: center;
                width: 52px;
                height: 52px;
                margin-bottom: 4px;
                border-radius: 50%;
                background: var(--accent-soft);
                color: var(--accent);
                font-size: 28px;
            }

            #wuhp-chess-recorder #wcr-quick-row {
                display: flex;
                gap: 6px;
                padding: 4px 12px 8px;
                overflow-x: auto;
            }

            #wuhp-chess-recorder #wcr-quick-row::-webkit-scrollbar { height: 0; }

            #wuhp-chess-recorder .wcr-quick {
                flex: none;
                padding: 5px 11px;
                border: 1px solid var(--line-strong);
                border-radius: 999px;
                background: transparent;
                color: #c9ced8;
                font: 500 12px/1.2 inherit;
                cursor: pointer;
                transition: background .15s, color .15s;
            }

            #wuhp-chess-recorder .wcr-quick:hover { background: var(--surface-2); color: var(--text); }

            #wuhp-chess-recorder .wcr-composer { padding: 0 12px 12px; }

            #wuhp-chess-recorder .wcr-composer-box {
                display: flex;
                align-items: center;
                gap: 6px;
                padding: 5px;
                border: 1px solid var(--line-strong);
                border-radius: 999px;
                background: var(--surface);
                transition: border-color .15s;
            }

            #wuhp-chess-recorder .wcr-composer-box:focus-within { border-color: rgba(127,193,90,.6); }

            #wuhp-chess-recorder #wcr-coach-input {
                flex: 1;
                padding: 6px 4px;
                border: 0;
                border-radius: 0;
                background: transparent;
                font-size: 13px;
            }

            #wuhp-chess-recorder #wcr-coach-input:focus { outline: none; }

            #wuhp-chess-recorder .wcr-round {
                display: grid;
                place-items: center;
                flex: none;
                width: 34px;
                height: 34px;
                padding: 0;
                border: 0;
                border-radius: 50%;
                background: var(--surface-2);
                color: var(--text);
                cursor: pointer;
                transition: background .15s;
            }

            #wuhp-chess-recorder .wcr-round:hover { background: var(--surface-3); }
            #wuhp-chess-recorder .wcr-round:disabled { opacity: .4; cursor: not-allowed; }
            #wuhp-chess-recorder .wcr-round.wcr-round-primary { background: var(--accent); color: var(--accent-ink); }
            #wuhp-chess-recorder .wcr-round.wcr-round-primary:hover { background: var(--accent-hover); }

            #wuhp-chess-recorder #wcr-mic.listening {
                background: var(--danger);
                color: #fff;
                animation: wcr-blink 1.1s ease-in-out infinite;
            }

            #wuhp-chess-recorder .wcr-sheet {
                position: absolute;
                inset: 0;
                z-index: 5;
                overflow-y: auto;
                padding: 4px 12px 14px;
                background: var(--bg);
            }

            #wuhp-chess-recorder .wcr-sheet-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 4px 0 10px;
                font-size: 14px;
            }

            /* ---- legend ---- */
            #wuhp-chess-recorder .wcr-legend { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; font-size: 11.5px; color: #c9ced8; }
            #wuhp-chess-recorder .wcr-legend > div { display: flex; align-items: center; gap: 8px; }
            #wuhp-chess-recorder .wcr-legend i { flex: none; width: 12px; height: 12px; border-radius: 4px; }
            #wuhp-chess-recorder .wcr-legend i.dot { border-radius: 50%; }
            #wuhp-chess-recorder .wcr-legend i.line { width: 18px; height: 4px; border-radius: 3px; }

            /* ---- log ---- */
            #wuhp-chess-recorder #wcr-log { max-height: 420px; overflow-y: auto; font: 11px/1.6 Consolas, "SF Mono", monospace; color: #aab1bd; }
            #wuhp-chess-recorder #wcr-log > div { padding: 4px 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
            #wuhp-chess-recorder #wcr-log > div[data-type="error"] { color: #ff8f89; }

            /* ---- minimized ---- */
            #wuhp-chess-recorder.minimized { width: 300px; height: auto; }
            #wuhp-chess-recorder.minimized #wcr-body,
            #wuhp-chess-recorder.minimized #wcr-tabs { display: none; }
            #wuhp-chess-recorder.minimized #wcr-header { padding-bottom: 12px; }

            /* ---- floating buttons ---- */
            .wcr-fab {
                position: fixed;
                left: 20px;
                z-index: 2147483646;
                display: inline-flex;
                align-items: center;
                gap: 8px;
                padding: 10px 16px 10px 13px;
                border: 1px solid rgba(255,255,255,.14);
                border-radius: 999px;
                background: rgba(18,20,26,.92);
                color: #eef0f4;
                font: 600 13px/1 Inter, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
                cursor: pointer;
                box-shadow: 0 8px 24px rgba(0,0,0,.45);
                transition: transform .1s, background .15s;
            }

            .wcr-fab:hover { background: rgba(32,35,44,.96); }
            .wcr-fab:active { transform: scale(.97); }
            #wcr-hint-fab { bottom: 20px; }
            #wcr-hint-fab .wcr-ico { color: #ffc107; }
            #wcr-mic-fab { bottom: 68px; }
            #wcr-mic-fab .wcr-ico { color: #7cb2ff; }
            #wcr-mic-fab.listening { background: #f0605a; border-color: #f0605a; }
            #wcr-mic-fab.listening .wcr-ico { color: #fff; }
        `;

        document.head.appendChild(style);
        document.body.appendChild(panel);

        const hintFab = document.createElement("button");
        hintFab.id = "wcr-hint-fab";
        hintFab.className = "wcr-fab";
        hintFab.title = "Suggest the best move";
        setHTML(hintFab, `${icon("bulb", 16)}<span class="lbl">Hint</span>`);
        hintFab.onclick = requestHint;
        document.body.appendChild(hintFab);

        const micFab = document.createElement("button");
        micFab.id = "wcr-mic-fab";
        micFab.className = "wcr-fab";
        micFab.title = "Ask the coach by voice (Alt+M)";
        setHTML(micFab, `${icon("mic", 16)}<span class="lbl">Ask coach</span>`);
        micFab.onclick = toggleListening;
        document.body.appendChild(micFab);

        setupDragging(panel);
        setupUIEvents();
        setupCoachUI();
        setupTrainingUI();
        syncSettingsToUI();
    }

    function setTab(name) {
        const valid = TABS.map(t => t[0]);
        if (!valid.includes(name)) name = "game";

        for (const tab of $$(".wcr-tab")) {
            tab.classList.toggle("active", tab.dataset.tab === name);
        }

        for (const pane of $$(".wcr-pane")) {
            pane.classList.toggle("active", pane.dataset.pane === name);
        }

        if (state.settings.activeTab !== name) {
            state.settings.activeTab = name;
            saveSettings();
        }

        if (name === "coach") {
            prewarmEngine();

            requestAnimationFrame(() => {
                const chat = $("#wcr-coach-chat");
                if (chat) chat.scrollTop = chat.scrollHeight;
            });
        }
    }

    function setupDragging(panel) {
        const header = $("#wcr-header", panel);

        let dragging = false;
        let offsetX = 0;
        let offsetY = 0;

        header.addEventListener("mousedown", event => {
            if (event.target.closest("button")) return;

            dragging = true;

            const rect = panel.getBoundingClientRect();
            offsetX = event.clientX - rect.left;
            offsetY = event.clientY - rect.top;

            event.preventDefault();
        });

        document.addEventListener("mousemove", event => {
            if (!dragging) return;

            const maxX = window.innerWidth - 80;
            const maxY = window.innerHeight - 50;

            panel.style.left = `${Math.min(maxX, Math.max(-250, event.clientX - offsetX))}px`;
            panel.style.top = `${Math.min(maxY, Math.max(0, event.clientY - offsetY))}px`;
            panel.style.right = "auto";
        });

        document.addEventListener("mouseup", () => { dragging = false; });
    }

    function setupUIEvents() {
        $("#wcr-minimize").onclick = () => {
            $("#wuhp-chess-recorder").classList.toggle("minimized");
        };

        $("#wcr-close").onclick = () => {
            state.closed = true;
            closeAuxiliaryWorkers();

            if (deepReviewBusy) stopDeepGameReview("Panel closed.");
            stopListening();
            stopSpeaking();
            if (coach.learningPlan?.refreshTimer) clearTimeout(coach.learningPlan.refreshTimer);
            coach.learningPlan = null;

            for (const id of ["#wcr-hint-fab", "#wcr-mic-fab"]) {
                const el = $(id);
                if (el) el.remove();
            }

            if (helper.overlay) helper.overlay.remove();
            helper.overlay = null;
            $("#wuhp-chess-recorder").remove();
        };

        $("#wcr-pause").onclick = () => {
            state.paused = !state.paused;
            $("#wcr-pause-label").textContent = state.paused ? "Resume" : "Pause";
            log(state.paused ? "Recording paused." : "Recording resumed.");
            updateUI();
        };

        $("#wcr-export").onclick = exportJSON;

        $("#wcr-clear").onclick = () => {
            if (!confirm("Clear the current recording and start a new session?")) {
                return;
            }

            if (deepReviewBusy) stopDeepGameReview("Recording cleared.");

            state.gameId = newId();
            state.startedAt = new Date().toISOString();
            state.updatedAt = null;

            state.moves = [];
            state.snapshots = [];
            state.events = [];
            state.analysis = [];
            state.positions = [INITIAL_FEN];
            const reviewOutput = $("#wcr-game-review-output");
            if (reviewOutput) reviewOutput.textContent = "Run a review after the game to see an engine-backed breakdown.";
            setDeepReviewStatus("Ready", "idle");
            if (coach.learningPlan?.refreshTimer) clearTimeout(coach.learningPlan.refreshTimer);
            coach.learningPlan = null;
            clearCoachAnnotations(false);
            helper.selection = null;
            resetHint();
            autoHintDone = null;

            state.initialBoardSignature = null;
            state.lastBoardSignature = null;
            state.lastMoveSignature = "";
            state.gameEnded = false;
            state.engine.needNewGame = true;

            logEvent("recording_cleared");
            log("Recording cleared.");
            updateUI();
        };

        $("#wcr-load-engine").onclick = async () => {
            try {
                await initializeEngine();
            } catch {
                /* already logged */
            }
        };

        $("#wcr-analyze-position").onclick = analyzeCurrentPosition;
        $("#wcr-review-engine").value = state.settings.reviewEngine;
        $("#wcr-review-engine").onchange = event => {
            state.settings.reviewEngine = event.target.value;
            saveSettings();
        };
        $("#wcr-review-writer").onchange = event => {
            state.settings.reviewWriter = event.target.value;
            saveSettings();
        };
        const depthSelect = $("#wcr-review-depth");
        depthSelect.replaceChildren(...Array.from($("#wcr-depth").options, option => option.cloneNode(true)));
        depthSelect.value = String(state.settings.analysisDepth);
        depthSelect.onchange = () => {
            $("#wcr-depth").value = depthSelect.value;
            $("#wcr-depth").dispatchEvent(new Event("change"));
        };
        $("#wcr-run-game-review").onclick = runDeepGameReview;
        chrome.storage.local.get("wuhpRecentReviews").then(data => renderReviewHistory(data.wuhpRecentReviews || []));
        $("#wcr-stop-game-review").onclick = () => stopDeepGameReview();

        $("#wcr-profile").onchange = event => {
            state.settings.engineProfile = event.target.value;
            syncMateSearchSettingUI();
            saveSettings();
            helper.tacticalCache.key = null;
            refreshHelper();
            log(`Engine profile: ${getProfile().label}`);
        };

        $("#wcr-depth").onchange = event => {
            state.settings.analysisDepth = Number(event.target.value);
            depthSelect.value = event.target.value;
            syncMateSearchSettingUI();
            saveSettings();
            helper.tacticalCache.key = null;
            refreshHelper();
        };

        $("#wcr-multipv").onchange = event => {
            state.settings.multiPV = Number(event.target.value);
            saveSettings();
        };

        $("#wcr-auto-analysis").onchange = event => {
            state.settings.autoAnalyze = event.target.checked;
            saveSettings();
        };

        for (const tab of $$(".wcr-tab")) {
            tab.onclick = () => setTab(tab.dataset.tab);
        }

        $("#wcr-log-clear").onclick = () => {
            const output = $("#wcr-log");
            if (output) output.replaceChildren();
        };

        $("#wcr-auto-hint").onchange = event => {
            state.settings.autoHint = event.target.checked;
            saveSettings();

            if (state.settings.autoHint) {
                autoHintDone = null;
                log("Auto hint enabled: a hint appears on your turn.");
                scheduleAutoHint();
            } else {
                log("Auto hint disabled.");
            }
        };

        $("#wcr-auto-reveal").onchange = event => {
            state.settings.autoHintReveal = event.target.checked;
            saveSettings();
        };

        $("#wcr-hint").onclick = requestHint;

        const refreshHelper = () => {
            helper.lastSignature = "";
            scheduleOverlay();
        };

        $("#wcr-legal-moves").onchange = event => {
            state.settings.showLegalMoves = event.target.checked;
            saveSettings();
            refreshHelper();
        };

        $("#wcr-inspect-opp").onchange = event => {
            state.settings.inspectOpponent = event.target.checked;
            saveSettings();
            refreshHelper();
        };

        $("#wcr-uncovered").onchange = event => {
            state.settings.showUncovered = event.target.checked;
            saveSettings();
            refreshHelper();
        };

        $("#wcr-threats").onchange = event => {
            state.settings.showThreats = event.target.checked;
            saveSettings();
            refreshHelper();
        };

        $("#wcr-detect-mate").onchange = event => {
            state.settings.detectMate = event.target.checked;
            saveSettings();
            syncMateSearchSettingUI();
            helper.tacticalCache.key = null;
            refreshHelper();
        };

        $("#wcr-mate-moves").onchange = event => {
            state.settings.mateSearchMoves = Math.min(Number(event.target.value), maxMateMovesAllowed());
            saveSettings();
            helper.tacticalCache.key = null;
            refreshHelper();
        };

        $("#wcr-detect-checks").onchange = event => {
            state.settings.detectChecks = event.target.checked;
            saveSettings();
            helper.tacticalCache.key = null;
            refreshHelper();
        };

        $("#wcr-check-side").onchange = event => {
            state.settings.checkDetectionSide = event.target.value;
            saveSettings();
            helper.tacticalCache.key = null;
            refreshHelper();
        };

        $("#wcr-arrows").onchange = event => {
            state.settings.showEngineArrows = event.target.checked;
            saveSettings();
            refreshHelper();
        };

        $("#wcr-clear-overlay").onclick = () => {
            helper.selection = null;
            resetHint();
            clearCoachAnnotations(false);
            refreshHelper();
        };
    }

    function syncSettingsToUI() {
        $("#wcr-profile").value = state.settings.engineProfile;
        $("#wcr-depth").value = String(state.settings.analysisDepth);
        $("#wcr-multipv").value = String(state.settings.multiPV);
        $("#wcr-auto-analysis").checked = state.settings.autoAnalyze;
        $("#wcr-legal-moves").checked = state.settings.showLegalMoves;
        for (const [id, key] of [["wcr-trades","previewTrades"],["wcr-blunders","previewBlunders"]]) {
            const toggle = $("#"+id);
            toggle.checked = state.settings[key];
            toggle.onchange = () => {
                state.settings[key] = toggle.checked;
                saveSettings();
                clearMovePreview();
            };
        }
        $("#wcr-uncovered").checked = state.settings.showUncovered;
        $("#wcr-threats").checked = state.settings.showThreats;
        $("#wcr-detect-mate").checked = state.settings.detectMate;
        syncMateSearchSettingUI();
        $("#wcr-detect-checks").checked = state.settings.detectChecks;
        $("#wcr-check-side").value = state.settings.checkDetectionSide;
        $("#wcr-arrows").checked = state.settings.showEngineArrows;
        $("#wcr-inspect-opp").checked = state.settings.inspectOpponent;
        $("#wcr-auto-hint").checked = state.settings.autoHint;
        $("#wcr-auto-reveal").checked = state.settings.autoHintReveal;

        $("#wcr-tts-enabled").checked = state.settings.ttsEnabled;
        $("#wcr-tts-rate").value = String(state.settings.ttsRate);

        setTab(state.settings.activeTab || "game");
    }

    function updateUI() {
        scheduleOverlay();

        if (!$("#wuhp-chess-recorder")) return;

        const statusText = state.paused
            ? "Paused"
            : state.gameEnded
                ? "Game completed"
                : "Recording";

        $("#wcr-recorder-status").textContent = statusText;

        const pill = $("#wcr-pill");

        if (pill) {
            pill.textContent = statusText;
            pill.dataset.state = state.paused
                ? "paused"
                : state.gameEnded
                    ? "done"
                    : "recording";
        }

        $("#wcr-move-count").textContent = state.moves.length;
        $("#wcr-snapshot-count").textContent = state.snapshots.length;

        const engineStatus = state.engine.status;
        const chip = $("#wcr-engine-status");

        chip.textContent = engineStatus;
        chip.dataset.state = state.engine.error
            ? "error"
            : engineStatus === "Ready"
                ? "ready"
                : /Loading|Analyz/.test(engineStatus)
                    ? "busy"
                    : "idle";

        const errorLine = $("#wcr-engine-error");

        if (errorLine) {
            errorLine.textContent = state.engine.error || "";
            errorLine.hidden = !state.engine.error;
        }

        const validMoves = state.moves.filter(
            m => m.uci && !m.reconstructionError
        ).length;

        $("#wcr-reconstruction-status").textContent =
            `${validMoves}/${state.moves.length} moves reconstructed`;

        renderRecentMoves();
        renderEngineResults();

    }

    function renderRecentMoves() {
        const target = $("#wcr-recent-moves");
        if (!target) return;

        target.replaceChildren();

        if (!state.moves.length) {
            const empty = document.createElement("div");
            empty.className = "wcr-muted";
            empty.textContent = "No moves yet.";
            target.appendChild(empty);
            return;
        }

        const rows = new Map();

        for (const move of state.moves.slice(-30)) {
            if (!rows.has(move.moveNumber)) {
                rows.set(move.moveNumber, { white: "", black: "" });
            }
            rows.get(move.moveNumber)[move.color] = move.san;
        }

        const entries = [...rows.entries()];

        entries.forEach(([number, pair], index) => {
            const row = document.createElement("div");
            row.className = "wcr-move-row" + (index === entries.length - 1 ? " last" : "");

            for (const [cls, text] of [
                ["n", number + "."],
                ["m", pair.white],
                ["m", pair.black]
            ]) {
                const cell = document.createElement("span");
                cell.className = cls;
                cell.textContent = text;
                row.appendChild(cell);
            }

            target.appendChild(row);
        });

        target.scrollTop = target.scrollHeight;
    }

    // White's share of the eval bar, 0 to 100.
    function evalBarPercent(info) {
        if (!info) return 50;
        if (info.scoreType === "mate") return info.score > 0 ? 100 : 0;

        const cp = Math.max(-1500, Math.min(1500, info.score));
        return 50 + 50 * (2 / (1 + Math.exp(-0.00368 * cp)) - 1);
    }

    function renderEngineResults() {
        const target = $("#wcr-engine-results");
        if (!target) return;

        target.replaceChildren();

        const lines = getCurrentEngineLines();
        const result = state.engine.currentAnalysisResult;

        if (!lines.length) {
            const message = document.createElement("div");
            message.className = "wcr-muted";
            message.textContent = result
                ? `Best move: ${result.result.bestMove || "Unavailable"}`
                : state.engine.ready
                    ? "No position analyzed yet."
                    : "Load Stockfish to begin analysis.";
            target.appendChild(message);
            return;
        }

        const top = lines[0];

        const head = document.createElement("div");
        head.className = "wcr-evalhead";

        const number = document.createElement("div");
        number.className = "wcr-evalnum";
        number.textContent = top.evaluation?.text || "?";

        const meta = document.createElement("div");
        meta.className = "wcr-evalmeta";
        meta.textContent =
            `depth ${top.depth}` +
            (result?.result?.bestMove ? ` · best ${result.result.bestMove}` : "");

        head.append(number, meta);
        target.appendChild(head);

        const bar = document.createElement("div");
        bar.className = "wcr-evalbar";
        const fill = document.createElement("div");
        fill.className = "wcr-evalfill";
        fill.style.width = evalBarPercent(top).toFixed(1) + "%";
        bar.appendChild(fill);
        target.appendChild(bar);

        for (const line of lines) {
            const row = document.createElement("div");
            row.className = "wcr-line";

            const score = document.createElement("span");
            score.className = "wcr-line-eval";
            score.textContent = line.evaluation
                ? (line.evaluation.mate !== undefined
                    ? "M" + Math.abs(line.evaluation.mate)
                    : line.evaluation.text)
                : "?";

            const pv = document.createElement("span");
            pv.className = "wcr-line-pv";

            let text = line.pv.slice(0, 8).join(" ");

            try {
                if (state.engine.searchFen) {
                    const san = pvToSan(state.engine.searchFen, line.pv, 8);
                    if (san.length) text = san.join(" ");
                }
            } catch { /* keep UCI text */ }

            pv.textContent = text;

            row.append(score, pv);
            target.appendChild(row);
        }
    }

    function renderReviewSummary() {
        const target = $("#wcr-review-summary");
        if (!target) return;

        target.replaceChildren();

        const analysis = state.analysis || [];
        if (!analysis.length) return;

        const counts = { blunder: 0, mistake: 0, inaccuracy: 0 };

        for (const item of analysis) {
            if (counts[item.classification] !== undefined) {
                counts[item.classification]++;
            }
        }

        const grid = document.createElement("div");
        grid.className = "wcr-review";

        for (const [cls, label, value] of [
            ["bad", "Blunders", counts.blunder],
            ["mid", "Mistakes", counts.mistake],
            ["ok", "Inaccuracies", counts.inaccuracy]
        ]) {
            const tile = document.createElement("div");
            tile.className = cls;

            const strong = document.createElement("strong");
            strong.textContent = value;

            const span = document.createElement("span");
            span.textContent = label;

            tile.append(strong, span);
            grid.appendChild(tile);
        }

        target.appendChild(grid);

        const note = document.createElement("div");
        note.className = "wcr-sub";
        note.textContent = `${analysis.length} plies analyzed at depth ${analysis[0].depth}.`;
        target.appendChild(note);
    }


/* ===== 40-board-tools.js ===== */
// ------------------------------------------------------------
    // Wuhp Chess Helper: overlay, legal moves, take detection, arrows
    // ------------------------------------------------------------

    const SVG_NS = "http://www.w3.org/2000/svg";
    const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
    const ARROW_COLORS = ["#f8fafc", "#94a3b8", "#64748b", "#475569", "#334155"];

    const helper = {
        overlay: null,
        svg: null,
        selection: null,
        rafPending: false,
        lastSignature: "",
        threatCache: { placement: null, threats: [] },
        tacticalCache: { key: null, alerts: [] },
        mateSearch: null,
        lastTacticalLogKey: null,
        errorLogged: false
    };

    // Client-side drawings requested by the coach. Purely visual and local.
    const COACH_COLORS = {
        red: "#ff3b3b",
        green: "#22c55e",
        blue: "#3b82f6",
        yellow: "#ffc107",
        orange: "#ff9f1a",
        purple: "#a855f7",
        cyan: "#22d3ee"
    };

    const coach = {
        apiKey: "",
        groqApiKey: "",
        usage: loadModelUsage(),
        busy: false,
        listening: false,
        speaking: false,
        recognition: null,
        recognitionStarting: false,
        voiceSession: false,
        voiceRestartTimer: null,
        turnId: 0,
        activeRequestOwner: null,
        activeTurn: null,
        lastReply: "",
        learningPlan: null,
        pendingSetupClarification: null,
        awaitingTypedConfirmation: false,
        confirmedSetupGoal: "",
        semanticPlanIntentQuestion: "",
        intentClassifying: false,
        intentMatcherFailureLogged: false,
        history: [],
        typingEl: null,

        // Model picker state
        models: GEMINI_FALLBACK_MODELS.map(m => ({ ...m })),
        modelsSource: "builtin",
        thinking: new Map(),
        jsonMode: new Map(),
        streaming: false,
        prewarmTried: false,

        squares: [],
        arrows: [],
        dots: [],
        placement: null,

        hasAnnotations() {
            return Boolean(
                this.squares.length || this.arrows.length || this.dots.length
            );
        },

        signature() {
            return [this.squares, this.arrows, this.dots];
        }
    };

    function emptyModelUsage() {
        return { requests: 0, inputTokens: 0, outputTokens: 0, estimatedTokens: 0 };
    }

    function loadModelUsage() {
        const empty = { gemini: emptyModelUsage(), groq: emptyModelUsage() };
        try {
            const saved = typeof GM_getValue === "function" ? GM_getValue(COACH_USAGE_STORAGE, {}) : {};
            for (const provider of ["gemini", "groq"]) {
                const item = saved?.[provider] || {};
                empty[provider] = {
                    requests: Math.max(0, Number(item.requests) || 0),
                    inputTokens: Math.max(0, Number(item.inputTokens) || 0),
                    outputTokens: Math.max(0, Number(item.outputTokens) || 0),
                    estimatedTokens: Math.max(0, Number(item.estimatedTokens) || 0)
                };
            }
        } catch { /* start with empty counters */ }
        return empty;
    }

    function saveModelUsage() {
        try {
            if (typeof GM_setValue === "function") GM_setValue(COACH_USAGE_STORAGE, coach.usage);
        } catch (error) { console.warn("[Wuhp Chess] Usage stats save failed", error); }
    }

    function estimateModelTokens(value) {
        const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
        return text ? Math.ceil(text.length / 4) : 0;
    }

    function beginModelRequest(provider, payload) {
        const stats = coach.usage[provider];
        const estimatedInput = estimateModelTokens(payload);
        stats.requests++;
        stats.inputTokens += estimatedInput;
        stats.estimatedTokens += estimatedInput;
        saveModelUsage();
        refreshModelUsageUI();
        return { provider, estimatedInput, completed: false };
    }

    function completeModelRequest(ticket, inputTokens, outputTokens, outputFallback = "") {
        if (!ticket || ticket.completed) return;
        ticket.completed = true;
        const stats = coach.usage[ticket.provider];
        const actualInput = Number(inputTokens);
        if (Number.isFinite(actualInput) && actualInput > 0) {
            stats.inputTokens = Math.max(0, stats.inputTokens - ticket.estimatedInput + actualInput);
            stats.estimatedTokens = Math.max(0, stats.estimatedTokens - ticket.estimatedInput);
        }
        const actualOutput = Number(outputTokens);
        if (Number.isFinite(actualOutput) && actualOutput > 0) {
            stats.outputTokens += actualOutput;
        } else {
            const estimate = estimateModelTokens(outputFallback);
            stats.outputTokens += estimate;
            stats.estimatedTokens += estimate;
        }
        saveModelUsage();
        refreshModelUsageUI();
    }

    function formatUsageNumber(value) {
        return Math.round(Number(value) || 0).toLocaleString();
    }

    function refreshModelUsageUI() {
        const render = (provider, model) => {
            const target = $(`#wcr-usage-${provider}`);
            const title = $(`#wcr-usage-${provider}-title`);
            const stats = coach.usage?.[provider] || emptyModelUsage();
            if (title) title.textContent = model;
            if (target) {
                const approximate = stats.estimatedTokens > 0 ? "~" : "";
                target.textContent = `${formatUsageNumber(stats.requests)} requests · ${approximate}${formatUsageNumber(stats.inputTokens + stats.outputTokens)} tokens (${formatUsageNumber(stats.inputTokens)} in / ${formatUsageNumber(stats.outputTokens)} out)`;
            }
        };
        render("gemini", `Gemini · ${geminiModelName()}`);
        render("groq", `Groq · ${GROQ_MODEL}`);
    }

    function resetModelUsage() {
        coach.usage = { gemini: emptyModelUsage(), groq: emptyModelUsage() };
        saveModelUsage();
        refreshModelUsageUI();
    }

    function helperError(error) {
        if (helper.errorLogged) return;
        helper.errorLogged = true;
        log("Helper error: " + error.message, "error");
    }

    function svgEl(name, attrs = {}) {
        const element = document.createElementNS(SVG_NS, name);
        for (const [key, value] of Object.entries(attrs)) {
            element.setAttribute(key, value);
        }
        return element;
    }

    // ---- position helpers --------------------------------------

    function placementFromPieces(pieces) {
        const rows = [];

        for (let rank = 8; rank >= 1; rank--) {
            let row = "";
            let empty = 0;

            for (let file = 1; file <= 8; file++) {
                const square = String.fromCharCode(96 + file) + rank;
                const piece = pieces[square];

                if (!piece) {
                    empty++;
                    continue;
                }

                if (empty) {
                    row += empty;
                    empty = 0;
                }

                row += piece[0] === "w" ? piece[1].toUpperCase() : piece[1];
            }

            if (empty) row += empty;
            rows.push(row);
        }

        return rows.join("/");
    }

    // Prefer a full FEN (castling, en passant) from the recorded game.
    // If the board is showing something else, fall back to a bare FEN.
    function resolveFen(placement) {
        for (let i = state.positions.length - 1; i >= 0; i--) {
            if (state.positions[i].split(" ")[0] === placement) {
                return state.positions[i];
            }
        }

        return placement + " w - - 0 1";
    }

    // Pretend it is `color`'s move (so we can inspect either side).
    function withTurn(fen, color) {
        const parts = fen.split(" ");

        if (parts[1] !== color) {
            parts[1] = color;
            parts[3] = "-";
        }

        return parts.join(" ");
    }

    function legalMovesFor(fen, square, color) {
        const Ctor = getChessConstructor();
        const chess = new Ctor();

        if (!chess.load(withTurn(fen, color))) return [];

        const seen = new Set();
        const result = [];

        for (const move of chess.moves({ square, verbose: true })) {
            if (move.captured === "k" || seen.has(move.to)) continue;

            seen.add(move.to);
            result.push({ to: move.to, capture: Boolean(move.captured) });
        }

        return result;
    }

    // A piece is flagged when it can legally be captured AND either
    // nothing defends it ("hanging") or the cheapest attacker is
    // worth less than the piece ("outvalued").
    function computeThreats(fen) {
        const Ctor = getChessConstructor();

        const base = new Ctor();
        if (!base.load(fen)) return [];

        const captures = { w: [], b: [] };

        for (const color of ["w", "b"]) {
            const chess = new Ctor();
            if (!chess.load(withTurn(fen, color))) continue;

            captures[color] = chess.moves({ verbose: true }).filter(move =>
                move.captured &&
                move.captured !== "k" &&
                !String(move.flags).includes("e")
            );
        }

        const threats = [];

        for (let rank = 1; rank <= 8; rank++) {
            for (let file = 1; file <= 8; file++) {
                const square = String.fromCharCode(96 + file) + rank;
                const piece = base.get(square);

                if (!piece || piece.type === "k") continue;

                const enemy = piece.color === "w" ? "b" : "w";
                const attackers = captures[enemy].filter(m => m.to === square);

                if (!attackers.length) continue;

                // Defender test: swap the piece for an enemy queen and see
                // whether its own side could legally capture on that square.
                const test = new Ctor();
                test.load(withTurn(fen, piece.color));
                test.remove(square);
                test.put({ type: "q", color: enemy }, square);

                const defended = test
                    .moves({ verbose: true })
                    .some(m => m.to === square && m.captured === "q");

                const cheapest = Math.min(
                    ...attackers.map(m => PIECE_VALUE[m.piece])
                );

                const kind = !defended
                    ? "hanging"
                    : cheapest < PIECE_VALUE[piece.type]
                        ? "outvalued"
                        : null;

                if (!kind) continue;

                threats.push({
                    square,
                    color: piece.color,
                    piece: piece.type,
                    kind,
                    attackers: [...new Set(attackers.map(m => m.from))]
                });
            }
        }

        return threats;
    }

    function uncoveredSquares(placement, pieces) {
        if (helper.uncoveredCache?.placement === placement) return helper.uncoveredCache.squares;
        const chess = new (getChessConstructor())();
        if (!chess.load(placement + " w - - 0 1")) return [];
        const occupied = Object.keys(pieces).map(square => ({ square, piece: chess.get(square) }))
            .filter(entry => entry.piece);
        const squares = occupied.filter(({square, piece}) => piece.type !== "k" &&
            !occupied.some(defender => defender.piece.color === piece.color &&
                attacksTarget(chess, defender.piece, defender.square, square))
        ).map(entry => entry.square);
        helper.uncoveredCache = {placement, squares};
        return squares;
    }

    function getThreats(placement) {
        if (helper.threatCache.placement === placement) {
            return helper.threatCache.threats;
        }

        let threats = [];

        try {
            threats = computeThreats(resolveFen(placement));
        } catch (error) {
            helperError(error);
        }

        helper.threatCache = { placement, threats };

        return threats;
    }

    function maxMateMovesAllowed() {
        const depth = Math.max(1, Number(state.settings.analysisDepth) || 12);
        const depthLimit = Math.max(1, Math.floor(depth / 4));
        if (state.settings.engineProfile === "bullet") return 1;
        if (state.settings.engineProfile === "strong") return Math.min(6, depthLimit + 1);
        return Math.min(5, depthLimit);
    }

    function syncMateSearchSettingUI() {
        const select = $("#wcr-mate-moves");
        const note = $("#wcr-mate-limit");
        const maxMoves = maxMateMovesAllowed();
        const current = Math.min(maxMoves, Math.max(1, Number(state.settings.mateSearchMoves) || 1));
        state.settings.mateSearchMoves = current;
        if (select) {
            select.disabled = !state.settings.detectMate;
            for (const option of select.options) option.disabled = Number(option.value) > maxMoves;
            select.value = String(current);
        }
        if (note) note.textContent = `Engine limit: mate in up to ${maxMoves} ${maxMoves === 1 ? "move" : "moves"} (${getProfile().label}, depth ${state.settings.analysisDepth}).`;
    }

    function mateSearchTimeLimit(mateMoves) {
        const profile = getProfile();
        const depth = Math.max(1, Number(state.settings.analysisDepth) || 12);
        // `go mate N` has no built-in wall-clock limit. Short budgets were
        // stopping Stockfish before it could prove ordinary mate-in-2/3 lines.
        // Give it a real search window, increasing it with both profile/depth
        // and requested mate distance. A timeout remains explicitly inconclusive.
        const configuredBase = profile.movetime
            ? profile.movetime * 2
            : depth * 300;
        const base = Math.max(6000, configuredBase);
        const longerSearchFactor = 1 + Math.max(0, mateMoves - 2) * 0.6;
        return Math.min(30000, Math.max(6000, Math.round(base * longerSearchFactor)));
    }

    function forcedMateAlert(fen, line, limit) {
        if (line?.scoreType !== "mate" || /\b(?:upperbound|lowerbound)\b/.test(line.raw || "")) return null;
        const distance = fen.split(" ")[1] === "w" ? line.score : -line.score;
        const uci = line.pv?.[0];
        if (!Number.isInteger(distance) || distance < 1 || distance > limit || !uci) return null;
        const san = pvToSan(fen, [uci], 1)[0];
        return san ? {kind: "mate", mateMoves: distance, san, from: uci.slice(0, 2),
            to: uci.slice(2, 4), color: "#32d74b"} : null;
    }

    function recordMateEvidence(fen, result) {
        const alert = forcedMateAlert(fen, result.lines?.[0], 6);
        if (!alert) return;
        helper.mateEvidence = {fen, alert};
        helper.tacticalCache.key = null;
        scheduleOverlay();
    }

    function scheduleMateSearch(key, fen, maxMoves, playerColor) {
        if (helper.mateSearch?.key === key) return helper.mateSearch;
        if (helper.mateSearch?.timer) clearTimeout(helper.mateSearch.timer);

        const task = { key, fen, maxMoves, playerColor, alerts: [], pending: true, completed: false, running: false, timer: null };
        helper.mateSearch = task;
        task.timer = setTimeout(() => runMateSearch(task), 350);
        return task;
    }

    async function runMateSearch(task) {
        task.timer = null;
        if (helper.mateSearch !== task || state.closed || state.gameEnded) return;
        if (helper.mateEvidence?.fen === task.fen && helper.mateEvidence.alert.mateMoves <= task.maxMoves) {
            task.pending = false;
            task.completed = true;
            task.alerts = [helper.mateEvidence.alert];
            return;
        }
        const live = getLiveContext();
        if (!state.settings.detectMate || task.maxMoves > maxMateMovesAllowed() ||
            task.maxMoves > Number(state.settings.mateSearchMoves) ||
            !live || live.fen !== task.fen || live.userColor !== task.playerColor) {
            task.pending = false;
            return;
        }
        try {
            task.running = true;
            const result = await auxiliarySearch("mate", task.fen, {
                mateMoves: task.maxMoves,
                mateTimeout: mateSearchTimeLimit(task.maxMoves),
                multiPV: 1,
                quiet: true,
                current: () => helper.mateSearch === task && !state.gameEnded && state.settings.detectMate && getLiveContext()?.fen === task.fen
            });
            task.running = false;
            if (helper.mateSearch !== task || state.closed) return;
            task.timedOut = Boolean(result.mateSearchTimedOut);

            const alert = forcedMateAlert(task.fen, result.lines?.[0], task.maxMoves);
            if (alert) task.alerts = [alert];
            task.completed = true;
        } catch (error) {
            if (helper.mateSearch === task) {
                task.completed = true;
                task.error = error.message;
                if (!state.closed) log("Mate search failed: " + error.message, "error");
            }
        } finally {
            task.running = false;
            if (helper.mateSearch === task) {
                task.pending = false;
                task.timer = null;
                helper.tacticalCache.key = null;
                scheduleOverlay();
            }
        }
    }

    // chess.js checks immediate mates and checks locally. Longer forced mates
    // use Stockfish's UCI mate limit, capped by engine profile and depth.
    function getTacticalAlerts(placement, playerColor, bottom) {
        const fen = state.positions.findLast
            ? [...state.positions].reverse().find(position => position.split(" ")[0] === placement)
            : state.positions.slice().reverse().find(position => position.split(" ")[0] === placement);
        const positionFen = fen || `${placement} ${bottom} - - 0 1`;
        const turn = positionFen.split(" ")[1] === "b" ? "b" : "w";
        const mateEnabled = Boolean(state.settings.detectMate && turn === playerColor);
        const configuredSide = ["player", "opponent", "both"].includes(state.settings.checkDetectionSide)
            ? state.settings.checkDetectionSide
            : "player";
        const checksEnabled = Boolean(
            state.settings.detectChecks &&
            (configuredSide === "both" ||
                (configuredSide === "player" && turn === playerColor) ||
                (configuredSide === "opponent" && turn !== playerColor))
        );
        const requestedMateMoves = Math.min(
            maxMateMovesAllowed(), Math.max(1, Number(state.settings.mateSearchMoves) || 1)
        );
        const key = [positionFen, playerColor, mateEnabled, requestedMateMoves, checksEnabled,
            configuredSide, state.settings.engineProfile, state.settings.analysisDepth].join("|");
        if (helper.tacticalCache.key === key) return helper.tacticalCache.alerts;

        const mateAlerts = [];
        const checkAlerts = [];
        if (mateEnabled || checksEnabled) {
            try {
                const Ctor = getChessConstructor();
                const chess = new Ctor();
                if (chess.load(positionFen)) {
                    for (const candidate of chess.moves({ verbose: true })) {
                        const move = chess.move(candidate.san);
                        if (!move) continue;

                        const mate = chess.in_checkmate();
                        const givesCheck = chess.in_check();
                        chess.undo();

                        if (mate && mateEnabled) {
                            if (mateAlerts.length < 5) mateAlerts.push({
                                kind: "mate", mateMoves: 1, san: candidate.san,
                                from: candidate.from, to: candidate.to,
                                color: "#32d74b"
                            });
                        } else if (givesCheck && checksEnabled && checkAlerts.length < 5) {
                            checkAlerts.push({
                                kind: "check", san: candidate.san,
                                from: candidate.from, to: candidate.to,
                                color: turn === playerColor ? "#bf5af2" : "#ff375f"
                            });
                        }

                        if ((!mateEnabled || mateAlerts.length >= 5) &&
                            (!checksEnabled || checkAlerts.length >= 5)) break;
                    }
                }
            } catch (error) {
                helperError(error);
            }
        }

        if (mateEnabled && requestedMateMoves > 1 && !mateAlerts.length) {
            const known = helper.mateEvidence;
            if (known?.fen === positionFen && known.alert.mateMoves <= requestedMateMoves) {
                mateAlerts.push(known.alert);
            } else {
                const task = scheduleMateSearch(key, positionFen, requestedMateMoves, playerColor);
                mateAlerts.push(...task.alerts);
            }
        }

        const alerts = [...mateAlerts, ...checkAlerts];
        helper.tacticalCache = { key, alerts };
        return alerts;
    }

    function tacticalStatusText(alerts) {
        const mates = alerts.filter(alert => alert.kind === "mate");
        const checks = alerts.filter(alert => alert.kind === "check");
        const parts = [];
        if (mates.length) {
            const grouped = new Map();
            for (const mate of mates) {
                const distance = mate.mateMoves || 1;
                if (!grouped.has(distance)) grouped.set(distance, []);
                grouped.get(distance).push(mate.san);
            }
            for (const [distance, moves] of grouped) {
                parts.push(`Mate in ${distance} ${distance === 1 ? "move" : "moves"}: ${moves.join(", ")}`);
            }
        }
        if (checks.length) parts.push(`Check available: ${checks.map(item => item.san).join(", ")}`);
        return parts.join(" · ");
    }

    function updateTacticalStatus(alerts, cacheKey) {
        const target = $("#wcr-tactical-status");
        if (!target) return;
        const task = helper.mateSearch?.key === cacheKey ? helper.mateSearch : null;
        const status = tacticalStatusText(alerts);
        target.textContent = status || (task?.pending
            ? `Searching for mate in up to ${task.maxMoves} ${task.maxMoves === 1 ? "move" : "moves"}…`
            : task?.error
                ? `Mate search unavailable: ${task.error}`
                : task?.completed && task.maxMoves > 1
                    ? task.timedOut
                        ? `No forced mate confirmed within ${Math.round(mateSearchTimeLimit(task.maxMoves) / 1000)}s (up to ${task.maxMoves} moves).`
                        : `No forced mate found in this search (up to ${task.maxMoves} moves).`
                : "");
        target.dataset.alert = alerts.length ? "true" : "false";

        const mate = alerts.find(alert => alert.kind === "mate");
        if (coach.learningPlan && mate && helper.lastMateChatKey !== cacheKey && !state.gameEnded) {
            helper.lastMateChatKey = cacheKey;
            coachLog("system", tacticalStatusText([mate]));
        }
        if (alerts.length && helper.lastTacticalLogKey !== cacheKey) {
            helper.lastTacticalLogKey = cacheKey;
            log("Tactical alert: " + tacticalStatusText(alerts));
        }
    }

    // ---- board geometry ----------------------------------------

    // Work out board orientation from where pieces really are on screen.
    function detectFlipped(board, rect) {
        const size = rect.width / 8;
        let normal = 0;
        let flipped = 0;

        for (const element of $$(".piece", board)) {
            const squareClass = [...element.classList].find(
                value => /^square-\d\d$/.test(value)
            );

            if (!squareClass) continue;

            const file = Number(squareClass[7]);
            const column = Math.round(
                (element.getBoundingClientRect().left - rect.left) / size
            );

            if (column === file - 1) normal++;
            else if (column === 8 - file) flipped++;
        }

        if (normal || flipped) return flipped > normal;

        return board.classList.contains("flipped");
    }

    function squareXY(square, flipped) {
        const file = square.charCodeAt(0) - 96;
        const rank = Number(square[1]);

        return flipped
            ? { x: (8 - file) * 100, y: (rank - 1) * 100 }
            : { x: (file - 1) * 100, y: (8 - rank) * 100 };
    }

    // ---- overlay -----------------------------------------------

    function ensureOverlay() {
        if (helper.overlay && document.body.contains(helper.overlay)) {
            return true;
        }

        if (!document.body) return false;

        const container = document.createElement("div");
        container.id = "wcr-overlay";

        Object.assign(container.style, {
            position: "fixed",
            pointerEvents: "none",
            zIndex: "2147483000",
            display: "none"
        });

        const svg = svgEl("svg", {
            viewBox: "0 0 800 800",
            width: "100%",
            height: "100%"
        });

        svg.style.overflow = "visible";

        container.appendChild(svg);
        document.body.appendChild(container);

        helper.overlay = container;
        helper.svg = svg;
        helper.lastSignature = "";

        return true;
    }

    function hideOverlay() {
        if (helper.overlay) helper.overlay.style.display = "none";
        helper.lastSignature = "";
    }

    function drawArrow(group, from, to, flipped, color, width, opacity) {
        const a = squareXY(from, flipped);
        const b = squareXY(to, flipped);

        const x1 = a.x + 50;
        const y1 = a.y + 50;
        const x2 = b.x + 50;
        const y2 = b.y + 50;

        const length = Math.hypot(x2 - x1, y2 - y1);
        if (!length) return;

        const ux = (x2 - x1) / length;
        const uy = (y2 - y1) / length;

        const head = width * 2.6;
        const tipX = x2 - ux * 6;
        const tipY = y2 - uy * 6;
        const baseX = tipX - ux * head;
        const baseY = tipY - uy * head;

        const px = -uy;
        const py = ux;

        const arrow = svgEl("g", { opacity });

        arrow.appendChild(svgEl("line", {
            x1: x1 + ux * 20,
            y1: y1 + uy * 20,
            x2: baseX + ux * 2,
            y2: baseY + uy * 2,
            stroke: color,
            "stroke-width": width,
            "stroke-linecap": "round"
        }));

        arrow.appendChild(svgEl("polygon", {
            points: [
                `${tipX},${tipY}`,
                `${baseX + px * head * 0.55},${baseY + py * head * 0.55}`,
                `${baseX - px * head * 0.55},${baseY - py * head * 0.55}`
            ].join(" "),
            fill: color
        }));

        group.appendChild(arrow);
    }

    function scheduleOverlay() {
        if (helper.rafPending) return;

        helper.rafPending = true;

        requestAnimationFrame(() => {
            try {
                renderOverlay();
            } catch (error) {
                helperError(error);
            }
        });
    }

    function renderOverlay() {
        helper.rafPending = false;

        const settings = state.settings;
        const board = findBoardElement();

        positionMovePreview(board);
        if (state.closed || !board) return hideOverlay();

        if (helper.selection) {
            const allowed = helper.selection.mine
                ? settings.showLegalMoves
                : settings.inspectOpponent;

            if (!allowed) helper.selection = null;
        }

        if (
            !settings.showUncovered &&
            !settings.showThreats &&
            !settings.showEngineArrows &&
            !settings.detectMate &&
            !settings.detectChecks &&
            !helper.selection &&
            !hint.active &&
            !coach.hasAnnotations()
        ) {
            return hideOverlay();
        }

        const rect = board.getBoundingClientRect();
        const data = readBoard();

        if (!data || rect.width < 50 || rect.height < 50) {
            return hideOverlay();
        }

        const placement = placementFromPieces(data.pieces);

        if (hint.active && hint.placement !== placement) resetHint();

        // Coach drawings belong to one position: clear them when it changes.
        if (coach.placement && coach.placement !== placement) {
            clearCoachAnnotations(false);
        }

        // Drop the selection as soon as the position changes.
        if (
            helper.selection &&
            (helper.selection.placement !== placement ||
                data.pieces[helper.selection.square] !== helper.selection.piece)
        ) {
            helper.selection = null;
        }

        const flipped = detectFlipped(board, rect);
        const bottom = flipped ? "b" : "w";

        const uncovered = settings.showUncovered ? uncoveredSquares(placement, data.pieces) : [];
        const threats = settings.showThreats ? getThreats(placement) : [];
        const tacticalAlerts = settings.detectMate || settings.detectChecks
            ? getTacticalAlerts(placement, bottom, bottom)
            : [];
        updateTacticalStatus(tacticalAlerts, helper.tacticalCache.key);

        // Engine arrows only if the analysis belongs to the visible position.
        let arrows = [];

        if (
            settings.showEngineArrows &&
            state.engine.searchFen &&
            state.engine.searchFen.split(" ")[0] === placement
        ) {
            arrows = getCurrentEngineLines()
                .filter(line => line.pv && line.pv[0] && line.pv[0].length >= 4)
                .map(line => ({
                    rank: line.multipv,
                    from: line.pv[0].slice(0, 2),
                    to: line.pv[0].slice(2, 4)
                }))
                .sort((a, b) => b.rank - a.rank);
        }

        const selection = helper.selection;

        if (
            !uncovered.length &&
            !threats.length &&
            !tacticalAlerts.length &&
            !arrows.length &&
            !selection &&
            !hint.active &&
            !coach.hasAnnotations()
        ) {
            return hideOverlay();
        }

        const signature = JSON.stringify([
            Math.round(rect.left),
            Math.round(rect.top),
            Math.round(rect.width),
            flipped,
            uncovered,
            threats,
            tacticalAlerts,
            arrows,
            selection && [selection.square, selection.moves],
            hint.active && [hint.stage, hint.from, hint.to],
            coach.signature()
        ]);

        if (
            signature === helper.lastSignature &&
            helper.overlay &&
            helper.overlay.style.display !== "none"
        ) {
            return;
        }

        if (!ensureOverlay()) return;

        helper.lastSignature = signature;

        Object.assign(helper.overlay.style, {
            display: "block",
            left: rect.left + "px",
            top: rect.top + "px",
            width: rect.width + "px",
            height: rect.height + "px"
        });

        helper.svg.replaceChildren();

        const threatLayer = svgEl("g");
        const tacticalLayer = svgEl("g");
        const mateLayer = svgEl("g");
        const coachLayer = svgEl("g");
        const moveLayer = svgEl("g");
        const arrowLayer = svgEl("g");
        const hintLayer = svgEl("g");

        helper.svg.append(
            threatLayer, tacticalLayer, coachLayer, moveLayer, arrowLayer, hintLayer, mateLayer
        );

        // Take detection
        for (const threat of threats) {
            const mine = threat.color === bottom;

            const color = mine
                ? (threat.kind === "hanging" ? "#ff453a" : "#ff9f0a")
                : (threat.kind === "hanging" ? "#00c7be" : "#64d2ff");

            const pos = squareXY(threat.square, flipped);

            threatLayer.appendChild(svgEl("rect", {
                x: pos.x + 5,
                y: pos.y + 5,
                width: 90,
                height: 90,
                rx: 10,
                fill: color,
                "fill-opacity": threat.kind === "hanging" ? 0.28 : 0.18,
                stroke: color,
                "stroke-width": 6
            }));

            for (const from of threat.attackers) {
                drawArrow(threatLayer, from, threat.square, flipped, color, 7, 0.55);
            }
        }

        for (const square of uncovered) {
            const pos = squareXY(square, flipped);
            threatLayer.appendChild(svgEl("rect", {
                x: pos.x + 13, y: pos.y + 13, width: 74, height: 74, rx: 8,
                fill: "none", stroke: "#ffcc80", "stroke-width": 4, "stroke-dasharray": "9 6"
            }));
        }

        for (const alert of tacticalAlerts) {
            drawArrow(alert.kind === "mate" ? mateLayer : tacticalLayer, alert.from, alert.to, flipped, alert.color, alert.kind === "mate" ? 17 : 13, 0.95);
        }

        // Coach drawings (squares, dots, arrows)
        drawCoachLayer(coachLayer, flipped);

        // Selected piece + its legal moves
        if (selection) {
            const pos = squareXY(selection.square, flipped);
            const color = selection.mine ? "#0a84ff" : "#d946ef";

            moveLayer.appendChild(svgEl("rect", {
                x: pos.x + 3,
                y: pos.y + 3,
                width: 94,
                height: 94,
                fill: "none",
                stroke: "#ffd400",
                "stroke-width": 6
            }));

            for (const move of selection.moves) {
                const target = squareXY(move.to, flipped);

                if (move.capture) {
                    moveLayer.appendChild(svgEl("circle", {
                        cx: target.x + 50,
                        cy: target.y + 50,
                        r: 42,
                        fill: "none",
                        stroke: color,
                        "stroke-width": 9,
                        "stroke-opacity": 0.85
                    }));
                } else {
                    moveLayer.appendChild(svgEl("circle", {
                        cx: target.x + 50,
                        cy: target.y + 50,
                        r: 17,
                        fill: color,
                        "fill-opacity": 0.8
                    }));
                }
            }
        }

        // Engine arrows (best line drawn last, on top)
        for (const arrow of arrows) {
            const best = arrow.rank === 1;

            drawArrow(
                arrowLayer,
                arrow.from,
                arrow.to,
                flipped,
                ARROW_COLORS[(arrow.rank - 1) % ARROW_COLORS.length],
                best ? 16 : 11,
                best ? 0.85 : 0.65
            );
        }

        drawHint(hintLayer, flipped);
    }

    function drawCoachLayer(group, flipped) {
        for (const item of coach.squares) {
            const pos = squareXY(item.square, flipped);

            group.appendChild(svgEl("rect", {
                x: pos.x + 4,
                y: pos.y + 4,
                width: 92,
                height: 92,
                rx: 10,
                fill: item.color,
                "fill-opacity": 0.32,
                stroke: item.color,
                "stroke-width": 6
            }));

            if (item.label) {
                const text = svgEl("text", {
                    x: pos.x + 10,
                    y: pos.y + 28,
                    "font-size": 24,
                    "font-weight": 700,
                    "font-family": "Arial, sans-serif",
                    fill: "#ffffff",
                    stroke: "#000000",
                    "stroke-width": 4,
                    "paint-order": "stroke"
                });
                text.textContent = item.label;
                group.appendChild(text);
            }
        }

        for (const dot of coach.dots) {
            const pos = squareXY(dot.square, flipped);

            if (dot.capture) {
                group.appendChild(svgEl("circle", {
                    cx: pos.x + 50,
                    cy: pos.y + 50,
                    r: 42,
                    fill: "none",
                    stroke: dot.color,
                    "stroke-width": 9,
                    "stroke-opacity": 0.9
                }));
            } else {
                group.appendChild(svgEl("circle", {
                    cx: pos.x + 50,
                    cy: pos.y + 50,
                    r: 17,
                    fill: dot.color,
                    "fill-opacity": 0.85
                }));
            }
        }

        for (const arrow of coach.arrows) {
            drawArrow(group, arrow.from, arrow.to, flipped, arrow.color, 13, 0.88);
        }
    }

    // ------------------------------------------------------------
    // Hint (like Chess.com): 1st press = piece, 2nd = move, 3rd = clear
    // ------------------------------------------------------------

    const PIECE_NAMES = {
        p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king"
    };

    const hint = {
        active: false,
        busy: false,
        stage: 0,
        placement: null,
        from: null,
        to: null,
        uci: null,
        san: "",
        pieceName: "",
        evalText: "",
        turn: "w"
    };

    function updateHintText() {
        const text = $("#wcr-hint-text");
        const fabLabel = $("#wcr-hint-fab .lbl");
        const buttonLabel = $("#wcr-hint-label");
        const side = hint.turn === "w" ? "White" : "Black";

        if (text) {
            if (hint.busy) {
                text.textContent = "Thinking...";
            } else if (!hint.active) {
                text.textContent = "Press Hint for a suggested move.";
            } else if (hint.stage === 1) {
                text.textContent =
                    `${side}: move the ${hint.pieceName} on ${hint.from}. ` +
                    "Press again to reveal the move.";
            } else {
                text.textContent =
                    `${side}'s best move: ${hint.san} (${hint.from} → ${hint.to})` +
                    (hint.evalText ? ` · eval ${hint.evalText}` : "") +
                    ". Press again to clear.";
            }
        }

        if (buttonLabel) {
            buttonLabel.textContent = hint.busy
                ? "Thinking..."
                : !hint.active
                    ? "Get hint"
                    : hint.stage === 1
                        ? "Reveal move"
                        : "Clear hint";
        }

        if (fabLabel) {
            fabLabel.textContent = hint.busy ? "Thinking..." : "Hint";
        }
    }

    function resetHint() {
        hint.active = false;
        hint.stage = 0;
        hint.placement = null;
        hint.from = null;
        hint.to = null;
        hint.uci = null;
        hint.san = "";
        hint.pieceName = "";
        hint.evalText = "";

        updateHintText();
        helper.lastSignature = "";
    }

    function pulseRect(group, pos, color, strokeWidth) {
        const rect = svgEl("rect", {
            x: pos.x + 4,
            y: pos.y + 4,
            width: 92,
            height: 92,
            rx: 12,
            fill: color,
            "fill-opacity": 0.3,
            stroke: color,
            "stroke-width": strokeWidth
        });

        rect.appendChild(svgEl("animate", {
            attributeName: "fill-opacity",
            values: "0.12;0.5;0.12",
            dur: "1.3s",
            repeatCount: "indefinite"
        }));

        group.appendChild(rect);
    }

    function drawHint(group, flipped) {
        if (!hint.active || !hint.from) return;

        const color = "#ffd60a";

        pulseRect(group, squareXY(hint.from, flipped), color, 7);

        if (hint.stage >= 2 && hint.to) {
            pulseRect(group, squareXY(hint.to, flipped), color, 7);
            drawArrow(group, hint.from, hint.to, flipped, color, 18, 0.9);
        }
    }

    async function requestHint(options) {
        const auto = Boolean(options && options.auto);

        if (hint.busy) return;

        try {
            const board = findBoardElement();
            const data = readBoard();

            if (!board || !data) {
                if (!auto) log("Hint: no board found on this page.", "error");
                return;
            }

            syncMoves();

            const placement = placementFromPieces(data.pieces);

            // Same position, hint already shown: advance / clear.
            if (hint.active && hint.placement === placement) {
                if (hint.stage === 1) {
                    hint.stage = 2;
                    log(`Hint: best move is ${hint.san} (${hint.evalText || "no eval"}).`);
                } else {
                    resetHint();
                }

                updateHintText();
                helper.lastSignature = "";
                scheduleOverlay();
                return;
            }

            resetHint();

            const recorded = state.positions.some(
                fen => fen.split(" ")[0] === placement
            );

            let fen;

            if (recorded) {
                fen = resolveFen(placement);
            } else {
                // Not in the recorded move list: assume it's your turn.
                const bottom = detectFlipped(board, board.getBoundingClientRect())
                    ? "b"
                    : "w";

                fen = `${placement} ${bottom} - - 0 1`;

                log(
                    "Hint: this position isn't in the recorded move list; " +
                    `assuming ${bottom === "w" ? "White" : "Black"} to move.`
                );
            }

            hint.busy = true;
            updateHintText();

            log(`Hint: asking Stockfish (${getProfile().label})...`);

            const result = await auxiliarySearch("hint", fen, {multiPV:1, movetime:getProfile().movetime, depth:state.settings.analysisDepth});

            // The board may have changed while the engine was thinking.
            const latest = readBoard();

            if (!latest || placementFromPieces(latest.pieces) !== placement) {
                log("Hint discarded: the position changed.");
                return;
            }

            const uci = result.bestMove;

            if (!uci || uci === "(none)" || uci.length < 4) {
                log("Hint: no legal moves in this position.");
                return;
            }

            const from = uci.slice(0, 2);
            const to = uci.slice(2, 4);
            const promotion = uci[4];

            let san = uci;
            let pieceName = "piece";

            try {
                const Ctor = getChessConstructor();
                const chess = new Ctor();
                chess.load(fen);

                const piece = chess.get(from);
                if (piece) pieceName = PIECE_NAMES[piece.type] || "piece";

                const move = chess.move({ from, to, promotion });
                if (move) san = move.san;
            } catch {
                /* keep UCI as the label */
            }

            const score = scoreToWhitePawns(result.info);

            hint.active = true;
            hint.stage = auto && state.settings.autoHintReveal ? 2 : 1;
            hint.placement = placement;
            hint.from = from;
            hint.to = to;
            hint.uci = uci;
            hint.san = san;
            hint.pieceName = pieceName;
            hint.evalText = score ? score.text : "";
            hint.turn = fen.split(" ")[1] === "b" ? "b" : "w";

            log(
                hint.stage === 2
                    ? `Hint ready: ${san} (${hint.evalText || "no eval"}).`
                    : `Hint ready: move the ${pieceName} on ${from}.`
            );
        } catch (error) {
            log("Hint failed: " + error.message, "error");
        } finally {
            hint.busy = false;
            updateHintText();
            helper.lastSignature = "";
            scheduleOverlay();
        }
    }

    // ------------------------------------------------------------
    // Auto hint: hint automatically whenever it is your turn
    // ------------------------------------------------------------

    let autoHintDone = null;
    let autoHintTimer = null;

    function scheduleAutoHint() {
        if (!state.settings.autoHint) return;

        clearTimeout(autoHintTimer);

        // Short delay so the opponent's move animation can finish.
        autoHintTimer = setTimeout(() => {
            maybeAutoHint().catch(error => {
                log("Auto hint failed: " + error.message, "error");
            });
        }, 800);
    }

    async function maybeAutoHint() {
        const settings = state.settings;

        if (
            !settings.autoHint ||
            state.closed ||
            state.paused ||
            state.gameEnded ||
            hint.busy ||
            state.engine.analysisRunning
        ) {
            return;
        }

        const board = findBoardElement();
        const data = readBoard();

        if (!board || !data) return;

        const placement = placementFromPieces(data.pieces);

        if (autoHintDone === placement) return;
        if (hint.active && hint.placement === placement) return;

        // Needs a recorded position so the side to move is known.
        let fen = null;

        for (let i = state.positions.length - 1; i >= 0; i--) {
            if (state.positions[i].split(" ")[0] === placement) {
                fen = state.positions[i];
                break;
            }
        }

        if (!fen) return;

        const bottom = detectFlipped(board, board.getBoundingClientRect())
            ? "b"
            : "w";

        if (fen.split(" ")[1] !== bottom) return;

        autoHintDone = placement;

        await requestHint({ auto: true });
    }

    // Click any piece (yours or the opponent's) to see where it can go.
    function handleBoardClick(event) {
        try {
            const settings = state.settings;

            if (state.closed) return;
            if (!settings.showLegalMoves && !settings.inspectOpponent) return;

            if (
                event.target &&
                event.target.closest &&
                event.target.closest("#wuhp-chess-recorder")
            ) {
                return;
            }

            const board = findBoardElement();
            if (!board) return;

            const rect = board.getBoundingClientRect();

            if (
                event.clientX < rect.left || event.clientX > rect.right ||
                event.clientY < rect.top || event.clientY > rect.bottom
            ) {
                return;
            }

            const data = readBoard();
            if (!data) return;

            const flipped = detectFlipped(board, rect);

            const column = Math.min(7, Math.max(0, Math.floor(
                (event.clientX - rect.left) / (rect.width / 8)
            )));

            const row = Math.min(7, Math.max(0, Math.floor(
                (event.clientY - rect.top) / (rect.height / 8)
            )));

            const file = flipped ? 8 - column : column + 1;
            const rank = flipped ? row + 1 : 8 - row;
            const square = String.fromCharCode(96 + file) + rank;

            const piece = data.pieces[square];
            const placement = placementFromPieces(data.pieces);

            if (!piece || (helper.selection && helper.selection.square === square)) {
                helper.selection = null;
                scheduleOverlay();
                return;
            }

            const color = piece[0];
            const mine = color === (flipped ? "b" : "w");
            const allowed = mine
                ? settings.showLegalMoves
                : settings.inspectOpponent;

            if (!allowed) {
                helper.selection = null;
                scheduleOverlay();
                return;
            }

            const moves = legalMovesFor(resolveFen(placement), square, color);

            helper.selection = { square, piece, placement, moves, mine };

            log(
                `Helper: ${mine ? "your" : "opponent"} ${piece[1].toUpperCase()} on ` +
                `${square} has ${moves.length} legal move${moves.length === 1 ? "" : "s"}`
            );

            scheduleOverlay();
        } catch (error) {
            helperError(error);
        }
    }


/* ===== 42-move-preview.js ===== */
    let heldPreview = null, previewSource = null, previewBadge = null, previewSequence = 0;

    function clearMovePreview() {
        heldPreview = previewSource = null;
        previewSequence++;
        previewBadge?.element.remove();
        previewBadge = null;
        const status = $("#wcr-preview-status");
        if (status) status.textContent = "";
    }

    function positionMovePreview(board) {
        if (!previewBadge) return;
        const ctx = !state.closed && board && getLiveContext();
        if (!ctx || ctx.fen !== previewBadge.fen) return clearMovePreview();
        const rect = board.getBoundingClientRect();
        const {x,y} = squareXY(previewBadge.square, ctx.userColor === "b");
        Object.assign(previewBadge.element.style, {
            left: (rect.left + (x+50)*rect.width/800)+"px",
            top: (rect.top + (y+5)*rect.height/800)+"px"
        });
    }

    function showMovePreview(ctx, square, label, detail, color) {
        previewBadge?.element.remove();
        const element = document.createElement("span");
        element.style.cssText = "position:fixed;pointer-events:none;z-index:2147483646;transform:translateX(-50%);background:#132342;color:white;border:1px solid #8aaeff;border-radius:5px;padding:2px 4px;font:600 12px/1.25 system-ui;white-space:nowrap";
        if (color) Object.assign(element.style,{background:color,color:"#111827",borderColor:"#192030"});
        element.textContent = label;
        document.body.append(element);
        previewBadge = {element,fen:ctx.fen,square};
        const status = $("#wcr-preview-status");
        if (status) status.textContent = detail;
        positionMovePreview(ctx.board);
    }

    function materialGain(move) {
        return (PIECE_VALUE[move.captured] || 0) + (move.promotion ? PIECE_VALUE[move.promotion]-1 : 0);
    }

    // Either side can decline further exchanges. Only recaptures on this square count.
    function exchangeReply(chess, square, budget) {
        if (--budget.nodes < 0) throw Error("Exchange too complex");
        let best = 0;
        for (const move of chess.moves({verbose:true}).filter(m => m.to===square && m.captured)) {
            chess.move(move.san);
            try { best = Math.max(best, materialGain(move)-exchangeReply(chess,square,budget)); }
            finally { chess.undo(); }
        }
        return best;
    }

    async function previewCandidate(ctx, from, to, trade) {
        const seq = ++previewSequence;
        const chess = new (getChessConstructor())(ctx.fen);
        const move = chess.move({from,to,promotion:"q"});
        if (!move || (trade && !move.captured)) {
            showMovePreview(ctx,to,trade ? "Capture required" : "Illegal move", trade ? "Choose a legal capture." : "Choose a legal move.");
            return;
        }
        const current = () => seq === previewSequence && !state.closed && getLiveContext()?.fen === ctx.fen;
        const show = (label, detail, color) => { if (current()) showMovePreview(ctx,to,label,detail,color); };
        try {
            if (trade) {
                const net = materialGain(move)-exchangeReply(chess,to,{nodes:512});
                const label = (net>0?"W":net<0?"L":"N")+" "+(net>0?"+":"")+net;
                show(label,move.san+" · "+label+" pawn units in exchanges on "+to+".",net>0?"#62df94":net<0?"#ff8585":"#ffda67");
                return;
            }
            if (chess.in_checkmate()) return show("Mate",move.san+" delivers checkmate.");
            show("Checking…","Stockfish is checking "+move.san+".");
            // Compare scores at the same root and depth. Reuse the top lines when
            // possible; for any other legal move ask Stockfish to search just that move.
            const options = {depth:Math.min(16, Math.max(8, Number(state.settings.analysisDepth) || 12)), current};
            const before = await auxiliarySearch("preview",ctx.fen,{...options,multiPV:3});
            if (!current()) return;
            const base = before.info;
            if (!base) throw Error("No baseline score");
            const uci = from+to+(move.promotion||"");
            if (before.bestMove===uci) return show("Best",move.san+" is Stockfish’s first choice.");
            let candidate = before.lines.find(line => line.pv?.[0]===uci && !/\b(?:upperbound|lowerbound)\b/.test(line.raw));
            if (!candidate && !chess.in_draw()) {
                const restricted = await auxiliarySearch("preview",ctx.fen,{...options,multiPV:1,searchMove:uci});
                if (!current()) return;
                candidate = restricted.info;
                if (candidate?.pv?.[0]!==uci) throw Error("No candidate score");
            }
            const side = ctx.userColor==="w"?"white":"black";
            const baseline = scoreToWhitePawns(base);
            const after = chess.in_draw() ? {cp:0} : scoreToWhitePawns(candidate);
            const pre = moverPerspective(baseline,side), post = moverPerspective(after,side);
            if (pre===null || post===null) throw Error("No evaluation");
            const loss = Math.max(0,(pre-post)/100);
            const grade = classifyMove(loss);
            const label = grade==="normal"?"OK":grade[0].toUpperCase()+grade.slice(1);
            const mateLine = baseline.mate!=null || after.mate!=null;
            const margin = (Math.round(loss*100)/100).toFixed(2);
            const reason = mateLine ? (baseline.mate!=null && pre>0 && post<10000 ? "Forced mate lost" :
                after.mate!=null && post<0 ? "Opponent has forced mate" : "Mate line") : margin+" pawns below best";
            show(label+" · "+reason, move.san+" · "+label+". "+(mateLine ? reason+"." :
                "Estimated evaluation loss vs Stockfish’s first choice: "+margin+" pawns."));

        } catch (error) { show(error.message || "Preview failed",move.san+" · "+(error.message || "Preview failed")); }
    }

    function installPreviewGestures() {
        const enabled = () => !state.closed && (state.settings.previewTrades || state.settings.previewBlunders);
        function hit(event) {
            const board=findBoardElement();
            if (!board || !event.composedPath().includes(board)) return null;
            const ctx=getLiveContext();
            if (!ctx || ctx.assumed || ctx.sideToMove!==ctx.userColor) return null;
            const rect=board.getBoundingClientRect();
            const col=Math.floor(8*(event.clientX-rect.left)/rect.width);
            const row=Math.floor(8*(event.clientY-rect.top)/rect.height);
            if (Math.min(col,row)<0 || Math.max(col,row)>7) return null;
            const black=ctx.userColor==="b";
            return {ctx,square:"abcdefgh"[black?7-col:col]+(black?row+1:8-row)};
        }
        document.addEventListener("contextmenu",event=>{
            if(enabled() && hit(event)) { event.preventDefault(); event.stopImmediatePropagation(); }
        },true);
        document.addEventListener("pointerdown",event=>{
            if(event.button!==2 || !enabled()) return;
            heldPreview=hit(event);
            if(!heldPreview) return;
            event.preventDefault(); event.stopImmediatePropagation();
        },true);
        document.addEventListener("pointercancel",()=>{heldPreview=null;},true);
        document.addEventListener("pointerup",event=>{
            if(event.button!==2 || !heldPreview) return;
            const start=heldPreview; heldPreview=null;
            event.preventDefault(); event.stopImmediatePropagation();
            const end=enabled() && hit(event);
            if(!end || start.ctx.fen!==end.ctx.fen) return clearMovePreview();
            const {ctx,square}=end;
            if(start.square!==square) {
                clearMovePreview();
                if(state.settings.previewTrades && ctx.data.pieces[start.square]?.[0]===ctx.userColor)
                    previewCandidate(ctx,start.square,square,true);
            } else if(state.settings.previewBlunders) {
                if(ctx.data.pieces[square]?.[0]===ctx.userColor) {
                    clearMovePreview(); previewSource={square,fen:ctx.fen};
                    showMovePreview(ctx,square,"From","Right-click the destination for this move.");
                } else if(previewSource?.fen===ctx.fen) {
                    const from=previewSource.square; clearMovePreview(); previewCandidate(ctx,from,square,false);
                }
            }
        },true);
    }


/* ===== 50-coach-voice.js ===== */
// ------------------------------------------------------------
    // Gemini coach: prompt, tools, drawing
    // ------------------------------------------------------------

    const COACH_SYSTEM_PROMPT = [
        "You are Wuhp Coach, a concise, conversational chess coach. Answer directly in 1–3 short sentences; explain more only when asked. No intro, markdown, lists, or emojis. Use the recent chat and saved memory when relevant.",
        "The current LIVE GAME CONTEXT is authoritative. Trust Stockfish for evaluations and tactics. Mention an immediate threat or loose piece first. If engine data is absent or the position is assumed, say so briefly; do not guess.",
        "For a clear opening, setup, or strategic goal, call set_opening_plan with a short idea and reusable board targets for positional goals, game mode for open-ended play, or a legal main line for a named opening. Handle any opening or position goal the player names; do not rely on a fixed opening list. Treat the line as a guide, not a forced script. Stockfish and chess.js update recommendations locally after every opponent move, with no model call per move. Adapt the plan to their actual move. Never play a move for the player. If a voice transcript contains a likely misheard or ambiguous opening/goal (for example, “guy Lopez” may mean “Ruy López”), call clarify_coaching_goal instead of starting a plan: offer one likely correction for confirmation, or up to three plausible choices and invite a typed correction. Do not guess when unsure. Clarification is text-only and must be confirmed in chat before planning. For a clear goal, start the plan immediately.",
        "Use compare_candidate_moves only for a specific move comparison, get_game_review only when asked to review this game, and search_opening_memory only for a relevant saved opening plan. These tools return compact results. Never infer lasting player facts.",
        "Only use update_coach_memory when the player explicitly asks you to remember/save/forget something, states a clear ongoing learning goal, or states a durable preference. Never call it for a move question or a one-turn intention. Opening notes are saved only when the player asks to remember an opening plan.",
        "Return the final response in the requested JSON shape. Draw each move you mention with an arrow and each square you mention with a highlight. Use green for the recommendation, blue for alternatives, red for threats/danger, yellow for squares to watch. Do not move pieces or perform other page actions."
    ].join("\n");

    const DEEP_REVIEW_MAX_OUTPUT_TOKENS = 1000;
    const DEEP_REVIEW_SYSTEM_PROMPT = [
        "You are a practical chess coach writing a post-game report from Stockfish move analysis.",
        "Use only the supplied game data. Accuracy is a local percent. Loss and averageLoss are capped pawn units. Trust supplied grades, which depend on lost winning chances. Never infer grades from pawn loss. Cite SAN moves and engine evidence. bestHits means the move matched Stockfish's top line; topHits matched one of the available Multi-PV choices. Separate recurring patterns from one-off mistakes; never claim official accuracy or invent a checkmate/result.",
        "Use these headings: Game overview, Strengths, Areas to improve, Turning points, Training focus. Be specific and encouraging, with at most 3 bullets per section. Explain why each key move mattered."
    ].join("\n");

    function coachSystemPrompt() {
        return state.settings.coachReplyStyle === "brief"
            ? COACH_SYSTEM_PROMPT + "\nUse one short, direct sentence unless the player asks for detail."
            : COACH_SYSTEM_PROMPT;
    }

    const COLOR_ENUM = Object.keys(COACH_COLORS);

    const SQUARE_SCHEMA = { type: "string", description: "Algebraic square such as e4" };

    // Property order matters: "reply" comes first so it can be shown and
    // spoken while the drawing fields are still being generated.
    const COACH_SCHEMA = {
        type: "object",
        properties: {
            reply: {
                type: "string",
                description: "What the coach says aloud: 2 to 3 short sentences, no markdown."
            },
            arrows: {
                type: "array",
                description: "One arrow for every move named in the reply (recommended move green, alternatives blue, threats red).",
                items: {
                    type: "object",
                    properties: {
                        from: SQUARE_SCHEMA,
                        to: SQUARE_SCHEMA,
                        color: { type: "string", enum: COLOR_ENUM }
                    },
                    required: ["from", "to", "color"]
                }
            },
            highlights: {
                type: "array",
                description: "Squares or pieces the reply points at.",
                items: {
                    type: "object",
                    properties: {
                        square: SQUARE_SCHEMA,
                        color: { type: "string", enum: COLOR_ENUM },
                        label: {
                            type: "string",
                            description: "Optional label of up to 10 characters."
                        }
                    },
                    required: ["square", "color"]
                }
            },
            show_moves_from: {
                type: "string",
                description: "Optional. Square of a piece whose legal moves should be shown as dots."
            }
        },
        required: ["reply", "arrows", "highlights"]
    };

    const COACH_FUNCTIONS = [
        { name: "get_position_context", description: "Get the current board, player color, side to move, threats, and game state.", parameters: { type: "object", properties: {} } },
        { name: "get_engine_analysis", description: "Get Stockfish's current best lines and scores. Use this instead of inventing an evaluation.", parameters: { type: "object", properties: {} } },
        { name: "get_recent_moves", description: "Get a compact list of recent recorded moves.", parameters: { type: "object", properties: { count: { type: "integer", description: "How many recent plies to return (1 to 12)." } } } },
        { name: "clarify_coaching_goal", description: "Use only when a voice transcript makes the requested opening or strategic goal genuinely ambiguous or likely misheard. Ask the player to confirm one likely correction, or choose among up to three candidates. Do not start a plan until they type confirmation or correction.", parameters: { type: "object", properties: { recognized: { type: "string", description: "The phrase heard, in the player's words." }, interpretation: { type: "string", description: "Single best likely interpretation, if one is clear." }, candidates: { type: "array", items: { type: "string" }, description: "Up to three plausible choices when there is no single clear interpretation." }, question: { type: "string", description: "Short chat-only confirmation question." } }, required: ["recognized", "question"] } },
        { name: "set_opening_plan", description: "Start ongoing guidance. For positional goals define measurable targets for the player's pieces. Stockfish supplies all moves. For a named opening supply its SAN line; for whole-game coaching set mode game.", parameters: {
            type: "object", required: ["name", "idea", "mode"], properties: {
                name: { type: "string" }, idea: { type: "string", description: "Briefly explain the player's objective." },
                mode: { type: "string", enum: ["targets", "opening", "game"] },
                targets: { type: "array", description: "For targets mode: 1-4 conditions. All must hold after the opponent replies.", items: {
                    type: "object", required: ["action", "squares", "count"], properties: {
                        action: { type: "string", enum: ["occupy", "attack", "vacate"] },
                        squares: { type: "array", items: { type: "string" }, description: "Distinct board squares, e.g. d4 e4 d5 e5." },
                        pieces: { type: "string", description: "Eligible player piece letters from pnbrqk. Omit for any." },
                        count: { type: "integer", description: "Minimum number of matching squares." }
                    }
                } },
                moves: { type: "array", items: { type: "string" }, description: "Only for openings: legal SAN from this board." }
            }
        } },
        { name: "compare_candidate_moves", description: "Compare 2 or 3 legal moves with Stockfish. Scores are in the player's favor; use for should-I-play questions.", parameters: { type: "object", properties: { moves: { type: "array", items: { type: "string", description: "Candidate SAN move, such as Nxe5, or UCI move such as g1f3." } } }, required: ["moves"] } },
        { name: "get_game_review", description: "Summarize full-game analysis already run. Does not start analysis.", parameters: { type: "object", properties: {} } },
        { name: "search_coach_memory", description: "Search saved player preferences, goals, and learning observations.", parameters: { type: "object", properties: { query: { type: "string", description: "Short topic to search for." } }, required: ["query"] } },
        { name: "search_opening_memory", description: "Find saved opening-specific plans or preferences.", parameters: { type: "object", properties: { query: { type: "string", description: "Opening name or short topic." } }, required: ["query"] } },
        { name: "update_coach_memory", description: "Only for an explicit request to remember/save/forget, a clear ongoing learning goal, or a durable preference. Never use for tactical questions or temporary plans. Save the player's own words.", parameters: { type: "object", properties: { action: { type: "string", enum: ["save", "remove"] }, category: { type: "string", enum: ["preference", "goal", "opening", "learning_pattern", "other"] }, content: { type: "string", description: "Short fact explicitly stated by the player." }, tags: { type: "array", items: { type: "string" } }, query: { type: "string", description: "Memory topic to remove." } }, required: ["action"] } },
        { name: "draw_board_arrow", description: "Draw a legal-looking visual suggestion on the player's board; this does not move a piece.", parameters: { type: "object", properties: { from: { type: "string", description: "Starting square, such as e2." }, to: { type: "string", description: "Destination square, such as e4." }, color: { type: "string", enum: ["green", "blue", "red"] } }, required: ["from", "to", "color"] } },
        { name: "highlight_board_square", description: "Highlight a square on the player's board without changing the game.", parameters: { type: "object", properties: { square: SQUARE_SCHEMA, color: { type: "string", enum: ["red", "green", "yellow"] }, label: { type: "string" } }, required: ["square", "color"] } }
    ];

    const GEMINI_FUNCTIONS = COACH_FUNCTIONS.map(fn => ({
        name: fn.name,
        description: fn.description,
        parameters: geminiFunctionSchema(fn.parameters)
    }));

    const COACHING_INTENT_CUES = new Set([
        "help", "me", "with", "understand", "start", "build", "create", "learn", "set", "up",
        "establish", "improve", "develop", "control", "occupy", "want", "play", "practice",
        "guide", "walk", "take", "show", "teach", "through", "how", "should", "can", "do",
        "opening", "repertoire", "gambit", "variation", "line", "system", "setup", "defense",
        "defence", "attack", "strategy", "strategic", "start", "center", "centre", "central",
        "middle", "mid", "presence", "space", "knight", "knights", "bishop", "bishops", "piece",
        "pieces", "development", "develop", "safety", "outpost", "structure", "territory", "game",
        "pressure", "kingside", "queenside", "initiative", "coordination", "activity", "positional",
        "plan", "focus", "work", "like", "would", "need", "struggle", "keep", "better", "more",
        "ways", "goal", "long", "term", "try", "want", "strategy", "strategic", "piece", "threw",
        "ruy", "rue", "rye", "lopez", "sicilian", "italian", "spanish", "london", "catalan",
        "scotch", "pirc", "slav", "dutch", "benoni", "nimzo", "grunfeld", "reti", "vienna",
        "petroff", "philidor", "alekhine", "evans", "caro", "kann", "french", "scandinavian",
        "indian", "queens", "queen", "piano", "giuoco", "english", "bird"
    ]);

    function isOneEditAway(a, b) {
        if (a === b) return true;
        if (Math.abs(a.length - b.length) > 1) return false;
        if (a.length === b.length) {
            const differences = [];
            for (let index = 0; index < a.length; index++) {
                if (a[index] !== b[index]) differences.push(index);
            }
            if (differences.length === 2 && differences[1] === differences[0] + 1 &&
                a[differences[0]] === b[differences[1]] && a[differences[1]] === b[differences[0]]) return true;
        }
        let i = 0, j = 0, edits = 0;
        while (i < a.length && j < b.length) {
            if (a[i] === b[j]) { i++; j++; continue; }
            if (++edits > 1) return false;
            if (a.length > b.length) i++;
            else if (b.length > a.length) j++;
            else { i++; j++; }
        }
        if (i < a.length || j < b.length) edits++;
        return edits <= 1;
    }

    function normalizeCoachingIntentCues(question) {
        return String(question || "").toLowerCase().replace(/\b[a-z]+\b/g, rawToken => {
            const token = rawToken === "threw" ? "through" : rawToken;
            if (COACHING_INTENT_CUES.has(token)) return token;
            if (token.length < 2 || token.length > 12) return token;
            const matches = [...COACHING_INTENT_CUES].filter(cue => isOneEditAway(token, cue));
            return matches.length === 1 ? matches[0] : token;
        });
    }

    function ongoingGameGoal(question) {
        const text = String(question || "").toLowerCase();
        return /\b(?:guide|walk|coach|talk|take)\s+me\s+(?:through|thru|threw|along)\s+(?:the rest|this game|this position|it|this|that)\b/.test(text) ||
            /\b(?:help me|let.s|how (?:do|can|should) (?:i|we))\s+(?:finish|close out|convert|win|play out)\b.*\b(?:game|position|advantage|endgame|win)\b/.test(text);
    }

    function wantsCentralPresence(text) {
        return /\b(?:mid|middle|cent(?:er|re)|central)\b/i.test(text) &&
            /\b(?:presence|presnce|control|occupy|build|establish|space|dominate)\b/i.test(text);
    }

    function validateTargets(raw) {
        if (!Array.isArray(raw) || !raw.length || raw.length > 4) throw Error("Supply 1 to 4 board targets.");
        return raw.map(target => {
            const {action, count, pieces = "pnbrqk"} = target || {};
            const squares = [...new Set(Array.isArray(target?.squares) ? target.squares : [])];
            if (!["occupy", "attack", "vacate"].includes(action) || !/^[pnbrqk]{1,6}$/.test(pieces) ||
                !squares.every(sq => /^[a-h][1-8]$/.test(sq)) || !Number.isInteger(count) ||
                count < 1 || count > squares.length) throw Error("Invalid board target. Check squares, pieces and count.");
            return { action, pieces, squares, count };
        });
    }

    function attacksTarget(chess, piece, from, to) {
        const dx = to.charCodeAt(0) - from.charCodeAt(0), dy = Number(to[1]) - Number(from[1]);
        const x = Math.abs(dx), y = Math.abs(dy);
        if (!x && !y) return false;
        if (piece.type === "p") return x === 1 && dy === (piece.color === "w" ? 1 : -1);
        if (piece.type === "n") return x * y === 2;
        if (piece.type === "k") return Math.max(x, y) === 1;
        const diagonal = x === y, straight = !x || !y;
        if (!(diagonal && "bq".includes(piece.type) || straight && "rq".includes(piece.type))) return false;
        for (let i = 1; i < Math.max(x,y); i++) {
            const sq = String.fromCharCode(from.charCodeAt(0) + i * Math.sign(dx)) + (Number(from[1]) + i * Math.sign(dy));
            if (chess.get(sq)) return false;
        }
        return true;
    }

    function goalProgress(chess, side, targets) {
        const own = [];
        for (const file of "abcdefgh") for (const rank of "12345678") {
            const sq = file + rank, piece = chess.get(sq);
            if (piece?.color === side) own.push({sq, piece});
        }
        return targets.map(({action, pieces, squares, count}) => {
            const eligible = own.filter(({piece}) => pieces.includes(piece.type));
            const matched = squares.filter(square => {
                if (action === "attack") return eligible.some(({sq, piece}) => attacksTarget(chess, piece, sq, square));
                const occupied = eligible.some(({sq}) => sq === square);
                return action === "occupy" ? occupied : !occupied;
            });
            return {matched, fraction: Math.min(1, matched.length / count)};
        });
    }

    // Keep new feature schemas out of unrelated turns to limit input tokens.
    function isCoachingPlanRequest(question) {
        if (coach.semanticPlanIntentQuestion === String(question || "").trim().toLowerCase()) return true;
        const text = normalizeCoachingIntentCues(question);
        if (ongoingGameGoal(question) || wantsCentralPresence(question) && /\b(?:help|guide|build|establish|want)\b/i.test(question)) return true;
        const lessonVerb = /\b(?:coach me|walk me through|guide me through|teach me (?:how to|to)|help me (?:learn to|practice|activate|coordinate|defend|protect|simplify|convert|trade|mobilize))\b/i;
        if (lessonVerb.test(text) && !/\b(?:why|last move|that move|analysis|review|settings)\b/i.test(text)) return true;
        const asksForPlan = /\b(?:how do i|how can i|how should i|how would i|how to|what(?:'s| is) (?:the )?(?:best|most optimal|good) way|help me (?:with|understand|start|build|create|learn|set up|establish|improve|develop|control|occupy)|help with|i need help with|can we (?:work on|focus on|build)|let'?s (?:work on|try|learn)|i(?:'m| am) trying to|(?:i\s+)?want to (?:go(?:\s+(?:in|into))?\s+with|start|play|learn|practice|build|develop|establish|control|improve|use|try|do|occupy|focus on|work on)|i want (?:a|an|my)\b|(?:guide|walk|take) me through|show me how to|teach me|i(?:'d| would) like to|plan for|setup for|work toward|ways to|long.?term plan)\b/i.test(text);
        const openingAliasCorrection = /^\s*(?:they(?:'re| are)|it(?:'s| is)|i mean|the)\s+(?:ruy|rue|rye|rooey|our|their guy|there guy)\s+lopez\b/i.test(text);
        const setupGoal = /\b(?:opening|repertoire|gambit|variation|line|system|setup|set up|defen[cs]e|attack|pressure|strategy|strateg(?:y|ic)|start with|play the|learn the|practice the|try the|italian piano|piano opening|sicilian|ruy|rue|rye|rooey|lopez|their guy|there guy|spanish opening|italian game|london|catalan|caro.?kann|french|scandinavian|king'?s indian|queen'?s gambit|evans|scotch|pirc|slav|dutch|benoni|nimzo.?indian|grunfeld|english opening|reti|vienna|four knights|petroff|philidor|alekhine|modern defense|bird'?s opening)\b/i.test(text);
        const positionalGoal = /\b(?:knights?|bishops?|center|centre|central|middle|mid|presence|control|occup(?:y|ying)|space|pressure|kingside|queenside|piece development|develop(?:ment)?|king safety|outpost|pawn structure|territor(?:y|ial)|initiative|coordination|activity|active|positional|weak squares?|open files?)\b/i.test(text);
        const genericSetupAsk = /\b(?:help me|help with|i need help|guide me|walk me through|teach me|show me how|i want to|i want|i'd like to|how do i|how can i|can we|could we|let'?s|work on|focus on|i(?:'m| am) trying to)\b/i.test(text) && /\b(?:setup|set up|position|plan|strategy|structure|presence|space|control|develop|establish|improve|build|opening|variation|system|line|pressure|center|centre|middle|kingside|queenside|initiative|coordination|activity|active|positional|chess)\b/i.test(text);
        const directNamedSetupAsk = /\b(?:help|guide|walk|teach|learn|practice|start|play|work|focus|want|need|show)\b/i.test(text) && setupGoal;
        const namedGoalForGame = asksForPlan && /\b(?:this game|for this game|as my opening|as a setup)\b/i.test(text) && !/\b(?:which move|what move|best move|tactic|blunder|checkmate)\b/i.test(text);
        return openingAliasCorrection || directNamedSetupAsk || (asksForPlan && (setupGoal || positionalGoal)) || genericSetupAsk || namedGoalForGame;
    }

    function mayBeCoachingPlanRequest(question) {
        const text = normalizeCoachingIntentCues(question);
        const topic = /\b(?:opening|repertoire|gambit|variation|line|system|setup|defen[cs]e|attack|pressure|strategy|strategic|plan|position|center|centre|central|middle|mid|presence|control|occupy|space|knights?|bishops?|development|king safety|outpost|pawn structure|territory|initiative|coordination|activity|kingside|queenside|lopez|sicilian|italian|london|catalan|scotch|pirc|slav|dutch|benoni|nimzo|grunfeld|reti|vienna|petroff|philidor|alekhine)\b/i.test(text);
        const asksForGuidance = /\b(?:help|guide|walk|teach|learn|practice|work|focus|build|improve|develop|establish|control|start|play|try|want|would like|how|what|can we|let'?s|need|struggle|keep|more|better)\b/i.test(text);
        return topic && asksForGuidance;
    }

    function coachFunctionsForQuestion(question) {
        const text = String(question || "").toLowerCase();
        const names = new Set(COACH_FUNCTIONS
            .filter(fn => !["set_opening_plan", "clarify_coaching_goal", "compare_candidate_moves", "get_game_review", "search_coach_memory", "search_opening_memory", "update_coach_memory", "get_engine_analysis", "draw_board_arrow", "highlight_board_square"].includes(fn.name))
            .map(fn => fn.name));
        names.add("set_opening_plan"); // Let either model recognize unfamiliar phrasing.
        if (isCoachingPlanRequest(text)) {
            // Board state, recent moves, and Stockfish lines are already in the prompt;
            // keep this setup turn to the single plan tool call.
            names.delete("get_position_context");
            names.delete("get_recent_moves");
            names.delete("search_coach_memory");
            names.add("set_opening_plan");
            names.add("clarify_coaching_goal");
            if (/\b(?:saved|remember|memory|my notes|previous plan)\b/i.test(text)) {
                names.add("search_opening_memory");
            }
        }
        if (/\b(should i|should we|compare|take|capture|trade|exchange|which move|better move|play instead)\b/i.test(text)) {
            names.add("compare_candidate_moves");
        }
        if (/\b(review|how did i play|mistakes|blunders|game performance|post.?game|analy[sz]e (?:my |this )?game|game analysis)\b/i.test(text)) {
            names.add("get_game_review");
        }
        if (/\b(?:engine|stockfish|evaluation|eval|best line|principal variation|analy[sz]e this position)\b/i.test(text)) {
            names.add("get_engine_analysis");
        }
        if (/\b(?:what do i (?:prefer|like|struggle with)|what did i ask you to remember|what have you saved|show (?:me )?(?:my )?(?:saved )?memories|search (?:my )?memory|my saved (?:goal|preference|opening))\b/i.test(text)) {
            names.add("search_coach_memory");
        }
        if (/\b(?:draw|show|mark|highlight|arrow|point out)\b/i.test(text)) {
            if (/\b(?:arrow|draw|show)\b/i.test(text)) names.add("draw_board_arrow");
            if (/\b(?:highlight|mark|point out)\b/i.test(text)) names.add("highlight_board_square");
        }
        if (explicitlyAskedToRemember(text) || explicitlyAskedToForget(text)) {
            names.add("update_coach_memory");
        }
        return names;
    }

    function geminiFunctionSchema(schema) {
        const types = { object: "OBJECT", string: "STRING", integer: "INTEGER", number: "NUMBER", boolean: "BOOLEAN", array: "ARRAY" };
        const out = { ...schema };
        if (out.type) out.type = types[out.type] || out.type;
        if (out.properties) {
            out.properties = Object.fromEntries(
                Object.entries(out.properties).map(([key, value]) => [key, geminiFunctionSchema(value)])
            );
        }
        if (out.items) out.items = geminiFunctionSchema(out.items);
        return out;
    }

    // Thinking is the biggest latency cost. Per Google's docs, Flash-Lite and
    // 3.6 Flash accept "minimal" (fastest); 3.8 Flash, Gemini 4 and Pro start
    // at "low". A model that rejects the level falls back automatically.
    function defaultThinkingLevel(model) {
        return /flash-lite/.test(model) || /^gemini-3\.6-flash/.test(model)
            ? "minimal"
            : "low";
    }

    // Ways to ask for JSON, tried in order until the API accepts one.
    function jsonConfigFor(mode) {
        switch (mode) {
            case 0:
                return { responseMimeType: "application/json", responseJsonSchema: COACH_SCHEMA };
            case 1:
                return { responseFormat: { text: { mimeType: "APPLICATION_JSON", schema: COACH_SCHEMA } } };
            case 2:
                return { responseMimeType: "application/json" };
            default:
                return {};
        }
    }

    // ---- annotation state --------------------------------------

    function clearCoachAnnotations(rerender = true) {
        coach.squares = [];
        coach.arrows = [];
        coach.dots = [];
        coach.placement = null;
        helper.lastSignature = "";

        if (rerender) scheduleOverlay();
    }

    function annotationsChanged(placement) {
        coach.placement = placement;
        helper.lastSignature = "";
        scheduleOverlay();
    }

    function validSquare(value) {
        return typeof value === "string" && /^[a-h][1-8]$/.test(value.trim().toLowerCase());
    }

    function normSquare(value) {
        return String(value).trim().toLowerCase();
    }

    function coachColor(name, fallback) {
        return COACH_COLORS[String(name || "").toLowerCase()] || COACH_COLORS[fallback];
    }

    // ---- live context ------------------------------------------

    function getLiveContext() {
        const board = findBoardElement();
        const data = readBoard();

        if (!board || !data) return null;

        const rect = board.getBoundingClientRect();
        const flipped = detectFlipped(board, rect);
        const userColor = flipped ? "b" : "w";
        const placement = placementFromPieces(data.pieces);

        let fen = null;

        for (let i = state.positions.length - 1; i >= 0; i--) {
            if (state.positions[i].split(" ")[0] === placement) {
                fen = state.positions[i];
                break;
            }
        }

        let assumed = false;

        if (!fen) {
            fen = `${placement} ${userColor} - - 0 1`;
            assumed = true;
        }

        return {
            board,
            data,
            placement,
            fen,
            assumed,
            userColor,
            sideToMove: fen.split(" ")[1] === "b" ? "b" : "w"
        };
    }

    function describePieces(pieces) {
        const order = { k: 0, q: 1, r: 2, b: 3, n: 4, p: 5 };
        const parts = [];

        for (const color of ["w", "b"]) {
            const entries = Object.entries(pieces)
                .filter(([, piece]) => piece[0] === color)
                .sort(([sa, pa], [sb, pb]) =>
                    order[pa[1]] - order[pb[1]] || sa.localeCompare(sb)
                );

            const major = entries
                .filter(([, piece]) => piece[1] !== "p")
                .map(([square, piece]) => piece[1].toUpperCase() + square);

            const pawns = entries
                .filter(([, piece]) => piece[1] === "p")
                .map(([square]) => square);

            parts.push(
                `${color === "w" ? "White" : "Black"}: ${major.join(" ")}` +
                (pawns.length ? ` | pawns ${pawns.join(" ")}` : "")
            );
        }

        return parts.join("\n");
    }

    function movesToText(moves) {
        const slice = moves.slice(-80);
        const out = [];

        slice.forEach((move, index) => {
            if (move.color === "white") out.push(`${move.moveNumber}.`);
            else if (index === 0) out.push(`${move.moveNumber}...`);

            out.push(move.san);
        });

        return (moves.length > slice.length ? "... " : "") + out.join(" ");
    }

    function materialCount(pieces) {
        const value = { p: 1, n: 3, b: 3, r: 5, q: 9 };
        const total = { w: 0, b: 0 };

        for (const piece of Object.values(pieces)) {
            if (piece[1] !== "k") total[piece[0]] += value[piece[1]];
        }

        return total;
    }

    function gamePhase(pieces, plies) {
        const value = { n: 3, b: 3, r: 5, q: 9 };
        let nonPawn = 0;
        let queens = 0;

        for (const piece of Object.values(pieces)) {
            if (value[piece[1]]) nonPawn += value[piece[1]];
            if (piece[1] === "q") queens++;
        }

        if (plies <= 16 && nonPawn >= 50) return "opening";
        if (nonPawn <= 24 || (queens === 0 && nonPawn <= 36)) return "endgame";
        return "middlegame";
    }

    function describeThreats(ctx) {
        let threats = [];

        try {
            threats = computeThreats(ctx.fen);
        } catch {
            return [];
        }

        return threats.slice(0, 6).map(threat => {
            const owner = threat.color === ctx.userColor ? "Player's" : "Opponent's";

            const what = threat.kind === "hanging"
                ? "is undefended and can be captured for free"
                : "can be captured by a cheaper piece (it would lose a trade)";

            return `${owner} ${PIECE_NAMES[threat.piece]} on ${threat.square} ${what} ` +
                `(attacked from ${threat.attackers.join(", ")})`;
        });
    }

    function pvToSan(fen, pv, max = 6) {
        const Ctor = getChessConstructor();
        const chess = new Ctor();

        if (!chess.load(fen)) return [];

        const out = [];

        for (const uci of pv.slice(0, max)) {
            const move = chess.move({
                from: uci.slice(0, 2),
                to: uci.slice(2, 4),
                promotion: uci[4]
            });

            if (!move) break;
            out.push(move.san);
        }

        return out;
    }

    function pvToMoves(fen, pv, max = 8) {
        const Ctor = getChessConstructor();
        const chess = new Ctor();
        if (!chess.load(fen)) return [];
        const out = [];
        for (const uci of (pv || []).slice(0, max)) {
            const side = chess.fen().split(" ")[1];
            let move = null;
            try {
                move = chess.move({
                    from: uci.slice(0, 2),
                    to: uci.slice(2, 4),
                    ...(uci[4] ? { promotion: uci[4] } : {})
                });
            } catch { move = null; }
            if (!move) break;
            out.push({ san: move.san, uci: move.from + move.to + (move.promotion || ""), from: move.from, to: move.to, side });
        }
        return out;
    }

    function drawLearningPlanArrows(ctx = getLiveContext()) {
        const plan = coach.learningPlan;
        coach.arrows = coach.arrows.filter(item => !item.learningPlan);
        coach.squares = coach.squares.filter(item => !item.learningPlan);
        if (!plan || plan.completed || !ctx || plan.cursor >= plan.line.length) {
            if (ctx) annotationsChanged(ctx.placement);
            return;
        }

        if (plan.positionFen && learningFenKey(plan.positionFen) !== learningFenKey(ctx.fen)) {
            plan.mode = "adaptive";
            plan.line = [];
            plan.basePly = state.moves.length;
            plan.observedPly = state.moves.length;
            plan.cursor = 0;
            plan.pending = true;
            coachLog("system", "The board changed before the plan caught up; checking the live position with Stockfish.");
            refreshLearningPlanFromEngine(plan, "The live position changed.");
            annotationsChanged(ctx.placement);
            return;
        }

        const verifiedMoves = verifyLearningPlanMoves(plan, ctx, 2);
        if (!verifiedMoves.length) {
            plan.mode = "adaptive";
            plan.line = [];
            plan.basePly = state.moves.length;
            plan.observedPly = state.moves.length;
            plan.cursor = 0;
            plan.pending = true;
            coachLog("system", "The suggested move no longer matches a legal move on the board; refreshing with Stockfish.");
            refreshLearningPlanFromEngine(plan, "The planned move was no longer legal.");
            annotationsChanged(ctx.placement);
            return;
        }

        for (const move of verifiedMoves) {
            const isPlayer = move.side === ctx.userColor;
            const color = isPlayer ? COACH_COLORS.green : COACH_COLORS.blue;
            coach.arrows.push({ from: move.from, to: move.to, color, learningPlan: true });
            coach.squares.push({ square: move.to, color, label: isPlayer ? "YOU" : "REPLY", learningPlan: true });
        }
        coach.placement = ctx.placement;
        annotationsChanged(ctx.placement);
    }

    function compactLearningPlanContext() {
        const plan = coach.learningPlan;
        if (!plan || plan.completed) return "";
        const next = plan.line.slice(plan.cursor, plan.cursor + 2)
            .map(move => `${move.side === "w" ? "White" : "Black"} ${move.san}`)
            .join("; ");
        const line = plan.line.slice(plan.cursor, plan.cursor + 10).map(move => move.san).join(" ");
        const status = plan.mode === "stockfish" ? "Stockfish-updated" : plan.mode === "adaptive" ? "Stockfish-refreshing" : plan.mode === "unavailable" ? "Stockfish refresh unavailable" : "guided line";
        return `Active lesson: ${plan.name}; ${status}${next ? `; next ${next}` : "; position is being re-evaluated"}${line ? `; remaining ${line}` : ""}. Adapt this lesson to the live position; no need to ask the player to repeat the setup request.`;
    }

    function learningMoveMatches(actual, expected) {
        if (!actual || !expected) return false;
        if (actual.uci && expected.uci) return actual.uci === expected.uci;
        return String(actual.san).replace(/[+#?!]+$/g, "") === String(expected.san).replace(/[+#?!]+$/g, "");
    }

    function learningFenKey(fen) {
        return String(fen || "").split(" ").slice(0, 4).join(" ");
    }

    function verifyLearningPlanMoves(plan, ctx, limit = 2) {
        try {
            const chess = new (getChessConstructor())();
            if (!chess.load(ctx.fen)) return [];
            const verified = [];
            for (const expected of plan.line.slice(plan.cursor, plan.cursor + limit)) {
                if (chess.fen().split(" ")[1] !== expected.side) break;
                const legal = chess.moves({ verbose: true });
                const move = legal.find(candidate => expected.uci
                    ? `${candidate.from}${candidate.to}${candidate.promotion || ""}` === expected.uci
                    : candidate.san.replace(/[+#?!]+$/g, "") === String(expected.san).replace(/[+#?!]+$/g, ""));
                if (!move) break;
                verified.push({
                    ...expected,
                    san: move.san,
                    from: move.from,
                    to: move.to,
                    side: chess.fen().split(" ")[1]
                });
                chess.move(move.san);
            }
            return verified;
        } catch { return []; }
    }

    function selectStockfishLearningLine(ctx, analysis, plan) {
        const candidates = (analysis?.lines || []).map(line => ({
            line,
            moves: pvToMoves(ctx.fen, line.pv || [], 8)
        })).filter(item => item.moves.length);
        if (!candidates.length) return null;

        // Keep the model's intended opening move only when it appears in
        // Stockfish's MultiPV candidates and stays close to the best score.
        const seedIndex = state.moves.length - Number(plan.seedBasePly || 0);
        const preferred = !plan.diverged && ctx.sideToMove === ctx.userColor
            ? plan.seedLine?.[seedIndex]
            : null;
        if (preferred && !plan.targets?.length) {
            const preferredLine = candidates.find(item => item.moves[0]?.uci === preferred.uci);
            const topScore = candidates[0].line.evaluation?.pawns;
            const preferredScore = preferredLine?.line.evaluation?.pawns;
            const sign = ctx.sideToMove === "w" ? 1 : -1;
            if (preferredLine && Number.isFinite(topScore) && Number.isFinite(preferredScore) &&
                topScore * sign - preferredScore * sign <= 0.35) {
                return preferredLine.moves;
            }
        }
        if (plan.targets?.length && ctx.sideToMove === ctx.userColor) {
            const top = candidates[0].line.evaluation?.pawns;
            const sign = ctx.userColor === "w" ? 1 : -1;
            const chess = new (getChessConstructor())();
            let best = candidates[0], bestProgress = -1;
            for (const candidate of candidates) {
                const score = candidate.line.evaluation?.pawns;
                if (!Number.isFinite(top) || !Number.isFinite(score) || (top - score) * sign > 0.35) continue;
                if (!chess.load(ctx.fen) || candidate.moves.length < 2) continue;
                if (!chess.move(candidate.moves[0].san) || !chess.move(candidate.moves[1].san)) continue;
                const value = goalProgress(chess, ctx.userColor, plan.targets).reduce((sum, target) => sum + target.fraction, 0);
                if (value > bestProgress) { best = candidate; bestProgress = value; }
            }
            return best.moves;
        }
        return candidates[0].moves;
    }

    function refreshLearningPlanFromEngine(plan, note = "Position left the planned line.") {
        if (!plan || coach.learningPlan !== plan) return;
        if (state.gameEnded) {
            stopLearningPlanAtGameEnd(plan);
            return;
        }
        clearTimeout(plan.refreshTimer);
        const revision = ++plan.revision;
        plan.refreshTimer = setTimeout(async () => {
            const ctx = getLiveContext();
            if (state.closed || !ctx || coach.learningPlan !== plan || plan.revision !== revision) return;
            const positionKey = learningFenKey(ctx.fen);
            if (ctx.assumed) {
                plan.pending = false;
                plan.mode = "unavailable";
                coachLog("system", "Stockfish needs a recorded legal position before it can refresh this lesson.");
                return;
            }
            const result = await coachAnalyze(ctx.fen, { loadEngine: true });
            if (state.closed || coach.learningPlan !== plan || plan.revision !== revision) return;
            if (state.gameEnded) {
                stopLearningPlanAtGameEnd(plan);
                return;
            }
            if (!result && !state.engine.ready && state.engine.error) {
                plan.retryCount = 0;
                plan.pending = false;
                plan.mode = "unavailable";
                coachLog("system", `Stockfish couldn't start: ${state.engine.error}`);
                return;
            }
            const latestCtx = getLiveContext();
            if (!latestCtx || learningFenKey(latestCtx.fen) !== positionKey) {
                plan.mode = "adaptive";
                plan.pending = true;
                refreshLearningPlanFromEngine(plan, "The board moved during analysis.");
                return;
            }
            const line = selectStockfishLearningLine(ctx, result, plan) || [];
            if (!line.length) {
                if ((plan.retryCount || 0) < 8) {
                    plan.retryCount = (plan.retryCount || 0) + 1;
                    plan.mode = "adaptive";
                    plan.pending = true;
                    if (plan.retryCount === 1) coachLog("system", "Stockfish is busy; the lesson will retry automatically.");
                    const retryDelay = Math.min(2200, 700 + (plan.retryCount - 1) * 300);
                    plan.refreshTimer = setTimeout(() => refreshLearningPlanFromEngine(plan, note), retryDelay);
                    return;
                }
                plan.retryCount = 0;
                plan.pending = false;
                plan.mode = "unavailable";
                coachLog("system", "Stockfish is still busy. The lesson will retry after the next recorded move.");
                return;
            }
            plan.retryCount = 0;
            plan.mode = "stockfish";
            plan.basePly = state.moves.length;
            plan.observedPly = state.moves.length;
            plan.cursor = 0;
            plan.line = line;
            plan.positionFen = ctx.fen;
            plan.pending = false;
            drawLearningPlanArrows(ctx);
            if (!plan.engineUpdateExplained) {
                coachLog("system", `${note} Stockfish now guides the lesson from the live position.`);
                plan.engineUpdateExplained = true;
            }
            announceLearningPlanStep(plan, ctx);
        }, 250);
    }

    function stopLearningPlanAtGameEnd(plan) {
        if (!plan || coach.learningPlan !== plan) return;
        clearTimeout(plan.refreshTimer);
        plan.refreshTimer = null;
        plan.pending = false;
        plan.completed = true;
        plan.mode = "complete";
        plan.line = [];
        coach.arrows = coach.arrows.filter(item => !item.learningPlan);
        coach.squares = coach.squares.filter(item => !item.learningPlan);
        annotationsChanged();
        if (!plan.gameEndLogged) {
            coachLog("system", "Game ended; stopping the live lesson.");
            plan.gameEndLogged = true;
        }
    }

    function updateLearningPlanForMoves() {
        const plan = coach.learningPlan;
        if (!plan) return;
        if (state.gameEnded) {
            stopLearningPlanAtGameEnd(plan);
            return;
        }
        if (state.moves.length < plan.basePly) {
            clearTimeout(plan.refreshTimer);
            coach.learningPlan = null;
            coach.arrows = coach.arrows.filter(item => !item.learningPlan);
            coach.squares = coach.squares.filter(item => !item.learningPlan);
            annotationsChanged();
            return;
        }
        if (plan.targets?.length && state.moves.length > plan.observedPly) {
            const chess = new (getChessConstructor())();
            const fen = state.positions[state.moves.length];
            if (fen && chess.load(fen) && chess.turn() === plan.playerColor && !chess.in_check()) {
                const progress = goalProgress(chess, plan.playerColor, plan.targets);
                if (progress.every(target => target.fraction === 1)) {
                    clearTimeout(plan.refreshTimer);
                    clearTimeout(plan.announceTimer);
                    coach.learningPlan = null;
                    coach.arrows = coach.arrows.filter(item => !item.learningPlan);
                    coach.squares = coach.squares.filter(item => !item.learningPlan);
                    annotationsChanged();
                    const evidence = progress.map((target, i) => plan.targets[i].action + " " + target.matched.join(", ")).join("; ");
                    const reply = plan.name + " goal reached (" + evidence + ").";
                    coach.lastReply = reply;
                    coachLog("assistant", reply);
                    if (coach.voiceSession) speak(reply);
                    return;
                }
            }
        }
        if (state.moves.length < plan.observedPly) {
            plan.cursor = Math.max(0, state.moves.length - plan.basePly);
            plan.observedPly = state.moves.length;
            plan.completed = false;
            drawLearningPlanArrows();
        }
        if (plan.completed && state.moves.length > plan.observedPly) {
            plan.completed = false;
            plan.mode = "adaptive";
            plan.line = [];
            plan.basePly = state.moves.length;
            plan.observedPly = state.moves.length;
            plan.cursor = 0;
            refreshLearningPlanFromEngine(plan, "The guided line is complete; continuing with the current position.");
            return;
        }

        const processed = Math.min(plan.cursor, Math.max(0, state.moves.length - plan.basePly));
        for (let index = 0; index < processed; index++) {
            if (!learningMoveMatches(state.moves[plan.basePly + index], plan.line[index])) {
                plan.cursor = index;
                plan.observedPly = plan.basePly + index;
                break;
            }
        }

        let changed = false;
        while (plan.observedPly < state.moves.length) {
            const actual = state.moves[plan.observedPly];
            const seedIndex = plan.observedPly - Number(plan.seedBasePly || 0);
            if (!plan.diverged && seedIndex >= 0 && seedIndex < (plan.seedLine || []).length &&
                !learningMoveMatches(actual, plan.seedLine[seedIndex])) {
                plan.diverged = true;
            }
            const expected = plan.line[plan.cursor];
            const matches = learningMoveMatches(actual, expected);
            if (!matches) {
                const moveText = actual ? `${actual.moveNumber}${actual.color === "white" ? "." : "..."}${actual.san}` : "a move";
                const firstDeviation = !plan.diverged;
                plan.mode = "adaptive";
                plan.line = [];
                plan.diverged = true;
                plan.basePly = state.moves.length;
                plan.observedPly = state.moves.length;
                plan.cursor = 0;
                plan.completed = false;
                plan.pending = true;
                if (firstDeviation) coachLog("system", `${moveText} changed the guide line; Stockfish is adapting to the live position.`);
                drawLearningPlanArrows();
                refreshLearningPlanFromEngine(plan, firstDeviation
                    ? `${moveText} changed the line. Stockfish recalculated from the live position.`
                    : "Stockfish recalculated from the live position.");
                return;
            }
            plan.cursor++;
            plan.observedPly++;
            changed = true;
        }

        if (changed && plan.cursor >= plan.line.length) {
            const openingLineComplete = plan.mode === "opening" && !plan.diverged;
            plan.mode = "adaptive";
            plan.line = [];
            plan.basePly = state.moves.length;
            plan.observedPly = state.moves.length;
            plan.cursor = 0;
            plan.completed = false;
            plan.pending = true;
            const segmentNote = openingLineComplete
                ? `${plan.name} line complete;`
                : "Stockfish continuation complete;";
            coachLog("system", `${segmentNote} Stockfish is extending the guidance from this position.`);
            drawLearningPlanArrows(getLiveContext());
            refreshLearningPlanFromEngine(plan, "Plan segment complete.");
            return;
        }
        if (changed) {
            plan.positionFen = state.positions[state.moves.length] || getLiveContext()?.fen || plan.positionFen;
            const ctx = getLiveContext();
            // Once the opponent has replied, choose a fresh continuation from
            // the actual position. Stockfish is local; cached results are reused.
            if (ctx && ctx.sideToMove === ctx.userColor && state.moves.length > plan.basePly) {
                plan.mode = "adaptive";
                plan.line = [];
                plan.basePly = state.moves.length;
                plan.observedPly = state.moves.length;
                plan.cursor = 0;
                plan.pending = true;
                plan.positionFen = ctx.fen;
                drawLearningPlanArrows(ctx);
                refreshLearningPlanFromEngine(plan, "Opponent replied. Stockfish updated the lesson from the live position.");
                return;
            }
            drawLearningPlanArrows(ctx);
            announceLearningPlanStep(plan, ctx);
        }
    }

    function learningPlanReason(plan, move) {
        const san = String(move?.san || "");
        if (san.includes("#")) return "It is checkmate and ends the game.";
        if (san.includes("+")) return "It gives check, so the opponent must answer the king threat.";
        if (plan.targets?.length) {
            const chess = new (getChessConstructor())();
            if (chess.load(plan.positionFen)) {
                const before = goalProgress(chess, plan.playerColor, plan.targets);
                if (chess.move(move.san)) {
                    const after = goalProgress(chess, plan.playerColor, plan.targets);
                    const i = after.findIndex((t, i) => t.fraction > before[i].fraction);
                    if (i >= 0) return "This helps you " + plan.targets[i].action + " " +
                        after[i].matched.filter(sq => !before[i].matched.includes(sq)).join(", ") + ".";
                }
            }
        }
        if (san === "O-O" || san === "O-O-O") return "Castling brings your king toward safety and connects your rooks.";
        if (san.includes("x")) return "This is Stockfish's strongest continuation here; check what the move captures and what it leaves defended.";
        if (san.startsWith("N") || san.startsWith("B")) return "It develops a piece toward a more active square.";
        return "";
    }

    function learningPlanArrowHint(plan) {
        if (!plan || plan.arrowGuidanceAnnounced) return "";
        plan.arrowGuidanceAnnounced = true;
        return "The green arrow marks it; blue shows a likely reply.";
    }

    function announceLearningPlanStep(plan, ctx = getLiveContext()) {
        if (!plan || coach.learningPlan !== plan || plan.pending || plan.completed || !ctx) return;
        if (coach.busy || coach.speaking) {
            if (!plan.announceTimer) {
                plan.announceTimer = setTimeout(() => {
                    plan.announceTimer = null;
                    announceLearningPlanStep(plan);
                }, 400);
            }
            return;
        }
        const move = plan.line[plan.cursor];
        if (!move || move.side !== ctx.userColor || ctx.sideToMove !== ctx.userColor) return;
        if (learningFenKey(plan.positionFen) !== learningFenKey(ctx.fen) || !verifyLearningPlanMoves(plan, ctx, 1).length) {
            plan.mode = "adaptive";
            plan.line = [];
            plan.basePly = state.moves.length;
            plan.observedPly = state.moves.length;
            plan.cursor = 0;
            plan.pending = true;
            coachLog("system", "The next planned move is not legal in the live position; checking it with Stockfish.");
            refreshLearningPlanFromEngine(plan, "The announced move failed live-board validation.");
            return;
        }
        if (plan.lastAnnouncedPly === state.moves.length) return;
        const lead = plan.mode === "stockfish" ? "Stockfish's updated recommendation is" : "Your next planned move is";
        const detail = [learningPlanReason(plan, move), learningPlanArrowHint(plan)].filter(Boolean).join(" ");
        const reply = `${lead} ${move.san}.${detail ? ` ${detail}` : ""}`;
        plan.lastAnnouncedPly = state.moves.length;
        coach.lastReply = reply;
        coachLog("assistant", reply);
        coach.history.push(
            { role: "user", parts: [{ text: `[Plan update after ${state.moves.length} recorded moves.]` }] },
            { role: "model", parts: [{ text: reply }] }
        );
        trimCoachHistory();
        if (coach.voiceSession) {
            stopListening();
            speak(reply);
        }
    }

    function setOpeningPlan(ctx, name, rawMoves, targets = []) {
        if (!ctx) return { started: false, reason: "No current board." };
        if (ctx.assumed) return { started: false, reason: "The side to move is uncertain, so a legal opening line cannot be validated." };
        const Ctor = getChessConstructor();
        const chess = new Ctor();
        if (!chess.load(ctx.fen)) return { started: false, reason: "Current position could not be loaded." };

        const tokens = (Array.isArray(rawMoves) ? rawMoves : []).slice(0, 10);
        const validateLine = rawLine => {
            const branchChess = new Ctor();
            if (!branchChess.load(ctx.fen)) return [];
            const validated = [];
            for (const token of (Array.isArray(rawLine) ? rawLine : []).slice(0, 10)) {
                const text = String(token || "").trim();
                if (!text) break;
                const normalized = text.replace(/[+#?!]+$/g, "").replace(/0/g, "O");
                const move = branchChess.moves({ verbose: true }).find(item =>
                    item.san.replace(/[+#?!]+$/g, "") === normalized ||
                    `${item.from}${item.to}${item.promotion || ""}`.toLowerCase() === text.toLowerCase()
                );
                if (!move) break;
                const side = branchChess.fen().split(" ")[1];
                branchChess.move(move.san);
                validated.push({ san: move.san, uci: move.from + move.to + (move.promotion || ""), from: move.from, to: move.to, side });
            }
            return validated;
        };
        let line = validateLine(tokens);
        if (line.length < 2 && !line[0]?.san.endsWith("#")) return { started: false, reason: "Could not validate at least one move and one likely reply from this position." };
        const stoppedAt = line.length < tokens.length ? String(tokens[line.length] || "") : "";
        if (coach.learningPlan?.refreshTimer) clearTimeout(coach.learningPlan.refreshTimer);
        coach.learningPlan = {
            targets,
            playerColor: ctx.userColor,
            name: String(name || "Opening plan").trim().slice(0, 48) || "Opening plan",
            basePly: state.moves.length,
            seedBasePly: state.moves.length,
            seedLine: line.slice(),
            observedPly: state.moves.length,
            cursor: 0,
            line,
            mode: "opening",
            completed: false,
            pending: false,
            revision: 0,
            retryCount: 0,
            refreshTimer: null,
            announceTimer: null,
            positionFen: ctx.fen,
            lastAnnouncedPly: null,
            arrowGuidanceAnnounced: false,
            engineUpdateExplained: false
        };
        drawLearningPlanArrows(ctx);
        const shown = line.slice(0, 2).map(move => ({ side: move.side, san: move.san }));
        return {
            started: true,
            name: coach.learningPlan.name,
            validatedPlies: line.length,
            nextMoves: shown,
            opponentMovesAreLikelyNotForced: true,
            ...(stoppedAt ? { lineStoppedAt: stoppedAt } : {})
        };
    }

    // ---- engine analysis for the coach (cached, prefetched, quiet) ----

    // Stockfish does the chess thinking. Gemini only explains. The result is
    // cached per position and prefetched after every move, so by the time a
    // question is asked the answer is usually already there.
    const coachCache = new Map();
    const coachInflight = new Map();
    let coachPrefetchTimer = null;

    const cacheKey = fen => fen.split(" ").slice(0, 4).join(" ");

    function coachMovetime() {
        return Math.min(900, Math.max(300, getProfile().movetime || 700));
    }

    async function coachAnalyze(fen) {
        const key = cacheKey(fen);
        if (coachCache.has(key)) return coachCache.get(key);
        if (coachInflight.has(key)) return coachInflight.get(key);
        const run = auxiliarySearch("interactive", fen, {multiPV:3, movetime:coachMovetime()})
            .then(result => {
                if (!result.lines.length) return null;
                const entry = {fen, lines:result.lines, bestMove:result.bestMove, at:Date.now()};
                if (result.lines[0].depth >= 6 || result.info?.scoreType === "mate") {
                    coachCache.set(key, entry);
                    if (coachCache.size > 24) coachCache.delete(coachCache.keys().next().value);
                }
                return entry;
            }).catch(error => {
                if (!state.closed) log("Coach analysis failed: " + error.message, "error");
                return null;
            }).finally(() => coachInflight.delete(key));
        coachInflight.set(key, run);
        return run;
    }

    function scheduleCoachPrefetch() {
        if ((!coach.apiKey && !coach.groqApiKey) || state.closed || !auxiliaryWorkers.has("interactive")) return;

        clearTimeout(coachPrefetchTimer);

        coachPrefetchTimer = setTimeout(async () => {
            try {
                if (coach.busy || coachInflight.size) return;

                const ctx = getLiveContext();
                if (!ctx || ctx.assumed) return;

                await coachAnalyze(ctx.fen);
            } catch { /* background work must never throw */ }
        }, 900);
    }

    // Start loading Stockfish quietly the first time the coach is used, so the
    // first question does not have to wait for the download.
    function prewarmEngine() {
        if (coach.prewarmTried || (!coach.apiKey && !coach.groqApiKey)) return;
        const ctx = getLiveContext();
        if (!ctx || ctx.assumed) return;
        coach.prewarmTried = true;
        coachAnalyze(ctx.fen);
    }

    // ---- context text ------------------------------------------

    function describeEngine(ctx, analysis) {
        if (!analysis || !analysis.lines.length) {
            return ["ENGINE: no engine data for this position, so do not state evaluations."];
        }

        const sign = ctx.userColor === "w" ? 1 : -1;

        const format = line => {
            const e = line.evaluation;
            if (!e) return "?";

            if (e.mate !== undefined) {
                const mate = sign * e.mate;
                return mate > 0
                    ? `mate in ${Math.abs(e.mate)} for the player`
                    : `the player gets mated in ${Math.abs(e.mate)}`;
            }

            const value = sign * e.pawns;
            return (value >= 0 ? "+" : "") + value.toFixed(2);
        };

        const out = [
            `ENGINE (Stockfish, depth ${analysis.lines[0].depth}). Scores are from the PLAYER's view: + means the player is better. ` +
            (ctx.sideToMove === ctx.userColor
                ? "It is the player's move, so these are the player's best options:"
                : "It is the OPPONENT's move, so these are the opponent's likely moves:")
        ];

        analysis.lines.slice(0, 3).forEach((line, index) => {
            let moves = [];

            try {
                moves = pvToSan(ctx.fen, line.pv, 5);
            } catch { /* fall back to UCI below */ }

            out.push(
                `${index + 1}. ${(moves.length ? moves : line.pv.slice(0, 5)).join(" ")}  (${format(line)})`
            );
        });

        return out;
    }

    function describeLastMove(ctx, analysis) {
        const last = state.moves[state.moves.length - 1];

        if (!last || !last.fenBefore || !analysis || !analysis.lines.length) {
            return null;
        }

        const previous = coachCache.get(cacheKey(last.fenBefore));
        if (!previous || !previous.lines.length) return null;

        const before = moverPerspective(previous.lines[0].evaluation, last.color);
        const after = moverPerspective(analysis.lines[0].evaluation, last.color);

        if (before === null || after === null) return null;

        const loss = Math.max(0, (before - after) / 100);
        const verdict = classifyMove(loss);
        const mine = (last.color === "white") === (ctx.userColor === "w");

        let preferred = "";

        try {
            const san = pvToSan(last.fenBefore, previous.lines[0].pv, 1)[0];
            if (san && san !== last.san) preferred = `; the engine preferred ${san}`;
        } catch { /* ignore */ }

        return `Last move: ${mine ? "the PLAYER's" : "the OPPONENT's"} ${last.san}. ` +
            `Engine verdict: ${verdict === "normal" ? "fine" : verdict} ` +
            `(cost about ${loss.toFixed(1)} pawns)${preferred}.`;
    }

    function buildContextBlock(ctx, analysis) {
        if (!ctx) {
            return "[LIVE GAME CONTEXT]\nNo chess board was found on this page.\n[END CONTEXT]";
        }

        const last = state.moves[state.moves.length - 1];
        const material = materialCount(ctx.data.pieces);
        const mine = material[ctx.userColor];
        const theirs = material[ctx.userColor === "w" ? "b" : "w"];
        const diff = mine - theirs;

        const status = [];

        try {
            const chess = new (getChessConstructor())();

            if (chess.load(ctx.fen)) {
                const side = ctx.sideToMove === "w" ? "White" : "Black";

                if (chess.in_checkmate()) status.push(`${side} is CHECKMATED`);
                else if (chess.in_stalemate()) status.push("STALEMATE");
                else if (chess.in_check()) status.push(`${side} is in check`);
            }
        } catch { /* ignore */ }

        const threats = describeThreats(ctx);
        const lastMove = describeLastMove(ctx, analysis);

        const lines = [
            "[LIVE GAME CONTEXT]",
            `Player's colour: ${ctx.userColor === "w" ? "White" : "Black"} (from board orientation)`,
            `Side to move: ${ctx.sideToMove === "w" ? "White" : "Black"}` +
                (ctx.assumed
                    ? " (ASSUMED: this position is not in the recorded move list)"
                    : ""),
            `FEN: ${ctx.fen}`,
            describePieces(ctx.data.pieces),
            `Phase: ${gamePhase(ctx.data.pieces, state.moves.length)}. ` +
                `Material: ${diff === 0 ? "equal" : diff > 0 ? `player is up ${diff}` : `player is down ${-diff}`}` +
                ` (player ${mine}, opponent ${theirs}).`,
            status.length ? `Status: ${status.join("; ")}` : null,
            `Recent moves: ${state.moves.length ? movesToText(state.moves.slice(-12)) : "(none)"}`,
            lastMove || `Last move: ${last ? `${last.color} ${last.san}` : "(none)"}`,
            ...describeEngine(ctx, analysis),
            threats.length
                ? "Loose pieces:\n" + threats.map(t => "- " + t).join("\n")
                : "Loose pieces: none detected.",
            `Game over: ${state.gameEnded ? "yes" : "no"}`,
            "[END CONTEXT]"
        ];

        return lines.filter(Boolean).join("\n");
    }

    function buildCompactCoachContext(ctx, analysis) {
        if (!ctx) return "No Chess.com board was found.";
        const material = materialCount(ctx.data.pieces);
        const playerMaterial = material[ctx.userColor];
        const opponentMaterial = material[ctx.userColor === "w" ? "b" : "w"];
        const delta = playerMaterial - opponentMaterial;
        const threats = describeThreats(ctx).slice(0, 3);
        const moves = state.moves.slice(-8).map(move => move.san).join(" ") || "none";
        const engine = describeEngine(ctx, analysis).slice(0, 3).join(" ");
        return [
            `FEN: ${ctx.fen}`,
            `Player: ${ctx.userColor === "w" ? "White" : "Black"}; to move: ${ctx.sideToMove === "w" ? "White" : "Black"}${ctx.assumed ? " (assumed)" : ""}.`,
            `Material: ${delta === 0 ? "equal" : delta > 0 ? `player +${delta}` : `player -${-delta}`}.`,
            `Recent moves: ${moves}.`,
            `Last move: ${state.moves.at(-1)?.san || "none"}.`,
            `Threats: ${threats.length ? threats.join("; ") : "none detected"}.`,
            engine
        ].join("\n");
    }

    async function compareCandidateMoves(ctx, rawMoves) {
        if (!ctx) return { compared: false, reason: "No current board." };
        if (ctx.sideToMove !== ctx.userColor) return { compared: false, reason: "It is not the player's turn." };


        const inputs = [...new Set((Array.isArray(rawMoves) ? rawMoves : [])
            .map(value => String(value || "").trim()).filter(Boolean))].slice(0, 3);
        if (inputs.length < 2) return { compared: false, reason: "Provide two or three candidate moves." };

        const Ctor = getChessConstructor();
        const results = [];
        for (const input of inputs) {
            const chess = new Ctor();
            if (!chess.load(ctx.fen)) return { compared: false, reason: "Current position could not be loaded." };

            const legal = chess.moves({ verbose: true });
            const normalized = input.replace(/[+#?!]+$/g, "").replace(/0/g, "O");
            const move = legal.find(item =>
                item.san.replace(/[+#?!]+$/g, "") === normalized ||
                `${item.from}${item.to}${item.promotion || ""}`.toLowerCase() === input.toLowerCase()
            );
            if (!move) {
                results.push({ move: input, legal: false });
                continue;
            }

            chess.move(move.san);
            const afterFen = chess.fen();
            const result = await coachAnalyze(afterFen, { loadEngine: true });
            const info = result?.lines?.[0];
            if (!info) {
                results.push({ move: move.san, legal: true, evaluated: false });
                continue;
            }

            const score = moverPerspective(
                scoreToWhitePawns(info),
                ctx.userColor === "w" ? "white" : "black"
            );
            const reply = result.bestMove ? pvToSan(afterFen, [result.bestMove], 1)[0] : null;
            results.push({
                move: move.san,
                legal: true,
                score: score === null ? null : Number((score / 100).toFixed(2)),
                opponentBestReply: reply || undefined
            });
        }
        return { perspective: ctx.userColor === "w" ? "White" : "Black", candidates: results };
    }

    function compactGameReview() {
        const analysis = Array.isArray(state.analysis) ? state.analysis : [];
        if (state.engine.analysisRunning) return { ready: false, message: "Game analysis is still running." };
        if (!analysis.length) {
            return { ready: false, message: "Run Analyze entire game first; this tool does not start the long analysis." };
        }

        const ctx = getLiveContext();
        const playerColor = ctx?.userColor === "b" ? "black" : "white";
        const playerMoves = analysis.filter(move => move.color === playerColor && Number.isFinite(move.evaluationLoss));
        const counts = { blunders: 0, mistakes: 0, inaccuracies: 0 };
        for (const move of playerMoves) {
            if (move.classification === "blunder") counts.blunders++;
            else if (move.classification === "mistake") counts.mistakes++;
            else if (move.classification === "inaccuracy") counts.inaccuracies++;
        }

        const keyMoments = playerMoves
            .filter(isReviewError)
            .sort((a, b) => b.chanceLoss - a.chanceLoss)
            .slice(0, 3)
            .map(move => ({
                move: `${move.moveNumber}${playerColor === "white" ? "." : "..."}${move.san}`,
                grade: move.classification,
                lostPawns: Number(move.evaluationLoss.toFixed(1)),
                strongerMove: move.bestMove && move.fenBefore
                    ? pvToSan(move.fenBefore, [move.bestMove], 1)[0] || undefined
                    : undefined
            }));
        return {
            ready: true,
            gameComplete: state.gameEnded,
            analyzedPlies: analysis.length,
            totalPlies: state.moves.length,
            counts,
            keyMoments
        };
    }

    async function runCoachTool(name, args = {}, ctx, analysis, userQuestion) {
        if (!coachFunctionsForQuestion(userQuestion).has(name)) {
            return { error: "This function is not enabled for the current request." };
        }
        // Providers can occasionally emit a tool call even when it was not offered.
        // Enforce the memory intent gate again before logging or touching storage.
        if (name === "update_coach_memory" &&
            !(explicitlyAskedToRemember(userQuestion) || explicitlyAskedToForget(userQuestion))) {
            return { saved: false, reason: "No explicit memory request or ongoing learning goal was stated." };
        }
        coachLog("system", `Function call: ${name}`);

        if (name === "get_position_context") {
            return ctx ? { context: buildContextBlock(ctx, analysis) } : { available: false, message: "No chessboard was found." };
        }
        if (name === "get_engine_analysis") {
            return { lines: ctx ? describeEngine(ctx, analysis) : ["No current board/engine analysis."] };
        }
        if (name === "get_recent_moves") {
            const count = Math.max(1, Math.min(12, Number(args.count) || 8));
            return { moves: state.moves.slice(-count).map(move => ({ ply: move.ply, color: move.color, san: move.san })) };
        }
        if (name === "clarify_coaching_goal") {
            const recognized = String(args.recognized || userQuestion || "").trim().slice(0, 100);
            const interpretation = String(args.interpretation || "").trim().slice(0, 100);
            const candidates = (Array.isArray(args.candidates) ? args.candidates : [])
                .map(value => String(value || "").trim().slice(0, 80))
                .filter(Boolean).slice(0, 3);
            const question = String(args.question || "").trim().slice(0, 260);
            if (!question || (!interpretation && !candidates.length)) {
                return { requested: false, reason: "Provide a clear interpretation or candidate choices." };
            }
            coach.pendingSetupClarification = { recognized, interpretation, candidates, question, time: Date.now() };
            coach.awaitingTypedConfirmation = true;
            return { requested: true };
        }
        if (name === "set_opening_plan") {
            checkLessonPosition(ctx);
            const requestedName = coach.confirmedSetupGoal || args.name;
            if (!args.mode || args.mode === "opening") return setOpeningPlan(ctx, requestedName, args.moves);
            if (!["targets", "game"].includes(args.mode)) return { error: "Unknown guidance mode." };
            const targets = args.mode === "targets" ? validateTargets(args.targets) : [];
            const chess = new (getChessConstructor())();
            if (targets.length && chess.load(ctx.fen) && !chess.in_check() &&
                ctx.sideToMove === ctx.userColor && goalProgress(chess, ctx.userColor, targets).every(t => t.fraction === 1)) {
                return { error: "Those targets are already satisfied. Choose a meaningful improvement from this position." };
            }
            const line = selectStockfishLearningLine(ctx, analysis, { targets, diverged: true });
            if (!line?.length) return { error: "No verified Stockfish line is available for this board." };
            return setOpeningPlan(ctx, requestedName, line.map(move => move.san), targets);
        }
        if (name === "compare_candidate_moves") {
            return await compareCandidateMoves(ctx, args.moves);
        }
        if (name === "get_game_review") {
            return compactGameReview();
        }
        if (name === "search_coach_memory") {
            const found = searchCoachMemory(String(args.query || ""), 3);
            return { memories: found.map(({ category, content, tags, evidenceCount }) => ({ category, content, tags, evidenceCount })) };
        }
        if (name === "search_opening_memory") {
            const found = searchCoachMemory(String(args.query || ""), 2, "opening");
            return { openingNotes: found.map(({ content, tags }) => ({ content, tags })) };
        }
        if (name === "update_coach_memory") {
            return updateCoachMemory(args, userQuestion);
        }
        if (name === "draw_board_arrow") {
            if (!ctx) return { drawn: false, reason: "No board found." };
            if (!validSquare(args.from) || !validSquare(args.to)) return { drawn: false, reason: "Invalid square." };
            const from = normSquare(args.from), to = normSquare(args.to);
            const colorName = ["green", "blue", "red"].includes(String(args.color).toLowerCase()) ? String(args.color).toLowerCase() : "green";
            const color = COACH_COLORS[colorName];
            if (!coach.arrows.some(arrow => arrow.from === from && arrow.to === to)) {
                coach.arrows.push({ from, to, color });
                coach.arrows = coach.arrows.slice(-6);
            }
            coach.placement = ctx.placement;
            annotationsChanged(ctx.placement);
            return { drawn: true, from, to, color: colorName };
        }
        if (name === "highlight_board_square") {
            if (!ctx) return { highlighted: false, reason: "No board found." };
            if (!validSquare(args.square)) return { highlighted: false, reason: "Invalid square." };
            const square = normSquare(args.square);
            const colorName = ["red", "green", "yellow"].includes(String(args.color).toLowerCase()) ? String(args.color).toLowerCase() : "yellow";
            const color = COACH_COLORS[colorName];
            if (!coach.squares.some(item => item.square === square)) {
                coach.squares.push({ square, color, label: String(args.label || "").slice(0, 10) });
                coach.squares = coach.squares.slice(-8);
            }
            coach.placement = ctx.placement;
            annotationsChanged(ctx.placement);
            return { highlighted: true, square, color: colorName };
        }
        return { error: `Unknown tool: ${name}` };
    }

    function safeToolResult(value) {
        const text = JSON.stringify(value);
        return text.length > 5000 ? text.slice(0, 5000) + "…" : text;
    }

    // ---- drawing -----------------------------------------------

    // Matches moves written in standard notation inside the coach's reply.
    const SAN_RE =
        /(?<![\w])(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)[+#]?(?![\w])/g;

    // Safety net: moves the reply names that are legal right now, so a move
    // the model talked about is drawn even if it forgot the arrow. A bare
    // pawn square such as "e4" is only treated as a move when the engine
    // actually suggests it, since it is usually just a square.
    function movesMentioned(text, ctx, analysis) {
        if (!text || !ctx) return [];

        let legal;

        try {
            const chess = new (getChessConstructor())();
            if (!chess.load(ctx.fen)) return [];
            legal = chess.moves({ verbose: true });
        } catch {
            return [];
        }

        const engineFirst = new Set(
            ((analysis && analysis.lines) || [])
                .map(line => line.pv && line.pv[0])
                .filter(Boolean)
        );

        const found = [];

        for (const match of String(text).matchAll(SAN_RE)) {
            const token = match[0].replace(/[+#]$/, "");
            const move = legal.find(m => m.san.replace(/[+#]$/, "") === token);

            if (!move) continue;

            const uci = move.from + move.to + (move.promotion || "");

            if (move.piece === "p" && !move.captured && !engineFirst.has(uci)) continue;
            if (found.some(f => f.from === move.from && f.to === move.to)) continue;

            found.push({ from: move.from, to: move.to });
        }

        return found;
    }

    function applyCoachDrawing(draw, replyText, ctx, analysis) {
        if (!ctx) return { arrows: 0, highlights: 0, added: 0 };

        const arrows = [];
        const plan = coach.learningPlan;
        const plannedArrowKeys = plan && !plan.completed
            ? new Set(plan.line.slice(plan.cursor, plan.cursor + 2).map(move => `${move.from}${move.to}`))
            : null;

        for (const item of (Array.isArray(draw?.arrows) ? draw.arrows : [])) {
            if (!item || !validSquare(item.from) || !validSquare(item.to)) continue;

            const from = normSquare(item.from);
            const to = normSquare(item.to);

            // During an opening lesson, only draw the validated next moves;
            // future arrows on today's board could point from wrong squares.
            if (plannedArrowKeys && !plannedArrowKeys.has(`${from}${to}`)) continue;

            if (from === to || arrows.some(a => a.from === from && a.to === to)) continue;

            arrows.push({ from, to, color: coachColor(item.color, "green") });
        }

        const modelArrows = arrows.length;

        // Draw any named move the model did not.
        for (const extra of movesMentioned(replyText, ctx, analysis)) {
            if (arrows.some(a => a.from === extra.from && a.to === extra.to)) continue;

            const hasGreen = arrows.some(a => a.color === COACH_COLORS.green);

            arrows.push({
                from: extra.from,
                to: extra.to,
                color: hasGreen ? COACH_COLORS.blue : COACH_COLORS.green
            });
        }

        const highlights = [];

        for (const item of (Array.isArray(draw?.highlights) ? draw.highlights : [])) {
            if (!item || !validSquare(item.square)) continue;

            const square = normSquare(item.square);
            if (highlights.some(h => h.square === square)) continue;

            highlights.push({
                square,
                color: coachColor(item.color, "yellow"),
                label: item.label ? String(item.label).slice(0, 10) : ""
            });
        }

        let dots = [];

        if (validSquare(draw?.show_moves_from)) {
            const square = normSquare(draw.show_moves_from);
            const piece = ctx.data.pieces[square];

            if (piece) {
                dots = legalMovesFor(ctx.fen, square, piece[0]).map(move => ({
                    square: move.to,
                    capture: move.capture,
                    color: COACH_COLORS.blue
                }));

                if (!highlights.some(h => h.square === square)) {
                    highlights.push({ square, color: COACH_COLORS.yellow, label: "" });
                }
            }
        }

        const newArrows = arrows.filter(arrow =>
            !coach.arrows.some(existing => existing.from === arrow.from && existing.to === arrow.to)
        );
        coach.arrows.push(...newArrows.slice(0, 6));
        coach.squares.push(...highlights.slice(0, 8));
        coach.dots = dots;

        if (arrows.length || highlights.length || dots.length) {
            annotationsChanged(ctx.placement);
        }

        return {
            arrows: Math.min(arrows.length, 6),
            highlights: Math.min(highlights.length, 8),
            added: arrows.length - modelArrows
        };
    }

    // ------------------------------------------------------------
    // Gemini: key, model list, requests
    // ------------------------------------------------------------

    function loadApiKey() {
        try {
            coach.apiKey = typeof GM_getValue === "function"
                ? String(GM_getValue(GEMINI_KEY_STORAGE, "") || "")
                : "";
        } catch {
            coach.apiKey = "";
        }
    }

    function saveApiKey(value) {
        coach.apiKey = value;

        try {
            if (typeof GM_setValue === "function") {
                GM_setValue(GEMINI_KEY_STORAGE, value);
            }
        } catch (error) {
            log("Could not save API key: " + error.message, "error");
        }
    }

    function loadGroqApiKey() {
        try {
            coach.groqApiKey = typeof GM_getValue === "function"
                ? String(GM_getValue(GROQ_KEY_STORAGE, "") || "")
                : "";
        } catch { coach.groqApiKey = ""; }
    }

    function saveGroqApiKey(value) {
        coach.groqApiKey = String(value || "").trim();
        try {
            if (typeof GM_setValue === "function") GM_setValue(GROQ_KEY_STORAGE, coach.groqApiKey);
        } catch (error) { log("Could not save Groq API key: " + error.message, "error"); }
        updateGroqKeyStatus();
        updateCoachUI();
    }

    function loadCoachMemory() {
        try {
            const value = typeof GM_getValue === "function"
                ? GM_getValue(COACH_MEMORY_STORAGE, [])
                : [];
            return Array.isArray(value) ? value.filter(item => item && typeof item.content === "string") : [];
        } catch { return []; }
    }

    function saveCoachMemory(items) {
        if (typeof GM_setValue === "function") GM_setValue(COACH_MEMORY_STORAGE, items.slice(-50));
        updateCoachMemoryStatus();
    }

    function coachMemoryTerms(text) {
        const stop = new Set(["the", "and", "for", "you", "your", "with", "that", "this", "what", "how", "are", "was", "were", "about", "from", "have", "want", "remember", "please", "coach"]);
        return new Set((String(text).toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(word => !stop.has(word)));
    }

    function searchCoachMemory(query, limit = 3, category = "") {
        const wanted = coachMemoryTerms(query);
        return loadCoachMemory().map((item, index) => {
            const haystack = coachMemoryTerms(`${item.category} ${item.content} ${(item.tags || []).join(" ")}`);
            let score = 0;
            for (const word of wanted) if (haystack.has(word)) score++;
            return { ...item, score, index };
        }).filter(item => item.score > 0 && (!category || item.category === category))
            .sort((a, b) => b.score - a.score || b.index - a.index)
            .slice(0, Math.max(1, Math.min(5, limit)));
    }

    function explicitlyAskedToRemember(question) {
        const text = String(question || "").trim();
        if (/\b(?:don't|do not|never)\s+(?:remember|save|keep in mind|note)\b/i.test(text)) return false;
        if (/^(?:should|could|would|can|do)\s+i\s+(?:remember|save|keep in mind|note)\b/i.test(text)) return false;
        return /\b(?:remember|save|keep in mind|note that)\b/i.test(text) ||
            /\b(?:i prefer|i struggle with|my goal(?: is| to)|i(?:'m| am) trying to|i want to (?:learn|study|practice|improve|work on|focus on|earn|get better at))\b/i.test(text) ||
            /\bi want to play\b.{0,50}\b(?:gambit|opening|variation|italian|sicilian|ruy lopez|london system|caro.?kann|french defense|scandinavian)\b/i.test(text);
    }

    function explicitlyAskedToForget(question) {
        return /\b(forget|delete|remove|erase)\b.{0,50}\b(memory|memories|preference|goal|fact|that)\b/i.test(question);
    }

    function updateCoachMemory({ action, category = "other", content = "", tags = [], query = "" }, userQuestion) {
        const items = loadCoachMemory();
        if (action === "save") {
            if (!explicitlyAskedToRemember(userQuestion)) {
                return { saved: false, reason: "Memory saves require an explicit remember/preference/goal request from the player." };
            }
            // Persist the player's own words to avoid turning a model paraphrase into a claimed fact.
            const playerText = String(userQuestion).trim().slice(0, 240);
            const validCategories = new Set(["preference", "goal", "opening", "learning_pattern", "other"]);
            const safeCategory = validCategories.has(category) ? category : "other";
            const cleanTags = (Array.isArray(tags) ? tags : [])
                .map(tag => String(tag).toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 24))
                .filter(Boolean);
            const safeTags = [...new Set([safeCategory, ...cleanTags])].slice(0, 8);
            const existing = items.find(item => item.category === safeCategory && item.content.toLowerCase() === playerText.toLowerCase());
            if (existing) {
                existing.updatedAt = new Date().toISOString();
                saveCoachMemory(items);
                return { saved: true, updated: true, memory: existing };
            }
            const memory = {
                id: newId(), category: safeCategory, content: playerText,
                tags: safeTags, confidence: 1, evidenceCount: 1,
                source: "explicit_player_statement", createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };
            saveCoachMemory([...items, memory]);
            return { saved: true, memory };
        }
        if (action === "remove") {
            if (!explicitlyAskedToForget(userQuestion)) {
                return { removed: false, reason: "Memory removal requires an explicit forget/delete request from the player." };
            }
            const matches = searchCoachMemory(query || content, 1);
            if (!matches.length) return { removed: false, reason: "No matching saved memory was found." };
            const target = matches[0];
            saveCoachMemory(items.filter(item => item.id !== target.id));
            return { removed: true, memory: target.content };
        }
        return { error: "Unsupported memory action." };
    }

    function updateGroqKeyStatus(message = "") {
        const el = $("#wcr-groq-key-status");
        if (!el) return;
        el.textContent = message || (coach.groqApiKey
            ? `Groq key saved in this extension (ends in ${coach.groqApiKey.slice(-4)}).`
            : "No Groq key saved.");
    }

    function updateCoachMemoryStatus() {
        const el = $("#wcr-memory-status");
        if (!el) return;
        const count = loadCoachMemory().length;
        el.textContent = count
            ? `${count} saved player ${count === 1 ? "memory" : "memories"}. Stored in this extension's local storage.`
            : "No saved player memories.";
    }

    function geminiModelName() {
        return String(state.settings.geminiModel || DEFAULT_GEMINI_MODEL)
            .trim()
            .replace(/^models\//, "");
    }

    function setCoachModel(id) {
        state.settings.geminiModel = id;
        saveSettings();

        const label = $("#wcr-coach-model-label");
        if (label) label.textContent = id;

        const select = $("#wcr-gemini-model");
        if (select && select.value !== id) select.value = id;
    }

    // ---- live model list ---------------------------------------

    function parseModelVersion(id) {
        const match = id.match(/^gemini-(\d+)(?:\.(\d+))?-/);
        return match ? [Number(match[1]), Number(match[2] || 0)] : null;
    }

    // Keep only current, non-deprecated chat models that support generateContent.
    function isUsableChatModel(model) {
        const id = String(model.name || "").replace(/^models\//, "");
        const version = parseModelVersion(id);

        if (!version || version[0] < 3) return false;
        if (GEMINI_EXCLUDE.test(id)) return false;
        if (GEMINI_LEGACY.has(id)) return false;

        const methods = model.supportedGenerationMethods;

        if (Array.isArray(methods) && !methods.includes("generateContent")) {
            return false;
        }

        return true;
    }

    function toModelEntry(model) {
        const id = String(model.name).replace(/^models\//, "");
        const preview = /preview|exp/i.test(id);

        let label = model.displayName || id;
        if (preview && !/preview/i.test(label)) label += " (preview)";

        const tier = modelTier(id);
        const note = ["fastest", "fast", "slower"][tier];

        if (!/\(.*(fast|slower)/i.test(label)) label += ` (${note})`;

        return { id, label, preview };
    }

    // 0 = Flash-Lite (fastest), 1 = Flash, 2 = Pro / larger models.
    function modelTier(id) {
        if (/flash-lite/i.test(id)) return 0;
        if (/flash/i.test(id)) return 1;
        return 2;
    }

    function sortModels(models) {
        return models.sort((a, b) => {
            const va = parseModelVersion(a.id) || [0, 0];
            const vb = parseModelVersion(b.id) || [0, 0];

            return modelTier(a.id) - modelTier(b.id) ||
                vb[0] - va[0] ||
                vb[1] - va[1] ||
                Number(a.preview) - Number(b.preview) ||
                a.id.localeCompare(b.id);
        });
    }

    async function fetchLiveModels() {
        const found = [];
        let token = "";

        for (let page = 0; page < 5; page++) {
            const url =
                `${GEMINI_BASE}/models?pageSize=200` +
                (token ? `&pageToken=${encodeURIComponent(token)}` : "");

            const text = await gmFetch(url, {
                "x-goog-api-key": coach.apiKey
            });

            const json = JSON.parse(text);
            found.push(...(json.models || []));

            token = json.nextPageToken || "";
            if (!token) break;
        }

        const seen = new Set();

        return sortModels(
            found
                .filter(isUsableChatModel)
                .map(toModelEntry)
                .filter(entry => !seen.has(entry.id) && seen.add(entry.id))
        );
    }

    function setModelNote(text) {
        const note = $("#wcr-model-note");
        if (note) note.textContent = text;
    }

    function populateModelSelect() {
        const select = $("#wcr-gemini-model");
        if (!select) return;

        select.replaceChildren();

        const current = geminiModelName();
        const list = coach.models.some(m => m.id === current)
            ? coach.models
            : [{ id: current, label: `${current} (saved)` }, ...coach.models];

        for (const model of list) {
            const option = document.createElement("option");
            option.value = model.id;
            option.textContent = model.label;
            select.appendChild(option);
        }

        select.value = current;
        const writer = $("#wcr-review-writer");
        const chosen = state.settings.reviewWriter;
        writer.replaceChildren(new Option("Coach default",""), new Option("Engine only","local"),
            new Option("Groq · Qwen","groq"), ...list.map(model => new Option(model.label,model.id)));
        if (chosen && !Array.from(writer.options).some(o => o.value === chosen))
            writer.add(new Option(chosen + " (saved)",chosen));
        writer.value = chosen;

        const label = $("#wcr-coach-model-label");
        if (label) label.textContent = current;
    }

    async function refreshModels() {
        if (!coach.apiKey) {
            coach.models = GEMINI_FALLBACK_MODELS.map(m => ({ ...m }));
            coach.modelsSource = "builtin";
            populateModelSelect();
            setModelNote("Built-in list. Save an API key to load the live list.");
            return;
        }

        setModelNote("Loading models...");

        try {
            const live = await fetchLiveModels();

            if (!live.length) throw new Error("no usable chat models returned");

            coach.models = live;
            coach.modelsSource = "live";

            const current = geminiModelName();

            // A saved model that Google no longer serves is the classic
            // cause of "it stopped working": switch automatically.
            if (!live.some(m => m.id === current)) {
                // Prefer a fast everyday model over simply "newest".
                const preferred = [DEFAULT_GEMINI_MODEL, "gemini-3.6-flash", "gemini-3.8-flash"];
                const next =
                    preferred.map(id => live.find(m => m.id === id)).find(Boolean) ||
                    live.find(m => !m.preview && !/pro/i.test(m.id)) ||
                    live[0];

                log(`Model ${current} is not available anymore. Switched to ${next.id}.`);
                coachLog("system", `${current} is no longer available. Switched to ${next.id}.`);

                setCoachModel(next.id);
            }

            populateModelSelect();
            setModelNote(`Live list from your API key · ${live.length} models`);
        } catch (error) {
            coach.models = GEMINI_FALLBACK_MODELS.map(m => ({ ...m }));
            coach.modelsSource = "builtin";
            populateModelSelect();

            const detail = error.status === 400 || error.status === 403
                ? "API key was rejected"
                : error.message;

            setModelNote(`Couldn't load the live list (${detail}). Using the built-in list.`);
            log("Model list failed: " + error.message, "error");
        }
    }

    // ---- request ------------------------------------------------

    // Per Google's error docs: back off and retry on 429 (rate limit),
    // 500 and 503. A daily quota cannot be fixed by waiting, so it is not
    // retried.
    const RETRY_STATUSES = new Set([500, 502, 503, 504]);
    const RETRY_DELAYS = [1500, 4000, 9000];
    const MAX_AUTO_WAIT_MS = 20000;

    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    // Gemini reports a suggested wait in error.details (RetryInfo) or in text.
    function retryDelayFromError(json) {
        const details = json?.error?.details;

        if (Array.isArray(details)) {
            for (const item of details) {
                const match = String(item?.retryDelay || "").match(/^([\d.]+)s$/);
                if (match) return Math.ceil(Number(match[1]) * 1000);
            }
        }

        const match = String(json?.error?.message || "").match(/retry in ([\d.]+)\s*s/i);
        return match ? Math.ceil(Number(match[1]) * 1000) : null;
    }

    // ---- streaming (Server-Sent Events) -------------------------

    // The complete "data:" events found in an SSE body so far.
    function sseEvents(text, final) {
        const blocks = String(text || "").split(/\r?\n\r?\n/);
        const complete = final ? blocks : blocks.slice(0, -1);
        const events = [];

        for (const block of complete) {
            const data = block
                .split(/\r?\n/)
                .filter(line => line.startsWith("data:"))
                .map(line => line.slice(5).trim())
                .join("");

            if (!data || data === "[DONE]") continue;

            try { events.push(JSON.parse(data)); } catch { /* partial */ }
        }

        return events;
    }

    function textFromChunks(chunks) {
        let text = "";

        for (const chunk of chunks) {
            for (const part of (chunk?.candidates?.[0]?.content?.parts || [])) {
                if (typeof part.text === "string" && !part.thought) text += part.text;
            }
        }

        return text;
    }

    // Fold streamed chunks into one ordinary generateContent response.
    function mergeChunks(chunks) {
        const merged = {
            candidates: [{ content: { role: "model", parts: [] }, finishReason: "" }],
            promptFeedback: null,
            usageMetadata: null
        };

        const candidate = merged.candidates[0];

        for (const chunk of chunks) {
            if (!chunk) continue;
            if (chunk.promptFeedback) merged.promptFeedback = chunk.promptFeedback;
            if (chunk.usageMetadata) merged.usageMetadata = chunk.usageMetadata;

            const source = chunk.candidates && chunk.candidates[0];
            if (!source) continue;

            if (source.finishReason) candidate.finishReason = source.finishReason;

            for (const part of (source.content?.parts || [])) {
                const parts = candidate.content.parts;
                const last = parts[parts.length - 1];

                if (
                    typeof part.text === "string" &&
                    last &&
                    typeof last.text === "string" &&
                    Boolean(last.thought) === Boolean(part.thought)
                ) {
                    last.text += part.text;
                } else {
                    parts.push({ ...part });
                }
            }
        }

        return merged;
    }

    const JSON_CONFIG_ERROR =
        /responseJsonSchema|responseSchema|responseMimeType|responseFormat|response_json_schema|response_mime_type|response_format|schema|mime|json payload|unknown name/i;

    // buildBody({ level, jsonMode }) makes the request body, so retries can
    // change the thinking level or JSON mode the model accepts. When onText is
    // given the reply is streamed and onText(fullTextSoFar) is called as it
    // grows.
    async function geminiGenerate(
        buildBody,
        onText,
        ctl = { attempt: 0, recovered: false, thinkTries: 0, jsonTries: 0, fastFallback: false }
    ) {
        if (!coach.apiKey) {
            throw new Error("Add your Gemini API key in Config first.");
        }

        const model = ctl.reviewModel || geminiModelName();
        const level = coach.thinking.has(model)
            ? coach.thinking.get(model)
            : defaultThinkingLevel(model);
        const jsonMode = coach.jsonMode.has(model) ? coach.jsonMode.get(model) : 0;

        const body = buildBody({ level, jsonMode });

        const url =
            `${GEMINI_BASE}/models/${encodeURIComponent(model)}:` +
            (onText ? "streamGenerateContent?alt=sse" : "generateContent");

        let streamed = "";

        let response;
        const usageTicket = beginModelRequest("gemini", body);

        try {
            response = await gmPostJson(
                url,
                body,
                { "x-goog-api-key": coach.apiKey },
                onText
                    ? (partial, status) => {
                        if (status < 200 || status >= 300) return;

                        const text = textFromChunks(sseEvents(partial, false));

                        if (text !== streamed) {
                            streamed = text;
                            onText(text);
                        }
                    }
                    : null,
                ctl.reviewModel ? 90000 : ctl.fastFallback ? 25000 : 90000,
                ctl.requestOwner || null
            );
        } catch (error) {
            // Network error or timeout.
            if (error?.aborted || ctl.requestOwner?.aborted) throw error;
            if (ctl.fastFallback) throw error;
            if (ctl.attempt < RETRY_DELAYS.length) {
                const wait = RETRY_DELAYS[ctl.attempt++];
                log(`${error.message} Retrying in ${Math.round(wait / 1000)}s...`);
                await sleep(wait);
                if (ctl.requestOwner?.aborted) {
                    const interrupted = new Error("Request interrupted by the player.");
                    interrupted.aborted = true;
                    throw interrupted;
                }
                return geminiGenerate(buildBody, onText, ctl);
            }

            throw error;
        }

        const status = response.status;

        if (status >= 200 && status < 300) {
            let data = null;

            if (onText) {
                const chunks = sseEvents(response.text, true);
                if (chunks.length) data = mergeChunks(chunks);
            }

            if (!data) {
                try {
                    const json = JSON.parse(response.text);
                    data = Array.isArray(json) ? mergeChunks(json) : json;
                } catch { /* handled below */ }
            }

            if (!data) {
                completeModelRequest(usageTicket, null, null, response.text);
                throw new Error("Gemini returned an unreadable response.");
            }

            completeModelRequest(
                usageTicket,
                data?.usageMetadata?.promptTokenCount,
                data?.usageMetadata?.candidatesTokenCount,
                response.text
            );

            return data;
        }

        let json = null;

        try {
            json = JSON.parse(response.text);
            if (Array.isArray(json)) json = json[0];
        } catch {
            json = null;
        }

        const message =
            json?.error?.message || String(response.text || "").slice(0, 200) || "Unknown error";

        if (ctl.fastFallback && (status === 429 || RETRY_STATUSES.has(status))) {
            const error = new Error(`Gemini is temporarily unavailable (${status}): ${message}`);
            error.status = status;
            throw error;
        }

        // Some models reject a thinking level: minimal -> low -> model default.
        if (status === 400 && /think/i.test(message) && ctl.thinkTries < 2 && level) {
            ctl.thinkTries++;

            const next = level === "minimal" ? "low" : null;
            coach.thinking.set(model, next);

            log(`${model} rejected thinking level "${level}"; trying ${next || "its default"}.`);
            return geminiGenerate(buildBody, onText, ctl);
        }

        // Some models or API versions want JSON output requested differently.
        if (
            status === 400 &&
            !/api key/i.test(message) &&
            JSON_CONFIG_ERROR.test(message) &&
            jsonMode < 3 &&
            ctl.jsonTries < 3
        ) {
            ctl.jsonTries++;
            coach.jsonMode.set(model, jsonMode + 1);

            log(`${model} rejected JSON mode ${jsonMode}; trying mode ${jsonMode + 1}.`);
            return geminiGenerate(buildBody, onText, ctl);
        }

        // Model gone: re-read Google's live list, which switches us to a
        // working model if this one has been retired, then try once more.
        if (status === 404 && !ctl.recovered && !ctl.reviewModel) {
            ctl.recovered = true;
            await refreshModels();

            if (geminiModelName() !== model) {
                return geminiGenerate(buildBody, onText, ctl);
            }
        }

        if (status === 404) {
            throw new Error(
                `The model "${model}" isn't available for your key (it may be retired). ` +
                "Open Coach settings, press Refresh, and pick another model."
            );
        }

        const wait = retryDelayFromError(json);
        const dailyQuota =
            status === 429 &&
            /quota|per day|daily/i.test(message) &&
            wait === null;

        const retryable =
            (RETRY_STATUSES.has(status) || (status === 429 && !dailyQuota)) &&
            ctl.attempt < RETRY_DELAYS.length &&
            (wait === null || wait <= MAX_AUTO_WAIT_MS);

        if (retryable) {
            const delay = wait !== null
                ? wait + 250
                : RETRY_DELAYS[ctl.attempt];

            ctl.attempt++;

            log(`Gemini ${status}: retrying in ${Math.round(delay / 1000)}s (${ctl.attempt}/${RETRY_DELAYS.length}).`);
            coachLog(
                "system",
                status === 429
                    ? `Rate limited. Retrying in ${Math.round(delay / 1000)}s...`
                    : `Gemini is busy. Retrying in ${Math.round(delay / 1000)}s...`
            );

            await sleep(delay);
            return geminiGenerate(buildBody, onText, ctl);
        }

        if (status === 429) {
            throw new Error(
                dailyQuota
                    ? "Your Gemini quota is used up for now. Try a lighter model (Flash-Lite), wait for the reset, or check your plan."
                    : `Gemini is rate limiting this key${wait ? ` (wait about ${Math.ceil(wait / 1000)}s)` : ""}. Try again shortly or use a Flash-Lite model.`
            );
        }

        if (status === 403) {
            throw new Error(
                "Gemini denied access (403). Check that the key is valid, the Generative Language API is enabled for it, and that your plan or region can use this model. " + message
            );
        }

        if (status === 400 && /api key/i.test(message)) {
            throw new Error("Gemini rejected the API key. Check it in Config.");
        }

        if (RETRY_STATUSES.has(status)) {
            throw new Error(`Gemini is overloaded right now (${status}). Try again in a moment.`);
        }

        throw new Error(`Gemini ${status}: ${message}`);
    }

    function geminiToolResponseText(data) {
        return (data?.candidates?.[0]?.content?.parts || [])
            .filter(part => typeof part.text === "string" && !part.thought)
            .map(part => part.text).join("").trim();
    }

    function geminiFunctionCalls(data) {
        return (data?.candidates?.[0]?.content?.parts || [])
            .filter(part => part.functionCall?.name)
            .map(part => part.functionCall);
    }

    function localOpeningPlanTurn(data, usage, toolsUsed, args, result, ctx) {
        const plan = coach.learningPlan;
        const remaining = plan?.line?.slice(plan.cursor) || [];
        const userMoveIndex = remaining.findIndex(move => move.side === ctx?.userColor);
        const idea = String(args.idea || `We'll build the ${result.name} one move at a time.`)
            .trim().replace(/[.!?]+$/, "");
        const milestones = (plan?.targets || []).map(t => {
            const pieces = t.pieces === "pnbrqk" ? "" : " with " + [...t.pieces].map(p => PIECE_NAMES[p]).join("/");
            return t.action + " " + t.count + " of " + t.squares.join(", ") + pieces;
        });
        const guideLine = remaining.slice(0, 5).map(move => move.san).join(" ");
        let instruction;
        if (userMoveIndex === 0) {
            instruction = `Start with ${remaining[0].san}. I'll adjust the plan after their reply.`;
        } else if (userMoveIndex > 0) {
            instruction = `The line expects ${remaining[0].san} from your opponent; then play ${remaining[userMoveIndex].san}. I'll adjust if they choose another move.`;
        } else {
            instruction = "The plan is active; I'll guide your next move as the position develops.";
        }
        const reply = `${idea}. ${milestones.length ? "Goal: " + milestones.join("; ") + ". " : ""}${guideLine ? `The starting line is ${guideLine}; I’ll adapt if they deviate. ` : ""}${instruction}`;
        const arrows = verifyLearningPlanMoves(plan, ctx, 2).map(move => ({
            from: move.from,
            to: move.to,
            color: move.side === ctx?.userColor ? "green" : "blue"
        }));
        return { data, text: JSON.stringify({ reply, arrows, highlights: [] }), usage, toolsUsed };
    }

    function localGoalClarificationTurn(data, usage, toolsUsed, args, result) {
        const pending = coach.pendingSetupClarification || {};
        let reply = String(pending.question || args.question || "I may have misheard the opening or goal. Please type the intended name or goal to confirm it.").trim();
        if (!/\b(?:type|typing|chat)\b/i.test(reply)) reply += " Please confirm or correct it by typing in chat.";
        return { data, text: JSON.stringify({ reply, arrows: [], highlights: [], speak: false }), usage, toolsUsed };
    }

    function captureTextSetupClarification(question, reply) {
        if (!isCoachingPlanRequest(question)) return null;
        const match = String(reply || "").match(/\b(?:did you mean|do you mean|are you referring to)\s+(?:the\s+)?(.+?)(?=[?.!]|$)/i);
        if (!match) return null;
        const candidates = match[1].split(/,\s*|\s+or\s+/i)
            .map(value => value.replace(/\b(?:opening|defense|defence|system|gambit|variation)$/i, "").trim())
            .filter(value => value && !/\b(?:something else|another opening|anything else)\b/i.test(value))
            .slice(0, 3);
        if (!candidates.length) return null;
        const text = String(reply).trim();
        coach.pendingSetupClarification = {
            recognized: String(question || "").slice(0, 100),
            interpretation: candidates.length === 1 ? candidates[0] : "",
            candidates: candidates.length > 1 ? candidates : [],
            question: /\b(?:type|chat)\b/i.test(text) ? text : `${text} Please confirm or correct it by typing in chat.`,
            time: Date.now()
        };
        coach.awaitingTypedConfirmation = true;
        return coach.pendingSetupClarification;
    }

    function coachTurnPolicy(question, options, round) {
        const lesson = isCoachingPlanRequest(question);
        // A rejected lesson tool needs to remain available on the repair turn.
        const planning = lesson && round < 2;
        const names = planning
            ? new Set(options.confirmedGoal ? ["set_opening_plan"] : ["set_opening_plan", "clarify_coaching_goal"])
            : coachFunctionsForQuestion(question);
        return { planning, names };
    }

    function checkLessonPosition(ctx) {
        const live = getLiveContext();
        if (!live || learningFenKey(live.fen) !== learningFenKey(ctx?.fen) || state.gameEnded) {
            const error = new Error("The board changed while the coach was planning. Ask again from the current position.");
            error.positionChanged = true;
            throw error;
        }
    }

    const LESSON_REPAIR = "Start the requested ongoing lesson using set_opening_plan with measurable targets for positional goals, game mode for whole-game coaching or SAN for named openings. If the goal is ambiguous, use clarify_coaching_goal.";
    function incompleteLessonError() {
        const error = new Error("The coach could not start a legal lesson from this position.");
        error.lessonFailed = true;
        return error;
    }

    function recoverLesson(ctx, analysis, question, options, usage, toolsUsed) {
        checkLessonPosition(ctx);
        if (ongoingGameGoal(question) && !wantsCentralPresence(question)) {
            const line = selectStockfishLearningLine(ctx, analysis, { diverged: true });
            const result = setOpeningPlan(ctx, options.goalName || "Finish the game", line?.map(move => move.san));
            if (result.started) return localOpeningPlanTurn({}, usage, toolsUsed, {}, result, ctx);
        }
        throw incompleteLessonError();
    }

    async function geminiCoachTurn(contents, onText, ctx, analysis, question, options = {}) {
        const activeContents = contents.slice();
        const usage = { inputTokens: 0, outputTokens: 0 };
        let toolsUsed = 0;

        for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
            const policy = coachTurnPolicy(question, options, round);
            if (policy.planning) checkLessonPosition(ctx);
            if (round === 2 && isCoachingPlanRequest(question)) return recoverLesson(ctx, analysis, question, options, usage, toolsUsed);
            const data = await geminiGenerate(({ level, jsonMode }) => ({
                systemInstruction: { parts: [{ text: coachSystemPrompt() }] },
                contents: activeContents,
                tools: [{ functionDeclarations: GEMINI_FUNCTIONS.filter(fn => policy.names.has(fn.name)) }],
                toolConfig: { functionCallingConfig: policy.planning
                    ? { mode: "ANY", allowedFunctionNames: [...policy.names] }
                    : { mode: "AUTO" } },
                generationConfig: {
                    ...(level ? { thinkingConfig: { thinkingLevel: level } } : {}),
                    maxOutputTokens: MAX_COACH_OUTPUT_TOKENS,
                    ...jsonConfigFor(jsonMode)
                }
            }), onText, {
                attempt: 0, recovered: false, thinkTries: 0, jsonTries: 0,
                fastFallback: true, requestOwner: coach.activeRequestOwner
            });

            usage.inputTokens += Number(data?.usageMetadata?.promptTokenCount) || 0;
            usage.outputTokens += Number(data?.usageMetadata?.candidatesTokenCount) || 0;
            const calls = geminiFunctionCalls(data);
            if (!calls.length) {
                if (policy.planning) {
                    if (round > 0) return recoverLesson(ctx, analysis, question, options, usage, toolsUsed);
                    activeContents.push({ role: "model", parts: [{ text: geminiToolResponseText(data) || "I need to start the lesson." }] },
                        { role: "user", parts: [{ text: LESSON_REPAIR }] });
                    continue;
                }
                return { data, text: geminiToolResponseText(data) || extractText(data), usage, toolsUsed };
            }
            if (round === MAX_TOOL_ROUNDS) {
                const error = new Error("Gemini reached the coach function-call limit before replying.");
                error.toolsUsed = toolsUsed;
                throw error;
            }

            activeContents.push(data.candidates[0].content);
            const responses = [];
            for (const call of calls) {
                let result;
                if (toolsUsed >= MAX_TOOL_CALLS_PER_ROUND * MAX_TOOL_ROUNDS) {
                    result = { error: "Function-call limit reached for this reply." };
                } else {
                    try { result = await runCoachTool(call.name, call.args || {}, ctx, analysis, question); }
                    catch (error) { result = { error: error.message || "Function failed." }; }
                    toolsUsed++;
                }
                if (call.name === "set_opening_plan" && result?.started) {
                    return localOpeningPlanTurn(data, usage, toolsUsed, call.args || {}, result, ctx);
                }
                if (isCoachingPlanRequest(question) && call.name === "clarify_coaching_goal" && result?.requested) {
                    return localGoalClarificationTurn(data, usage, toolsUsed, call.args || {}, result);
                }
                responses.push({ functionResponse: { name: call.name, response: { result } } });
            }
            activeContents.push({ role: "user", parts: responses });
        }

        throw new Error("Gemini did not return a final coach reply.");
    }

    function groqToolDefinitions(question, round = 0, options = {}) {
        const policy = coachTurnPolicy(question, options, round);
        return COACH_FUNCTIONS.filter(fn => policy.names.has(fn.name)).map(fn => ({
            type: "function",
            function: { name: fn.name, description: fn.description, parameters: fn.parameters }
        }));
    }

    async function groqGenerate(messages, question, round = 0, options = {}) {
        if (!coach.groqApiKey) throw new Error("Add a Groq API key in Config to use fallback.");
        let response;
        const requestBody = {
            model: GROQ_MODEL,
            messages,
            tools: groqToolDefinitions(question, round, options),
            tool_choice: coachTurnPolicy(question, options, round).planning ? "required" : "auto",
            temperature: 0.4,
            max_completion_tokens: MAX_COACH_OUTPUT_TOKENS,
            reasoning_effort: "none"
        };
        const usageTicket = beginModelRequest("groq", requestBody);
        try {
            response = await gmPostJson(
                GROQ_CHAT_URL,
                requestBody,
                { Authorization: `Bearer ${coach.groqApiKey}` },
                null,
                30000,
                coach.activeRequestOwner
            );
        } catch (error) { throw error; }

        let data;
        try { data = JSON.parse(response.text || "{}"); } catch { data = {}; }
        if (response.status < 200 || response.status >= 300) {
            const message = data?.error?.message || String(response.text || "Unknown Groq error").slice(0, 250);
            const error = new Error(`Groq ${response.status}: ${message}`);
            error.status = response.status;
            throw error;
        }
        completeModelRequest(
            usageTicket,
            data?.usage?.prompt_tokens,
            data?.usage?.completion_tokens,
            response.text
        );
        return data;
    }

    async function groqCoachTurn(history, currentPrompt, ctx, analysis, question, options = {}) {
        const messages = [
            { role: "system", content: coachSystemPrompt() },
            ...history.map(item => ({
                role: item.role === "model" ? "assistant" : "user",
                content: (item.parts || []).map(part => part.text || "").join("")
            })),
            { role: "user", content: currentPrompt }
        ];
        const usage = { inputTokens: 0, outputTokens: 0 };
        let toolsUsed = 0;

        for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
            const policy = coachTurnPolicy(question, options, round);
            if (policy.planning) checkLessonPosition(ctx);
            if (round === 2 && isCoachingPlanRequest(question)) return recoverLesson(ctx, analysis, question, options, usage, toolsUsed);
            const data = await groqGenerate(messages, question, round, options);
            usage.inputTokens += Number(data?.usage?.prompt_tokens) || 0;
            usage.outputTokens += Number(data?.usage?.completion_tokens) || 0;
            const message = data?.choices?.[0]?.message || {};
            const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
            if (!calls.length) {
                if (policy.planning) {
                    if (round > 0) return recoverLesson(ctx, analysis, question, options, usage, toolsUsed);
                    messages.push({ role: "assistant", content: message.content || "I need to start the lesson." },
                        { role: "user", content: LESSON_REPAIR });
                    continue;
                }
                return { data, text: String(message.content || "").trim(), usage, toolsUsed };
            }
            if (round === MAX_TOOL_ROUNDS) {
                const error = new Error("Groq reached the coach function-call limit before replying.");
                error.toolsUsed = toolsUsed;
                throw error;
            }

            messages.push(message);
            for (const call of calls.slice(0, MAX_TOOL_CALLS_PER_ROUND)) {
                let result;
                let args = {};
                try {
                    args = typeof call.function?.arguments === "string"
                        ? JSON.parse(call.function.arguments || "{}")
                        : (call.function?.arguments || {});
                    result = await runCoachTool(call.function?.name, args, ctx, analysis, question);
                } catch (error) { result = { error: error.message || "Invalid function arguments." }; }
                toolsUsed++;
                if (call.function?.name === "set_opening_plan" && result?.started) {
                    return localOpeningPlanTurn(data, usage, toolsUsed, args, result, ctx);
                }
                if (isCoachingPlanRequest(question) && call.function?.name === "clarify_coaching_goal" && result?.requested) {
                    return localGoalClarificationTurn(data, usage, toolsUsed, args, result);
                }
                messages.push({
                    role: "tool",
                    tool_call_id: call.id,
                    name: call.function?.name,
                    content: safeToolResult(result)
                });
            }
            for (const skipped of calls.slice(MAX_TOOL_CALLS_PER_ROUND)) {
                messages.push({ role: "tool", tool_call_id: skipped.id, name: skipped.function?.name, content: safeToolResult({ error: "Only four functions may run in one turn." }) });
            }
        }
        throw new Error("Groq did not return a final coach reply.");
    }

    async function requestDeepGameReview(reviewData, requestOwner) {
        const userContent = "Stockfish review data (compact JSON):\n" + JSON.stringify(reviewData);
        let geminiError = null;
        const writer = state.settings.reviewWriter;
        if (writer === "groq" && !coach.groqApiKey) throw Error("Add a Groq key in Config or choose another writer.");
        if (coach.apiKey && writer !== "groq") {
            try {
                const data = await geminiGenerate(({ level }) => ({
                    systemInstruction: { parts: [{ text: DEEP_REVIEW_SYSTEM_PROMPT }] },
                    contents: [{ role: "user", parts: [{ text: userContent }] }],
                    generationConfig: {
                        ...(level ? { thinkingConfig: { thinkingLevel: level } } : {}),
                        temperature: 0.25,
                        maxOutputTokens: DEEP_REVIEW_MAX_OUTPUT_TOKENS
                    }
                }), null, {
                    attempt: 0,
                    recovered: false,
                    thinkTries: 0,
                    jsonTries: 0,
                    fastFallback: true,
                    reviewModel: writer,
                    requestOwner
                });
                const text = extractText(data);
                if (!text) throw new Error("Gemini returned an empty game review.");
                return {
                    text,
                    provider: `Gemini · ${writer || geminiModelName()}`,
                    outputTokens: Number(data?.usageMetadata?.candidatesTokenCount) || 0
                };
            } catch (error) {
                geminiError = error;
                if (error?.aborted || !coach.groqApiKey || !shouldFallbackToGroq(error)) throw error;
                setDeepReviewStatus("Gemini is busy; switching to Groq…", "busy");
            }
        }

        if (!coach.groqApiKey) {
            throw geminiError || new Error("Add a Gemini or Groq key in Config first.");
        }

        const requestBody = {
            model: GROQ_MODEL,
            messages: [
                { role: "system", content: DEEP_REVIEW_SYSTEM_PROMPT },
                { role: "user", content: userContent }
            ],
            temperature: 0.25,
            max_completion_tokens: DEEP_REVIEW_MAX_OUTPUT_TOKENS,
            reasoning_effort: "none"
        };
        const usageTicket = beginModelRequest("groq", requestBody);
        const response = await gmPostJson(GROQ_CHAT_URL, requestBody,
            { Authorization: `Bearer ${coach.groqApiKey}` }, null, 60000, requestOwner);

        let data = {};
        try { data = JSON.parse(response.text || "{}"); } catch { /* report below */ }
        if (response.status < 200 || response.status >= 300) {
            throw new Error(`Groq ${response.status}: ${data?.error?.message || String(response.text || "Review failed.").slice(0, 220)}`);
        }
        const text = String(data?.choices?.[0]?.message?.content || "").trim();
        if (!text) throw new Error("Groq returned an empty game review.");
        completeModelRequest(
            usageTicket,
            data?.usage?.prompt_tokens,
            data?.usage?.completion_tokens,
            response.text
        );
        return {
            text,
            provider: `Groq · ${GROQ_MODEL}`,
            outputTokens: Number(data?.usage?.completion_tokens) || 0
        };
    }

    function extractText(data) {
        const parts = data?.candidates?.[0]?.content?.parts || [];

        return parts
            .filter(part => typeof part.text === "string" && !part.thought)
            .map(part => part.text)
            .join("")
            .trim();
    }

    // Pull the (possibly still growing) "reply" string out of partial JSON,
    // so it can be shown and spoken while the rest is still being written.
    function extractReply(partial) {
        const text = String(partial || "");
        const trimmed = text.trimStart();

        // The model ignored JSON mode and is writing plain text.
        if (trimmed && !trimmed.startsWith("{") && !trimmed.startsWith("`")) {
            return { text: trimmed, done: false, plain: true };
        }

        const match = text.match(/"reply"\s*:\s*"/);
        if (!match) return { text: "", done: false };

        const escapes = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };

        let i = match.index + match[0].length;
        let out = "";

        while (i < text.length) {
            const ch = text[i];

            if (ch === '"') return { text: out, done: true };

            if (ch === "\\") {
                const next = text[i + 1];
                if (next === undefined) break;

                if (next === "u") {
                    const hex = text.slice(i + 2, i + 6);
                    if (hex.length < 4) break;
                    out += String.fromCharCode(parseInt(hex, 16));
                    i += 6;
                    continue;
                }

                out += escapes[next] !== undefined ? escapes[next] : next;
                i += 2;
                continue;
            }

            out += ch;
            i++;
        }

        return { text: out, done: false };
    }

    function parseCoachResponse(raw) {
        let text = String(raw || "").trim();

        text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");

        const first = text.indexOf("{");
        const last = text.lastIndexOf("}");

        if (first !== -1 && last > first) {
            try {
                const obj = JSON.parse(text.slice(first, last + 1));

                if (obj && typeof obj === "object") {
                    return {
                        reply: String(obj.reply || "").trim(),
                        arrows: Array.isArray(obj.arrows) ? obj.arrows : [],
                        highlights: Array.isArray(obj.highlights) ? obj.highlights : [],
                        show_moves_from: obj.show_moves_from || null,
                        speak: obj.speak !== false,
                        parsed: true
                    };
                }
            } catch { /* fall through */ }
        }

        // Not valid JSON: salvage whatever reply text is there.
        const partial = extractReply(text);

        return {
            reply: (partial.text || (text.startsWith("{") ? "" : text)).trim(),
            arrows: [],
            highlights: [],
            show_moves_from: null,
            speak: true,
            parsed: false
        };
    }

    const BLOCK_REASONS = /SAFETY|PROHIBITED|BLOCKLIST|SPII|IMAGE_SAFETY|RECITATION|LANGUAGE/;

    // Speak each complete sentence of a streaming reply as soon as it exists.
    function streamSpeech(full, final, progress) {
        if (!state.settings.ttsEnabled) return;

        let end;

        if (final) {
            end = full.length;
        } else {
            const boundary = [...full.matchAll(/[.!?]+["')\]]?(?=\s)/g)].pop();
            end = boundary ? boundary.index + boundary[0].length : 0;
        }

        if (end <= progress.spoken) return;

        const chunk = full.slice(progress.spoken, end).trim();
        progress.spoken = end;

        if (chunk) speakChunk(chunk);
    }

    function shouldFallbackToGroq(error) {
        if (error?.aborted || error?.positionChanged) return false;
        if (error?.lessonFailed) return true;
        const message = error?.message || "";
        if (/Gemini denied access|rejected the API key|isn't available for your key|Gemini (?:400|403|404)|function-call limit/i.test(message)) return false;
        return !error?.status || error.status === 408 || error.status === 429 ||
            RETRY_STATUSES.has(error.status) ||
            /timed out|timeout|network error|overload|temporarily unavailable|rate limit|quota is used up/i.test(message);
    }

    function trimCoachHistory() {
        while (coach.history.length > MAX_HISTORY_MESSAGES) coach.history.splice(0, 2);
    }

    function interruptCoachTurn() {
        const turn = coach.activeTurn;
        if (turn) {
            const partial = String(turn.partialReply || "").trim();
            if (partial) coach.lastReply = partial;
            if (turn.bubble) turn.bubble.finish(partial ? `${partial} (interrupted)` : "I was interrupted before I finished.");
            coach.history.push(
                { role: "user", parts: [{ text: (turn.fen ? `[Position: ${turn.fen}] ` : "") + turn.question }] },
                { role: "model", parts: [{ text: partial ? `${partial} [interrupted]` : "[The player interrupted before I answered.]" }] }
            );
            trimCoachHistory();
            logEvent("coach_interrupted", { question: turn.question });
        }

        coach.turnId++;
        const owner = coach.activeRequestOwner;
        if (owner) owner.aborted = true;
        coach.activeRequestOwner = null;
        coach.activeTurn = null;
        if (owner?.request && typeof owner.request.abort === "function") {
            try { owner.request.abort(); } catch { /* the response token still prevents stale updates */ }
        }
        coach.busy = false;
        coach.streaming = false;
        hideTyping();
        stopSpeaking();
        updateCoachUI();
    }

    async function localIntent(kind, text) {
        const host = await chrome.runtime.sendMessage({type:"wuhp-ensure-engine-host"});
        if (!host?.ok) throw Error(host?.error || "Offscreen document unavailable");
        const response = await chrome.runtime.sendMessage({type:"wuhp-local-intent", kind, text});
        if (!response?.ok) throw Error("Bundled phrase matcher unavailable");
        return response.result;
    }

    async function isSemanticRepeatRequest(text) {
        const looksLikeReplayRequest = /\b(?:repeat|again|hear|heard|catch|caught|missed|pardon|excuse me|come again|one more time|say that|say it|last (?:part|thing|answer)|go over|run that by me|huh)\b|\bwhat\b.{0,24}\b(?:was|as)\s+that\b|\bwhat did you (?:just )?say\b/i.test(text);
        if (!looksLikeReplayRequest) return false;
        try {
            return await localIntent("repeat", text);
        } catch (error) {
            console.warn("[Wuhp Chess] Local voice intent model unavailable:", error);
            coachLog("system", "Local phrase matching could not load; sending this to the coach normally.");
            return false;
        }
    }

    async function classifySetupConfirmation(text) {
        const normalized = String(text || "").trim();
        if (!normalized) return "unknown";
        if (/^(?:no[, ]+)?(?:i meant|i mean|actually|rather|instead)\b/i.test(normalized)) return "correction";
        try {
            return await localIntent("confirmation", normalized);
        } catch (error) {
            console.warn("[Wuhp Chess] Local confirmation matcher unavailable:", error);
            if (!coach.intentMatcherFailureLogged) {
                coachLog("system", "Local phrase matching is unavailable; use a clear yes, no, or typed correction.");
                coach.intentMatcherFailureLogged = true;
            }
            return "unknown";
        }
    }

    async function isSemanticCoachingPlanRequest(text) {
        const normalized = String(text || "").trim();
        if (!normalized || !mayBeCoachingPlanRequest(normalized)) return false;
        if (/\b(?:best move|which move|what move|should i play|should we play|take or capture|tactic|blunder|checkmate)\b/i.test(normalized) &&
            !/\b(?:opening|setup|variation|repertoire|long.?term|step by step|guide me through|work on)\b/i.test(normalized)) return false;
        try {
            return await localIntent("plan", normalized);
        } catch (error) {
            console.warn("[Wuhp Chess] Local coaching intent matcher unavailable:", error);
            if (!coach.intentMatcherFailureLogged) {
                coachLog("system", "Local intent matching is unavailable; using text rules for this request.");
                coach.intentMatcherFailureLogged = true;
            }
            return false;
        }
    }

    // Handle common spoken controls locally so they cost no model tokens.
    async function handleLocalCoachIntent(question, fromVoice = false) {
        const text = String(question || "").trim().replace(/\s+/g, " ");
        const intentText = normalizeCoachingIntentCues(text)
            .replace(/^(?:(?:uh|um|well|wait|sorry|so)[, ]+)+/, "")
            .replace(/[.!?]+$/g, "")
            .trim();
        if (coach.learningPlan && /\b(?:stop|end|cancel|clear)\b.{0,30}\b(?:plan|lesson|variation|setup)\b/i.test(text)) {
            coachLog("user", text);
            if (coach.learningPlan.refreshTimer) clearTimeout(coach.learningPlan.refreshTimer);
            coach.learningPlan = null;
            clearCoachAnnotations();
            coachLog("system", "Learning plan stopped.");
            return true;
        }
        const asksForNextPlannedMove = /\b(?:what|which|tell me|remind me|show me)\b.{0,50}\b(?:next|move|play|plan|line)\b|\b(?:next|planned) move\b|\b(?:now what|what now)\b/i.test(intentText);
        const asksToContinueLesson = /\b(?:guide|walk|take|help) me through\b|\b(?:help me )?(?:finish|complete) (?:the )?(?:game|lesson|plan|opening|setup|line)\b|\b(?:continue|keep going|carry on)\b.{0,45}\b(?:opening|setup|plan|line|it|game|lesson)\b|\brest of (?:it|the opening|the line|the game|the way)\b/i.test(intentText);
        const plan = coach.learningPlan;
        if ((asksForNextPlannedMove || asksToContinueLesson) && plan) {
            const ctx = getLiveContext();
            let reply;
            if (plan.pending || !plan.line?.[plan.cursor]) {
                reply = "I'm updating the lesson from the live position; I'll give you the next move automatically.";
            } else {
                const remaining = plan.line.slice(plan.cursor);
                const playerMoveIndex = remaining.findIndex(move => move.side === ctx?.userColor);
                const prefix = asksToContinueLesson ? "Yes—I'll guide you one turn at a time. " : "";
                if (playerMoveIndex === 0) {
                    const next = remaining[0];
                    const detail = [learningPlanReason(plan, next), learningPlanArrowHint(plan)].filter(Boolean).join(" ");
                    reply = `${prefix}Your next move is ${next.san}.${detail ? ` ${detail}` : ""}`;
                } else if (playerMoveIndex > 0) {
                    const opponentMove = remaining[0];
                    const next = remaining[playerMoveIndex];
                    const detail = [learningPlanReason(plan, next), learningPlanArrowHint(plan)].filter(Boolean).join(" ");
                    reply = `${prefix}If your opponent plays ${opponentMove.san}, your next move is ${next.san}.${detail ? ` ${detail}` : ""}`;
                } else {
                    reply = `${prefix}The ${plan.name} lesson is active; I'll update it after the next recorded move.`;
                }
            }
            coachLog("user", text);
            coachLog("assistant", reply);
            coach.lastReply = reply;
            coach.history.push(
                { role: "user", parts: [{ text }] },
                { role: "model", parts: [{ text: reply }] }
            );
            trimCoachHistory();
            if (coach.voiceSession) speak(reply, true);
            return true;
        }
        const repeatRequest = /^(?:(?:please|can you|could you|would you)\s+)?(?:say|repeat|read)(?:\s+(?:that|it|the last answer|your last answer|the last thing you said))?(?:\s+(?:again|once more|one more time))?(?:\s+please)?$/i.test(intentText) ||
            /^(?:what(?: was that(?: (?:again|move))?| was it)?|what did you (?:just )?say|sorry|pardon(?: me)?|come again|again|one more time|repeat what you just said|go over that again|i (?:didn't|couldn't) (?:hear|catch) (?:that|you)|i missed that)$/i.test(intentText);

        if (repeatRequest || (fromVoice && await isSemanticRepeatRequest(intentText))) {
            coachLog("user", text);
            if (coach.lastReply) {
                coachLog("system", "Repeating the last reply.");
                speak(coach.lastReply, true);
            } else {
                coachLog("system", "There is no previous reply to repeat.");
            }
            return true;
        }

        if (/\b(?:keep|make|give)\b.{0,30}\b(?:short|brief|concise)\b|\bshorter (?:answers?|replies?|responses?)\b|\bbe more concise\b|\bless wordy\b/i.test(text)) {
            coachLog("user", text);
            state.settings.coachReplyStyle = "brief";
            saveSettings();
            coachLog("system", "Got it. I’ll keep replies brief unless you ask for detail.");
            return true;
        }

        return false;
    }

    async function handlePendingSetupClarification(question, fromVoice = false) {
        let pending = coach.pendingSetupClarification;
        if (!pending) return false;
        if (Date.now() - Number(pending.time || 0) > 10 * 60 * 1000) {
            coach.pendingSetupClarification = null;
            coach.awaitingTypedConfirmation = false;
            return false;
        }
        const text = String(question || "").trim();
        if (fromVoice) {
            coachLog("user", text);
            coachLog("system", "Please confirm or correct the opening or goal by typing in chat.");
            coach.voiceSession = false;
            if (coach.recognition) { try { coach.recognition.stop(); } catch { /* already stopped */ } }
            updateCoachUI();
            return true;
        }

        const normalized = text.toLowerCase().replace(/[.!?]+$/g, "").trim();
        let confirmedGoal = "";
        const typedCorrection = text.match(/^(?:(?:no|yes|yeah|yep)[, ]+)?(?:i meant|i mean|actually|rather|instead)\s+(.+)$/i);
        if (typedCorrection) {
            confirmedGoal = typedCorrection[1].trim();
        } else {
            const ordinal = normalized.match(/^(?:option\s+)?(\d+|first|1st|second|2nd|third|3rd)(?:\s+one)?$/);
            const optionIndex = ordinal
                ? ({ first: 0, "1st": 0, second: 1, "2nd": 1, third: 2, "3rd": 2 }[ordinal[1]] ?? Number(ordinal[1]) - 1)
                : -1;
            if (optionIndex >= 0 && optionIndex < (pending.candidates || []).length) {
                confirmedGoal = pending.candidates[optionIndex];
            } else {
                const candidate = (pending.candidates || []).find(value => value.toLowerCase() === normalized);
                if (candidate) confirmedGoal = candidate;
            }

            if (!confirmedGoal) {
                const clearlyConfirmed = /^(?:yes|yeah|yep|correct|that's right|thats right|confirm|confirmed|right|sure|absolutely|exactly|yes[ ,]+(?:that is what i meant|that's what i meant|thats what i meant)|yeah[ ,]+(?:that is what i meant|that's what i meant|thats what i meant))(?:\b|$)/.test(normalized);
                const clearlyDenied = /^(?:no|nope|nah|not that|wrong|none of those|neither|that's not right|thats not right|that's not what i meant|thats not what i meant)(?:\b|$)/.test(normalized);
                const decision = clearlyConfirmed ? "confirm"
                    : clearlyDenied ? "deny"
                        : await classifySetupConfirmation(normalized);
                if (decision === "confirm") {
                    confirmedGoal = pending.interpretation || ((pending.candidates || []).length === 1 ? pending.candidates[0] : "");
                } else if (decision === "deny" || /^(?:no|nope|not that|wrong|none of those|neither)$/.test(normalized)) {
                    coachLog("user", text);
                    coachLog("assistant", "Okay. Type the opening or goal you meant, or choose one of the listed options.");
                    return true;
                } else if (decision === "correction") {
                    confirmedGoal = text.replace(/^(?:no[, ]+)?(?:i meant|i mean|actually|rather|instead)\s+/i, "").trim();
                } else {
                    // Unknown typed text is treated as the player's own correction.
                    confirmedGoal = text;
                }
            }
        }

        if (!confirmedGoal) {
            coachLog("user", text);
            coachLog("assistant", pending.question || "Please type the correct opening or goal, or choose one of the listed options.");
            return true;
        }

        coach.pendingSetupClarification = null;
        coach.awaitingTypedConfirmation = false;
        coach.confirmedSetupGoal = confirmedGoal;
        await askCoach(`Help me set up ${confirmedGoal} this game.`, {
            displayQuestion: text,
            confirmedGoal: true,
            goalName: confirmedGoal
        });
        return true;
    }

    // One turn uses Gemini first, with a short timeout and Qwen fallback.
    async function askCoach(rawQuestion, options = {}) {
        const question = String(rawQuestion || "").trim();
        if (!question) return;
        if (coach.intentClassifying) {
            coachLog("system", "Checking the request type; try again in a moment.");
            return;
        }
        coach.semanticPlanIntentQuestion = "";

        if (!coach.busy && await handlePendingSetupClarification(question, options.fromVoice === true)) return;
        if (!coach.busy && await handleLocalCoachIntent(question, options.fromVoice === true)) return;

        if (coach.busy) {
            coachLog("system", "Still working on the last question.");
            return;
        }

        if (!coach.apiKey && !coach.groqApiKey) {
            coachLog("error", "Add a Gemini or Groq API key in Config first.");
            setTab("config");
            return;
        }

        if (!isCoachingPlanRequest(question) && mayBeCoachingPlanRequest(question)) {
            coach.intentClassifying = true;
            try {
                if (await isSemanticCoachingPlanRequest(question)) {
                    coach.semanticPlanIntentQuestion = question.toLowerCase();
                }
            } finally {
                coach.intentClassifying = false;
            }
        }

        const turnId = ++coach.turnId;
        coach.activeRequestOwner = { request: null };
        coach.activeTurn = { question, partialReply: "", fen: null, bubble: null };
        stopSpeaking();
        coach.busy = true;
        coach.streaming = false;
        updateCoachUI();

        clearCoachAnnotations();
        const displayQuestion = String(options.displayQuestion || question);
        coachLog("user", displayQuestion);
        showTyping();

        const startedAt = Date.now();
        let firstTokenAt = 0;
        let bubble = null;
        const speech = { spoken: 0 };

        try {
            syncMoves();

            const ctx = getLiveContext();
            drawLearningPlanArrows(ctx);

            if (ctx && !auxiliaryWorkers.has("interactive")) {
                coachLog("system", "Loading Stockfish (first time only)...");
            }

            const analysis = ctx ? await coachAnalyze(ctx.fen, { loadEngine: true }) : null;
            if (turnId !== coach.turnId) return;
            const engineMs = Date.now() - startedAt;
            if (coach.activeTurn) coach.activeTurn.fen = ctx?.fen || null;

            const contextBlock = buildCompactCoachContext(ctx, analysis);
            const savedMemories = searchCoachMemory(question, 2);
            const memoryBlock = savedMemories.length
                ? "Relevant saved player memory:\n" + savedMemories.map(item => `- ${item.category}: ${item.content.slice(0, 150)}`).join("\n")
                : "";
            const planBlock = compactLearningPlanContext();
            const inputHint = options.fromVoice === true
                ? "Input note: this is speech recognition text. If an opening or goal sounds misheard or has multiple plausible meanings, ask for confirmation in chat before starting a plan. Keep it short."
                : options.confirmedGoal === true
                    ? `Confirmed coaching goal (authoritative): ${String(options.goalName || coach.confirmedSetupGoal || question).slice(0, 100)}. Create a multi-turn plan for exactly this goal; do not substitute another opening or saved goal from earlier chat.`
                    : "";
            const currentPrompt = [contextBlock, memoryBlock, planBlock, inputHint, `Player says: ${question}`].filter(Boolean).join("\n\n");

            const contents = [
                ...coach.history,
                {
                    role: "user",
                    parts: [{ text: currentPrompt }]
                }
            ];

            const onText = text => {
                if (turnId !== coach.turnId) return;
                const reply = extractReply(text);
                if (!reply.text) return;

                if (!bubble) {
                    firstTokenAt = Date.now();
                    coach.streaming = true;
                    hideTyping();
                    bubble = startAssistantBubble();
                    if (coach.activeTurn) coach.activeTurn.bubble = bubble;
                    updateCoachUI();
                }

                if (coach.activeTurn) coach.activeTurn.partialReply = reply.text;
                bubble.update(reply.text);
                if (!isCoachingPlanRequest(question)) {
                    streamSpeech(reply.text, reply.done, speech);
                }
            };

            let result = null;
            let provider = "Gemini · " + geminiModelName();
            let fallbackReason = "";

            if (coach.apiKey) {
                try {
                    result = await geminiCoachTurn(contents, onText, ctx, analysis, question, options);
                } catch (error) {
                    if (turnId !== coach.turnId || error.aborted) throw error;
                    if (!coach.groqApiKey || !shouldFallbackToGroq(error)) throw error;
                    fallbackReason = error.message;
                    coachLog("system", `Gemini unavailable; switching to Qwen: ${fallbackReason}`);
                    stopSpeaking();
                    result = await groqCoachTurn(coach.history, currentPrompt, ctx, analysis, question, options);
                    provider = `Groq · ${GROQ_MODEL}`;
                }
            } else {
                result = await groqCoachTurn(coach.history, currentPrompt, ctx, analysis, question, options);
                provider = `Groq · ${GROQ_MODEL}`;
            }

            if (turnId !== coach.turnId) return;

            const data = result.data;
            const parsed = parseCoachResponse(result.text);
            const capturedClarification = !options.confirmedGoal && parsed.speak !== false
                ? captureTextSetupClarification(question, parsed.reply)
                : null;
            if (capturedClarification) {
                parsed.speak = false;
                parsed.reply = capturedClarification.question;
            }

            const reason = String(
                data?.candidates?.[0]?.finishReason ||
                data?.choices?.[0]?.finish_reason ||
                ""
            );
            const blocked = data?.promptFeedback?.blockReason;

            let reply = parsed.reply;

            if (!reply) {
                reply = blocked || BLOCK_REASONS.test(reason)
                    ? `I can't help with that one (${blocked || reason}).`
                    : reason === "MAX_TOKENS"
                        ? "I ran out of room before I finished. Try asking again."
                        : "I couldn't come up with an answer. Try rephrasing?";
            }

            hideTyping();

            if (!bubble) bubble = startAssistantBubble();
            bubble.finish(reply);
            coach.lastReply = reply;
            if (coach.learningPlan && /\b(?:green|blue)\s+arrows?\b|\barrows?\b.{0,30}\b(?:mark|show)\b/i.test(reply)) {
                coach.learningPlan.arrowGuidanceAnnounced = true;
            }

            if (parsed.speak === false) {
                coach.awaitingTypedConfirmation = true;
                coach.voiceSession = false;
                if (coach.recognition) { try { coach.recognition.stop(); } catch { /* already stopped */ } }
                stopSpeaking();
                updateCoachUI();
            } else {
                streamSpeech(reply, true, speech);
            }

            const drawn = applyCoachDrawing(parsed, reply, ctx, analysis);

            const doneMs = Date.now() - startedAt;

            log(
                `Coach: engine ${engineMs}ms, first words ${firstTokenAt ? firstTokenAt - startedAt : doneMs}ms, ` +
                `done ${doneMs}ms · ${provider}` +
                `${fallbackReason ? ` · fallback after ${fallbackReason}` : ""} · ` +
                `${result.usage.inputTokens} in / ${result.usage.outputTokens} out tokens · ` +
                `${result.toolsUsed} function call${result.toolsUsed === 1 ? "" : "s"} · ` +
                `${drawn.arrows} arrow${drawn.arrows === 1 ? "" : "s"}` +
                `${drawn.added ? ` (${drawn.added} added from the text)` : ""}, ` +
                `${drawn.highlights} highlight${drawn.highlights === 1 ? "" : "s"}` +
                `${reason ? ` · stop: ${reason}` : ""}` +
                `${parsed.parsed ? "" : " · reply was not JSON"}`
            );

            // Compact history: each question (tagged with its position) and
            // the coach's spoken answer, so the conversation carries on
            // across turns without resending context blocks.
            coach.history.push(
                {
                    role: "user",
                    parts: [{ text: (ctx ? `[Position: ${ctx.fen}] ` : "") + displayQuestion }]
                },
                { role: "model", parts: [{ text: reply }] }
            );
            trimCoachHistory();
            coach.activeTurn = null;

            logEvent("coach_question", { question: displayQuestion });
        } catch (error) {
            if (turnId !== coach.turnId || error.aborted) return;
            hideTyping();
            stopSpeaking();
            coachLog("error", error.message);
            log("Coach error: " + error.message, "error");
        } finally {
            if (turnId === coach.turnId) {
                hideTyping();
                coach.busy = false;
                coach.streaming = false;
                coach.activeRequestOwner = null;
                coach.activeTurn = null;
                if (coach.semanticPlanIntentQuestion === question.toLowerCase()) {
                    coach.semanticPlanIntentQuestion = "";
                }
                if (options.confirmedGoal === true) coach.confirmedSetupGoal = "";
                updateCoachUI();
                if (coach.voiceSession) ensureVoiceListening();
            }
        }
    }

    // ---- coach UI ----------------------------------------------

    function showTyping() {
        const chat = $("#wcr-coach-chat");
        if (!chat || coach.typingEl) return;

        const empty = $(".wcr-empty", chat);
        if (empty) empty.remove();

        const el = document.createElement("div");
        el.className = "wcr-typing";

        for (let i = 0; i < 3; i++) el.appendChild(document.createElement("i"));

        chat.appendChild(el);
        coach.typingEl = el;
        chat.scrollTop = chat.scrollHeight;
    }

    // A chat bubble that grows while the reply streams in.
    function startAssistantBubble() {
        const chat = $("#wcr-coach-chat");
        if (!chat) return { update() {}, finish() {} };

        const empty = $(".wcr-empty", chat);
        if (empty) empty.remove();

        const item = document.createElement("div");
        item.className = "wcr-msg";
        item.dataset.role = "assistant";

        const body = document.createElement("span");
        item.appendChild(body);
        chat.appendChild(item);

        const scroll = () => { chat.scrollTop = chat.scrollHeight; };

        return {
            update(text) {
                body.textContent = text;
                scroll();
            },
            finish(text) {
                body.textContent = text;

                if (!item.querySelector(".wcr-replay")) {
                    const replay = document.createElement("button");
                    replay.className = "wcr-replay";
                    replay.title = "Read aloud";
                    setHTML(replay, icon("volume", 13));
                    replay.onclick = () => speak(text, true);
                    item.appendChild(replay);
                }

                scroll();
            }
        };
    }

    function hideTyping() {
        if (coach.typingEl) coach.typingEl.remove();
        coach.typingEl = null;
    }

    function coachLog(role, text) {
        const chat = $("#wcr-coach-chat");
        if (!chat) return null;

        const empty = $(".wcr-empty", chat);
        if (empty) empty.remove();

        const item = document.createElement("div");
        item.className = "wcr-msg";
        item.dataset.role = role;

        if (role === "assistant") {
            const body = document.createElement("span");
            body.textContent = text;
            item.appendChild(body);

            const replay = document.createElement("button");
            replay.className = "wcr-replay";
            replay.title = "Read aloud";
            setHTML(replay, icon("volume", 13));
            replay.onclick = () => speak(text, true);
            item.appendChild(replay);
        } else {
            item.textContent = text;
        }

        chat.appendChild(item);

        // Keep the typing indicator at the bottom.
        if (coach.typingEl) chat.appendChild(coach.typingEl);

        while (chat.children.length > 80) chat.firstChild.remove();

        chat.scrollTop = chat.scrollHeight;

        return item;
    }

    function renderCoachEmpty() {
        const chat = $("#wcr-coach-chat");
        if (!chat) return;
        const hasKey = Boolean(coach.apiKey || coach.groqApiKey);

        chat.replaceChildren();
        coach.typingEl = null;

        const box = document.createElement("div");
        box.className = "wcr-empty";

        setHTML(box, `
            <div class="wcr-empty-icon">${icon("knight",26)}</div>
            <strong>Your chess coach</strong>
            <p>${hasKey
                ? "Ask about the position, a plan, or a move. I can analyze and draw on your board, and remember preferences you explicitly ask me to save."
                : "Add a Gemini key, a Groq key, or both to start a conversation."}</p>
            ${hasKey ? "" : `<button class="wcr-btn wcr-primary" id="wcr-empty-key">${icon("key", 14)}Add API key</button>`}
        `);

        chat.appendChild(box);

        const button = $("#wcr-empty-key", box);
        if (button) button.onclick = () => setTab("config");
    }

    function toggleCoachSettings(force) {
        const sheet = $("#wcr-coach-settings");
        const button = $("#wcr-coach-settings-btn");
        if (!sheet) return;

        sheet.hidden = force === undefined ? !sheet.hidden : !force;

        if (button) button.classList.toggle("active", !sheet.hidden);
    }

    function updateCoachUI() {
        refreshModelUsageUI();
        const chip = $("#wcr-coach-status");
        const mic = $("#wcr-mic");
        const micFab = $("#wcr-mic-fab");

        if (chip) {
            let text = "Ready";
            let stateName = "ready";

            if (!coach.apiKey && !coach.groqApiKey) {
                text = "No key";
                stateName = "idle";
            } else if (coach.busy) {
                text = coach.streaming ? "Answering" : "Thinking";
                stateName = "busy";
            } else if (coach.listening) {
                text = "Listening";
                stateName = "busy";
            } else if (coach.speaking) {
                text = "Speaking";
                stateName = "busy";
            } else if (!coach.apiKey && coach.groqApiKey) {
                text = "Groq ready";
                stateName = "ready";
            } else if (coach.groqApiKey) {
                text = "Gemini · Groq backup";
                stateName = "ready";
            }

            chip.textContent = text;
            chip.dataset.state = stateName;
        }

        if (mic) {
            mic.classList.toggle("listening", coach.listening);
            mic.title = coach.voiceSession
                ? "Pause voice conversation (Alt+M)"
                : "Start voice conversation (Alt+M)";
        }

        if (micFab) {
            micFab.classList.toggle("listening", coach.listening);

            const label = $(".lbl", micFab);

            if (label) {
                label.textContent = coach.listening
                    ? "Listening..."
                    : coach.busy
                        ? "Thinking..."
                        : "Ask coach";
            }
        }

        const send = $("#wcr-coach-send");
        if (send) send.disabled = coach.busy;
    }

    function setKeyStatus(text, kind) {
        const status = $("#wcr-key-status");
        if (!status) return;

        status.textContent = text;
        status.style.color =
            kind === "error" ? "#ff8f89" : kind === "ok" ? "#bfe3a2" : "";
    }

    function refreshKeyStatus() {
        setKeyStatus(
            coach.apiKey
                ? `API key saved in this extension (ends in ${coach.apiKey.slice(-4)}).`
                : "No API key saved."
        );

        updateCoachUI();
    }

    async function testGroqApiKey() {
        if (!coach.groqApiKey) {
            updateGroqKeyStatus("Save a Groq API key first.");
            return;
        }
        updateGroqKeyStatus(`Testing ${GROQ_MODEL}...`);
        const started = Date.now();
        try {
            const requestBody = {
                model: GROQ_MODEL,
                messages: [{ role: "user", content: "Reply with OK." }],
                max_completion_tokens: 20,
                reasoning_effort: "none"
            };
            const usageTicket = beginModelRequest("groq", requestBody);
            const response = await gmPostJson(GROQ_CHAT_URL, requestBody,
                { Authorization: `Bearer ${coach.groqApiKey}` }, null, 30000);
            let data = {};
            try { data = JSON.parse(response.text || "{}"); } catch { /* below */ }
            if (response.status < 200 || response.status >= 300) {
                throw new Error(`Groq ${response.status}: ${data?.error?.message || response.text.slice(0, 160)}`);
            }
            completeModelRequest(
                usageTicket,
                data?.usage?.prompt_tokens,
                data?.usage?.completion_tokens,
                response.text
            );
            const answer = data?.choices?.[0]?.message?.content?.trim() || "(empty)";
            updateGroqKeyStatus(`Works in ${((Date.now() - started) / 1000).toFixed(1)}s. Reply: ${answer.slice(0, 35)}`);
        } catch (error) { updateGroqKeyStatus(error.message); }
    }

    async function testApiKey() {
        if (!coach.apiKey) {
            setKeyStatus("Save an API key first.", "error");
            return;
        }

        const model = geminiModelName();
        setKeyStatus(`Testing ${model}...`);

        try {
            const started = Date.now();
            let usedLevel = null;

            const data = await geminiGenerate(({ level }) => {
                usedLevel = level;

                return {
                    contents: [{
                        role: "user",
                        parts: [{ text: "Reply with the single word OK." }]
                    }],
                    generationConfig: level
                        ? { thinkingConfig: { thinkingLevel: level } }
                        : {}
                };
            });

            const seconds = ((Date.now() - started) / 1000).toFixed(1);

            setKeyStatus(
                `Works with ${model} in ${seconds}s (thinking: ${usedLevel || "default"}). Reply: ${extractText(data).slice(0, 40) || "(empty)"}`,
                "ok"
            );
        } catch (error) {
            setKeyStatus(error.message, "error");
        }
    }

    function setupCoachUI() {
        loadApiKey();
        loadGroqApiKey();
        refreshKeyStatus();
        updateGroqKeyStatus();
        updateCoachMemoryStatus();
        refreshModelUsageUI();

        const panel = $("#wuhp-chess-recorder");

        // Stop Chess.com keyboard shortcuts from firing while typing here.
        panel.addEventListener("keydown", event => event.stopPropagation());
        panel.addEventListener("keyup", event => event.stopPropagation());
        panel.addEventListener("keypress", event => event.stopPropagation());

        $("#wcr-coach-settings-btn").onclick = () => toggleCoachSettings();
        $("#wcr-settings-close").onclick = () => toggleCoachSettings(false);

        $("#wcr-key-save").onclick = async () => {
            const input = $("#wcr-gemini-key");
            const value = input.value.trim();

            if (!value) {
                setKeyStatus("Paste an API key first.", "error");
                return;
            }

            saveApiKey(value);
            input.value = "";
            refreshKeyStatus();

            if ($("#wcr-coach-chat .wcr-empty")) renderCoachEmpty();

            await refreshModels();
        };

        $("#wcr-key-clear").onclick = async () => {
            saveApiKey("");
            coach.history = [];
            refreshKeyStatus();

            if ($("#wcr-coach-chat .wcr-empty")) renderCoachEmpty();

            await refreshModels();
        };

        $("#wcr-key-test").onclick = async () => {
            await refreshModels();
            await testApiKey();
        };

        $("#wcr-groq-key-save").onclick = () => {
            const input = $("#wcr-groq-key");
            if (!input.value.trim()) {
                updateGroqKeyStatus("Paste a Groq API key first.");
                return;
            }
            saveGroqApiKey(input.value);
            input.value = "";
            if ($("#wcr-coach-chat .wcr-empty")) renderCoachEmpty();
        };

        $("#wcr-groq-key-clear").onclick = () => {
            saveGroqApiKey("");
            updateGroqKeyStatus("Groq key removed.");
            if ($("#wcr-coach-chat .wcr-empty")) renderCoachEmpty();
        };

        $("#wcr-groq-key-test").onclick = testGroqApiKey;

        $("#wcr-memory-clear").onclick = () => {
            if (!confirm("Clear the coach's saved preferences, goals, and learning memories?")) return;
            saveCoachMemory([]);
            coachLog("system", "Saved coach memory cleared.");
        };

        $("#wcr-usage-reset").onclick = resetModelUsage;

        $("#wcr-models-refresh").onclick = refreshModels;

        $("#wcr-gemini-model").onchange = event => {
            setCoachModel(event.target.value);
            refreshModelUsageUI();
            coachLog("system", `Model changed to ${event.target.value}`);
        };

        const submitTyped = () => {
            const input = $("#wcr-coach-input");
            const text = input.value.trim();
            if (!text) return;
            input.value = "";
            askCoach(text);
        };

        $("#wcr-coach-send").onclick = submitTyped;

        $("#wcr-coach-input").addEventListener("keydown", event => {
            if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submitTyped();
            }
        });

        for (const chip of $$(".wcr-quick")) {
            chip.onclick = () => askCoach(chip.dataset.q);
        }

        $("#wcr-mic").onclick = toggleListening;
        $("#wcr-stop-speech").onclick = stopSpeaking;

        $("#wcr-coach-clear-draw").onclick = () => {
            if (coach.learningPlan?.refreshTimer) clearTimeout(coach.learningPlan.refreshTimer);
            if (coach.learningPlan) coachLog("system", "Learning plan cleared.");
            coach.learningPlan = null;
            clearCoachAnnotations();
        };

        $("#wcr-coach-clear-chat").onclick = () => {
            coach.history = [];
            stopSpeaking();
            renderCoachEmpty();
        };

        $("#wcr-tts-enabled").onchange = event => {
            state.settings.ttsEnabled = event.target.checked;
            saveSettings();
            if (!event.target.checked) stopSpeaking();
        };

        $("#wcr-tts-voice").onchange = event => {
            state.settings.ttsVoice = event.target.value;
            saveSettings();
            testVoice();
        };

        $("#wcr-tts-rate").onchange = event => {
            state.settings.ttsRate = Number(event.target.value) || 1;
            saveSettings();
            testVoice();
        };

        $("#wcr-tts-test").onclick = testVoice;

        // Load Stockfish ahead of the first question so answers are fast.
        $("#wcr-coach-input").addEventListener("focus", () => prewarmEngine());

        populateVoices();

        const synth = getSpeechWindow()?.speechSynthesis;
        if (synth) synth.onvoiceschanged = populateVoices;

        if (!getSpeechRecognitionCtor()) {
            const mic = $("#wcr-mic");
            mic.disabled = true;
            mic.title = "Speech recognition is not supported in this browser (use Chrome or Edge).";
        }

        populateModelSelect();
        renderCoachEmpty();
        updateCoachUI();

        // Validate the saved model against Google's live list.
        if (coach.apiKey) refreshModels();
    }

    // ---- speech: TTS -------------------------------------------

    function getSpeechWindow() {
        if (typeof window.speechSynthesis !== "undefined") return window;

        if (
            typeof unsafeWindow !== "undefined" &&
            typeof unsafeWindow.speechSynthesis !== "undefined"
        ) {
            return unsafeWindow;
        }

        return null;
    }

    function populateVoices() {
        const select = $("#wcr-tts-voice");
        const synth = getSpeechWindow()?.speechSynthesis;

        if (!select || !synth) return;

        select.replaceChildren();

        const fallback = document.createElement("option");
        fallback.value = "";
        fallback.textContent = "Default voice";
        select.appendChild(fallback);

        for (const voice of synth.getVoices()) {
            const option = document.createElement("option");
            option.value = voice.voiceURI;
            option.textContent = `${voice.name} (${voice.lang})`;
            select.appendChild(option);
        }

        select.value = state.settings.ttsVoice || "";
    }

    // Make chess notation sound natural when read aloud.
    function speakable(text) {
        const names = {
            K: "king", Q: "queen", R: "rook", B: "bishop", N: "knight"
        };

        return String(text)
            .replace(/[*_`#>]/g, "")
            .replace(/\bO-O-O\b/g, "queenside castling")
            .replace(/\bO-O\b/g, "kingside castling")
            .replace(
                /\b([KQRBN])([a-h]?[1-8]?)(x?)([a-h][1-8])([+#]?)/g,
                (match, piece, disambiguation, capture, square, check) =>
                    `${names[piece]} ${disambiguation ? disambiguation + " " : ""}` +
                    `${capture ? "takes " : ""}${square}` +
                    (check === "+" ? " check" : check === "#" ? " checkmate" : "")
            )
            .replace(/\s+/g, " ")
            .trim();
    }

    function stopSpeaking() {
        const synth = getSpeechWindow()?.speechSynthesis;
        if (synth) synth.cancel();

        coach.speechQueued = 0;
        coach.speaking = false;
        updateCoachUI();
    }

    // Queue text without interrupting what is already being spoken.
    function speakChunk(text) {
        const W = getSpeechWindow();
        if (!state.settings.ttsEnabled || !W) return;

        const clean = speakable(text);
        if (!clean) return;

        const synth = W.speechSynthesis;

        const voice = synth.getVoices()
            .find(v => v.voiceURI === state.settings.ttsVoice);

        const utterance = new W.SpeechSynthesisUtterance(clean);
        utterance.rate = Number(state.settings.ttsRate) || 1;
        if (voice) utterance.voice = voice;

        // Count queued chunks instead of trusting synth.speaking, which
        // browsers update at slightly different moments.
        coach.speechQueued = (coach.speechQueued || 0) + 1;

        let done = false;

        const finish = () => {
            if (done) return;
            done = true;

            coach.speechQueued = Math.max(0, (coach.speechQueued || 1) - 1);

            if (coach.speechQueued === 0) {
                coach.speaking = false;
                updateCoachUI();
                ensureVoiceListening();
            }
        };

        utterance.onend = finish;
        utterance.onerror = finish;

        synth.speak(utterance);

        coach.speaking = true;
        updateCoachUI();
    }

    const VOICE_SAMPLE = "This is Wuhp Chess.";

    // Preview the selected voice and speed, even when answers are muted.
    function testVoice() {
        if (!getSpeechWindow()) {
            coachLog("error", "This browser has no speech synthesis.");
            return;
        }

        speak(VOICE_SAMPLE, true);
    }

    function speak(text, force = false) {
        const W = getSpeechWindow();

        if ((!state.settings.ttsEnabled && !force) || !W) return;

        const clean = speakable(text);
        if (!clean) return;

        const synth = W.speechSynthesis;
        synth.cancel();

        const voice = synth.getVoices()
            .find(v => v.voiceURI === state.settings.ttsVoice);

        // Long utterances can stall in Chrome, so speak sentence by sentence.
        const sentences = (clean.match(/[^.!?]+[.!?]*\s*/g) || [clean])
            .map(s => s.trim())
            .filter(Boolean);

        sentences.forEach((sentence, index) => {
            const utterance = new W.SpeechSynthesisUtterance(sentence);

            utterance.rate = Number(state.settings.ttsRate) || 1;
            if (voice) utterance.voice = voice;

            if (index === sentences.length - 1) {
                const finish = () => {
                    coach.speaking = false;
                    updateCoachUI();
                    ensureVoiceListening();
                };

                utterance.onend = finish;
                utterance.onerror = finish;
            }

            synth.speak(utterance);
        });

        coach.speaking = true;
        updateCoachUI();
    }

    // ---- speech: STT -------------------------------------------

    function getSpeechRecognitionCtor() {
        for (const W of [window, typeof unsafeWindow !== "undefined" ? unsafeWindow : null]) {
            if (!W) continue;

            const ctor = W.SpeechRecognition || W.webkitSpeechRecognition;
            if (ctor) return ctor;
        }

        return null;
    }

    function getRecognition() {
        if (coach.recognition) return coach.recognition;

        const Ctor = getSpeechRecognitionCtor();
        if (!Ctor) return null;

        const recognition = new Ctor();

        recognition.continuous = false;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onstart = () => {
            coach.recognitionStarting = false;
            coach.listening = true;
            updateCoachUI();
        };

        recognition.onresult = event => {
            let interim = "";
            let finalText = "";

            for (let i = event.resultIndex; i < event.results.length; i++) {
                const transcript = event.results[i][0].transcript;

                if (event.results[i].isFinal) finalText += transcript;
                else interim += transcript;
            }

            const input = $("#wcr-coach-input");

            if (finalText.trim()) {
                if (input) input.value = "";
                askCoach(finalText.trim(), { fromVoice: true });
            } else if (input) {
                input.value = interim;
            }
        };

        recognition.onerror = event => {
            coach.recognitionStarting = false;
            coach.listening = false;
            updateCoachUI();

            if (event.error === "no-speech" || event.error === "aborted") return;

            if (["not-allowed", "service-not-allowed", "audio-capture", "language-not-supported"].includes(event.error)) {
                coach.voiceSession = false;
            }

            coachLog(
                "error",
                `Microphone error: ${event.error}` +
                (event.error === "not-allowed"
                    ? ". Allow the microphone for chess.com in your browser."
                    : "")
            );
        };

        recognition.onend = () => {
            coach.recognitionStarting = false;
            coach.listening = false;
            updateCoachUI();
            ensureVoiceListening();
        };

        coach.recognition = recognition;

        return recognition;
    }

    function stopListening() {
        clearTimeout(coach.voiceRestartTimer);
        coach.voiceRestartTimer = null;
        const wasActive = coach.listening || coach.recognitionStarting;
        coach.recognitionStarting = false;
        if (coach.recognition && wasActive) {
            try {
                if (typeof coach.recognition.abort === "function") coach.recognition.abort();
                else coach.recognition.stop();
            } catch { /* ignore */ }
        }
    }

    function startVoiceRecognition() {
        if (!coach.voiceSession || state.closed || coach.listening || coach.recognitionStarting) return;
        const recognition = getRecognition();
        if (!recognition) return;
        recognition.lang = navigator.language || "en-US";
        coach.recognitionStarting = true;
        try { recognition.start(); }
        catch (error) {
            coach.recognitionStarting = false;
            if (/already started|already started/i.test(error.message || "")) {
                ensureVoiceListening(350);
                return;
            }
            log("Mic start failed: " + error.message, "error");
        }
    }

    function ensureVoiceListening(delay = 300) {
        if (!coach.voiceSession || state.closed || coach.busy || coach.speaking || coach.listening || coach.recognitionStarting) return;
        clearTimeout(coach.voiceRestartTimer);
        coach.voiceRestartTimer = setTimeout(() => {
            coach.voiceRestartTimer = null;
            if (coach.voiceSession && !coach.busy && !coach.speaking && !coach.listening && !coach.recognitionStarting) {
                startVoiceRecognition();
            }
        }, delay);
    }

    function toggleListening() {
        if (state.closed) return;

        const recognition = getRecognition();

        if (!recognition) {
            setTab("coach");
            coachLog("error", "Voice input needs Chrome or Edge. You can still type.");
            return;
        }

        if (coach.voiceSession && (coach.listening || coach.recognitionStarting)) {
            coach.voiceSession = false;
            stopListening();
            coachLog("system", "Voice conversation paused.");
            updateCoachUI();
            return;
        }

        if (!coach.apiKey && !coach.groqApiKey) {
            setTab("config");
            setKeyStatus("Add a Gemini or Groq API key to use the coach.", "error");
            return;
        }

        coach.voiceSession = true;
        if (coach.busy || coach.speaking) {
            interruptCoachTurn();
            coachLog("system", "Interrupted. I'm listening—go ahead.");
        } else {
            stopSpeaking();
        }
        prewarmEngine();
        startVoiceRecognition();
    }


/* ===== 55-training-packs.js ===== */
// ------------------------------------------------------------
// On-demand Lichess training packs
// ------------------------------------------------------------

const LICHESS_TOKEN_KEY = "wuhpLichessTokenV1";
const LICHESS_ACCOUNT_KEY = "wuhpLichessAccountV1";
const TRAINING_PACKS_KEY = "wuhpTrainingPacksV1";
const TRAINING_STATS_KEY = "wuhpTrainingStatsV1";
let trainingActiveAccountId = null;
let trainingSession = null;
let trainingSelectedSquare = null;

async function trainingStorageGet(key, fallback) {
    const values = await chrome.storage.local.get(key);
    return values[key] ?? fallback;
}

async function trainingStorageSet(key, value) {
    await chrome.storage.local.set({ [key]: value });
}

function setTrainingStatus(message, stateName = "idle") {
    const line = $("#wcr-training-status");
    if (line) line.textContent = message;
    void stateName;
}

async function lichessGet(path, token, host = "lichess.org") {
    const response = await chromeNetRequest({
        method: "GET",
        url: `https://${host}${path}`,
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            "User-Agent": "Wuhp Chess Coach Chrome extension"
        },
        timeout: 30000
    });
    if (response.status === 429) {
        throw new Error("Lichess rate limited this request. Wait at least one minute before trying again.");
    }
    if (response.status < 200 || response.status >= 300) {
        const detail = String(response.text || "").replace(/\s+/g, " ").slice(0, 180);
        throw new Error(`Lichess returned HTTP ${response.status}${detail ? `: ${detail}` : "."}`);
    }
    const source = String(response.text || "").trim();
    if (!source) return null;
    try { return JSON.parse(source); } catch {
        // Puzzle activity is streamed as NDJSON.
        const rows = source.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
        return rows;
    }
}

async function getTrainingPacks() {
    const packs = await trainingStorageGet(TRAINING_PACKS_KEY, []);
    return Array.isArray(packs) ? packs : [];
}

function renderTrainingPacks(packs) {
    const host = $("#wcr-training-packs");
    if (!host) return;
    trainingRenderCache = packs;
    if (trainingSession && !packs.some(p => p.id === trainingSession.pack.id && p.accountId === trainingActiveAccountId)) trainingSession = null;
    renderTrainingSession();
    renderTrainingProfile();
    const list = document.createDocumentFragment();
    const visiblePacks = packs.filter(pack => trainingActiveAccountId && pack.accountId === trainingActiveAccountId);
    if (!visiblePacks.length) {
        const empty = document.createElement("div");
        empty.className = "wcr-card wcr-sub";
        empty.textContent = "No packs yet. Choose Best fit for this game and click Create pack to build one from your recorded game.";
        list.appendChild(empty);
        host.replaceChildren(list);
        return;
    }

    for (const pack of visiblePacks.slice().sort((a, b) => b.createdAt - a.createdAt)) {
        const card = document.createElement("section");
        card.className = "wcr-card wcr-training-pack";
        const completed = pack.tasks.filter(task => task.status === "solved" || task.status === "done").length;
        const header = document.createElement("div");
        header.className = "wcr-training-pack-head";
        const title = document.createElement("span");
        title.textContent = pack.title || "Training pack";
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "wcr-btn wcr-small wcr-ghost-danger";
        remove.textContent = "Remove";
        remove.onclick = async () => {
            const next = (await getTrainingPacks()).filter(item => item.id !== pack.id);
            await trainingStorageSet(TRAINING_PACKS_KEY, next);
            renderTrainingPacks(next);
        };
        const packActions = document.createElement("div");
        packActions.className = "wcr-training-actions";
        const start = document.createElement("button");
        start.className = "wcr-btn wcr-small wcr-primary";
        start.textContent = completed >= pack.tasks.length ? "Play again" : completed ? "Continue" : "Start run";
        start.onclick = () => startTrainingSession(pack.id);
        packActions.append(start, remove);
        header.append(title, packActions);
        card.appendChild(header);

        const meta = document.createElement("div");
        meta.className = "wcr-sub";
        meta.textContent = `${pack.tasks.length} stages · ${completed} cleared · ${new Date(pack.createdAt).toLocaleDateString()}${pack.focus ? ` · ${pack.focus}` : ""}`;
        card.appendChild(meta);
        const progress = document.createElement("div");
        progress.className = "wcr-training-progress wcr-training-pack-progress";
        const fill = document.createElement("i");
        fill.style.width = `${pack.tasks.length ? Math.round(completed / pack.tasks.length * 100) : 0}%`;
        progress.appendChild(fill);
        card.appendChild(progress);

        const stageList = document.createElement("details");
        stageList.className = "wcr-training-details";
        const summary = document.createElement("summary");
        summary.textContent = "View stages";
        stageList.appendChild(summary);
        for (const [number, task] of pack.tasks.entries()) {
            const row = document.createElement("div");
            row.className = "wcr-training-task";
            const badge = document.createElement("span");
            badge.className = "wcr-stage-index";
            const type = task.kind === "opening" ? "Opening" : task.kind === "reviewMistake" ? "Revisit" : "Puzzle";
            setHTML(badge, icon(type === "Opening" ? "grid" : type === "Revisit" ? "refresh" : "target", 15));
            badge.append(String(number + 1).padStart(2,"0"));
            row.append(badge);
            const info = document.createElement("div");
            info.className = "wcr-training-task-info";
            const label = document.createElement("strong");
            label.textContent = task.label || task.opening || (task.themes?.[0]?.replace(/([A-Z])/g, " $1") || "Tactics") + " · Puzzle";
            info.appendChild(label);
            const stageDescription = document.createElement("small");
            if (task.kind === "opening") {
                stageDescription.textContent = `${task.opening || "Opening position"} · choose a continuation before revealing the explorer line`;
            } else if (task.kind === "reviewMistake") {
                stageDescription.textContent = `${task.classification || "Review moment"} · you played ${task.played || "?"} · ${(Number(task.loss) || 0).toFixed(1)} pawns lost`;
            } else {
                stageDescription.textContent = [`Rating ${task.rating || "—"}`, (task.themes || []).slice(1, 3).join(", ")].filter(Boolean).join(" · ");
            }
            info.appendChild(stageDescription);
            row.appendChild(info);

            const actions = document.createElement("div");
            actions.className = "wcr-training-actions";
            if (task.url) {
                const link = document.createElement("a");
                link.className = "wcr-btn wcr-small";
                link.href = task.url;
                link.target = "_blank";
                link.rel = "noopener";
                link.textContent = task.kind === "puzzle" ? "Solve on Lichess" : "Analyze";
                actions.appendChild(link);
            }
            if ((task.kind === "reviewMistake" && task.bestMove) || (task.kind === "opening" && task.moves?.length)) {
                const reveal = document.createElement("button");
                reveal.className = "wcr-btn wcr-small";
                reveal.textContent = task.kind === "opening" ? "Reveal line" : "Reveal";
                reveal.onclick = () => {
                    const visible = reveal.dataset.open === "true";
                    reveal.dataset.open = String(!visible);
                    reveal.textContent = visible ? (task.kind === "opening" ? "Reveal line" : "Reveal") : "Hide";
                    solution.hidden = visible;
                };
                const solution = document.createElement("span");
                solution.className = "wcr-training-state";
                solution.hidden = true;
                solution.textContent = task.kind === "opening"
                    ? `Lichess Explorer: ${(task.moves || []).map(move => `${move.san} (${move.games} games)`).join(" · ")}`
                    : `Engine line: ${[task.bestMove, ...(task.line || [])].filter(Boolean).join(" ")}`;
                actions.append(reveal, solution);
            }
            const status = document.createElement("span");
            status.className = `wcr-training-state ${task.status === "solved" || task.status === "done" ? "complete" : task.status === "attempted" ? "attempted" : ""}`;
            status.textContent = task.status === "solved" ? "Solved" : task.status === "attempted" ? "Tried" : task.status === "done" ? "Done" : "New";
            row.appendChild(status);
            if (["opening", "reviewMistake"].includes(task.kind) && task.status !== "done" && task.status !== "solved") {
                const mark = document.createElement("button");
                mark.className = "wcr-btn wcr-small";
                mark.textContent = "Skip stage";
                mark.onclick = async () => {
                    const current = await getTrainingPacks();
                    for (const existingPack of current) {
                        if (existingPack.id === pack.id) {
                            const existingTask = existingPack.tasks.find(item => item.id === task.id);
                            if (existingTask) existingTask.status = "done";
                        }
                    }
                    await trainingStorageSet(TRAINING_PACKS_KEY, current);
                    renderTrainingPacks(current);
                };
                actions.appendChild(mark);
            }
            const practice = document.createElement("button");
            practice.className = "wcr-btn wcr-small wcr-primary";
            setHTML(practice, icon("play",12) + " Play");
            practice.onclick = () => startTrainingSession(pack.id, number);
            actions.prepend(practice);
            row.appendChild(actions);
            stageList.appendChild(row);
        }
        card.appendChild(stageList);
        list.appendChild(card);
    }
    host.replaceChildren(list);
}


async function trainingAccountStats() {
    return trainingStorageGet(TRAINING_STATS_KEY, { xp: 0, solved: 0, sessions: 0, bestStreak: 0 });
}

async function renderTrainingProfile() {
    const host = $("#wcr-training-profile");
    if (!host) return;
    const stats = await trainingAccountStats();
    const xp = Number(stats.xp) || 0;
    const level = Math.floor(xp / 500) + 1;
    const levelProgress = xp % 500;
    host.replaceChildren();
    const h = document.createElement("h3"); setHTML(h, icon("trophy",19) + " Training level " + level);
    const sub = document.createElement("div"); sub.className = "wcr-sub";
    sub.textContent = `${xp} XP · ${Number(stats.solved) || 0} stages cleared · best streak ${Number(stats.bestStreak) || 0}`;
    const bar = document.createElement("div"); bar.className = "wcr-training-progress";
    const fill = document.createElement("i"); fill.style.width = `${levelProgress / 5}%`; bar.appendChild(fill);
    const next = document.createElement("small"); next.textContent = (500 - levelProgress) + " XP to level " + (level + 1);
    host.append(h, sub, bar, next);
}

function renderTrainingSession() {
    const host = $("#wcr-training-session");
    if (!host) return;
    host.replaceChildren();
    if (!trainingSession) { if (document.fullscreenElement === host) void document.exitFullscreen(); return; }
    const { pack, index, score, streak, misses, phase, feedback } = trainingSession;
    const task = pack.tasks[index];
    const panel = document.createElement("section");
    panel.className = "wcr-card wcr-training-hero";
    const heading = document.createElement("h3");
    heading.textContent = phase === "complete" ? "Run complete" : `${pack.title} · Stage ${Math.min(index + 1, pack.tasks.length)}/${pack.tasks.length}`;
    const top = document.createElement("div");
    top.className = "wcr-training-pack-head";
    const expand = document.createElement("button");
    expand.className = "wcr-icon-btn";
    function updateFullscreen() {
        const full = document.fullscreenElement === host;
        expand.title = full ? "Exit fullscreen" : "Enter fullscreen";
        expand.setAttribute("aria-label", expand.title);
        setHTML(expand, icon(full ? "collapse" : "expand",18));
    }
    host.onfullscreenchange = updateFullscreen;
    updateFullscreen();
    expand.onclick = async () => {
        try {
            if (document.fullscreenElement === host) await document.exitFullscreen();
            else await host.requestFullscreen();
        } catch { setTrainingStatus("Chrome couldn’t open fullscreen."); }
    };
    const leave = document.createElement("button");
    leave.className = "wcr-icon-btn";
    leave.title = "Back to playlist";
    leave.setAttribute("aria-label", leave.title);
    setHTML(leave, icon("x"));
    leave.onclick = () => { trainingSession = null; renderTrainingPacksCached(); };
    heading.style.flex = "1";
    top.append(heading, expand, leave);
    panel.appendChild(top);
    const stats = document.createElement("div");
    stats.className = "wcr-training-stats";
    setHTML(stats, `<span>${icon("zap",14)} <b>${score} XP</b></span><span>${icon("chart",14)} <b>${streak}</b> streak</span><span>${icon("x",14)} Misses <b>${misses}</b></span>`);
    panel.appendChild(stats);
    const progress = document.createElement("div");
    progress.className = "wcr-training-progress";
    const fill = document.createElement("i");
    fill.style.width = `${Math.min(100, pack.tasks.length ? index / pack.tasks.length * 100 : 100)}%`;
    progress.appendChild(fill);
    panel.appendChild(progress);
    if (phase === "complete") {
        const rank = score >= pack.tasks.length * 100 ? "S" : score >= pack.tasks.length * 70 ? "A" : "B";
        const summary = document.createElement("p");
        summary.className = "wcr-training-feedback";
        summary.textContent = `Rank ${rank} · ${pack.tasks.length} stages cleared. Your progress is saved on this device.`;
        panel.appendChild(summary);
        const close = document.createElement("button");
        close.className = "wcr-btn";
        close.textContent = "Back to playlist";
        close.onclick = () => { trainingSession = null; renderTrainingPacksCached(); };
        panel.appendChild(close);
        host.appendChild(panel);
        return;
    }
    const label = document.createElement("div");
    label.className = "wcr-sub";
    label.textContent = task.label || task.opening || (task.kind === "puzzle" ? "Lichess puzzle" : "Training position");
    panel.appendChild(label);
    if (task.fen && ["reviewMistake", "opening"].includes(task.kind)) {
        const play = document.createElement("div");
        play.className = "wcr-training-play";
        const board = document.createElement("div");
        board.className = "wcr-training-board";
        board.setAttribute("role", "grid");
        const Ctor = getChessConstructor();
        const game = new Ctor(trainingSession.boardFen || task.fen);
        const theme = readReviewTheme();
        paintBoardTheme(board, theme);
        const legalTargets = new Set(trainingSelectedSquare && phase === "play"
            ? game.moves({ square: trainingSelectedSquare, verbose: true }).map(move => move.to)
            : []);
        const rows = game.board();
        const flip = task.fen.split(" ")[1] === "b";
        const displayRows = flip ? rows.slice().reverse().map(row => row.slice().reverse()) : rows;
        displayRows.forEach((row, rank) => row.forEach((piece, file) => {
            const squareName = `${"abcdefgh"[flip ? 7 - file : file]}${flip ? rank + 1 : 8 - rank}`;
            const square = document.createElement("button");
            square.type = "button";
            square.className = "wcr-training-square";
            if (legalTargets.has(squareName)) square.classList.add(piece ? "legal-capture" : "legal-move");
            paintBoardPiece(square, piece, theme);
            square.setAttribute("aria-label", piece ? `${piece.color === "w" ? "White" : "Black"} ${piece.type} on ${squareName}` : "Empty square");
            square.dataset.square = squareName;
            square.setAttribute("aria-pressed", String(trainingSelectedSquare === squareName));
            square.onclick = () => handleTrainingSquare(squareName);
            board.appendChild(square);
        }));
        label.append(" · You play " + (flip ? "Black" : "White"));
        play.appendChild(board);
        const message = document.createElement("div");
        message.className = "wcr-training-feedback";
        message.textContent = feedback || (phase === "reply" ? "Stockfish is replying…" : phase === "next" ? "Stage cleared" : "Find the strongest move. Click a piece, then its destination.");
        play.appendChild(message);
        panel.appendChild(play);
        if (phase === "next") {
            const next = document.createElement("button");
            next.className = "wcr-btn wcr-primary";
            next.textContent = trainingSession.single ? "Back to playlist" : index + 1 >= pack.tasks.length ? "Finish run" : "Next stage";
            next.onclick = advanceTrainingSession;
            panel.appendChild(next);
        }
    } else {
        const info = document.createElement("p");
        info.className = "wcr-training-feedback";
        info.textContent = "This Lichess puzzle is tracked in your playlist. Open it on Lichess to solve it; use Sync results to update your run.";
        panel.appendChild(info);
        if (task.url) {
            const link = document.createElement("a");
            link.href = task.url; link.target = "_blank"; link.rel = "noopener";
            link.className = "wcr-btn wcr-primary"; link.textContent = "Play puzzle on Lichess";
            panel.appendChild(link);
        }
        const next = document.createElement("button");
        next.className = "wcr-btn"; next.textContent = trainingSession.single ? "Back to playlist" : "Next stage"; next.onclick = advanceTrainingSession;
        panel.appendChild(next);
    }
    host.appendChild(panel);
}

let trainingRenderCache = [];
function renderTrainingPacksCached() { renderTrainingPacks(trainingRenderCache); }

async function startTrainingSession(packId, stage) {
    const packs = await getTrainingPacks();
    const pack = packs.find(item => item.id === packId);
    if (!pack) return;
    trainingRenderCache = packs;
    const first = stage ?? pack.tasks.findIndex(task => task.status !== "solved" && task.status !== "done");
    trainingSession = { pack, single: stage !== undefined, index: first < 0 ? 0 : first, score: 0, streak: 0, misses: 0, taskMisses: 0, replay: first < 0, phase: "play", feedback: "", boardFen: pack.tasks[first < 0 ? 0 : first]?.fen || "" };
    trainingSelectedSquare = null;
    renderTrainingPacks(packs);
    $("#wcr-training-session")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function handleTrainingSquare(clickedSquare) {
    const session = trainingSession;
    if (!session || session.phase !== "play" || !clickedSquare) return;
    const task = session.pack.tasks[session.index];
    if (!task?.fen || !["reviewMistake", "opening"].includes(task.kind)) return;
    const game = new (getChessConstructor())(session.boardFen || task.fen);
    if (!trainingSelectedSquare) {
        const piece = game.get(clickedSquare);
        if (!piece || piece.color !== game.turn()) return;
        trainingSelectedSquare = clickedSquare;
        renderTrainingSession();
        return;
    }
    if (clickedSquare === trainingSelectedSquare) { trainingSelectedSquare = null; renderTrainingSession(); return; }
    let move = null;
    try { move = game.move({ from: trainingSelectedSquare, to: clickedSquare, promotion: "q" }); } catch { move = null; }
    if (!move) {
        const piece = game.get(clickedSquare);
        trainingSelectedSquare = piece?.color === game.turn() ? clickedSquare : null;
        renderTrainingSession();
        return;
    }
    trainingSelectedSquare = null;
    const accepted = task.kind === "reviewMistake" ? [task.bestMove] : (task.moves || []).map(candidate => candidate.san);
    if (!accepted.filter(Boolean).includes(move.san)) {
        session.misses++;
        session.taskMisses++;
        session.streak = 0;
        session.feedback = "Not one of the strongest continuations. Try another move.";
        renderTrainingSession();
        return;
    }
    session.score += session.taskMisses ? 70 : 100;
    session.streak++;
    session.phase = "reply";
    session.boardFen = game.fen();
    session.feedback = `${move.san} — correct. Stockfish is playing the reply…`;
    renderTrainingSession();
    try {
        const result = game.game_over() ? {} : await analyzeFen(game.fen(), { depth: 9, multiPV: 1, quiet: true });
        if (trainingSession !== session) return;
        if (result.bestMove) game.move({ from: result.bestMove.slice(0, 2), to: result.bestMove.slice(2, 4), promotion: result.bestMove[4] || "q" });
        session.boardFen = game.fen();
        session.phase = "next";
        session.feedback = result.bestMove ? `Stockfish replied ${game.history().at(-1)}. Position saved; continue when ready.` : "Stage cleared.";
        task.status = "solved";
        task.completedAt = Date.now();
        const stats = await trainingAccountStats();
        stats.xp = (Number(stats.xp) || 0) + (session.taskMisses ? 70 : 100);
        stats.solved = (Number(stats.solved) || 0) + 1;
        stats.bestStreak = Math.max(Number(stats.bestStreak) || 0, session.streak);
        await trainingStorageSet(TRAINING_STATS_KEY, stats);
        void renderTrainingProfile();
        const packs = await getTrainingPacks();
        const stored = packs.find(item => item.id === session.pack.id);
        if (stored) {
            const storedTask = stored.tasks.find(item => item.id === task.id);
            if (storedTask) { storedTask.status = "solved"; storedTask.completedAt = task.completedAt; }
            session.pack = stored;
            trainingRenderCache = packs;
            await trainingStorageSet(TRAINING_PACKS_KEY, packs);
        }
    } catch (error) {
        session.phase = "next";
        session.feedback = `Stage cleared. Stockfish reply unavailable: ${error.message || error}`;
    }
    renderTrainingSession();
}

async function advanceTrainingSession() {
    if (!trainingSession) return;
    if (trainingSession.single) {
        trainingSession = null;
        renderTrainingPacksCached();
        return;
    }
    const { pack, index } = trainingSession;
    const next = trainingSession.replay
        ? (index + 1 < pack.tasks.length ? index + 1 : -1)
        : pack.tasks.findIndex((task, i) => i > index && task.status !== "solved" && task.status !== "done");
    if (next < 0) {
        trainingSession.phase = "complete";
        const stats = await trainingAccountStats();
        stats.sessions = (Number(stats.sessions) || 0) + 1;
        await trainingStorageSet(TRAINING_STATS_KEY, stats);
    } else {
        trainingSession.index = next;
        trainingSession.phase = "play";
        trainingSession.feedback = "";
        trainingSession.taskMisses = 0;
        trainingSession.boardFen = pack.tasks[next]?.fen || "";
    }
    trainingSelectedSquare = null;
    renderTrainingSession();
}

function getPuzzleBatchRows(payload) {
    const rows = Array.isArray(payload) ? payload :
        Array.isArray(payload?.puzzles) ? payload.puzzles :
        Array.isArray(payload?.batch) ? payload.batch :
        payload?.puzzle ? [payload] : [];
    return rows.map(row => {
        const puzzle = row?.puzzle || row;
        const id = puzzle?.id || row?.id;
        if (!id) return null;
        return {
            id: String(id),
            kind: "puzzle",
            rating: Number(puzzle.rating) || null,
            themes: Array.isArray(puzzle.themes) ? puzzle.themes.map(String) : [],
            status: "new",
            url: `https://lichess.org/training/${encodeURIComponent(id)}`
        };
    }).filter(Boolean);
}

function chooseMistakeAngle() {
    const playerColor = getLiveContext()?.userColor === "b" ? "black" : "white";
    const playerErrors = (state.analysis || []).filter(move => move.color === playerColor && isReviewError(move));
    if (!playerErrors.length) return { angle: "mix", focus: "mixed tactics (no major mistake detected in the current review)" };
    const lostMates = playerErrors.some(move => move.missedMate);
    if (lostMates) return { angle: "mate", focus: `${playerErrors.length} engine-marked mistake(s), including a missed mate` };
    const tactical = playerErrors.some(move => /[x+#]/.test(move.bestMoveSan || "") || /[x+#]/.test(move.san || ""));
    return { angle: tactical ? "mix" : "mix", focus: `${playerErrors.length} engine-marked mistake(s); mixed tactical practice` };
}

function uciToSan(fen, uci) {
    if (!fen || !uci || uci.length < 4) return uci || "";
    try {
        const chess = new (getChessConstructor())();
        chess.load(fen);
        const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" });
        return move?.san || uci;
    } catch { return uci; }
}

function analysisUrlForFen(fen) {
    return `https://lichess.org/analysis/standard/${String(fen).replace(/\s+/g, "_")}`;
}

async function ensureTrainingGameAnalysis() {
    syncMoves();
    if (!state.moves?.length) throw new Error("I can’t see a recorded game yet. Open a completed or ongoing Chess.com game, then try again.");
    const current = state.analysis?.length === state.moves.length &&
        state.analysis.every((item, index) => item.uci && item.uci === state.moves[index]?.uci);
    if (current) return;
    if (state.engine.analysisRunning) throw new Error("Stockfish is already reviewing this game. Wait for it to finish, then create the pack.");
    setTrainingStatus(`Reviewing ${state.moves.length} moves locally to choose a training focus…`, "busy");
    const complete = await analyzeGame({
        depth: Math.min(10, Number(state.settings.analysisDepth) || 10),
        multiPV: 1,
        onProgress: (done, total) => setTrainingStatus(`Reviewing game locally · ${done}/${total} plies…`, "busy")
    });
    if (!complete) throw new Error("I couldn’t finish analyzing this game. Check that the moves are recorded, then try again.");
}

function buildReviewMistakeTasks() {
    const playerColor = getLiveContext()?.userColor === "b" ? "black" : "white";
    return (state.analysis || [])
        .filter(move => move.color === playerColor && isReviewError(move))
        .sort((a, b) => b.chanceLoss - a.chanceLoss)
        .slice(0, 4)
        .map(move => {
            const fen = state.positions?.[Number(move.ply) - 1];
            if (!fen || !move.bestMoveSan) return null;
            return {
                id: `game-${state.gameId}-ply-${move.ply}`,
                kind: "reviewMistake",
                label: `Revisit move ${move.moveNumber}${move.color === "white" ? "." : "..."}${move.san}`,
                classification: move.classification,
                played: move.san,
                loss: move.evaluationLoss,
                fen,
                bestMove: move.bestMoveSan,
                line: Array.isArray(move.reviewLine) ? move.reviewLine.slice(1, 4) : [],
                status: "new",
                url: analysisUrlForFen(fen)
            };
        }).filter(Boolean);
}

async function createOpeningPack(token) {
    if (!state.moves?.length || !state.positions || state.positions.length < 2) {
        throw new Error("Record a game first, then create an opening practice pack from its moves.");
    }
    const playerColor = getLiveContext()?.userColor === "b" ? "black" : "white";
    const positions = state.moves.map((move, index) => ({ move, fen: state.positions[index], index }))
        .filter(item => item.move.color === playerColor && item.move.moveNumber <= 10 && item.fen);
    if (!positions.length) throw new Error("There are no reconstructed opening positions to practice yet.");

    // Limit the number of Lichess requests, perform them sequentially, and
    // only run this after the player explicitly requests pack creation.
    const selected = positions.filter((_, index) => index === 0 || index === positions.length - 1 || index % 3 === 0).slice(0, 4);
    const tasks = [];
    for (let index = 0; index < selected.length; index++) {
        setTrainingStatus(`Checking opening position ${index + 1}/${selected.length} on Lichess…`, "busy");
        const item = selected[index];
        const query = new URLSearchParams({ variant: "standard", fen: item.fen, moves: "5", topGames: "0", recentGames: "0" });
        const result = await lichessGet(`/lichess?${query.toString()}`, token, "explorer.lichess.org");
        const topMoves = (result?.moves || []).slice(0, 3).map(candidate => ({
            san: candidate.san || uciToSan(item.fen, candidate.uci),
            games: Number(candidate.white || 0) + Number(candidate.draws || 0) + Number(candidate.black || 0),
            uci: candidate.uci
        }));
        const recorded = item.move.sanCanonical || item.move.san;
        tasks.push({
            id: `opening-${item.index}-${Date.now()}`,
            kind: "opening",
            label: `Move ${item.move.moveNumber}: choose your continuation`,
            opening: result?.opening?.name || "Opening position",
            fen: item.fen,
            recordedMove: recorded,
            recommended: topMoves[0]?.san || "",
            moves: topMoves,
            status: "new",
            url: analysisUrlForFen(item.fen)
        });
    }
    const openingName = tasks.find(task => task.opening && task.opening !== "Opening position")?.opening || "Opening practice";
    return {
        id: crypto.randomUUID(), createdAt: Date.now(), kind: "opening",
        title: `${openingName} · practice`, focus: `Lichess game explorer · your recorded ${playerColor} moves`, tasks
    };
}

async function createPuzzlePack(kind, token) {
    if (kind === "mistakes") await ensureTrainingGameAnalysis();
    const chosen = kind === "mistakes" ? chooseMistakeAngle() : {
        angle: kind === "mate" ? "mate" : kind,
        focus: kind === "pin" ? "pins and skewers" : kind === "endgame" ? "endgame technique" : kind
    };
    const result = await lichessGet(`/api/puzzle/batch/${encodeURIComponent(chosen.angle)}`, token);
    const account = await trainingStorageGet(LICHESS_ACCOUNT_KEY, null);
    const existingPacks = (await getTrainingPacks()).filter(pack => pack.accountId === account?.id);
    const alreadySaved = new Set(existingPacks.flatMap(pack => pack.tasks.map(task => task.id).filter(Boolean)));
    const puzzleTasks = getPuzzleBatchRows(result).filter(task => !alreadySaved.has(task.id)).slice(0, 12);
    const personalTasks = kind === "mistakes" ? buildReviewMistakeTasks().filter(task => !alreadySaved.has(task.id)) : [];
    const tasks = [...personalTasks, ...puzzleTasks].slice(0, 16);
    if (!tasks.length) throw new Error("Lichess returned no new puzzles for this pack. Try another focus or sync/remove older packs.");
    const title = kind === "mistakes" ? "Tactics · game review" :
        kind === "mate" ? "Checkmate patterns" :
        kind === "fork" ? "Fork practice" :
        kind === "pin" ? "Pin practice" : "Endgame technique";
    const focus = personalTasks.length
        ? `${personalTasks.length} positions from your game · ${chosen.focus}`
        : chosen.focus;
    return { id: crypto.randomUUID(), createdAt: Date.now(), kind, title, focus, tasks };
}

async function createBestFitPack(token) {
    await ensureTrainingGameAnalysis();
    const reviewTasks = buildReviewMistakeTasks();
    if (reviewTasks.length) return createPuzzlePack("mistakes", token);
    if ((state.moves || []).length >= 6) return createOpeningPack(token);
    return createPuzzlePack("mistakes", token);
}

async function persistTrainingPack(pack) {
    const packs = await getTrainingPacks();
    const account = await trainingStorageGet(LICHESS_ACCOUNT_KEY, null);
    if (!account?.id) throw new Error("Link your Lichess account before saving a training pack.");
    pack.accountId = account.id;
    packs.push(pack);
    await trainingStorageSet(TRAINING_PACKS_KEY, packs);
    trainingRenderCache = packs;
    try { renderTrainingPacks(packs); }
    catch (error) {
        console.error("[Wuhp Chess] Pack saved, but the playlist UI could not refresh.", error);
        setTrainingStatus("Pack saved, but the playlist could not refresh. Reload the page.", "error");
        return false;
    }
}

async function verifyTrainingToken(token) {
    const account = await lichessGet("/api/account", token);
    if (!account?.id || !account?.username) throw new Error("Lichess could not verify the account.");
    return { id: account.id, username: account.username };
}

async function importCoachConfig(file) {
    if (file.size > 65536) throw new Error("Choose a JSON file under 64 KB.");
    let config;
    try { config = JSON.parse(await file.text()); }
    catch { throw new Error("Couldn’t read JSON. Check the quotes and commas."); }
    const fields = { geminiApiKey: GEMINI_KEY_STORAGE, groqApiKey: GROQ_KEY_STORAGE, lichessToken: LICHESS_TOKEN_KEY };
    if (!config || typeof config !== "object" || !Object.keys(config).length ||
        Object.keys(config).some(key => !Object.hasOwn(fields, key))) {
        throw new Error("Use only the credential names shown above.");
    }
    const values = {};
    for (const [key, value] of Object.entries(config)) {
        if (typeof value !== "string" || !value.trim() || value.trim() === "..." || /\s/.test(value.trim()))
            throw new Error("Replace or omit " + key + " before importing.");
        values[fields[key]] = value.trim();
    }
    if (values[LICHESS_TOKEN_KEY]) {
        try { values[LICHESS_ACCOUNT_KEY] = await verifyTrainingToken(values[LICHESS_TOKEN_KEY]); }
        catch { throw new Error("Lichess verification failed. Nothing was imported."); }
    }
    try { await chrome.storage.local.set(values); }
    catch { throw new Error("Chrome couldn’t save the credentials."); }
    Object.assign(__wuhpStorageCache, values);
    loadApiKey();
    loadGroqApiKey();
    refreshKeyStatus();
    updateGroqKeyStatus();
    if ($("#wcr-coach-chat .wcr-empty")) renderCoachEmpty();
    for (const [key, selector] of [[GEMINI_KEY_STORAGE,"#wcr-gemini-key"],[GROQ_KEY_STORAGE,"#wcr-groq-key"],[LICHESS_TOKEN_KEY,"#wcr-lichess-token"]])
        if (values[key]) $(selector).value = "";
    const account = values[LICHESS_ACCOUNT_KEY];
    if (account) {
        trainingActiveAccountId = account.id;
        $("#wcr-link-status").textContent = "";
        renderLichessAccount(account);
        renderTrainingPacks(await getTrainingPacks());
    }
    return "Saved " + Object.keys(config).join(", ") + ".";
}

async function connectLichessAccount() {
    const input = $("#wcr-lichess-token");
    const token = String(input?.value || "").trim();
    if (!token) throw new Error("Paste a Lichess token with puzzle:read permission first.");
    $("#wcr-link-status").textContent = "Verifying Lichess token…";
    const account = await verifyTrainingToken(token);
    await chrome.storage.local.set({ [LICHESS_TOKEN_KEY]: token, [LICHESS_ACCOUNT_KEY]: account });
    $("#wcr-link-status").textContent = "";
    trainingActiveAccountId = account.id;
    input.value = "";
    renderLichessAccount({ id: account.id, username: account.username });
    renderTrainingPacks(await getTrainingPacks());
    setTrainingStatus(`Linked as ${account.username}. Create a pack or sync results when you choose.`, "ready");
}

function renderLichessAccount(account) {
    const badge = $("#wcr-lichess-status");
    const label = $("#wcr-lichess-account");
    if (!badge || !label) return;
    if (account?.username) {
        badge.textContent = "Linked";
        badge.dataset.state = "ready";
        label.textContent = `Linked to Lichess as ${account.username}. Packs are saved locally and associated with this account.`;
    } else {
        badge.textContent = "Not linked";
        badge.dataset.state = "idle";
        label.textContent = "Link your account to build packs and sync puzzle results. Nothing syncs in the background.";
    }
}

async function syncLichessPuzzleProgress() {
    const token = await trainingStorageGet(LICHESS_TOKEN_KEY, "");
    if (!token) throw new Error("Link your Lichess account in Config first.");
    setTrainingStatus("Checking recent Lichess puzzle activity…", "busy");
    const payload = await lichessGet("/api/puzzle/activity?max=100", token);
    const activity = Array.isArray(payload) ? payload : payload?.activity || [];
    const latestById = new Map();
    for (const attempt of activity) {
        const id = attempt?.puzzle?.id || attempt?.id;
        if (id && !latestById.has(String(id))) latestById.set(String(id), attempt);
    }
    const packs = await getTrainingPacks();
    const account = await trainingStorageGet(LICHESS_ACCOUNT_KEY, null);
    let updated = 0;
    for (const pack of packs.filter(item => item.accountId === account?.id)) {
        for (const task of pack.tasks) {
            if (task.kind !== "puzzle" || task.status === "solved") continue;
            const attempt = latestById.get(String(task.id));
            if (!attempt) continue;
            task.status = attempt.win ? "solved" : "attempted";
            task.completedAt = Number(attempt.date) || Date.now();
            updated++;
        }
    }
    await trainingStorageSet(TRAINING_PACKS_KEY, packs);
    renderTrainingPacks(packs);
    setTrainingStatus(`Sync complete for ${account?.username || "your account"}: ${updated} playlist item(s) updated.`, "ready");
}

function setupTrainingUI() {
    $("#wcr-config-link").onclick = () => setTab("config");
    const importer = $("#wcr-import");
    importer.onclick = () => {
        const picker = document.createElement("input");
        picker.type = "file";
        picker.accept = ".json,application/json";
        picker.onchange = async () => {
            if (!picker.files.length) return;
            const status = $("#wcr-import-status");
            status.textContent = "Importing…";
            importer.disabled = true;
            try { status.textContent = await importCoachConfig(picker.files[0]); }
            catch (error) { status.textContent = error.message; }
            finally { importer.disabled = false; }
        };
        picker.click();
    };
    const connect = $("#wcr-lichess-connect");
    const unlink = $("#wcr-lichess-disconnect");
    const create = $("#wcr-training-create");
    const sync = $("#wcr-training-sync");
    if (!connect || !create || !sync) return;

    connect.onclick = async () => {
        try { await connectLichessAccount(); }
        catch (error) {
            $("#wcr-link-status").textContent = error.message || "Link failed.";
        }
    };
    unlink.onclick = async () => {
        await chrome.storage.local.remove([LICHESS_TOKEN_KEY, LICHESS_ACCOUNT_KEY]);
        trainingActiveAccountId = null;
        $("#wcr-link-status").textContent = "Unlinked. Saved packs remain on this device.";
        renderLichessAccount(null);
        renderTrainingPacks(await getTrainingPacks());
        setTrainingStatus("Lichess account unlinked. Existing packs remain stored for that account.");
    };
    create.onclick = async () => {
        create.disabled = true;
        try {
            const token = await trainingStorageGet(LICHESS_TOKEN_KEY, "");
            if (!token) throw new Error("Link your Lichess account in Config first.");
            const kind = $("#wcr-training-kind")?.value || "bestFit";
            const pack = kind === "bestFit"
                ? await createBestFitPack(token)
                : kind === "opening"
                    ? await createOpeningPack(token)
                    : await createPuzzlePack(kind, token);
            if (await persistTrainingPack(pack) === false) return;
            setTrainingStatus(`Created “${pack.title}” with ${pack.tasks.length} task(s).`, "ready");
        } catch (error) {
            setTrainingStatus(error.message || String(error), "error");
            log(`Training pack creation failed: ${error.message || error}`, "error");
        } finally { create.disabled = false; }
    };
    sync.onclick = async () => {
        sync.disabled = true;
        try { await syncLichessPuzzleProgress(); }
        catch (error) {
            setTrainingStatus(error.message || String(error), "error");
            log(`Lichess puzzle sync failed: ${error.message || error}`, "error");
        } finally { sync.disabled = false; }
    };

    Promise.all([
        trainingStorageGet(LICHESS_ACCOUNT_KEY, null),
        getTrainingPacks()
    ]).then(([account, packs]) => {
        trainingActiveAccountId = account?.id || null;
        renderLichessAccount(account);
        renderTrainingPacks(packs);
    }).catch(error => log(`Training pack storage failed: ${error.message || error}`, "error"));
}


/* ===== 60-lifecycle.js ===== */
// ------------------------------------------------------------
    // Observers
    // ------------------------------------------------------------

    let boardObserver = null;
    let moveObserver = null;
    let documentObserver = null;

    let boardTimer = null;
    let moveTimer = null;

    function scheduleBoardCapture() {
        clearTimeout(boardTimer);
        boardTimer = setTimeout(() => captureBoard("mutation"), 120);
    }

    function scheduleMoveSync() {
        clearTimeout(moveTimer);
        moveTimer = setTimeout(() => syncMoves(), 100);
    }

    function attachObservers() {
        const board = findBoardElement();
        const moveList = $("wc-simple-move-list");

        // Chess.com is a SPA: drop observers whose element was replaced.
        if (boardObserver && board && !board.__wcrObserved) {
            boardObserver.disconnect();
            boardObserver = null;
        }

        if (moveObserver && moveList && !moveList.__wcrObserved) {
            moveObserver.disconnect();
            moveObserver = null;
        }

        if (board && !boardObserver) {
            boardObserver = new MutationObserver(scheduleBoardCapture);
            boardObserver.observe(board, {
                subtree: true,
                childList: true,
                attributes: true,
                attributeFilter: ["class"]
            });
            board.__wcrObserved = true;
            log("Board observer attached.");
        }

        if (moveList && !moveObserver) {
            moveObserver = new MutationObserver(scheduleMoveSync);
            moveObserver.observe(moveList, {
                subtree: true,
                childList: true,
                characterData: true,
                attributes: true
            });
            moveList.__wcrObserved = true;
            log("Move-list observer attached.");
        }

        if ((!board || !moveList) && !documentObserver) {
            documentObserver = new MutationObserver(() => attachObservers());
            documentObserver.observe(document.body, {
                childList: true,
                subtree: true
            });
        }

        if (board && moveList && documentObserver) {
            documentObserver.disconnect();
            documentObserver = null;
        }

        if (board) captureBoard("initial");
        if (moveList) syncMoves();
    }

    // ------------------------------------------------------------
    // Initialization
    // ------------------------------------------------------------

    function initialize() {
        createUI();

        log("Wuhp Chess Recorder initialized.");

        if (typeof Chess === "undefined" && typeof window.Chess === "undefined") {
            log("chess.js is NOT loaded - move reconstruction disabled.", "error");
        }

        log("Waiting for a Chess.com game.");

        attachObservers();
        updateUI();

        setInterval(() => {
            try { attachObservers(); } catch (e) { console.error(e); }
        }, 2000);

        setInterval(() => {
            if (state.paused) return;

            try {
                syncMoves();
                captureBoard("periodic");
                scheduleAutoHint();
            } catch (e) {
                console.error("[Wuhp Chess]", e);
            }
        }, 1500);

        installPreviewGestures();
        document.addEventListener("click", handleBoardClick, true);
        window.addEventListener("resize", scheduleOverlay);
        window.addEventListener("scroll", scheduleOverlay, true);
        setInterval(scheduleOverlay, 500);

        // Alt+M toggles the microphone.
        document.addEventListener("keydown", event => {
            if (state.closed) return;

            if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === "KeyM") {
                event.preventDefault();
                toggleListening();
            }
        }, true);

        state.initialized = true;
    }

    try {
        initialize();
    } catch (error) {
        console.error("[Wuhp Chess] Initialization failed:", error);
    }

})().catch(error => console.error("[Wuhp Chess] Extension startup failed", error));
