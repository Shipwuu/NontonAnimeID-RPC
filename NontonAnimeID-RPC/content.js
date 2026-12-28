function getPageType() {
    const pathname = window.location.pathname;

    if (/^\/anime\/[^/]+\/?$/i.test(pathname)) {
        return "anime";
    }

    if (/-episode-\d+\/?$/i.test(pathname)) {
        return "streaming";
    }

    return "search";
}

function getAnimeTitle() {
    const title = document.title;

    return title
        .replace(/^\s*Nonton\s+/i, "")
        .replace(/\s+Episode\s+\d+.*$/i, "")
        .replace(/\s+-\s+Nonton Anime ID.*$/i, "")
        .replace(/\s+Sub Indo.*$/i, "")
        .trim();
}

// Episode reported by the player (player-frame.js). The site's auto-next
// changes episode inside the player without changing the page address,
// so when the player says something different from the address, the
// player is right.
let playerEpisode = null;

// Last video position reported by the player (player-frame.js):
// { currentTime, duration, paused, receivedAt }.
let videoState = null;

// ---- Immediate presence update --------------------------------------
// Discord-RPC-Extension asks for the presence every 15 seconds. Sending
// the registration again makes it ask right away (only while this tab is
// the active tab), so pause / resume / seek / episode changes show up
// without waiting for the next round.
const FORCE_UPDATE_MIN_INTERVAL_MS = 5000;
const SEEK_THRESHOLD_MS = 3000;

let lastForcedUpdate = 0;
let forcedUpdateTimer = null;

function requestImmediateUpdate(reason) {
    const wait =
        lastForcedUpdate + FORCE_UPDATE_MIN_INTERVAL_MS - Date.now();

    // Too soon after the previous one: do it once when the wait is over.
    if (wait > 0) {
        if (!forcedUpdateTimer) {
            forcedUpdateTimer = setTimeout(() => {
                forcedUpdateTimer = null;
                requestImmediateUpdate(reason);
            }, wait);
        }

        return;
    }

    lastForcedUpdate = Date.now();

    console.log(
        "[NontonAnimeID RPC] Immediate update:",
        reason
    );

    registerWithDiscordRpc(true);
}

// Compares two video position reports and asks for an update when the
// change is something Discord would not work out by itself.
function checkVideoChange(previous, current) {
    let reason = null;

    if (
        !previous ||
        current.receivedAt - previous.receivedAt >
            VIDEO_STATE_MAX_AGE_MS
    ) {
        reason = "video position available";
    } else if (previous.paused !== current.paused) {
        reason = current.paused ? "paused" : "resumed";
    } else {
        const expected =
            previous.currentTime * 1000 +
            (previous.paused
                ? 0
                : current.receivedAt - previous.receivedAt);

        if (
            Math.abs(current.currentTime * 1000 - expected) >
            SEEK_THRESHOLD_MS
        ) {
            reason = "seek";
        }
    }

    if (!reason) {
        return;
    }

    // Only the progress bar depends on the video position.
    getTimerMode().then((mode) => {
        if (mode === "progress") {
            requestImmediateUpdate(reason);
        }
    });
}

function getEpisode() {
    if (playerEpisode) {
        return playerEpisode;
    }

    const match = window.location.pathname.match(/-episode-(\d+)/i);

    return match ? match[1] : null;
}

// Address of the episode being watched. When the player moved to another
// episode, the episode number in the address is replaced to match.
function getCurrentUrl() {
    const episode = getEpisode();

    if (getPageType() === "streaming" && episode) {
        const path = window.location.pathname.replace(
            /-episode-\d+(?=\/?$)/i,
            `-episode-${episode}`
        );

        return `${window.location.origin}${path}`;
    }

    return window.location.href;
}

window.addEventListener("message", (event) => {
    const data = event.data;

    if (
        !data ||
        data.source !== "nontonanimeid-rpc" ||
        (data.action !== "episode-changed" &&
            data.action !== "video-state")
    ) {
        return;
    }

    // Only accept it from the player iframe of this page.
    const iframe = document.querySelector(
        "#videoku iframe, .player_embed iframe"
    );

    if (!iframe || event.source !== iframe.contentWindow) {
        return;
    }

    if (data.action === "video-state") {
        const currentTime = Number(data.currentTime);
        const duration = Number(data.duration);

        if (
            Number.isFinite(currentTime) &&
            Number.isFinite(duration) &&
            duration > 0
        ) {
            const previousState = videoState;

            videoState = {
                currentTime: currentTime,
                duration: duration,
                paused: data.paused === true,
                receivedAt: Date.now()
            };

            checkVideoChange(previousState, videoState);
        }

        return;
    }

    const episode = String(data.episode || "").match(/^\d+$/)
        ? String(data.episode)
        : null;

    if (episode && episode !== playerEpisode) {
        const previousEpisode = getEpisode();

        console.log(
            "[NontonAnimeID RPC] Player episode changed:",
            playerEpisode,
            "->",
            episode
        );

        playerEpisode = episode;

        if (getEpisode() !== previousEpisode) {
            requestImmediateUpdate("episode changed");
        }
    }
});

function getAnimeSlug() {
    const streamingMatch = window.location.pathname.match(
        /^\/(.+)-episode-\d+\/?$/i
    );

    if (streamingMatch) {
        return streamingMatch[1];
    }

    const animePageMatch = window.location.pathname.match(
        /^\/anime\/([^/]+)\/?$/i
    );

    if (animePageMatch) {
        return animePageMatch[1];
    }

    return null;
}

function getSearchQuery() {
    const params = new URLSearchParams(window.location.search);
    const query = params.get("s");

    return query ? query.trim() : null;
}

// Highest episode number in the episode list of an anime page
// (.episode-item with "Episode N" in .ep-title / data-episode-url).
// For an airing anime this is the number of episodes released so far.
function parseReleasedEpisodes(animeDocument) {
    let total = 0;

    animeDocument
        .querySelectorAll(".episode-list-items .episode-item")
        .forEach((item) => {
            const titleElement = item.querySelector(".ep-title");

            const fromTitle = (
                (titleElement && titleElement.textContent) || ""
            ).match(/Episode\s+(\d+)/i);

            const fromUrl = (
                item.getAttribute("data-episode-url") ||
                item.getAttribute("href") ||
                ""
            ).match(/-episode-(\d+)/i);

            const match = fromTitle || fromUrl;
            const number = match ? parseInt(match[1], 10) : 0;

            if (number > total) {
                total = number;
            }
        });

    return total || null;
}

// Status and announced episode count from the quick info line:
//   <span class="info-item status-airing">... Currently Airing</span>
//   <span class="info-item">25 Episodes</span>
// "declared" is null when the count is blank or "?".
function parseQuickInfo(animeDocument) {
    const items = animeDocument.querySelectorAll(
        ".anime-card__quick-info .info-item"
    );

    if (items.length === 0) {
        return null;
    }

    let isAiring = false;
    let declared = null;

    items.forEach((item) => {
        const text = (item.textContent || "").replace(/\s+/g, " ").trim();

        if (
            item.classList.contains("status-airing") ||
            /currently\s+airing/i.test(text)
        ) {
            isAiring = true;
        }

        const match = text.match(/^(\d+|\?)?\s*Episodes?$/i);

        if (match && match[1] && match[1] !== "?") {
            declared = parseInt(match[1], 10) || null;
        }
    });

    return { isAiring, declared };
}

// Poster and episode counts are read from the same anime page, so it is
// fetched once and remembered (the presence is rebuilt every 15s).
const ANIME_INFO_CACHE_MS = 10 * 60 * 1000;
const animeInfoCache = new Map();
const animeInfoInflight = new Map();

async function getAnimePageInfo(slug) {
    if (!slug) {
        return { poster: null, releasedEpisodes: null, declaredEpisodes: null, isAiring: null };
    }

    const cached = animeInfoCache.get(slug);

    if (cached && Date.now() - cached.time < ANIME_INFO_CACHE_MS) {
        return cached.info;
    }

    // Requests that arrive while one is already running share it.
    if (!animeInfoInflight.has(slug)) {
        const request = fetchAnimePageInfo(slug).finally(() => {
            animeInfoInflight.delete(slug);
        });

        animeInfoInflight.set(slug, request);
    }

    return animeInfoInflight.get(slug);
}

async function fetchAnimePageInfo(slug) {
    const empty = { poster: null, releasedEpisodes: null, declaredEpisodes: null, isAiring: null };

    const animePageUrl = `${window.location.origin}/anime/${slug}/`;

    try {
        const response = await fetch(animePageUrl);

        if (!response.ok) {
            console.error(
                "[NontonAnimeID RPC] Failed to fetch Anime Page:",
                response.status
            );

            return empty;
        }

        const html = await response.text();

        const parser = new DOMParser();
        const animeDocument = parser.parseFromString(
            html,
            "text/html"
        );

        const posterElement = animeDocument.querySelector(
            ".anime-card__sidebar img"
        );

        let releasedEpisodes = parseReleasedEpisodes(animeDocument);
        let quickInfo = parseQuickInfo(animeDocument);

        // On the anime page itself the live page is the most complete.
        if (getPageType() === "anime") {
            releasedEpisodes = Math.max(
                releasedEpisodes || 0,
                parseReleasedEpisodes(document) || 0
            ) || null;

            quickInfo = parseQuickInfo(document) || quickInfo;
        }

        if (!posterElement) {
            console.warn(
                "[NontonAnimeID RPC] Anime poster not found:",
                animePageUrl
            );
        }

        if (!releasedEpisodes) {
            console.warn(
                "[NontonAnimeID RPC] Episode list not found:",
                animePageUrl
            );
        }

        if (!quickInfo) {
            console.warn(
                "[NontonAnimeID RPC] Anime status info not found:",
                animePageUrl
            );
        }

        const info = {
            poster: posterElement ? posterElement.src : null,
            releasedEpisodes: releasedEpisodes,
            declaredEpisodes: quickInfo ? quickInfo.declared : null,
            isAiring: quickInfo ? quickInfo.isAiring : null
        };

        // Do not remember an incomplete result, try again next time.
        if (info.poster && info.releasedEpisodes && quickInfo) {
            animeInfoCache.set(slug, {
                time: Date.now(),
                info: info
            });
        }

        return info;
    } catch (error) {
        console.error(
            "[NontonAnimeID RPC] Error fetching Anime Page:",
            error
        );

        return empty;
    }
}

async function getAnimeData() {
    const pageType = getPageType();

    const title = getAnimeTitle();
    const episode = getEpisode();
    const slug = getAnimeSlug();
    const searchQuery = getSearchQuery();

    let poster = null;
    let releasedEpisodes = null;
    let declaredEpisodes = null;
    let isAiring = null;

    if (
        pageType === "anime" ||
        pageType === "streaming"
    ) {
        const info = await getAnimePageInfo(slug);

        poster = info.poster;
        releasedEpisodes = info.releasedEpisodes;
        declaredEpisodes = info.declaredEpisodes;
        isAiring = info.isAiring;
    }

    // Link to the anime detail page (same address getAnimePageInfo fetches).
    const animeUrl = slug
        ? `${window.location.origin}/anime/${slug}/`
        : window.location.href;

    return {
        pageType,
        title,
        episode,
        releasedEpisodes,
        declaredEpisodes,
        isAiring,
        slug,
        poster,
        searchQuery,
        animeUrl,
        url: getCurrentUrl()
    };
}

function getActivityKey(animeData) {
    if (animeData.pageType === "search") {
        return `search:${animeData.searchQuery || "home"}`;
    }

    if (animeData.pageType === "anime") {
        return `anime:${animeData.slug}`;
    }

    if (animeData.pageType === "streaming") {
        return `streaming:${animeData.slug}:${animeData.episode}`;
    }

    return "unknown";
}

// Timer is kept per activity (anime/episode URL) and expires if the
// activity was not seen for this long. Discord-RPC-Extension requests
// the presence every 15s, so this must stay well above 15000.
const START_TIME_EXPIRE_MS = 30 * 1000;

async function getPersistentStartTime(animeData) {
    const activityKey = getActivityKey(animeData);

    const storageKey =
        `nontonanimeid_rpc_start:${activityKey}`;

    const now = Date.now();

    const result = await chrome.storage.local.get(
        storageKey
    );

    const saved = result[storageKey];

    if (saved && typeof saved === "object") {
        const start = Number(saved.start);
        const lastSeen = Number(saved.lastSeen);

        if (
            Number.isFinite(start) &&
            start > 0 &&
            Number.isFinite(lastSeen) &&
            now - lastSeen <= START_TIME_EXPIRE_MS
        ) {
            await chrome.storage.local.set({
                [storageKey]: {
                    start: start,
                    lastSeen: now
                }
            });

            console.log(
                "[NontonAnimeID RPC] Resuming activity:",
                activityKey,
                start
            );

            return start;
        }
    }

    await chrome.storage.local.set({
        [storageKey]: {
            start: now,
            lastSeen: now
        }
    });

    console.log(
        "[NontonAnimeID RPC] New activity timestamp:",
        activityKey,
        now
    );

    return now;
}

// Small logo shown on the corner of the poster.
// SMALL_IMAGE_KEY is either the name of an asset uploaded in the Discord
// Developer Portal (Rich Presence > Art Assets) or a direct image URL.
const SMALL_IMAGE_KEY =
    "https://i0.wp.com/s13.nontonanimeid.boats/wp-content/uploads/2019/09/favicon.png";
const SMALL_IMAGE_TEXT = "NontonAnimeID";

// Episode text for the streaming page:
//   finished anime  -> "Episode 3 / 25"
//   airing anime    -> "Episode 3 / 25[11]"  (25 announced, 11 released)
//                      "Episode 3 / ??[11]"  (announced count unknown)
// Falls back to "Episode 3" when nothing is known.
function formatEpisodeText(animeData) {
    if (!animeData.episode) {
        return "Watching Anime";
    }

    const current = parseInt(animeData.episode, 10);
    const declared = parseInt(animeData.declaredEpisodes, 10) || null;

    // The list can be older than the episode being watched.
    const released = Math.max(
        parseInt(animeData.releasedEpisodes, 10) || 0,
        current
    );

    // Status unknown (info line not found): do not guess.
    if (animeData.isAiring === null || animeData.isAiring === undefined) {
        return declared
            ? `Episode ${animeData.episode} / ${declared}`
            : `Episode ${animeData.episode}`;
    }

    if (animeData.isAiring) {
        if (!animeData.releasedEpisodes) {
            return declared
                ? `Episode ${animeData.episode} / ${declared}`
                : `Episode ${animeData.episode}`;
        }

        return `Episode ${animeData.episode} / ${declared || "??"}[${released}]`;
    }

    const total = declared || (animeData.releasedEpisodes ? released : null);

    return total
        ? `Episode ${animeData.episode} / ${Math.max(total, current)}`
        : `Episode ${animeData.episode}`;
}

// "progress": Discord shows the video position and length (progress bar
//             or time left). Falls back to "elapsed" when the player has
//             not reported a position.
// "elapsed":  Discord shows the time since you started watching.
// Chosen in the popup, stored in chrome.storage.local as "timerMode".
const DEFAULT_TIMER_MODE = "progress";

// A position report older than this is ignored (player closed / frozen).
const VIDEO_STATE_MAX_AGE_MS = 20 * 1000;

// Small differences are ignored, so the bar in Discord stays steady
// instead of shifting a little on every update.
const PROGRESS_JITTER_MS = 3000;

let lastProgress = null;

async function getTimerMode() {
    try {
        const data = await chrome.storage.local.get({
            timerMode: DEFAULT_TIMER_MODE
        });

        return data.timerMode === "elapsed"
            ? "elapsed"
            : "progress";
    } catch (error) {
        return DEFAULT_TIMER_MODE;
    }
}

// null            -> position unknown (use the elapsed timer instead)
// { paused: true } -> video is paused (show no timer)
// { startTimestamp, endTimestamp } -> playing
function getVideoProgress() {
    const now = Date.now();

    if (
        !videoState ||
        now - videoState.receivedAt > VIDEO_STATE_MAX_AGE_MS
    ) {
        lastProgress = null;

        return null;
    }

    if (videoState.paused) {
        lastProgress = null;

        return { paused: true };
    }

    const elapsedSinceReport = now - videoState.receivedAt;

    const position = Math.min(
        videoState.duration * 1000,
        Math.max(
            0,
            videoState.currentTime * 1000 + elapsedSinceReport
        )
    );

    let start = Math.round(now - position);
    let end = Math.round(start + videoState.duration * 1000);

    if (
        lastProgress &&
        lastProgress.duration === videoState.duration &&
        Math.abs(lastProgress.start - start) < PROGRESS_JITTER_MS
    ) {
        start = lastProgress.start;
        end = lastProgress.end;
    }

    lastProgress = {
        start: start,
        end: end,
        duration: videoState.duration
    };

    return { startTimestamp: start, endTimestamp: end };
}

// Timer fields for the streaming page, according to the chosen mode.
async function getStreamingTimer(elapsedStart) {
    if ((await getTimerMode()) === "progress") {
        const progress = getVideoProgress();

        if (progress && progress.paused) {
            return {};
        }

        if (progress) {
            return progress;
        }
    }

    return { startTimestamp: elapsedStart };
}

async function createPresence(animeData) {
    const startTimestamp =
        await getPersistentStartTime(animeData);

    const streamingTimer =
        animeData.pageType === "streaming"
            ? await getStreamingTimer(startTimestamp)
            : {};

    if (animeData.pageType === "search") {
        const searchDetails =
            animeData.searchQuery
                ? `Searching ${animeData.searchQuery}`
                : "Searching Anime";

        return {
            details: searchDetails,
            state: "Jangan kepo bg ^-^",

            type: 3,

            startTimestamp: startTimestamp,

            largeImageKey: "idle",
            largeImageText: "NontonAnimeID",

            instance: true
        };
    }

    if (animeData.pageType === "anime") {
        return {
            details:
                animeData.title || "Anime",

            detailsUrl:
                animeData.animeUrl,

            state: "Read Anime Page",

            type: 3,

            startTimestamp: startTimestamp,

            largeImageKey:
                animeData.poster || "idle",

            largeImageText:
                animeData.title || "NontonAnimeID",

            largeImageUrl:
                animeData.animeUrl,

            smallImageKey: SMALL_IMAGE_KEY,
            smallImageText: SMALL_IMAGE_TEXT,

            instance: true
        };
    }

    if (animeData.pageType === "streaming") {
        return {
            details:
                animeData.title || "Anime",

            detailsUrl:
                animeData.animeUrl,

            state:
                formatEpisodeText(animeData),

            stateUrl:
                animeData.url,

            type: 3,

            ...streamingTimer,

            largeImageKey:
                animeData.poster || "idle",

            largeImageText:
                animeData.title || "NontonAnimeID",

            smallImageKey: SMALL_IMAGE_KEY,
            smallImageText: SMALL_IMAGE_TEXT,

            largeImageUrl:
                animeData.animeUrl,

            buttons: [
                {
                    label: "Watch Here",
                    url: animeData.url
                }
            ],

            instance: true
        };
    }

    return {
        details: "Anime",

        state: "Searching Anime",

        type: 3,

        startTimestamp: startTimestamp,

        largeImageKey: "idle",

        largeImageText: "NontonAnimeID",

        instance: true
    };
}

getAnimeData().then(async (animeData) => {
    console.log(
        "[NontonAnimeID RPC] Anime data:"
    );

    console.log(animeData);

    console.log(
        "[NontonAnimeID RPC] Activity key:",
        getActivityKey(animeData)
    );

    console.log(
        "[NontonAnimeID RPC] Persistent start time:",
        await getPersistentStartTime(animeData)
    );
});

chrome.runtime.onMessage.addListener(
    (info, sender, sendResponse) => {
        console.log(
            "[NontonAnimeID RPC] Presence requested:",
            info
        );

        getAnimeData().then(async (animeData) => {
            const presence =
                await createPresence(animeData);

            console.log(
                "[NontonAnimeID RPC] Page type:",
                animeData.pageType
            );

            console.log(
                "[NontonAnimeID RPC] Sending presence:",
                presence
            );

            sendResponse({
                clientId:
                    "1550738230020804688",

                presence: presence
            });
        });

        return true;
    }
);

const discordRpcExtensionId =
    "agnaejlkbiiggajjmnpmeheigkflbnoo";

function registerWithDiscordRpc(forced) {
    chrome.runtime.sendMessage(
        discordRpcExtensionId,
        {
            mode: "passive"
        },
        function(response) {
            if (chrome.runtime.lastError) {
                console.error(
                    "[NontonAnimeID RPC] Registration failed:",
                    chrome.runtime.lastError.message
                );

                return;
            }

            if (!forced) {
                console.log(
                    "[NontonAnimeID RPC] Presence registered:",
                    response
                );
            }
        }
    );
}

registerWithDiscordRpc(false);
