// ------------------------------------------------------------
    // Observers
    // ------------------------------------------------------------

    let boardObserver = null;
    let moveObserver = null;
    let documentObserver = null;

    let boardTimer = null;
    let moveTimer = null;

    function scheduleBoardCapture() {
        clearTimeout(boardTimer);
        boardTimer = setTimeout(() => captureBoard("mutation"), 120);
    }

    function scheduleMoveSync() {
        clearTimeout(moveTimer);
        moveTimer = setTimeout(() => syncMoves(), 100);
    }

    function attachObservers() {
        const board = findBoardElement();
        const moveList = $("wc-simple-move-list");

        // Chess.com is a SPA: drop observers whose element was replaced.
        if (boardObserver && board && !board.__wcrObserved) {
            boardObserver.disconnect();
            boardObserver = null;
        }

        if (moveObserver && moveList && !moveList.__wcrObserved) {
            moveObserver.disconnect();
            moveObserver = null;
        }

        if (board && !boardObserver) {
            boardObserver = new MutationObserver(scheduleBoardCapture);
            boardObserver.observe(board, {
                subtree: true,
                childList: true,
                attributes: true,
                attributeFilter: ["class"]
            });
            board.__wcrObserved = true;
            log("Board observer attached.");
        }

        if (moveList && !moveObserver) {
            moveObserver = new MutationObserver(scheduleMoveSync);
            moveObserver.observe(moveList, {
                subtree: true,
                childList: true,
                characterData: true,
                attributes: true
            });
            moveList.__wcrObserved = true;
            log("Move-list observer attached.");
        }

        if ((!board || !moveList) && !documentObserver) {
            documentObserver = new MutationObserver(() => attachObservers());
            documentObserver.observe(document.body, {
                childList: true,
                subtree: true
            });
        }

        if (board && moveList && documentObserver) {
            documentObserver.disconnect();
            documentObserver = null;
        }

        if (board) captureBoard("initial");
        if (moveList) syncMoves();
    }

    // ------------------------------------------------------------
    // Initialization
    // ------------------------------------------------------------

    function initialize() {
        createUI();

        log("Wuhp Chess Recorder initialized.");

        if (typeof Chess === "undefined" && typeof window.Chess === "undefined") {
            log("chess.js is NOT loaded - move reconstruction disabled.", "error");
        }

        log("Waiting for a Chess.com game.");

        attachObservers();
        updateUI();

        setInterval(() => {
            try { attachObservers(); } catch (e) { console.error(e); }
        }, 2000);

        setInterval(() => {
            if (state.paused) return;

            try {
                syncMoves();
                captureBoard("periodic");
                scheduleAutoHint();
            } catch (e) {
                console.error("[Wuhp Chess]", e);
            }
        }, 1500);

        installPreviewGestures();
        document.addEventListener("click", handleBoardClick, true);
        window.addEventListener("resize", scheduleOverlay);
        window.addEventListener("scroll", scheduleOverlay, true);
        setInterval(scheduleOverlay, 500);

        // Alt+M toggles the microphone.
        document.addEventListener("keydown", event => {
            if (state.closed) return;

            if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === "KeyM") {
                event.preventDefault();
                toggleListening();
            }
        }, true);

        state.initialized = true;
    }

    try {
        initialize();
    } catch (error) {
        console.error("[Wuhp Chess] Initialization failed:", error);
    }
