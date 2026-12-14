// This script runs only in the extension's offscreen document.
(() => {
    "use strict";
    function parseModel2VecFiles(tokenizerText, safetensorsBuffer) {
        if (typeof tokenizerText !== "string" || !safetensorsBuffer || safetensorsBuffer.byteLength < 16) {
            throw new Error("Model files were incomplete.");
        }
        const tokenizerJson = JSON.parse(tokenizerText);
        const vocab = tokenizerJson?.model?.vocab;
        if (!vocab || !vocab["[UNK]"]) throw new Error("Model tokenizer vocabulary was not found.");

        const headerLength = Number(new DataView(safetensorsBuffer, 0, 8).getBigUint64(0, true));
        if (!Number.isFinite(headerLength) || headerLength < 2 || headerLength > 1024 * 1024 || headerLength + 8 >= safetensorsBuffer.byteLength) {
            throw new Error("Model weights have an invalid safetensors header.");
        }
        const header = JSON.parse(new TextDecoder().decode(new Uint8Array(safetensorsBuffer, 8, headerLength)));
        const entry = Object.entries(header).find(([name, info]) =>
            name !== "__metadata__" && info?.dtype === "F32" && Array.isArray(info.shape) && info.shape.length === 2
        );
        if (!entry) throw new Error("Could not find the static embedding matrix.");
        const [, info] = entry;
        const [rows, dimensions] = info.shape;
        const [start, end] = info.data_offsets;
        const byteStart = 8 + headerLength + start;
        if (dimensions !== 256 || rows < Object.keys(vocab).length || end - start !== rows * dimensions * 4 || byteStart + end - start > safetensorsBuffer.byteLength) {
            throw new Error("Model embedding dimensions did not match its tokenizer.");
        }
        const vectors = new Float32Array(safetensorsBuffer, byteStart, rows * dimensions);
        return { vocab, vectors, dimensions };
    }

    function model2VecTokens(text, vocab) {
        let normalized = String(text || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/g, " ");
        normalized = normalized.replace(/[\t\n\r\s]+/g, " ").trim().toLowerCase();
        try { normalized = normalized.normalize("NFD").replace(/\p{M}/gu, ""); } catch { /* older browser */ }
        const words = normalized.match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) || [];
        const ids = [];
        const unknownId = vocab["[UNK]"];
        for (const word of words) {
            const chars = Array.from(word);
            if (chars.length > 100) { ids.push(unknownId); continue; }
            let start = 0;
            const pieces = [];
            let failed = false;
            while (start < chars.length) {
                let end = chars.length;
                let found = null;
                while (start < end) {
                    const raw = chars.slice(start, end).join("");
                    const piece = start ? "##" + raw : raw;
                    if (Object.prototype.hasOwnProperty.call(vocab, piece)) {
                        found = vocab[piece];
                        break;
                    }
                    end--;
                }
                if (found === null) { failed = true; break; }
                pieces.push(found);
                start = end;
            }
            if (failed) ids.push(unknownId);
            else ids.push(...pieces);
        }
        return ids.filter(id => Number.isInteger(id) && id >= 0);
    }

    function model2VecSentence(text, model) {
        const ids = model2VecTokens(text, model.vocab);
        if (!ids.length) return null;
        const vector = new Float32Array(model.dimensions);
        let used = 0;
        for (const id of ids) {
            // Unknown tokens add no useful intent signal; skip them when possible.
            if (id === model.vocab["[UNK]"]) continue;
            const offset = id * model.dimensions;
            for (let d = 0; d < model.dimensions; d++) vector[d] += model.vectors[offset + d];
            used++;
        }
        if (!used) return null;
        let norm = 0;
        for (let d = 0; d < vector.length; d++) { vector[d] /= used; norm += vector[d] * vector[d]; }
        norm = Math.sqrt(norm) || 1;
        for (let d = 0; d < vector.length; d++) vector[d] /= norm;
        return vector;
    }

    const REPEAT_INTENT_EXAMPLES = [
        "Could you repeat that?", "Can you say that again?", "What was that?",
        "I didn't catch that.", "I missed the last thing you said.", "Say it one more time.",
        "Could you go over that again?", "What did you just say?", "Sorry, I missed that.",
        "I couldn't hear you.", "Can you repeat your last answer?", "Please repeat the last part.",
        "Run that by me again.", "Can you replay that?", "Could you say that one more time?"
    ];
    const NON_REPEAT_INTENT_EXAMPLES = [
        "What was that move?", "What did that move do?", "What was that tactic?",
        "What does that mean?", "Why did you recommend that?", "What was that opening?",
        "Could you explain that move?", "What happened in the game?", "What should I do now?",
        "Why is that a good move?", "What was the point of that?", "Can you explain the position?"
    ];
    const SETUP_CONFIRM_INTENT_EXAMPLES = {
        confirm: [
            "Yes, that is what I meant.", "That's right, you understood me.", "Exactly, go ahead with that.",
            "That's the one I want to learn.", "The suggested opening is correct.", "Yes, let's use that setup.",
            "You got it, start with that.", "Correct, continue with that choice.", "I agree with that interpretation.",
            "That sounds right to me.", "Go with the opening you suggested.", "Yes, choose that one.",
            "Sure, that works for me.", "Go ahead with your suggestion.", "Yes, use the option you suggested."
        ],
        deny: [
            "No, that's not what I meant.", "That's the wrong opening.", "You misunderstood what I asked.",
            "Not that one.", "Neither of those choices.", "None of those are right.",
            "I meant something different.", "That interpretation is incorrect.", "No, choose another opening.",
            "That's not the setup I want.", "You heard me wrong.", "No, not that.",
            "No thanks, I meant a different setup.", "I'm looking for something else.", "That isn't the one I meant."
        ]
    };
    const COACHING_PLAN_INTENT_EXAMPLES = {
        plan: [
            "Help me learn an opening and guide my moves as the game develops.",
            "Can you walk me through the Ruy Lopez against whatever my opponent plays?",
            "I want a multi move plan for building control of the center.",
            "Help me develop my pieces and keep improving my position over the next few turns.",
            "Let's work on creating a strong kingside attack step by step.",
            "I keep struggling to get space on the queenside; help me build a plan.",
            "Teach me how to play this opening and adjust when the opponent changes the line.",
            "Can we work on a setup for my knights to control central squares?",
            "I would like guidance through a complete opening, one turn at a time.",
            "Help me establish a better presence in the middle of the board.",
            "I want to practice a variation and understand the ideas behind each move.",
            "Give me a long term strategy for developing and coordinating my pieces."
        ],
        ordinary: [
            "What is the best move in this position?",
            "Should I capture the bishop right now?",
            "Why is Nf3 the engine's top move?",
            "What does this move threaten?",
            "Can you explain the last move?",
            "Is the Ruy Lopez a good opening?",
            "What is the Ruy Lopez?",
            "Compare these two candidate moves.",
            "Find a tactic in this position.",
            "Where should I move my queen this turn?",
            "Analyze the current board for blunders.",
            "What should I play here?"
        ]
    };

    function cosineSimilarity(a, b) {
        let score = 0;
        for (let i = 0; i < a.length; i++) score += a[i] * b[i];
        return score;
    }


    const groups = {
        repeat: [REPEAT_INTENT_EXAMPLES, NON_REPEAT_INTENT_EXAMPLES],
        confirmation: [SETUP_CONFIRM_INTENT_EXAMPLES.confirm, SETUP_CONFIRM_INTENT_EXAMPLES.deny],
        plan: [COACHING_PLAN_INTENT_EXAMPLES.plan, COACHING_PLAN_INTENT_EXAMPLES.ordinary]
    };
    let pendingModel;
    async function loadLocalModel() {
        const [tokens, weights] = await Promise.all([
            fetch(chrome.runtime.getURL("vendor/tokenizer.json")),
            fetch(chrome.runtime.getURL("vendor/model.safetensors"))
        ]);
        if (!tokens.ok || !weights.ok) throw Error("Missing bundled phrase model");
        const model = parseModel2VecFiles(await tokens.text(), await weights.arrayBuffer());
        const examples = {};
        for (const [name, pair] of Object.entries(groups)) {
            examples[name] = pair.map(list => list.map(text => model2VecSentence(text, model)).filter(Boolean));
        }
        return {model, examples};
    }

    async function classify(kind, text) {
        pendingModel ??= loadLocalModel().catch(error => {
            pendingModel = null;
            throw error;
        });
        const {model, examples} = await pendingModel;
        const query = model2VecSentence(text, model);
        if (!query) return kind === "confirmation" ? "unknown" : false;
        const [positive, negative] = examples[kind].map(list =>
            Math.max(...list.map(vector => cosineSimilarity(query, vector))));
        if (kind === "repeat") return positive >= 0.68 && positive - negative >= 0.045;
        if (kind === "plan") return positive >= 0.60 && positive - negative >= 0.035;
        if (Math.max(positive, negative) < 0.64 || Math.abs(positive - negative) < 0.035) return "unknown";
        return positive > negative ? "confirm" : "deny";
    }

    chrome.runtime.onMessage.addListener((message, sender, reply) => {
        if (sender.id !== chrome.runtime.id || message?.type !== "wuhp-local-intent") return;
        const {kind, text} = message;
        if (!Object.hasOwn(groups, kind) || typeof text !== "string" || text.length > 8192) {
            reply({ok:false});
            return;
        }
        classify(kind, text).then(result => reply({ok:true, result}), error => {
            console.error("Local intent matching failed", error);
            reply({ok:false});
        });
        return true;
    });
})();
