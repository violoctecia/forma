import { excerpt, highlights, matchesAll } from "../../shared/search-text.ts";
import type { SearchHit } from "../../shared/types.ts";
import { connection } from "../sessions/connection.ts";
import { query } from "../sessions/query.ts";
import type { Chat } from "../types.ts";
import { esc } from "../ui/ui.ts";

// A found message. Text that is still a draft has no message to open.
export interface Hit {
  snippet: string;
  message?: string | null;
}

// Messages of a chat that is already loaded, newest first.
export function localHit(c: Chat, words: string[]): Hit | undefined {
  const history = c.history || [];
  for (let i = history.length - 1; i >= 0; i--) {
    if (!history[i] || !matchesAll(history[i], words)) continue;
    const n = Math.floor(i / 2);
    return {
      snippet: excerpt(history[i]!, words),
      message:
        i % 2 ? c.models?.[n]?.messageId || "local-message-" + c.id + "-" + n : c.userInfo?.[n]?.id,
    };
  }
  const text = [c.draft, c.q, c.a].find((t) => t && matchesAll(t, words));
  return (text && { snippet: excerpt(text, words) }) as Hit | undefined;
}
export function marked(text: string, words: string[]) {
  let html = "",
    at = 0;
  for (const [start, end] of highlights(text, words)) {
    html += esc(text.slice(at, start)) + "<mark>" + esc(text.slice(start, end)) + "</mark>";
    at = end;
  }
  return html + esc(text.slice(at));
}

export async function searchIndex(q: string): Promise<Map<string, SearchHit>> {
  if (!connection.enabled || !q) return new Map();
  const result = await query({ action: "search", q });
  return new Map(result.hits.map((x) => [x.id, x]));
}
