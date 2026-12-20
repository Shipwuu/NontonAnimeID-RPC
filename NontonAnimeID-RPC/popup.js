const toggleButton = document.getElementById("toggle");
const statusText = document.getElementById("status");

function updateUI(enabled) {
    if (enabled) {
        statusText.textContent = "RPC: ON";
        toggleButton.textContent = "RPC ON";
        toggleButton.classList.remove("off");
    } else {
        statusText.textContent = "RPC: OFF";
        toggleButton.textContent = "RPC OFF";
        toggleButton.classList.add("off");
    }
}

chrome.storage.local.get(
    {
        rpcEnabled: true
    },
    (data) => {
        updateUI(data.rpcEnabled);
    }
);

toggleButton.addEventListener("click", () => {
    chrome.storage.local.get(
        {
            rpcEnabled: true
        },
        (data) => {
            const newState = !data.rpcEnabled;

            chrome.storage.local.set(
                {
                    rpcEnabled: newState
                },
                () => {
                    updateUI(newState);

                    chrome.runtime.sendMessage({
                        action: "rpcToggle",
                        enabled: newState
                    });
                }
            );
        }
    );
});