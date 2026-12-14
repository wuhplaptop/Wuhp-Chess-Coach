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
