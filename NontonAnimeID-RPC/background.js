chrome.runtime.onMessageExternal.addListener(
    function(request, sender, sendResponse) {
        console.log(
            "[NontonAnimeID RPC] EXTERNAL REQUEST:",
            request
        );

        console.log(
            "[NontonAnimeID RPC] SENDER:",
            sender
        );

        if (request.action === "presence") {
            chrome.storage.local.get(
                {
                    rpcEnabled: true
                },
                function(data) {
                    if (!data.rpcEnabled) {
                        console.log(
                            "[NontonAnimeID RPC] RPC is OFF."
                        );

                        sendResponse({});
                        return;
                    }

                    console.log(
                        "[NontonAnimeID RPC] PRESENCE REQUEST FOR TAB:",
                        request.tab
                    );

                    chrome.tabs.sendMessage(
                        request.tab,
                        request.info,
                        function(response) {
                            if (chrome.runtime.lastError) {
                                console.error(
                                    "[NontonAnimeID RPC] TAB MESSAGE ERROR:",
                                    chrome.runtime.lastError.message
                                );

                                sendResponse({
                                    error:
                                        chrome.runtime.lastError.message
                                });

                                return;
                            }

                            console.log(
                                "[NontonAnimeID RPC] CONTENT RESPONSE:",
                                response
                            );

                            console.log(
                                "[NontonAnimeID RPC] FORWARDING PRESENCE:",
                                JSON.stringify(
                                    response,
                                    null,
                                    2
                                )
                            );

                            sendResponse(response);
                        }
                    );
                }
            );

            return true;
        }

        console.log(
            "[NontonAnimeID RPC] UNKNOWN EXTERNAL ACTION:",
            request.action
        );

        sendResponse({
            success: false,
            message: "Unknown action."
        });

        return true;
    }
);

chrome.runtime.onMessage.addListener(
    function(request, sender, sendResponse) {
        if (request.action === "rpcToggle") {
            console.log(
                "[NontonAnimeID RPC] RPC state changed:",
                request.enabled ? "ON" : "OFF"
            );

            sendResponse({
                success: true
            });
        }

        return true;
    }
);

console.log(
    "[NontonAnimeID RPC] Background service worker loaded."
);
