import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { msg } from "../../shared/i18n/text.ts";

// What Claude Code writes about each running process of its own.
interface ProcessInfo {
  pid: number;
  sessionId: string;
  procStart?: string;
  kind?: string;
  entrypoint?: string;
  status?: string;
}

const run = promisify(execFile);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const words = (text: string) => String(text).trim().split(/\s+/).join(" ");
const ps = (pid: number, column: string) =>
  run("ps", ["-o", column + "=", "-p", String(pid)], {
    env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
  }).then(
    ({ stdout }) => words(stdout),
    () => "",
  );

// A pid from an old file can belong to another program by now. Claude Code
// records when its process started, so compare that before sending a signal.
const same = async ({ pid, procStart }: ProcessInfo) =>
  !!procStart && (await ps(pid, "lstart")) === words(procStart);

async function holders(dir: string, uid: string) {
  const found: ProcessInfo[] = [];
  for (const name of await readdir(dir).catch(() => [])) {
    if (!name.endsWith(".json")) continue;
    const info: ProcessInfo | null = await readFile(join(dir, name), "utf8")
      .then(JSON.parse)
      .catch(() => null);
    if (info?.sessionId === uid && Number.isInteger(info.pid) && info.pid > 0 && alive(info.pid))
      found.push(info);
  }
  return found;
}

// SIGTERM is a clean exit for Claude Code: it restores the terminal, prints how
// to resume and unregisters. Never SIGKILL, that could cut the history short.
export async function closeClaudeTerminal(dir: string, uid: string, patience = 8000) {
  const open = await holders(dir, uid);
  for (const info of open) {
    if (info.kind !== "interactive" || info.entrypoint !== "cli" || !(await same(info)))
      throw Error(msg("This chat is not open in a terminal. Close it where it is open."));
  }
  // Read again: checking the processes took a moment.
  const now = await holders(dir, uid);
  if (now.some((info) => info.status !== "idle" || !open.some(({ pid }) => pid === info.pid)))
    throw Error(msg("Claude Code in the terminal is still busy. Wait until it finishes."));
  for (const { pid } of now)
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* Already gone. */
    }
  for (const end = Date.now() + patience; now.some(({ pid }) => alive(pid)); await pause(50))
    if (Date.now() > end)
      throw Error(msg("Claude Code did not close. Type /exit in the terminal."));
}

// Sessions whose turns an earlier Forma left running when it crashed. The system
// adopts such processes. One with a living parent, or opened in a terminal,
// belongs to somebody, as does a chat Forma did not run.
export async function closeOrphans(
  sessions: string[],
  dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "sessions"),
) {
  const closed: number[] = [];
  for (const id of new Set(sessions)) {
    if (!id?.startsWith("claude-")) continue;
    for (const info of await holders(dir, id.slice(7))) {
      if (
        !info.entrypoint?.startsWith("sdk") ||
        (await ps(info.pid, "ppid")) !== "1" ||
        !(await same(info))
      )
        continue;
      try {
        process.kill(info.pid, "SIGTERM");
        closed.push(info.pid);
      } catch {
        /* Already gone. */
      }
    }
  }
  return closed;
}
