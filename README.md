<div align="center">
  <img src="./docs/media/murmur-logo.svg" alt="Murmur icon" width="96" />
  <h1>Murmur</h1>
  <p><strong>100% Offline Local Neural Text-to-Speech Extension for Chrome (Kokoro-82M + Material 3 Expressive)</strong></p>
  <p>
    Select text or pick any section on a webpage to hear natural local CPU speech with live word-by-word highlighting, multi-voice switching, Hindi Devanagari support, and expressive morphing controls. Zero cloud APIs, zero telemetry.
  </p>
</div>

---

## Live Demo

<div align="center">
  <img src="./docs/media/murmur-demo.gif" alt="Murmur Chrome Extension Live Demo" width="820" />
</div>

---

## UI Showcase

<table>
  <tr>
    <td align="center" width="33%">
      <strong>Dark Mini Player & Voices</strong><br /><br />
      <img src="./docs/media/popup-dark.png" alt="Popup Dark Mode" width="260" />
    </td>
    <td align="center" width="33%">
      <strong>Expressive Light Popup</strong><br /><br />
      <img src="./docs/media/popup-light.png" alt="Popup Light Mode" width="260" />
    </td>
    <td align="center" width="33%">
      <strong>Settings & 8 M3 Palettes</strong><br /><br />
      <img src="./docs/media/settings-palettes.png" alt="Settings & Palettes" width="260" />
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" width="33%">
      <strong>Floating Player & Live Highlights</strong><br /><br />
      <img src="./docs/media/player-highlights.png" alt="Floating Player" width="280" />
    </td>
    <td align="center" width="33%">
      <strong>Interactive Region Picker</strong><br /><br />
      <img src="./docs/media/region-picker.png" alt="Region Picker" width="280" />
    </td>
    <td align="center" width="33%">
      <strong>Edge Wall Dock & Radial Hold Menu</strong><br /><br />
      <img src="./docs/media/wall-dock-fan.png" alt="Edge Dock & Radial Hold Fan" width="280" />
    </td>
  </tr>
</table>

---

## Key Features

- **100% Offline Local CPU Speech (`Kokoro-82M`):** Runs locally through Python PyTorch + Chrome Native Messaging (`stdio`), keeping every webpage private with `0` external network requests and `0 MB` GPU VRAM usage.
- **Automatic Voice Discovery & Split Language Picker:** Automatically detects **every `.pt` voice file** placed in `model/voices/` (shipped setup includes all `28` American & British English voices + `4` Hindi voices: `Meera`, `Kavya`, `Kabir`, `Rohan`) and manages languages cleanly via an M3 Expressive **Split Language Button** (`English (28) | ▾`) with automatic Devanagari script detection and per-language voice memory.
- **Non-Destructive Highlighting & Smart Auto-Scroll:** Uses native `CSS.highlights` (`::highlight(murmur-sentence)` and `::highlight(murmur-word)`) so webpage DOM markup never mutates, and pauses auto-scrolling automatically if you scroll manually.
- **Selection Badge & Interactive Region Picker (`Alt+Shift+R`):** Highlight any text for an icon-only floating **Listen** badge (automatically hides and clears selection when played), or launch **Pick region** to hover readable blocks, widen/narrow (`ArrowUp` / `ArrowDown`), and read Shadow DOM / same-origin iframe sections while skipping navbars and ads.
- **Floating Player & Edge-Snap Wall Dock:**
  - Drag the player anywhere or push it against the left/right screen edge to snap it into a compact morphing orb.
  - **Tap orb:** Play / Pause.
  - **Hold orb (`420 ms`):** Pop out radial **Previous / Next / Stop** gesture pills (drag & release onto any chip, or click directly).
  - **Pull orb inward:** Smooth stretch preview that expands cleanly back into the full player bar.
- **Material 3 Expressive Theme Engine:** 8 dynamic split-circle palettes (`Expressive Lilac`, `Verde Lime`, `Cobalt`, `Sky & Periwinkle`, `Forest Mint`, `Bubblegum Rose`, `Bronze Saffron`, `Graphite Mono`) synced across System/Light/Dark modes, wavy progress scrubber, inline speed grid (`0.8x`–`2.0x`), volume bar, and optional 3s auto-dim toggle.
- **Clean Memory Recovery:** Inference runs inside an isolated child worker (`worker.py`) spawned lazily by a lightweight (`~16 MB`) router (`router.py`) that automatically unloads the worker after 4 minutes of idle time so OS RAM is reclaimed cleanly.

---

## Installation & Setup (Windows)

> **Important:** The Kokoro-82M neural model weights (`~312 MB`) and voice `.pt` tensors are **not included** in this repository. Follow Step 2 carefully to download and place them into `model/` before using the extension.

### Prerequisites
- **OS:** Windows 10 or Windows 11 (x64)
- **Browser:** Google Chrome, Chromium, Brave, or Microsoft Edge (MV3)
- **Python:** Python `3.11` or `3.12` + [`uv`](https://docs.astral.sh/uv/) (recommended) or `pip`

---

### Step 1: Clone the repository

```powershell
git clone https://github.com/WildinFree/Murmur.git
cd Murmur
```

---

### Step 2: Download and place the Kokoro-82M model files

Download the official **Kokoro-82M** weights, config, and voice style `.pt` files from Hugging Face:
- **Repository:** [`hexgrad/Kokoro-82M`](https://huggingface.co/hexgrad/Kokoro-82M/tree/main)

Place the files inside the **`model/`** folder in the repository root using this **exact** directory structure:

```text
Murmur/
└── model/
    ├── config.json
    ├── kokoro-v1_0.pth
    └── voices/
        ├── af_heart.pt        (American English Female, plus af_alloy..af_sky)
        ├── am_adam.pt         (American English Male, plus am_echo..am_santa)
        ├── bf_emma.pt         (British English Female, plus bf_alice..bf_lily)
        ├── bm_george.pt       (British English Male, plus bm_daniel..bm_lewis)
        ├── hf_meera.pt        (Hindi voices; upstream hf_alpha/hf_beta/hm_omega/hm_psi can also be renamed to hf_meera/hf_kavya/hm_kabir/hm_rohan)
        └── ...                (any additional *.pt Kokoro voices are auto-discovered!)
```

> **Note:** `model/` is singular (not `models/`). At least `config.json`, `kokoro-v1_0.pth`, and one or more `.pt` files in `model/voices/` are required. Any `.pt` voices placed inside `model/voices/` are picked up automatically by Murmur's voice menu.

**Quick download option using Python / Hugging Face Hub (`snapshot_download`):**

```powershell
python -m pip install huggingface_hub
python -c "
from huggingface_hub import snapshot_download
snapshot_download(
    repo_id='hexgrad/Kokoro-82M',
    local_dir='model',
    allow_patterns=['config.json', 'kokoro-v1_0.pth', 'voices/af_*.pt', 'voices/am_*.pt', 'voices/bf_*.pt', 'voices/bm_*.pt', 'voices/hf_*.pt', 'voices/hm_*.pt'],
)
print('Downloaded Kokoro-82M files to model/')
"
```

---

### Step 3: Set up the Python Speech Engine

Create the `engine/.venv` environment used by [murmur_native_host.bat](./engine/murmur_native_host.bat):

Using **`uv`** (recommended — matches `engine/uv.lock` and CPU-only PyTorch wheel):

```powershell
cd engine
uv sync
cd ..
```

<details>
<summary>Alternative: setup with standard python venv + pip</summary>

```powershell
cd engine
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\pip.exe install torch --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\pip.exe install "kokoro==0.9.4" "misaki[en]==0.9.4" espeakng-loader phonemizer-fork psutil scipy numpy
.\.venv\Scripts\pip.exe install https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl
cd ..
```

</details>

---

### Step 4: Load the Unpacked Extension in Chrome

1. Open `chrome://extensions/` (or `edge://extensions` / `brave://extensions`).
2. Toggle **Developer mode** ON (top-right).
3. Click **Load unpacked** and select the **`extension/`** directory inside this repository (`.../Murmur/extension`).
4. Confirm the extension loads cleanly with ID **`omjcjokofgghheaaclajfnhickfnadom`** (pinned by the public `key` in [extension/manifest.json](./extension/manifest.json)).

---

### Step 5: Register the Native Messaging Host

Run the installer script from PowerShell (registers `com.murmur.tts` under `HKCU` for Chrome, Chromium, Brave, and Edge — **no administrator rights required**):

```powershell
.\scripts\install_native_host.ps1
```

You are ready to go! Refresh any open tabs (or press **Pick region** / `Alt+Shift+R`) and click **Play**.

---

## Controls & Shortcuts

| Action | How to trigger |
| :--- | :--- |
| **Read selection** | Highlight text on any page → hover the floating shape icon → click **Listen** |
| **Pick page region** | Popup **Pick region**, Floating Player region button, or **`Alt + Shift + R`** |
| **Adjust region size** | Mouse hover + **`↑ Widen`** (`ArrowUp`) / **`↓ Narrow`** (`ArrowDown`), **`Esc`** to cancel |
| **Seek sentence** | Click along the wavy progress bar on the Floating Player or Popup mini-bar |
| **Dock to screen edge** | Drag the Floating Player toward the left or right viewport edge |
| **Docked orb gestures** | **Tap:** Play/Pause · **Hold (420 ms):** Radial Prev / Next / Stop · **Drag inward:** Expand |

---

## Repository Structure

```text
Murmur/
├── extension/                  # Chrome MV3 extension bundle (100% offline assets)
│   ├── assets/                 # Bundled fonts (.woff2) and cookie extension icons
│   ├── background/             # Native Messaging client, Offscreen manager, Playback state machine
│   ├── content/                # DOM extractor, selection guard, highlighter, region picker, floating player
│   ├── design/                 # M3 Expressive tokens, component styles, offline icons & 22-shape morph library
│   ├── shared/                 # Storage schemas and script-aware language routing
│   ├── manifest.json           # MV3 manifest (fixed extension ID)
│   ├── popup.html / popup.js   # Extension popup UI & tucked Settings view
│   └── offscreen.html / .js    # Direct Web Audio gapless playback & word timing clock
├── engine/
│   ├── murmur_engine/          # Router (router.py), Child Kokoro Worker (worker.py), Segmenter, LRU Cache
│   ├── tests/                  # Pytest unit & integration tests
│   ├── murmur_native_host.bat  # Windows Native Messaging launcher
│   └── pyproject.toml          # Engine dependencies & CPU PyTorch index
├── scripts/
│   ├── install_native_host.ps1 # HKCU Native Messaging registration
│   └── uninstall_native_host.ps1
├── model/                      # Local Kokoro-82M directory (user-populated, ignored by Git)
└── docs/                       # Architecture specs, PRD, design notes, and showcase media
```

---

## Running Engine Tests

```powershell
.\engine\.venv\Scripts\pytest.exe -v engine\tests
```

## Uninstalling the Native Host

Remove Murmur from `chrome://extensions/` and clean up the Windows registry entries via:

```powershell
.\scripts\uninstall_native_host.ps1
```
