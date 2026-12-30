import { join } from "node:path";
import type { Wire } from "../shared/types.ts";
import { closeOrphans } from "./claude/claude-terminal.ts";
import { configuredModels, mergeCodexLimits } from "./codex/codex-options.ts";
import { owners } from "./codex/codex-owners.ts";
import { codexChannel, codexQuery, type Query } from "./codex/codex-query.ts";
import { codexSpare } from "./codex/codex-spare.ts";
import { prunePdfs } from "./pdf-files.ts";
import { createIndex, type SessionIndex } from "./sessions/create-index.ts";
import { historyDelta } from "./sessions/history-delta.ts";
import { pageCopy } from "./page-copy.ts";
import { codexReaders } from "./sessions/reply-reader.ts";
import type { NativeTarget } from "./sessions/session-index.ts";
import { turns } from "./sessions/turn-stream.ts";
import { cachedSubscription, claudeSubscription } from "./subscription-usage.ts";
import { voiceFiles } from "./voice-server.ts";
import { workspace } from "./workspace.ts";

// Everything that lives as long as the server: the chat catalog, answers in
// progress, known folders and the shared Codex connection.
export type Services = ReturnType<typeof createServices>;
export function createServices(root: string, dir: string) {
  const streams = turns(dir);
  const places = workspace(dir);
  // Forma crashed: its Claude turns go on with nobody reading them.
  void closeOrphans(streams.abandoned()).catch(() => {});
  const files = join(dir, "files");
  const prune = () => prunePdfs(files).catch(() => {});
  prune();
  const pruning = setInterval(prune, 86400000);
  pruning.unref();

  let index: SessionIndex | undefined;
  const sessions = () => (index ??= createIndex(root, dir, streams.ending));
  const codex = codexChannel(root);
  const spares = codexSpare();

  // Undefined when the folder is unknown or gone. Never fall back to Forma's own
  // folder for anything that can change files.
  async function folderOf({ session, projectKey }: Wire): Promise<string | undefined> {
    if (session) {
      // A chat started a moment ago is not in the catalog yet. Its project is.
      const source = await sessions()
        .resolve(session)
        .catch(() => null);
      if (source) return source.projectAvailable ? source.cwd : undefined;
    }
    if (typeof projectKey === "string")
      return places.folder(projectKey) ?? (await sessions().folder(projectKey));
  }
  function resolveQueue(session: string, rev?: string): NativeTarget | Promise<NativeTarget> {
    // A new Forma turn can start before the catalog has indexed its journal.
    const id = session?.startsWith("codex-") && session.slice(6);
    if (id && owners.get(id)?.active)
      return { agent: "Codex", uid: id, canSend: true, writer: true };
    return sessions().resolve(session, rev);
  }

  const claudeUsage = cachedSubscription(claudeSubscription);
  const readCodexUsage = async () => {
    const rpc = await codex.rpc();
    const data = await rpc("account/rateLimits/read", {});
    const rates = data.rateLimitsByLimitId?.codex || data.rateLimits;
    return { limits: mergeCodexLimits([], rates), plan: rates?.planType };
  };
  let codexUsage = cachedSubscription(readCodexUsage);

  return {
    root,
    files,
    threads: join(dir, "threads"),
    streams,
    places,
    page: pageCopy(dir),
    sessions,
    spares,
    folderOf,
    resolveQueue,
    delta: historyDelta(),
    readers: codexReaders(),
    voice: voiceFiles(join(dir, "models", "tinyasr")),
    codexRpc: codex.rpc,
    codexQuery: <T>(query: Query<T>) => codexQuery(root, query),
    usage: (agent: unknown) => (agent === "Claude" ? claudeUsage : codexUsage)(),
    invalidateUsage() {
      codexUsage = cachedSubscription(readCodexUsage);
    },
    async codexCatalog() {
      const [models, usage, signedIn] = await Promise.all([
        codex
          .rpc()
          .then(configuredModels)
          .catch(() => []),
        codexUsage(),
        codex
          .rpc()
          .then((rpc) => rpc("account/read", { refreshToken: false }))
          .then((data) => data.account?.type === "chatgpt")
          .catch(() => undefined),
      ]);
      return { models, limits: usage.limits, codex: signedIn };
    },
    // Without opening the catalog only to say that it is out of date.
    invalidateSessions: () => index?.invalidate(),
    close() {
      clearInterval(pruning);
      codex.close();
      spares.close();
      index?.close();
      places.close();
    },
  };
}
