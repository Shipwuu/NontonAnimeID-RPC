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

function getEpisode() {
    const match = window.location.pathname.match(/-episode-(\d+)/i);

    return match ? match[1] : null;
}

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

async function getAnimePoster(slug) {
    if (!slug) {
        return null;
    }

    const animePageUrl = `${window.location.origin}/anime/${slug}/`;

    try {
        const response = await fetch(animePageUrl);

        if (!response.ok) {
            console.error(
                "[NontonAnimeID RPC] Failed to fetch Anime Page:",
                response.status
            );

            return null;
        }

        const html = await response.text();

        const parser = new DOMParser();
        const animeDocument = parser.parseFromString(
            html,
            "text/html"
        );

        const poster = animeDocument.querySelector(
            ".anime-card__sidebar img"
        );

        if (!poster) {
            console.warn(
                "[NontonAnimeID RPC] Anime poster not found:",
                animePageUrl
            );

            return null;
        }

        return poster.src;
    } catch (error) {
        console.error(
            "[NontonAnimeID RPC] Error fetching Anime Page:",
            error
        );

        return null;
    }
}

async function getAnimeData() {
    const pageType = getPageType();

    const title = getAnimeTitle();
    const episode = getEpisode();
    const slug = getAnimeSlug();
    const searchQuery = getSearchQuery();

    let poster = null;

    if (
        pageType === "anime" ||
        pageType === "streaming"
    ) {
        poster = await getAnimePoster(slug);
    }

    // Link to the anime detail page (same address getAnimePoster fetches).
    const animeUrl = slug
        ? `${window.location.origin}/anime/${slug}/`
        : window.location.href;

    return {
        pageType,
        title,
        episode,
        slug,
        poster,
        searchQuery,
        animeUrl,
        url: window.location.href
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

async function createPresence(animeData) {
    const startTimestamp =
        await getPersistentStartTime(animeData);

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
                animeData.episode
                    ? `Episode ${animeData.episode}`
                    : "Watching Anime",

            stateUrl:
                animeData.url,

            type: 3,

            startTimestamp: startTimestamp,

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

        console.log(
            "[NontonAnimeID RPC] Presence registered:",
            response
        );
    }
);
