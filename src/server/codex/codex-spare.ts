import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import { createInterface, type Interface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { Wire } from "../../shared/types.ts";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// A request to the App Server. Its replies have no published schema.
export type Rpc = (method: string, params: Wire) => Promise<Wire>;
// The part of a child process that a turn needs.
export interface CodexChild extends EventEmitter {
  stdin: Writable;
  stdout: Readable;
  exitCode: number | null;
  signalCode?: NodeJS.Signals | null;
  kill(): unknown;
}
export interface CodexProcess {
  proc: CodexChild;
  lines: Interface;
}
interface Spare extends CodexProcess {
  cwd: string;
  state: string;
  timer?: NodeJS.Timeout;
  ready?: Promise<boolean>;
}
export interface Spares {
  prepare(cwd: string): unknown;
  take(cwd: string): Promise<CodexProcess | undefined>;
  close(): void;
}

export function spawnCodex(cwd: string): CodexProcess {
  const env = { ...process.env };
  for (const name of [
    "CODEX_THREAD_ID",
    "OPENAI_API_KEY",
    "CODEX_API_KEY",
    "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
  ])
    delete env[name];
  const proc = spawn("codex", ["app-server", "--stdio"], {
    cwd,
    env,
    stdio: ["pipe", "pipe", "ignore"],
  });
  return { proc, lines: createInterface({ input: proc.stdout }) };
}

export const handshake = {
  capabilities: {
    experimentalApi: true,
    // As with T3, the per-item changes already carry the useful file
    // details. A full diff on every edit can be many megabytes.
    optOutNotificationMethods: ["turn/diff/updated"],
  },
  clientInfo: { name: "forma_local", title: "Forma", version: "1.0.0" },
};

// A signed-out or reconfigured Codex must not be served by an older process.
function stamp(): string {
  const home = process.env.CODEX_HOME || join(homedir(), ".codex");
  return ["auth.json", "config.toml"]
    .map((name) => {
      const s = statSync(join(home, name), { throwIfNoEntry: false });
      return s ? s.mtimeMs + "/" + s.size : "";
    })
    .join("|");
}

// Codex spends most of a second on its account before the first turn. Do that
// while the message is being typed. The spare opens no thread, so it holds no
// writer lock. T3 keeps a whole idle session for the same two minutes.
export function codexSpare({ start = spawnCodex, ttl = 120000, state = stamp } = {}): Spares {
  let spare: Spare | undefined;
  function drop(item = spare) {
    if (!item) return;
    if (spare === item) spare = undefined;
    clearTimeout(item.timer);
    item.proc.stdin.end();
    setTimeout(() => item.proc.exitCode === null && item.proc.kill(), 1200).unref();
  }
  function prepare(cwd: string) {
    if (spare?.cwd === cwd && spare.state === state()) return spare.timer!.refresh();
    drop();
    const { proc, lines } = start(cwd);
    const item: Spare = (spare = { proc, lines, cwd, state: state() });
    item.timer = setTimeout(() => drop(item), ttl);
    item.timer.unref();
    const gone = () => {
      if (spare === item) spare = undefined;
    };
    proc.once("error", gone);
    proc.once("close", gone);
    proc.stdin.on("error", gone);
    const send = (msg: object) =>
      proc.stdin.writable && proc.stdin.write(JSON.stringify(msg) + "\n");
    item.ready = new Promise<boolean>((resolve) => {
      proc.once("close", () => resolve(false));
      proc.once("error", () => resolve(false));
      lines.on("line", function greet(line) {
        let msg: Wire;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.id !== "spare" || msg.method) return;
        lines.off("line", greet);
        if (msg.error) return resolve(false);
        send({ method: "initialized", params: {} });
        // The answer is not used. Asking is what loads the account.
        send({ method: "account/read", id: "spare-account", params: { refreshToken: false } });
        resolve(true);
      });
    });
    send({ method: "initialize", id: "spare", params: handshake });
  }
  // Nothing here may fail a message: without a sound spare the turn starts cold.
  async function take(cwd: string): Promise<CodexProcess | undefined> {
    const item = spare;
    if (!item || item.cwd !== cwd) return;
    clearTimeout(item.timer);
    spare = undefined;
    const late = new Promise<boolean>((resolve) => setTimeout(resolve, 2000, false).unref());
    if (
      item.state === state() &&
      (await Promise.race([item.ready, late])) &&
      item.proc.exitCode === null
    )
      return item;
    drop(item);
  }
  return { prepare, take, close: () => drop() };
}
