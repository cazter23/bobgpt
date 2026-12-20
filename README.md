# BobGPT

A fast, private chat app for local AI models running in [LM Studio](https://lmstudio.ai/).

Everything stays on your machine — your chats, images, fonts, and themes never touch the internet. LM Studio runs the models in the background; BobGPT gives you a clean, customizable interface to talk to them.

---

## What you can do

### Make it look and feel yours
Open **Preferences** at the bottom-left of the sidebar to customize the app across three tabs (**Look**, **Text**, **General**):
- **5 distinct styles:** *Default*, *Dot Grid*, *Brutalist*, *Frosted*, and *Neon* — each with its own layout, surfaces, and message feel.
- **Colours & themes:** Light, Dark, or follow your system, paired with *Twilight*, 6 colour themes, *Graphite*, *Plain*, or any custom colour you pick.
- **Typography:** Pick independent **Text** and **Code** fonts from bundled sans-serif, serif, casual, and monospace fonts — plus text size and line spacing with a live preview card.

### Load and tune models without leaving the app
- Click the model name in the top bar to switch, load, or eject downloaded LM Studio models.
- Adjust **Context length** (with a smooth slider and exact number box), **GPU offload**, and **Keep model in memory** — either when loading a model or later in **Settings** (gear icon). Settings are remembered per model.
- **Memory check:** Before you load or reload a model, BobGPT asks LM Studio for a live memory estimate and warns you if the chosen context length may not fit on your machine.
- Tune **System prompt**, **Temperature**, **Max response length**, and **Context overflow** (*Truncate middle*, *Rolling window*, or *Stop at limit*).

### Stay organized
- **Date-grouped chats:** Unfiled chats are automatically grouped into *Today*, *Yesterday*, *Previous 7 days*, and *Older*.
- **Folders:** Create folders from the sidebar, start a chat directly inside a folder with its `+` button, and organize chats by dragging them or using **⋯ → Move to folder**.
- **Instant search:** Search across chat titles and every message you and the model wrote, with highlighted snippets that jump straight to the match.
- **Export & backups:** Export any chat as Markdown (**⋯ → Export as Markdown**), or back up and restore all your chats, folders, and images from **Preferences → General**.

### Smooth, uninterrupted chatting
- **Read at your own pace:** Scroll up while a reply is streaming and the page stays put; jump back down whenever you're ready.
- **Multitask mid-reply:** Open or rename other chats while a reply is still generating (a pulsing dot marks the active chat).
- **Message queue:** Send follow-up messages while the model is still replying — they line up above the input box and send one at a time.
- **Vision & images:** With a vision-capable model loaded, attach images via `+`, paste (`Ctrl+V`), or drag-and-drop.
- **Reasoning models:** Collapse, expand, or hide `<think>` blocks from reasoning models in **Preferences → General**.
- **Incognito chats:** Click the ghost icon in the top bar for a temporary chat that is never saved and disappears when you leave it.

---

## Getting started

### 1. One-time setup in LM Studio
1. Open **LM Studio** and go to **Model Server** in the left sidebar *(called **Developer** in older versions)*.
2. In the server settings, turn on **Enable CORS** so the browser can talk to LM Studio locally.
3. Turn the server **On** (keep the port at **1234**).

### 2. Launch BobGPT

#### Option A — Single-file download (easiest, no Node.js required)
1. Download the binary for your system from the [**Releases**](https://github.com/cazter23/bobgpt/releases/latest) page:
   - **Windows:** `bobgpt-windows-amd64.exe` — double-click to launch
   - **Linux:** `bobgpt-linux-amd64` — run `chmod +x bobgpt-linux-amd64 && ./bobgpt-linux-amd64`
   - **macOS:** `bobgpt-macos-arm64` (Apple Silicon) or `bobgpt-macos-amd64` (Intel)
2. Your browser opens automatically to `http://localhost:5173`. Keep the window open while chatting (press `Ctrl+C` to stop).
3. Optional flags: `--port 8080` (or `BOBGPT_PORT=8080`) to use a different fixed port, `--no-open` to start the server without opening a browser.

#### Option B — Run from source (with Node.js)

You'll need [Node.js](https://nodejs.org/) installed. The first time only, open a terminal in this folder and run:

```bash
npm install
```

#### Windows
- Double-click **`start-bobgpt.bat`**. It builds the app if needed, starts a lightweight background server, and opens http://localhost:5173.
- Double-click **`stop-bobgpt.bat`** anytime to stop the background server.
- To change which browser opens (each browser keeps its own chats), edit `BOBGPT_BROWSER` near the top of `start-bobgpt.bat` (`firefox`, `edge`, `chrome`, or `default`).
- In **Edge or Chrome**, click the install icon in the address bar (**⋯ → Apps → Install BobGPT**) to run BobGPT in its own standalone window pinned to your taskbar.

#### Linux (including Bazzite)
Everything lives in your home folder, so it works cleanly on immutable systems like Bazzite:
1. Install Node.js (e.g. `brew install node` on Bazzite, or via your package manager / `nvm`) and the LM Studio Linux AppImage (on Bazzite, Gear Lever from Flathub manages updates and menu entries).
2. Run `npm install` and then `./install-linux.sh` to add **BobGPT** to your app menu and start the server at login (`./install-linux.sh no-autostart` for the menu entry only, or `./install-linux.sh remove` to uninstall).
3. Launch with **`./start-bobgpt.sh`** (or from your app menu) and stop with **`./stop-bobgpt.sh`** (or right-click the app menu entry → *Stop BobGPT's server*). Edit `BOBGPT_BROWSER` near the top of `start-bobgpt.sh` to pick `firefox`, `chrome`, `chromium`, or `default`.

> **Tip — Dual-boot & gaming PCs:**
> - Chats are stored per browser and OS. Use **Preferences → General → Back up chats** and **Restore from backup** to move chats between Windows and Linux without duplicates.
> - Before launching a demanding game, eject the loaded model in the top bar (or leave **Keep model in memory** off) to free up VRAM.

#### macOS / terminal
Run `npm run app` and open http://localhost:5173.

---

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Enter` / `Shift+Enter` | Send message / add a new line *(can swap to `Ctrl+Enter` to send in Preferences)* |
| `Ctrl+K` | Search chats |
| `Alt+N` | New chat |
| `Alt+I` | Start or leave an incognito chat |
| `Alt+↑` / `Alt+↓` | Switch to the chat above or below in the sidebar |
| `Alt+C` | Copy the latest reply |
| `/` | Jump to the message box |
| `Esc` | Stop a reply, clear search, or close a panel |

---

## Privacy & accessibility

- **100% local:** A strict Content Security Policy prevents the page from loading anything from the internet. All fonts are bundled, and chats/images are stored only in your browser (`localStorage` and `IndexedDB`). Clearing site data or switching browsers will not carry chats over — use **Back up chats** in Preferences to move them.
- **Reduced motion:** If you turn off animations in your OS accessibility settings, BobGPT disables sliding, fading, and bouncing animations while keeping essential loading and search-match indicators.

---

## For developers

```bash
npm run dev     # Start the Vite dev server on http://localhost:5173
npm test        # Run the Vitest suite (uses a mock LM Studio server, no GPU needed)
npm run check   # Type-check (tsc), run all tests, and build production dist/
```

> Both `npm run dev` and the launcher scripts use port `5173` (where your saved chats live). Stop the background server (`stop-bobgpt.bat` / `./stop-bobgpt.sh`) before starting `npm run dev` so Vite stays on port `5173`.
