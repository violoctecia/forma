// The list of journal files that Forma may show, by chat ID.
import { realpathSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { basename, join, sep } from "node:path";
import { isThreadFile, segmentedThreads } from "../codex/codex-history.ts";
import { children } from "./folders.ts";
import { caption, label, uuid } from "./journal.ts";
import type { Agent, Wire } from "../../shared/types.ts";
import type { Entry, Source } from "./journal.ts";
import type { SessionCache } from "./session-cache.ts";

export interface CatalogOptions {
  codexHome: string;
  claudeHome: string;
  listCodex: (segmented: Set<string>) => Promise<Wire[]>;
  links: string;
}
export type SessionCatalog = ReturnType<typeof sessionCatalog>;

export function sessionCatalog(
  { codexHome, claudeHome, listCodex, links }: CatalogOptions,
  cache: SessionCache,
  // Drops what is kept in memory about a chat that is gone or has moved.
  forget: (id: string) => void,
) {
  const entries = new Map<string, Entry>();
  let catalogTime = 0,
    refresh: Promise<void> | null | undefined;
  const ready = { Codex: false, Claude: false };
  const sources: Record<Agent, () => Promise<Source[]>> = {
    async Codex() {
      const root = realpathSync(join(codexHome, "sessions")) + sep;
      const out: Source[] = [];
      for (const t of await listCodex(await segmentedThreads(root))) {
        if (
          !uuid.test(t.id) ||
          !t.path ||
          t.ephemeral ||
          t.attachedToThreadId ||
          !["vscode", "cli", "appServer"].includes(t.source)
        )
          continue;
        let path;
        try {
          path = realpathSync(t.path);
        } catch {
          continue;
        }
        if (!path.startsWith(root) || !isThreadFile(path, t.id)) continue;
        out.push({
          uid: t.id,
          path,
          title: t.name ? label(t.name) : caption(t.preview),
          model: t.model,
          effort: t.reasoningEffort,
          cwd: t.cwd,
          updated: t.updatedAt * 1000,
          allowed: t.modelProvider === "openai" && t.canAcceptDirectInput !== false,
        });
      }
      return out;
    },
    async Claude() {
      const root = join(claudeHome, "projects");
      const out: Source[] = [];
      for (const d of await children(root)) {
        if (!d.isDirectory()) continue;
        for (const f of await children(join(root, d.name))) {
          const uid = basename(f.name, ".jsonl");
          if (!f.isFile() || !f.name.endsWith(".jsonl") || !uuid.test(uid)) continue;
          out.push({
            uid,
            folder: d.name,
            path: join(root, d.name, f.name),
            allowed: true,
          });
        }
      }
      return out;
    },
  };
  async function catalog(force = false) {
    if (refresh) return refresh;
    if (!force && Date.now() - catalogTime < 20000) return;
    refresh = (async () => {
      const mapped = new Map<string, string>();
      for (const f of await children(links)) {
        if (!f.isFile() || !uuid.test(f.name)) continue;
        const uid = await readFile(join(links, f.name), "utf8").catch(() => "");
        if (uuid.test(uid)) mapped.set(uid, f.name);
      }
      await Promise.all(
        (Object.entries(sources) as [Agent, () => Promise<Source[]>][]).map(
          async ([agent, list]) => {
            try {
              const all = await list(),
                next = new Map<string, Entry>();
              for (const x of all) {
                const stat = await lstat(x.path).catch(() => null);
                if (!stat?.isFile()) continue;
                const id = agent.toLowerCase() + "-" + x.uid;
                const item = {
                  ...x,
                  agent,
                  id,
                  updated: x.updated || stat.mtimeMs,
                  link: agent === "Codex" ? mapped.get(x.uid) : undefined,
                };
                next.set(id, item);
              }
              if (cache.closed) return;
              for (const { id } of cache.ids(agent))
                if (!next.has(id)) {
                  forget(id);
                  entries.delete(id);
                  cache.remove(id);
                }
              for (const [id, s] of entries)
                if (s.agent === agent && !next.has(id)) entries.delete(id);
              for (const [id, s] of next) {
                if (entries.get(id)?.path !== s.path) forget(id);
                entries.set(id, s);
              }
              ready[agent] = true;
            } catch {
              ready[agent] = false;
            }
          },
        ),
      );
      catalogTime = Date.now();
    })().finally(() => (refresh = null));
    return refresh;
  }
  return {
    entries,
    ready,
    // When the list was last read, or 0.
    get time() {
      return catalogTime;
    },
    refresh: catalog,
    invalidate() {
      catalogTime = 0;
    },
  };
}
