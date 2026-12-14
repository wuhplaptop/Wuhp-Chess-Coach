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
