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
