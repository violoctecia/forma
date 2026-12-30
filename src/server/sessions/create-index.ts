import type { Wire } from "../../shared/types.ts";
import { currentRollouts } from "../codex/codex-history.ts";
import { codexQuery } from "../codex/codex-query.ts";
import { nativeHistory } from "./codex-journal.ts";
import { sessionIndex } from "./session-index.ts";
import { msg } from "../../shared/i18n/text.ts";

export type SessionIndex = ReturnType<typeof sessionIndex>;
// The catalog of chats, with Codex asked about its own threads.
export function createIndex(
  root: string,
  dir: string,
  ending?: (session: string, at?: number) => string | undefined,
): SessionIndex {
  return sessionIndex(dir, {
    ending,
    listCodex: (segmented: Set<string>) =>
      codexQuery(root, async (rpc) => {
        const all: Wire[] = [];
        const visited = new Set<string | undefined>();
        let cursor: string | undefined;
        do {
          if (visited.has(cursor)) throw Error(msg("Codex repeated a page of the chat list"));
          visited.add(cursor);
          const page: Wire = await rpc("thread/list", { archived: false, limit: 100, cursor });
          all.push(...page.data);
          cursor = page.nextCursor;
        } while (cursor);
        return currentRollouts(rpc, all, segmented);
      }),
    legacyCodex: (uid: string, boundary?: string) =>
      codexQuery(root, (rpc) => nativeHistory(rpc, uid, boundary)),
  });
}
