import { chmodSync, mkdirSync } from "node:fs";
import { mkdir, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, parse } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Workspace, Wire } from "../shared/types.ts";
import { projectKey, validProject } from "./sessions/folders.ts";
import { msg } from "../shared/i18n/text.ts";

// What the person arranged in Forma itself: folders opened as projects, and the
// chats and projects they put away. The agents' own data is never touched.
export interface Places {
  list(): Workspace;
  archive(change: Wire, on: unknown): boolean;
  folder(key: string): string | undefined;
  add(path: unknown, name?: unknown): Promise<{ projectKey: string; project: string }>;
  close(): void;
}
export function workspace(dir: string): Places {
  let db: DatabaseSync | undefined;
  function open(): DatabaseSync {
    if (db) return db;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, "workspace.sqlite");
    db = new DatabaseSync(file);
    chmodSync(file, 0o600);
    db.exec(
      "PRAGMA busy_timeout=1000;" +
        "CREATE TABLE IF NOT EXISTS folders(key TEXT PRIMARY KEY, cwd TEXT, at INTEGER);" +
        "CREATE TABLE IF NOT EXISTS archived(kind TEXT, id TEXT, at INTEGER, PRIMARY KEY(kind,id))",
    );
    return db;
  }
  const kinds = { chats: "chat", projects: "project" };
  return {
    list() {
      const put = open().prepare("SELECT id FROM archived WHERE kind=? ORDER BY at,id");
      return {
        chats: put.all("chat").map((x) => x.id as string),
        projects: put.all("project").map((x) => x.id as string),
        folders: (
          open().prepare("SELECT key,cwd,at FROM folders ORDER BY at,key").all() as {
            key: string;
            cwd: string;
            at: number;
          }[]
        )
          .filter((x) => validProject(x.cwd))
          .map(({ key, cwd, at }) => ({
            projectKey: key,
            project: basename(cwd) || cwd,
            added: at,
          })),
      };
    },
    archive(change, on) {
      const known = (list: unknown) =>
        list === undefined ||
        (Array.isArray(list) &&
          list.length <= 5000 &&
          list.every((id) => typeof id === "string" && id && id.length <= 200));
      if (typeof on !== "boolean" || !Object.keys(kinds).every((k) => known(change[k])))
        return false;
      const step = open().prepare(
        on
          ? "INSERT OR IGNORE INTO archived VALUES (?,?,?)"
          : "DELETE FROM archived WHERE kind=? AND id=? AND ?",
      );
      open().exec("BEGIN IMMEDIATE");
      try {
        for (const [list, kind] of Object.entries(kinds))
          for (const id of change[list] ?? []) step.run(kind, id, Date.now());
        open().exec("COMMIT");
      } catch (error) {
        open().exec("ROLLBACK");
        throw error;
      }
      return true;
    },
    folder(key) {
      const cwd = open().prepare("SELECT cwd FROM folders WHERE key=?").get(key)?.cwd as string;
      return validProject(cwd) ? cwd : undefined;
    },
    // The agents record the real path, so the same folder must get the same key.
    async add(path, name) {
      const parent = await locate(path);
      const cwd = name === undefined ? parent : join(parent, folderName(name));
      if (name !== undefined) await mkdir(cwd).catch(refuse);
      const key = projectKey(cwd);
      open().prepare("INSERT OR IGNORE INTO folders VALUES (?,?,?)").run(key, cwd, Date.now());
      this.archive({ projects: [key] }, false);
      return { projectKey: key, project: basename(cwd) || cwd };
    },
    close() {
      db?.close();
      db = undefined;
    },
  };
}

function refuse(error: NodeJS.ErrnoException): never {
  throw Error(
    (
      {
        ENOENT: msg("There is no such folder"),
        ENOTDIR: msg("This is not a folder"),
        EEXIST: msg("This folder already exists"),
        EACCES: msg("No access to this folder"),
        EPERM: msg("No access to this folder"),
        EROFS: msg("You can't create a folder here"),
      } as Record<string, string>
    )[error.code!] || msg("Could not open the folder"),
  );
}
function folderName(name: unknown): string {
  const clean = typeof name === "string" ? name.trim() : "";
  if (!clean || clean.startsWith(".") || /[/:\0]/.test(clean) || Buffer.byteLength(clean) > 255)
    throw Error(msg("This folder name won't work"));
  return clean;
}
async function locate(path: unknown): Promise<string> {
  if (typeof path !== "string" || path.length > 4096 || path.includes("\0"))
    throw Error(msg("There is no such folder"));
  const full = path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
  if (!isAbsolute(full)) throw Error(msg("Enter the full path to the folder"));
  const real = await realpath(full).catch(refuse);
  if (!validProject(real)) throw Error(msg("This is not a folder"));
  return real;
}

// Folders inside a folder, and the way up to it. Files are never listed.
export interface Listing {
  path: string;
  up: { path: string; name: string }[];
  names: string[];
}
export async function browse(path: unknown): Promise<Listing> {
  const cwd = await locate(path);
  const entries = await readdir(cwd, { withFileTypes: true }).catch(refuse);
  const names = await Promise.all(
    entries
      .filter((e) => !e.name.startsWith(".") && !e.name.endsWith(".app"))
      .map(async (e) =>
        e.isDirectory() ||
        (e.isSymbolicLink() &&
          (await stat(join(cwd, e.name)).then(
            (s) => s.isDirectory(),
            () => false,
          )))
          ? e.name
          : null,
      ),
  );
  const home = homedir(),
    up: Listing["up"] = [];
  for (let at = cwd; ; at = dirname(at)) {
    up.unshift({
      path: at,
      name: at === home ? msg("Home folder") : basename(at) || msg("Computer"),
    });
    if (at === home || at === parse(at).root) break;
  }
  return {
    path: cwd,
    up,
    // The Russian order suits both languages: Latin names go as they do in English.
    names: names
      .filter((name) => name !== null)
      .sort((a, b) => a.localeCompare(b, "ru", { numeric: true, sensitivity: "base" })),
  };
}
