const toggleButton = document.getElementById("toggle");
const statusText = document.getElementById("status");
const statusDot = document.getElementById("dot");
const timerHint = document.getElementById("timerHint");
const modeButtons = document.querySelectorAll(".segment button");

// Keep in sync with DEFAULT_TIMER_MODE in content.js.
const DEFAULT_TIMER_MODE = "progress";

const TIMER_HINTS = {
    progress: "Posisi dan durasi video, mengikuti video yang ditonton.",
    elapsed: "Waktu berjalan sejak mulai menonton."
};

function updateUI(enabled) {
    toggleButton.setAttribute("aria-checked", String(enabled));

    statusText.textContent = enabled ? "RPC: ON" : "RPC: OFF";
    statusDot.classList.toggle("on", enabled);

    modeButtons.forEach((button) => {
        button.disabled = !enabled;
    });
}

function updateTimerUI(mode) {
    timerHint.textContent = TIMER_HINTS[mode];

    modeButtons.forEach((button) => {
        button.setAttribute(
            "aria-checked",
            String(button.dataset.mode === mode)
        );
    });
}

chrome.storage.local.get(
    {
        rpcEnabled: true,
        timerMode: DEFAULT_TIMER_MODE
    },
    (data) => {
        updateUI(data.rpcEnabled);
        updateTimerUI(
            data.timerMode === "elapsed" ? "elapsed" : "progress"
        );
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

modeButtons.forEach((button) => {
    button.addEventListener("click", () => {
        const mode = button.dataset.mode;

        chrome.storage.local.set({ timerMode: mode }, () => {
            updateTimerUI(mode);
        });
    });
});
