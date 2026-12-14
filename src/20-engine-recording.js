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
