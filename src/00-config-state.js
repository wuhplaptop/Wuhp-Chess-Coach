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
