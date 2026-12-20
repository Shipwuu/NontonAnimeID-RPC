// Runs INSIDE the player iframe (kotakanimeid.link), see manifest.json.
//
// 1. Focuses the JW Player element as soon as it is ready, so keyboard
//    shortcuts like "f" (fullscreen), space, "m" and the arrows work
//    without clicking the player first.
// 2. Shift+P / Shift+N click the site's own "Prev Eps" / "Next Eps"
//    buttons (button[data-ep-prev] / button[data-ep-next]).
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

    let focusPending = true;
    let waitObserver = null;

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
})();
