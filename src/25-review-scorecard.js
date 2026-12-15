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
