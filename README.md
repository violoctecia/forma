# Forma

English · [Русский](README.ru.md)

A light and fast client for Claude Code and Codex. Many chats fit in one window, side by side.

![Four chats in one Forma window](docs/screenshots/chats.en.png)

- **Fast.** The server is up in about 0.4 s and the page in about 0.2 s (measured on an Apple M2 Pro).
- **Light.** One local Node server and a page in plain TypeScript. No Electron and no UI framework.
- **Many chats in one window.** Drag a chat from the sidebar to the edge of another one to split the window. Claude Code and Codex can work next to each other.
- **Your own accounts.** Forma uses the `claude` and `codex` you are already signed in to. Chats started in the terminal show up too.

Only Claude Code and Codex are supported for now.

## Requirements

- macOS and Google Chrome
- Node.js 22.18 or newer
- Claude Code, Codex or both, signed in

## Getting started

```bash
npm install
npm start
```

This opens a window at http://127.0.0.1:5194/.

To start Forma without a terminal, run `npm run app` once. It adds Forma to `~/Applications` and Spotlight.

## Settings

The gear at the bottom of the sidebar opens the settings: theme, light or dark mode, English or Russian, and suggestions for the next message.

![Forma settings](docs/screenshots/settings.en.png)

## Commands

| Command          | What it does                                    |
| ---------------- | ----------------------------------------------- |
| `npm start`      | starts Forma and opens the window               |
| `npm stop`       | stops Forma, along with any unfinished answer   |
| `npm test`       | runs all tests, some of them in Chrome          |
| `npm run check`  | checks types, lint rules and formatting         |
| `npm run format` | formats the code                                |

## Project layout

- `src/web` — the page: chats, message box, sidebar, terminal
- `src/server` — the local server that talks to Claude Code and Codex
- `src/shared` — types, translations and code used by both
- `tests` — tests
- `scripts` — the launcher and helper scripts

## Your data

Forma keeps its settings and service data next to the project, in `../.forma-local`. The chats themselves stay in the Claude Code and Codex logs. Voice input downloads a model of about 36 MB the first time you use it. Speech is recognized on your computer.
