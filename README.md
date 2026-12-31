# Forma

English · [Русский](README.ru.md)

A light and fast Mac app for Claude Code and Codex. Many chats fit in one window, side by side.

![Forma at work: two chats answer at once, two more are dragged into the window, then search and the dark theme](docs/screenshots/demo.webp)

- **Fast.** The server is up in about 0.4 s and the page in about 0.2 s (measured on an Apple M2 Pro).
- **Light.** A 31 MB download: a native macOS window and a page in plain TypeScript. No Electron and no UI framework.
- **Many chats in one window.** Drag a chat from the sidebar to the edge of another one to split the window. Claude Code and Codex can work next to each other.
- **Your own accounts.** Forma uses the `claude` and `codex` you are already signed in to. Chats started in the terminal show up too.
- **Search and dictation.** Find any chat by its words, or a passage in the open one. Dictate instead of typing: your speech is recognized on your Mac.

![Four chats in one Forma window](docs/screenshots/chats.en.png)

Only Claude Code and Codex are supported for now.

## Install

1. Download `Forma.dmg` from the [latest release](https://github.com/violoctecia/forma/releases/latest) and drag Forma to Applications.
2. Open it. The app is not signed with a paid Apple account, so macOS stops it the first time. Click **Done**, not Move to Trash, then go to System Settings → Privacy & Security and click **Open Anyway** at the bottom.

You need a Mac with Apple silicon, macOS 15 or newer, and Claude Code, Codex or both. Sign in to Claude Code with a Claude subscription and to Codex with ChatGPT: Forma does not accept API keys yet. Nothing else: the app carries its own server.

Forma looks for a new version on GitHub once an hour and downloads it. **Update** then appears in the sidebar, and one click restarts the app. Otherwise the new version is there the next time you open Forma.

Closing the window leaves the answers running. Quitting Forma stops them, and it asks first.

## Shortcuts

| Keys | What they do                          |
| ---- | ------------------------------------- |
| ⌥N   | new chat                              |
| ⌘K   | search in all chats                   |
| ⌘F   | search in the open chat               |
| ⌃⇧D  | dictate                               |
| ⌘B   | narrow or wide sidebar                |
| ⌘↩   | one chat on the whole window and back |

## Settings

The gear at the bottom of the sidebar opens the settings: theme, light or dark mode, English or Russian, and suggestions for the next message.

![Forma settings](docs/screenshots/settings.en.png)

## Running from source

You need Node.js 22.18 or newer. `npm start` also needs Google Chrome, and building the app needs the Xcode command line tools.

```bash
npm install
npm run app
```

This builds Forma and puts it into `~/Applications`. `npm start` runs it without building, in a Chrome window at http://127.0.0.1:5194/. If that one is already running, the app opens the same chats instead of starting a second server.

## Commands

| Command           | What it does                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `npm run app`     | builds Forma.app and puts it into `~/Applications`                                         |
| `npm run app:dmg` | builds `dist/Forma.dmg` to give to other people                                            |
| `npm start`       | starts Forma from source in a Chrome window                                                |
| `npm stop`        | stops that Forma, along with any unfinished answer                                         |
| `npm test`        | runs all tests, some of them in Chrome. `FORMA_WEBKIT=1` switches to the engine of the app |
| `npm run check`   | checks types, lint rules and formatting                                                    |
| `npm run format`  | formats the code                                                                           |

## Project layout

- `src/web` — the page: chats, message box, sidebar, terminal
- `src/server` — the local server that talks to Claude Code and Codex
- `src/mac` — the window of the Mac app
- `src/shared` — types, translations and code used by both
- `tests` — tests
- `scripts` — building the app, the launcher and helper scripts

## Your data

The app keeps its settings and service data in `~/Library/Application Support/Forma`. Started from source, Forma uses `../.forma-local` next to the project. The chats themselves stay in the Claude Code and Codex logs. Voice input downloads a model of about 36 MB the first time you use it. Speech is recognized on your computer.

## License

[MIT](LICENSE). The icons are Fluent UI System Icons by Microsoft, and the Ocean theme comes from [T3 Code](https://github.com/pingdotgg/t3code). Both are MIT too. Voice input downloads [TinyASR](https://github.com/dkaraush/tinyasr) by Telegram, which has its own license, GPL-3.0. The Claude Agent SDK inside the app belongs to Anthropic and follows [its terms](https://code.claude.com/docs/en/legal-and-compliance).
