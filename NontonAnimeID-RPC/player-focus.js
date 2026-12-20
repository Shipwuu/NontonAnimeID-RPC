// Runs on the NontonAnimeID streaming page (top frame only).
//
// 1. Finds the player <iframe> and gives it keyboard focus, so shortcuts
//    like "f" (fullscreen) work without clicking or scrolling to the
//    player first. The part inside the iframe is player-frame.js.
// 2. Shift+P / Shift+N (previous / next episode) also work while the
//    focus is outside the player: they are forwarded to player-frame.js.
//
// Keep MESSAGE_SOURCE and EPISODE_SHORTCUTS in sync with player-frame.js.

(function () {
    "use strict";

    // Only on streaming pages (same rule as content.js).
    if (!/-episode-\d+\/?$/i.test(window.location.pathname)) {
        return;
    }

    const MESSAGE_SOURCE = "nontonanimeid-rpc";

    const EPISODE_SHORTCUTS = {
        Comma: "prev",
        Period: "next"
    };

    const PLAYER_IFRAME_SELECTOR =
        "#videoku iframe, .player_embed iframe";

    const handledIframes = new WeakSet();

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

    function getPlayerIframe() {
        return document.querySelector(PLAYER_IFRAME_SELECTOR);
    }

    function postToPlayer(iframe, action) {
        if (!iframe || !iframe.contentWindow) {
            return;
        }

        let targetOrigin = "*";

        try {
            targetOrigin = new URL(iframe.src).origin;
        } catch (error) {
            // keep "*"
        }

        iframe.contentWindow.postMessage(
            {
                source: MESSAGE_SOURCE,
                action: action
            },
            targetOrigin
        );
    }

    function focusPlayer(iframe) {
        // Do not steal focus from a text field (e.g. the search box).
        if (isTyping(document.activeElement)) {
            return;
        }

        iframe.focus({ preventScroll: true });
        postToPlayer(iframe, "focus-player");
    }

    function setupIframe(iframe) {
        if (handledIframes.has(iframe)) {
            return;
        }

        handledIframes.add(iframe);

        // The site marks the iframe loading="lazy", so it would not load
        // until it is scrolled into view. Load it right away.
        iframe.loading = "eager";

        // "load" fires again when the site switches server / episode,
        // so the new player gets focus too.
        iframe.addEventListener("load", () => {
            focusPlayer(iframe);
        });

        focusPlayer(iframe);

        console.log(
            "[NontonAnimeID RPC] Player iframe found:",
            iframe.src
        );
    }

    function scan() {
        const iframe = getPlayerIframe();

        if (iframe) {
            setupIframe(iframe);
        }
    }

    scan();

    new MutationObserver(scan).observe(document.documentElement, {
        childList: true,
        subtree: true
    });

    // Episode shortcuts while the focus is outside the player iframe.
    // (When the focus is inside the iframe, player-frame.js handles them.)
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

            const iframe = getPlayerIframe();

            if (!iframe) {
                return;
            }

            event.preventDefault();

            focusPlayer(iframe);
            postToPlayer(iframe, action);
        },
        true
    );
})();
