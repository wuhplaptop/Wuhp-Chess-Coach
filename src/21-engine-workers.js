    // Each port owns one WASM worker in the offscreen host. A worker processes
    // one UCI exchange at a time, including its readiness handshake.
    const auxiliaryWorkers = new Map();

    function closeAuxiliaryWorkers() {
        for (const slot of auxiliaryWorkers.values()) slot.close?.();
        auxiliaryWorkers.clear();
    }

    function auxiliarySearch(name, fen, options) {
        let slot = auxiliaryWorkers.get(name);
        if (!slot) {
            slot = {tail:Promise.resolve(), worker:null, close:null};
            auxiliaryWorkers.set(name,slot);
        }
        const search = async () => {
            const valid = () => !state.closed && auxiliaryWorkers.get(name) === slot && (!options.current || options.current());
            if (!valid()) return {lines:[],bestMove:null};
            const store = {};
            let timer, stopped = false;
            const side = fen.split(" ")[1];
            try {
                if (!slot.worker) {
                    const worker = await createEngineWorker(name === "review-full");
                    if (!valid()) { worker.terminate(); return {lines:[],bestMove:null}; }
                    slot.worker = worker;
                    slot.close = () => {
                        slot.worker = null;
                        worker.terminate();
                        slot.reject?.(new Error("Stockfish worker closed."));
                    };
                    worker.onerror = e => {
                        slot.failure = e.message || "Worker disconnected";
                        slot.close();
                    };
                    await exchange("uci","uciok",45000);
                    worker.postMessage("setoption name Hash value 16");
                }
                const worker = slot.worker;
                worker.postMessage("setoption name MultiPV value "+options.multiPV);
                await exchange("isready","readyok",15000);
                if (!valid()) return {lines:[],bestMove:null};
                worker.postMessage("position fen "+fen);
                const go = options.mateMoves ? "mate "+options.mateMoves+" movetime "+options.mateTimeout :
                    options.movetime ? "movetime "+options.movetime : "depth "+options.depth;
                const started = performance.now();
                if (options.current) timer = setInterval(() => {
                    if (!stopped && !valid() && slot.worker) { stopped=true; slot.worker.postMessage("stop"); }
                },150);
                const restrict = options.searchMove;
                if (restrict && !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(restrict)) throw Error("Invalid candidate square");
                const message = await exchange("go "+go+(restrict ? " searchmoves "+restrict : ""),"bestmove ",options.mateTimeout ? options.mateTimeout+10000 : 120000);
                const result = {bestMove:message.split(" ")[1],info:store[1],ponder:message.split(" ponder ")[1],lines:linesFromStore(store),
                    mateSearchTimedOut:Boolean(options.mateMoves && performance.now()-started >= options.mateTimeout-50)};
                if (!restrict && !options.mateMoves && state.settings.detectMate) recordMateEvidence(fen,result);
                return result;
            } catch (error) {
                slot.close?.();
                throw error;
            } finally { clearInterval(timer); }

            function exchange(command, prefix, timeout) {
                return new Promise((resolve,reject) => {
                    const worker = slot.worker;
                    if (!worker) return reject(new Error(slot.failure || "Worker unavailable"));
                    const deadline=setTimeout(()=>finish(new Error("Stockfish timed out on "+command)),timeout);
                    function finish(error, value) {
                        clearTimeout(deadline); worker.onmessage=null; slot.reject=null;
                        if (error) reject(error); else resolve(value);
                    }
                    slot.reject=finish;
                    worker.onmessage=({data})=>{
                        if (data.startsWith(prefix)) finish(null,data);
                        else if (data.startsWith("info ")) {
                            const line=decodeEngineInfo(data,side);
                            if (line && !/\b(upperbound|lowerbound)\b/.test(data)) store[line.multipv]=line;
                        }
                    };
                    try { worker.postMessage(command); } catch(error) { finish(error); }
                });
            }
        };
        const job=slot.tail.then(search);
        slot.tail=job.catch(()=>{});
        return job;
    }
