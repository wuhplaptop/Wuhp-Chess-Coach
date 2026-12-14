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
