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
