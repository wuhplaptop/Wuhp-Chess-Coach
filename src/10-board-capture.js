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
