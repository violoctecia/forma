import type { AccessMode, Suggestion, Wire } from "../shared/types.ts";
import type { Rpc } from "./codex/codex-spare.ts";
import { question } from "../shared/reply-format.ts";
import { readdir } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { claudeOptions } from "./claude/claude-options.ts";

const ignored = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  "target",
  "vendor",
  "__pycache__",
]);
const visible = (path: string) =>
  path &&
  !isAbsolute(path) &&
  !/[\r\n"]/.test(path) &&
  path
    .split("/")
    .every((part) => part && (part === ".github" || !part.startsWith(".")) && !ignored.has(part));

async function browse(cwd: string, term: string): Promise<Suggestion[]> {
  const result: Suggestion[] = [],
    dirs = [""];
  const q = term.toLowerCase();
  for (let i = 0; i < dirs.length && i < 400 && result.length < 40; i++) {
    const dir = dirs[i];
    const entries = await readdir(join(cwd, dir), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if ((!entry.isFile() && !entry.isDirectory()) || !visible(path)) continue;
      if (entry.isDirectory() && q && dirs.length < 400) dirs.push(path);
      if (path.toLowerCase().includes(q)) result.push({ name: path, folder: entry.isDirectory() });
      if (result.length === 40) break;
    }
  }
  return result.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
}

export async function projectFiles(
  cwd: string,
  term: string,
  getRpc: () => Promise<Rpc>,
): Promise<Suggestion[]> {
  if (!term) return browse(cwd, "");
  try {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const { stdout } = await promisify(execFile)(
      "git",
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "."],
      { cwd, timeout: 2000, maxBuffer: 8 * 1024 * 1024 },
    );
    const matches = stdout
      .split("\0")
      .filter((f) => visible(f) && f.toLowerCase().includes(term.toLowerCase()));
    if (matches.length) return matches.slice(0, 40).map((name) => ({ name, folder: false }));
    if (term.includes(".github")) return [];
  } catch {
    /* Non-git projects can still use native search. */
  }
  try {
    const rpc = await getRpc();
    const { files } = await rpc("fuzzyFileSearch", { roots: [cwd], query: term });
    const matches: Suggestion[] = files
      .map((f: Wire) => ({
        name: isAbsolute(f.path) ? relative(cwd, f.path) : f.path,
        folder: f.match_type === "directory",
      }))
      .filter((f: Suggestion) => visible(f.name));
    if (matches.length) return matches.slice(0, 40);
  } catch {
    /* Claude-only installations may have no Codex executable. */
  }
  return browse(cwd, term);
}

export interface Skill {
  name: string;
  path: string;
  description?: string;
}
export async function codexSkills(rpc: Rpc, cwd: string): Promise<Skill[]> {
  const { data } = await rpc("skills/list", { cwds: [cwd] });
  const unique = new Map<string, Skill>();
  for (const s of data[0]?.skills || []) {
    if (!s.enabled || !s.path || unique.has(s.name)) continue;
    unique.set(s.name, {
      name: s.name,
      path: s.path,
      description: s.interface?.shortDescription || s.shortDescription || s.description,
    });
  }
  return [...unique.values()];
}

export async function skillInput(
  rpc: Rpc,
  cwd: string,
  text: string,
): Promise<{ type: "skill"; name: string; path: string }[]> {
  const request = question(text).text;
  const names = new Set(
    Array.from(
      request.matchAll(/(?:^|\s)\$([\p{L}\p{N}_.:-]+[\p{L}\p{N}_-]|[\p{L}_])(?=$|[\s.,;!?])/gu),
      (m) => m[1],
    ),
  );
  if (!names.size) return [];
  return (await codexSkills(rpc, cwd))
    .filter((s) => names.has(s.name))
    .map(({ name, path }) => ({ type: "skill", name, path }));
}

// SDK discovery only. Do not enqueue a user turn or persist a probe session.
const claudeBuiltins = new Set([
  "simplify",
  "debug",
  "code-review",
  "security-review",
  "verify",
  "deep-research",
  "design",
  "dataviz",
  "claude-api",
  "batch",
  "loop",
  "update-config",
  "workflow-authoring",
  "plugin-authoring",
  "skill-doctor",
]);
const probes = new Map<string, Promise<Suggestion[]>>();
export function claudeCatalog(cwd: string, mode: AccessMode): Promise<Suggestion[]> {
  const key = JSON.stringify([cwd, mode]);
  if (!probes.has(key))
    probes.set(
      key,
      discover(cwd, mode).finally(() => probes.delete(key)),
    );
  return probes.get(key)!;
}
async function discover(cwd: string, mode: AccessMode): Promise<Suggestion[]> {
  const options = await claudeOptions(cwd, mode, () => false);
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), 12000);
  async function* idle() {
    await new Promise((resolve) =>
      abortController.signal.addEventListener("abort", resolve, { once: true }),
    );
  }
  let sdk;
  try {
    sdk = query({
      prompt: idle(),
      options: {
        ...options,
        abortController,
        persistSession: false,
        settings: { disableAllHooks: true },
        strictMcpConfig: true,
        mcpServers: {},
        allowedTools: [],
        env: { ...options.env, ENABLE_CLAUDEAI_MCP_SERVERS: "false" },
      },
    });
    const { commands } = await sdk.initializationResult();
    const items = new Map<string, Suggestion>();
    for (const cmd of commands || []) {
      const { name, description, argumentHint, builtin } = cmd;
      if (
        !/^[\p{L}\p{N}][\p{L}\p{N}._:-]*$/u.test(name) ||
        [
          "workflow-launch-exec",
          "heapdump",
          "clear",
          "model",
          "import",
          "design-consent",
          "design-revoke",
        ].includes(name)
      )
        continue;
      if (!items.has(name) || builtin)
        items.set(name, {
          name,
          description,
          argumentHint,
          skill: !builtin || claudeBuiltins.has(name),
        });
    }
    return [...items.values()];
  } finally {
    clearTimeout(timer);
    abortController.abort();
    sdk?.close();
  }
}
