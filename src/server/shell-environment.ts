import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Of the shell itself, not of the programs started from it.
const skipped = new Set(["_", "PWD", "OLDPWD", "SHLVL"]);
const usual = [
  join(homedir(), ".local", "bin"),
  join(homedir(), ".claude", "local"),
  join(homedir(), ".bun", "bin"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
];

// An app gets a bare PATH. The login shell knows where claude and codex are, and
// the keys and proxies they need.
export async function shellEnvironment(
  shell = process.env.SHELL || "/bin/zsh",
  limit = 8000,
): Promise<Record<string, string>> {
  const mark = "forma-" + randomUUID();
  const output = await new Promise<string>((resolve) => {
    // Its own group, so a profile that hangs goes away with everything it started.
    const probe = spawn(shell, ["-ilc", `printf %s ${mark}; /usr/bin/env -0; printf %s ${mark}`], {
      cwd: homedir(),
      detached: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let text = "";
    const finish = () => {
      clearTimeout(timer);
      probe.stdout.destroy();
      resolve(text);
    };
    const timer = setTimeout(() => {
      try {
        process.kill(-probe.pid!, "SIGKILL");
      } catch {
        /* It has just ended. */
      }
      finish();
    }, limit);
    probe.stdout.setEncoding("utf8").on("data", (part) => {
      text += part;
      // Something left in the background by the profile can hold the pipe open.
      if (text.split(mark).length === 3) finish();
    });
    probe.once("error", finish);
    probe.once("close", finish);
  });
  const found: Record<string, string> = {};
  const parts = output.split(mark);
  if (parts.length === 3)
    for (const line of parts[1].split("\0")) {
      const at = line.indexOf("=");
      if (at > 0 && !skipped.has(line.slice(0, at))) found[line.slice(0, at)] = line.slice(at + 1);
    }
  const path = (found.PATH || process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin").split(":");
  found.PATH = [...path, ...usual.filter((x) => !path.includes(x) && existsSync(x))].join(":");
  return found;
}
