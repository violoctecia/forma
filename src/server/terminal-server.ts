import { spawn } from "node:child_process";
import type { ServerResponse } from "node:http";
import { stripVTControlCharacters } from "node:util";
import type { Wire } from "../shared/types.ts";
import { msg } from "../shared/i18n/text.ts";

// Only called behind the same-origin, loopback-only Forma bridge.
export async function terminalCommand(
  data: Wire,
  res: ServerResponse,
  folder: () => Promise<string | undefined>,
): Promise<ServerResponse | undefined> {
  const { command } = data;
  if (
    typeof command !== "string" ||
    !command.trim() ||
    command.length > 32768 ||
    command.includes("\0")
  )
    return res.writeHead(400).end();
  const cwd = await folder().catch(() => undefined);
  if (!cwd) return res.writeHead(403).end();
  if (res.destroyed) return;
  const send = (value: object) => res.write(JSON.stringify(value) + "\n");
  const child = spawn(process.env.SHELL || "/bin/sh", ["-c", command], {
    cwd,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, TERM: "dumb", NO_COLOR: "1", PWD: cwd },
  });
  send({ cwd });
  await new Promise<void>((resolve) => {
    let stopped: string | undefined,
      killTimer: NodeJS.Timeout | undefined,
      remaining = 512 * 1024;
    function signal(name: NodeJS.Signals) {
      if (child.pid)
        try {
          process.kill(-child.pid, name);
        } catch {
          /* already exited */
        }
    }
    function stop(reason: string) {
      if (stopped) return;
      stopped = reason;
      signal("SIGTERM");
      killTimer = setTimeout(() => signal("SIGKILL"), 1500);
    }
    const cancel = () => stop(msg("Stopped"));
    res.once("close", cancel);
    const timeout = setTimeout(() => stop(msg("Timed out after 10 min")), 600000);
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => {
        if (stopped || res.destroyed) return;
        remaining -= Buffer.byteLength(chunk);
        if (remaining < 0) return stop(msg("Output exceeded 512 KB"));
        send({ output: stripVTControlCharacters(chunk) });
      });
    }
    child.on("error", () => {
      stopped = msg("Could not start the shell");
    });
    child.once("close", (code, signal) => {
      clearTimeout(timeout);
      clearTimeout(killTimer);
      res.off("close", cancel);
      if (!res.destroyed) send({ code, signal, stopped });
      resolve();
    });
  });
}
