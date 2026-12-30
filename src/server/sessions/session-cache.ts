// What was read from the journals, kept in SQLite between starts.
import { mkdirSync, chmodSync, openSync, closeSync, constants } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";
import { join } from "node:path";
import { question } from "../../shared/reply-format.ts";
import { fold, visible } from "../../shared/search-text.ts";
import type { Agent } from "../../shared/types.ts";
import type { ScanState } from "./journal.ts";
import { isMsg } from "../../shared/i18n/text.ts";

// The columns of a statement are known from its text.
interface Rows<T> {
  get(...values: SQLInputValue[]): T | undefined;
}
type CacheMeta = { stamp: string; title: string; cwd: string; rev: string };

export const indexVersion: (agent: Agent) => string = () => "v30";

export type SessionCache = ReturnType<typeof sessionCache>;

export function sessionCache(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, "sessions.sqlite");
  closeSync(openSync(file, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600));
  chmodSync(file, 0o600);
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA busy_timeout=2500; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS cache(id TEXT PRIMARY KEY, stamp TEXT, title TEXT, cwd TEXT, rev TEXT, payload TEXT, search TEXT)",
  );
  // One row per visible message: a hit needs its own ID and original spelling.
  db.exec(
    "CREATE TABLE IF NOT EXISTS messages(chat TEXT, n INTEGER, message TEXT, text TEXT, folded TEXT, PRIMARY KEY(chat,n)) WITHOUT ROWID",
  );
  // Earlier only the chat itself was removed, and its text stayed behind.
  db.exec("DELETE FROM messages WHERE chat NOT IN (SELECT id FROM cache)");
  const forget = db.prepare("DELETE FROM messages WHERE chat=?");
  const remember = db.prepare("INSERT INTO messages VALUES(?,?,?,?,?)");
  const meta = db.prepare("SELECT stamp,title,cwd,rev FROM cache WHERE id=?") as Rows<CacheMeta>;
  const load = db.prepare("SELECT payload FROM cache WHERE id=?") as Rows<{ payload: string }>;
  const store = db.prepare("INSERT OR REPLACE INTO cache VALUES(?,?,?,?,?,?,?)");
  let closed = false;
  function save(id: string, stamp: string, rev: string, state: ScanState) {
    db.exec("BEGIN IMMEDIATE");
    try {
      store.run(
        id,
        stamp,
        state.title || state.first || "",
        state.cwd || "",
        rev,
        JSON.stringify(state),
        "",
      );
      forget.run(id);
      for (const [n, m] of state.messages.entries()) {
        // Search what the chat shows, without the quote envelope.
        const text = visible(m.role === "user" ? question(m.text || "").text : m.text);
        // A marked text only stands for a picture.
        if (text && !isMsg(text)) remember.run(id, n, m.id ?? null, text, fold(text));
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return {
    get closed() {
      return closed;
    },
    meta: (id: string) => meta.get(id),
    load: (id: string) => load.get(id),
    save,
    ids: (agent: Agent) =>
      db.prepare("SELECT id FROM cache WHERE id LIKE ?").all(agent.toLowerCase() + "-%") as {
        id: string;
      }[],
    remove(id: string) {
      forget.run(id);
      db.prepare("DELETE FROM cache WHERE id=?").run(id);
    },
    // One message per chat: the newest with the words side by side, or else
    // the newest that has them all. MAX makes SQLite return that same row.
    search: (words: string[]) =>
      db
        .prepare(
          "SELECT chat id,message,text,MAX((instr(folded,?)>0)*1000000000+n) FROM messages WHERE " +
            words.map(() => "instr(folded,?)>0").join(" AND ") +
            " GROUP BY chat",
        )
        .all(words.join(" "), ...words) as { id: string; message: string | null; text: string }[],
    close() {
      if (!closed) {
        closed = true;
        db.close();
      }
    },
  };
}
