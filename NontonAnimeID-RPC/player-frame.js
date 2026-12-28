// Runs INSIDE the player iframe (kotakanimeid.link), see manifest.json.
//
// 1. Focuses the JW Player element as soon as it is ready, so keyboard
//    shortcuts like "f" (fullscreen), space, "m" and the arrows work
//    without clicking the player first.
// 2. Shift+P / Shift+N click the site's own "Prev Eps" / "Next Eps"
//    buttons (button[data-ep-prev] / button[data-ep-next]).
//
// 3. Tries to start playback by itself (AUTOPLAY), by pressing the
//    player's own big play button once the player is ready.
//
// 4. Reports which episode the player is showing to the streaming page
//    (content.js). The site's auto-next switches episode inside the
//    player without changing the page address, so the address alone is
//    not enough to know the current episode.
//
// 5. Reports the video position (current time, duration, paused) so the
//    streaming page can show a progress bar in Discord.
//
// Keep MESSAGE_SOURCE and EPISODE_SHORTCUTS in sync with player-focus.js.

(function () {
    "use strict";

    const LOG_PREFIX = "[NontonAnimeID RPC]";
    const MESSAGE_SOURCE = "nontonanimeid-rpc";

    // Used together with Shift. Uses event.code so it ignores keyboard layout.
    const EPISODE_SHORTCUTS = {
        Comma: "prev",
        Period: "next"
    };

    const PLAYER_SELECTOR = "#playerku";
    const WAIT_TIMEOUT_MS = 30000;

    // Press the big play button once the player is ready.
    // Browsers may still block autoplay with sound; if so, the button
    // stays and you can press it (or Space) yourself.
    const AUTOPLAY = true;
    const AUTOPLAY_MAX_ATTEMPTS = 3;
    const AUTOPLAY_RETRY_MS = 2500;
    const AUTOPLAY_POLL_MS = 500;
    const AUTOPLAY_GIVE_UP_MS = 30000;

    const EPISODE_POLL_MS = 1000;
    const EPISODE_RESEND_MS = 5000;

    let focusPending = true;
    let waitObserver = null;

    let lastReportedEpisode = null;
    let lastReportTime = 0;

    let autoplayAttempts = 0;
    let autoplayLastAttempt = 0;

    function getPlayer() {
        const player = document.querySelector(PLAYER_SELECTOR);

        // JW Player adds .jw-wrapper once the player is set up.
        if (player && player.querySelector(".jw-wrapper")) {
            return player;
        }

        return null;
    }

    function isTyping(element) {
        if (!element) {
            return false;
        }

        const tag = element.tagName;

        return (
            tag === "INPUT" ||
            tag === "TEXTAREA" ||
            tag === "SELECT" ||
            element.isContentEditable === true
        );
    }

    function focusPlayer() {
        const player = getPlayer();

        if (!player) {
            return false;
        }

        try {
            window.focus();
        } catch (error) {
            // ignore
        }

        player.focus({ preventScroll: true });

        return true;
    }

    function tryPendingFocus() {
        if (!focusPending) {
            return;
        }

        if (focusPlayer()) {
            focusPending = false;

            if (waitObserver) {
                waitObserver.disconnect();
                waitObserver = null;
            }

            console.log(
                `${LOG_PREFIX} Player focused.`
            );
        }
    }

    function getPlayerState(player) {
        const match = player.className.match(/jw-state-(\w+)/);

        return match ? match[1] : null;
    }

    // JW Player listens to the whole mouse sequence, not only "click".
    function pressLikeMouse(element) {
        const options = {
            bubbles: true,
            cancelable: true,
            view: window,
            button: 0
        };

        for (const type of [
            "pointerdown",
            "mousedown",
            "pointerup",
            "mouseup",
            "click"
        ]) {
            const EventClass = type.startsWith("pointer")
                ? window.PointerEvent || window.MouseEvent
                : window.MouseEvent;

            element.dispatchEvent(new EventClass(type, options));
        }
    }

    // Returns true when autoplay is finished (started or given up).
    function tryAutoplay() {
        const player = getPlayer();

        if (!player) {
            return false;
        }

        const state = getPlayerState(player);

        if (state === "playing" || state === "buffering") {
            console.log(`${LOG_PREFIX} Playing.`);

            return true;
        }

        // Only act on a player that has not started yet.
        if (state !== "idle" && state !== "paused") {
            return false;
        }

        if (autoplayAttempts >= AUTOPLAY_MAX_ATTEMPTS) {
            return true;
        }

        if (Date.now() - autoplayLastAttempt < AUTOPLAY_RETRY_MS) {
            return false;
        }

        const button = player.querySelector(".jw-icon-display");

        if (!button) {
            return false;
        }

        autoplayAttempts++;
        autoplayLastAttempt = Date.now();

        console.log(
            `${LOG_PREFIX} Autoplay attempt`,
            autoplayAttempts
        );

        pressLikeMouse(button);

        return false;
    }

    function startAutoplay() {
        if (!AUTOPLAY) {
            return;
        }

        const startedAt = Date.now();

        const timer = setInterval(() => {
            if (
                tryAutoplay() ||
                Date.now() - startedAt > AUTOPLAY_GIVE_UP_MS
            ) {
                clearInterval(timer);
            }
        }, AUTOPLAY_POLL_MS);
    }

    // Episode shown by the player, e.g. "Sousou no Frieren Episode 22".
    function readPlayerEpisode() {
        const player = document.querySelector(PLAYER_SELECTOR);

        if (!player) {
            return null;
        }

        const titleElement =
            player.querySelector(".jw-title-primary");

        const text =
            (titleElement && titleElement.textContent) ||
            player.getAttribute("aria-label") ||
            "";

        const match = text.match(/Episode\s+(\d+)/i);

        return match ? match[1] : null;
    }

    function postToParent(message) {
        if (window.parent === window) {
            return;
        }

        const parentOrigin =
            (window.location.ancestorOrigins &&
                window.location.ancestorOrigins[0]) ||
            "*";

        window.parent.postMessage(message, parentOrigin);
    }

    // Position of the video: { currentTime, duration, paused } in seconds.
    function readVideoState() {
        const player = document.querySelector(PLAYER_SELECTOR);
        const video = player && player.querySelector("video");

        if (!video) {
            return null;
        }

        const duration = video.duration;
        const currentTime = video.currentTime;

        // Unknown or endless (live) video: nothing useful to show.
        if (
            !Number.isFinite(duration) ||
            duration <= 0 ||
            !Number.isFinite(currentTime)
        ) {
            return null;
        }

        return {
            currentTime: currentTime,
            duration: duration,
            paused: video.paused === true || video.ended === true
        };
    }

    function reportVideoState() {
        const state = readVideoState();

        if (!state) {
            return;
        }

        postToParent({
            source: MESSAGE_SOURCE,
            action: "video-state",
            currentTime: state.currentTime,
            duration: state.duration,
            paused: state.paused
        });
    }

    function reportEpisode() {
        const episode = readPlayerEpisode();

        if (!episode) {
            return;
        }

        const now = Date.now();

        // Send on change, and again every few seconds in case the
        // streaming page was not listening yet when it was first sent.
        if (
            episode === lastReportedEpisode &&
            now - lastReportTime < EPISODE_RESEND_MS
        ) {
            return;
        }

        if (episode !== lastReportedEpisode) {
            console.log(
                `${LOG_PREFIX} Player episode:`,
                episode
            );
        }

        lastReportedEpisode = episode;
        lastReportTime = now;

        postToParent({
            source: MESSAGE_SOURCE,
            action: "episode-changed",
            episode: episode
        });
    }

    function startEpisodeWatcher() {
        setInterval(() => {
            reportEpisode();
            reportVideoState();
        }, EPISODE_POLL_MS);
    }

    function clickEpisodeButton(action) {
        const selector =
            action === "next"
                ? "button[data-ep-next]"
                : "button[data-ep-prev]";

        const button = document.querySelector(selector);

        // The site fills the title with the target episode. No title
        // means there is no previous / next episode.
        if (!button || !button.getAttribute("title")) {
            console.log(
                `${LOG_PREFIX} No ${action} episode available.`
            );

            return false;
        }

        console.log(
            `${LOG_PREFIX} Episode shortcut:`,
            action,
            button.getAttribute("title")
        );

        button.click();

        return true;
    }

    // Keyboard shortcuts while the focus is inside the player.
    document.addEventListener(
        "keydown",
        (event) => {
            if (
                !event.shiftKey ||
                event.ctrlKey ||
                event.altKey ||
                event.metaKey ||
                event.repeat
            ) {
                return;
            }

            const action = EPISODE_SHORTCUTS[event.code];

            if (!action || isTyping(event.target)) {
                return;
            }

            event.preventDefault();
            event.stopPropagation();

            clickEpisodeButton(action);
        },
        true
    );

    // Requests from the streaming page (player-focus.js).
    window.addEventListener("message", (event) => {
        if (event.source !== window.parent) {
            return;
        }

        const data = event.data;

        if (!data || data.source !== MESSAGE_SOURCE) {
            return;
        }

        if (data.action === "focus-player") {
            focusPending = true;
            tryPendingFocus();

            return;
        }

        if (data.action === "prev" || data.action === "next") {
            clickEpisodeButton(data.action);
        }
    });

    // Wait for the player to be ready, then focus it.
    tryPendingFocus();

    if (focusPending) {
        waitObserver = new MutationObserver(tryPendingFocus);

        waitObserver.observe(document.documentElement, {
            childList: true,
            subtree: true
        });

        setTimeout(() => {
            if (waitObserver) {
                waitObserver.disconnect();
                waitObserver = null;
            }
        }, WAIT_TIMEOUT_MS);
    }

    startAutoplay();
    startEpisodeWatcher();
})();
