# BobGPT

A fast, private chat app for local AI models running on your own computer — works with [**LM Studio**](https://lmstudio.ai/), [**Ollama**](https://ollama.com/), and other local OpenAI-compatible servers (`llama.cpp` / `llama-server`, KoboldCpp, Jan, vLLM).

Everything stays on your machine — your chats, files, images, fonts, math rendering, and themes never touch the internet. Your local AI server runs the models in the background; BobGPT gives you a clean, customizable interface to talk to them.

---

## What you can do

### Use your favourite local AI server
Open **Preferences → General → Local server** to switch between:
- **LM Studio** *(default, port `1234`)* — full model management right inside BobGPT: switch, load, reload, or eject downloaded models, tune **Context length** (with a smooth slider and live memory-fit warning), **GPU offload**, and **Keep model in memory**.
- **Ollama** *(port `11434`)* — pick from your downloaded Ollama models, see context size and vision support, and eject models from memory.
- **OpenAI-compatible local servers** *(e.g. `llama-server`, KoboldCpp, Jan, vLLM on port `8080` or any custom local port)* — list models and chat seamlessly.
- Click **Test connection** right in Preferences to verify your server and CORS setup without leaving the menu.

### Make it look and feel yours
Open **Preferences** at the bottom-left of the sidebar to customize the app across three tabs (**Look**, **Text**, **General**):
- **5 distinct styles:** *Default*, *Dot Grid*, *Brutalist*, *Frosted*, and *Neon* — each with its own layout, surfaces, and message feel.
- **Colours & themes:** Light, Dark, or follow your system, paired with *Twilight*, 6 colour themes, *Graphite*, *Plain*, or any custom colour you pick — plus one-click **Reset appearance**.
- **Typography:** Pick independent **Text** and **Code** fonts from bundled sans-serif, serif, casual, and monospace fonts — plus text size and line spacing with a live preview card.

### Stay organized
- **Pin chats:** Pin important threads (**⋯ → Pin**) to a dedicated **Pinned** section at the top of the sidebar so they never get buried.
- **Date-grouped chats:** Unfiled chats are automatically grouped into *Today*, *Yesterday*, *Previous 7 days*, and *Older*.
- **Folders:** Create folders from the sidebar, start a chat directly inside a folder with its `+` button, and organize chats by dragging them or using **⋯ → Move to folder**.
- **Fork conversations:** Click the **Fork** button on any message to branch a chat from that point into a new thread without losing the original.
- **Instant search:** Search across chat titles and every message you and the model wrote, with highlighted snippets that jump straight to the match.
- **Export & backups:** Export any chat as Markdown (**⋯ → Export as Markdown**), or see your saved chat count/storage size and back up or restore everything from **Preferences → General**.

### Smooth, uninterrupted chatting
- **Attach files & images:** Attach text and code files (`.txt`, `.md`, `.json`, `.csv`, `.py`, `.ts`, etc.) with **any** model via `+`, paste (`Ctrl+V`), or drag-and-drop. With a vision-capable model loaded, attach images the exact same way.
- **Math & code formatting:** Full syntax-highlighted code blocks with one-click copy and offline LaTeX math rendering (`$...$` and `$$...$$`).
- **Model settings:** Click the gear icon in the top bar to tune **System prompt**, **Temperature**, **Max response length**, **Context overflow** (*Truncate middle*, *Rolling window*, or *Stop at limit*), and LM Studio load settings.
- **Read at your own pace:** Scroll up while a reply is streaming and the page stays put; jump back down whenever you're ready.
- **Multitask mid-reply & queue follow-ups:** Open or rename other chats while a reply is generating, or queue follow-up messages that send automatically one at a time.
- **Reasoning models:** Collapse, expand, or hide `<think>` blocks in **Preferences → General**.
- **Incognito chats:** Click the ghost icon in the top bar for a temporary chat that is never saved and disappears when you leave it.

---

## Getting started

### 1. Start your local AI server (one-time CORS setup)
- **LM Studio:** Open **Model Server** *(or **Developer** in older versions)*, turn on **Enable CORS**, and start the server on port **1234**.
- **Ollama:** Start Ollama with `OLLAMA_ORIGINS=*` (or `OLLAMA_ORIGINS=http://localhost:5173`) so your browser can connect locally on port **11434**, then pick **Ollama** in **Preferences → General → Local server**.
- **Other local servers (`llama-server`, KoboldCpp, Jan, vLLM):** Start your server with CORS enabled, then pick **OpenAI-compatible** and enter its `http://127.0.0.1:<port>` address in **Preferences → General → Local server**.

### 2. Launch BobGPT

#### Option A — Single-file download (easiest, no Node.js required)
1. Download the file for your system from the [**Releases**](https://github.com/cazter23/bobgpt/releases/latest) page:
   - **Windows:** `bobgpt-windows-amd64.exe` — double-click to launch
   - **Linux:** `bobgpt-linux-amd64` — run `chmod +x bobgpt-linux-amd64 && ./bobgpt-linux-amd64`
   - **macOS:** `bobgpt-macos-arm64` (Apple Silicon) or `bobgpt-macos-amd64` (Intel)
2. Your browser opens automatically to `http://localhost:5173`. Keep the window open while chatting (press `Ctrl+C` to stop).
3. If another app is already using port `5173`, BobGPT will let you know instead of clashing — you can close that app or run BobGPT on another port with `--port 5174` (or `BOBGPT_PORT=5174`). Pass `--no-open` to start the server without opening a browser tab.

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
1. Install Node.js (e.g. `brew install node` on Bazzite, or via your package manager / `nvm`) and your local AI server (such as LM Studio or Ollama).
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

- **100% local:** A strict Content Security Policy prevents the page from talking to the internet — it can only connect to itself and local AI servers on `localhost` / `127.0.0.1`. All fonts and math stylesheets are bundled, and chats/images stay only in your browser. Clearing site data or switching browsers won't carry chats over — use **Back up chats** in Preferences to move them.
- **Reduced motion:** If you turn off animations in your OS accessibility settings, BobGPT disables sliding, fading, and bouncing animations while keeping essential loading and search-match indicators.
