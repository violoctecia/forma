import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { children } from "../sessions/folders.ts";
import { uuid } from "../sessions/journal.ts";

// The Claude Code processes that hold a session.
interface Owner {
  busy: boolean;
  background: boolean;
  live?: boolean;
  interactive?: boolean;
  startedAt?: number;
}

export async function claudeOwner(claudeHome: string, uid: string) {
  const status: Owner = { busy: false, background: false };
  const root = join(claudeHome, "sessions");
  for (const file of await children(root)) {
    if (!file.isFile() || !file.name.endsWith(".json")) continue;
    try {
      const info = JSON.parse(await readFile(join(root, file.name), "utf8"));
      if (info.sessionId !== uid || !Number.isInteger(info.pid) || info.pid <= 0) continue;
      process.kill(info.pid, 0);
      status.live = true;
      const start =
        typeof info.startedAt === "number" ? info.startedAt : Date.parse(info.startedAt);
      if (Number.isFinite(start)) status.startedAt = Math.max(status.startedAt || 0, start);
      // A background shell keeps exclusive ownership even while idle.
      if (info.kind === "interactive") status.interactive = true;
      if (info.kind === "bg") status.background = true;
      if (["busy", "waiting", "working", "waiting_for_input"].includes(info.status))
        status.busy = true;
    } catch {
      /* A CLI can exit between listing and reading the status file. */
    }
  }
  return status;
}
// Claude's fleet indicator counts other sessions needing input, not child tasks.
export async function waitingAgents(claudeHome: string, uid: string) {
  const root = join(claudeHome, "jobs");
  const waiting = new Set<string>();
  for (const dir of await children(root).catch(() => [])) {
    if (!dir.isDirectory() || !/^[a-f0-9]{8}$/i.test(dir.name)) continue;
    try {
      const { state, sessionId } = JSON.parse(
        await readFile(join(root, dir.name, "state.json"), "utf8"),
      );
      if (state === "blocked" && uuid.test(sessionId) && sessionId !== uid) waiting.add(sessionId);
    } catch {
      /* Job removed or being rewritten by the CLI. */
    }
  }
  return waiting.size;
}
