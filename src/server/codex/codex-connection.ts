import type { Wire } from "../../shared/types.ts";
import type { AnswerStream } from "../sessions/turn-stream.ts";
import { handshake, type CodexProcess, type Rpc } from "./codex-spare.ts";
import { msg } from "../../shared/i18n/text.ts";

interface Options {
  // How long to wait for the App Server before giving up, in milliseconds.
  patience: number;
  // The page that asked. The connection ends when it goes away.
  res?: AnswerStream | null;
  onMessage(message: Wire): void;
  // Runs once, while the process can still be written to.
  onClose(error: Error): void;
}
export interface Connection {
  rpc: Rpc;
  send(message: object): void;
  // A request whose answer nobody waits for.
  post(method: string, params: Wire): void;
  greet(): Promise<void>;
  // The answer has started: from now on it may take as long as it needs.
  stopWatchdog(): void;
  readonly closed: boolean;
  close(error: Error): void;
}

const slow = /^(?:thread\/(?:resume|start)|(?:turn|review|thread\/(?:queue|compact))\/start)$/;

// One App Server process: numbered requests, their answers and the way out.
export function connect(
  { proc, lines }: CodexProcess,
  { patience, res, onMessage, onClose }: Options,
): Connection {
  let next = 0,
    closed = false;
  const pending = new Map<
    number,
    { resolve: (result: Wire) => void; reject: (error: Error) => void; deadline: NodeJS.Timeout }
  >();
  const send = (message: object) => {
    if (proc.stdin.writable) proc.stdin.write(JSON.stringify(message) + "\n");
  };
  const rpc: Rpc = (method, params) =>
    new Promise((resolve, reject) => {
      if (closed) return reject(Error(msg("The session is closed")));
      const id = ++next;
      const deadline = setTimeout(
        () => {
          if (!pending.delete(id)) return;
          reject(
            Error(
              msg("Codex did not confirm the request. Check the history before sending again."),
            ),
          );
        },
        slow.test(method) ? 90000 : 20000,
      );
      deadline.unref();
      pending.set(id, { resolve, reject, deadline });
      send({ method, id, params });
    });
  function close(error: Error) {
    if (closed) return;
    closed = true;
    clearTimeout(watchdog);
    onClose(error);
    for (const item of pending.values()) {
      clearTimeout(item.deadline);
      item.reject(error);
    }
    pending.clear();
    proc.stdin.end();
    if (proc.exitCode === null) setTimeout(() => proc.kill(), 1200).unref();
  }
  const watchdog = setTimeout(() => close(Error(msg("Codex took too long to respond"))), patience);
  res?.once("close", () => close(Error(msg("Request canceled"))));
  proc.once("error", () => close(Error(msg("Could not start Codex CLI"))));
  proc.stdin.on("error", () => close(Error(msg("Codex closed the connection"))));
  proc.once("close", () => close(Error(msg("The Codex session ended before the answer"))));
  lines.on("line", (line) => {
    let message: Wire;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const { id, method, result, error } = message;
    if (id == null || method) return onMessage(message);
    const entry = pending.get(id);
    if (!entry) return;
    clearTimeout(entry.deadline);
    pending.delete(id);
    if (error) entry.reject(Error(error.message || msg("Codex error")));
    else entry.resolve(result);
  });
  return {
    rpc,
    send,
    post: (method, params) => send({ method, id: ++next, params }),
    async greet() {
      await rpc("initialize", handshake);
      send({ method: "initialized", params: {} });
    },
    stopWatchdog: () => clearTimeout(watchdog),
    get closed() {
      return closed;
    },
    close,
  };
}
