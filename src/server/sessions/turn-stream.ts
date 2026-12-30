import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";

// One producer, detachable HTTP subscribers. Retain current state, not a
// transcript of every intermediate delta or every liveSteps snapshot.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { join } from "node:path";
import type { AccessMode, Approval, Frame, Message, Settings } from "../../shared/types.ts";
import type { ChatLink } from "./reply-reader.ts";
import { msg, msgValues } from "../../shared/i18n/text.ts";

// A checked request of the page. The digest covers whatever else it carries.
export interface TurnRequest {
  clientId: string;
  key?: string;
  session?: string;
  action?: string;
  text?: string;
  parentId?: string;
  ticket?: string;
  mode?: AccessMode;
  settings?: Settings;
}
export type OfferClaude = (
  request: TurnRequest,
  images: string[],
  messages: Message[] | undefined,
  links: ChatLink[] | undefined,
) => boolean;

// Where an answer is written: a job, or the HTTP response itself.
export interface AnswerStream {
  destroyed?: boolean;
  writableEnded?: boolean;
  write(line: string): unknown;
  once(event: "close", listener: () => void): unknown;
  off(event: "close", listener: () => void): unknown;
  offerClaude?: OfferClaude;
}
// A page that watches a job.
interface View {
  destroyed?: boolean;
  writableEnded?: boolean;
  write(line: string): unknown;
  end(line?: string): unknown;
  once(event: "close", listener: () => void): unknown;
}
interface Response extends View {
  writeHead(status: number): { end(): unknown };
}

type Status = "started" | "accepted" | "interrupted" | "done";
export interface Job extends EventEmitter {
  receipt: string;
  state: Frame;
  views: Set<View>;
  pending: Map<string, Approval>;
  key?: string;
  hash: string;
  status?: Status;
  // The session whose ending is being recorded.
  tracked?: string;
  acceptedIds?: Set<string>;
  destroyed?: boolean;
  writableEnded?: boolean;
  offerClaude?: OfferClaude;
  // Settles when the agent has let go of the turn.
  finished?: Promise<unknown>;
  finishRun?: () => void;
  flush(): void;
  write(line: string): boolean;
  publish(line: string): boolean;
  end(): void;
}
const stopped = msg("Answer stopped");
// Keep only Forma's own messages. A foreign one, or a value in ours, may quote a path or a request.
function endReason(error: string) {
  if (error === stopped) return "stopped";
  if (!error) return "";
  const values = msgValues(error);
  return values && !values.some((value) => /["«/\\]/.test(value)) ? error : "error";
}
export function turns(dir?: string) {
  // Store only receipts. Never persist prompts, credentials, files or tool output.
  let db: DatabaseSync | undefined,
    left: string[] = [];
  function receipts(): DatabaseSync {
    if (!db) {
      mkdirSync(dir!, { recursive: true, mode: 0o700 });
      const file = join(dir!, "receipts.sqlite");
      db = new DatabaseSync(file);
      chmodSync(file, 0o600);
      db.exec(
        "PRAGMA busy_timeout=1000; CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY,status TEXT,updated INTEGER);" +
          "CREATE TABLE IF NOT EXISTS endings(id TEXT PRIMARY KEY,session TEXT,started INTEGER,ended INTEGER,reason TEXT)",
      );
      // Turns left open by the previous process ended with it.
      left = db
        .prepare("SELECT session FROM endings WHERE ended IS NULL")
        .all()
        .map((x) => x.session as string);
      db.prepare("UPDATE endings SET ended=?,reason='closed' WHERE ended IS NULL").run(Date.now());
    }
    return db;
  }
  const receiptId = ({ clientId, key }: TurnRequest) => digest("receipt", [clientId, key]);
  function record(job: Job, status: Status) {
    if (!dir || job.status === status) return;
    try {
      receipts()
        .prepare("UPDATE receipts SET status=?,updated=? WHERE id=?")
        .run(status, Date.now(), job.receipt);
      job.status = status;
    } catch {
      /* The original reservation still prevents an accidental retry. */
    }
  }
  // The agents' journals don't say why a turn was cut. A row lives while the turn
  // runs and stays only if it did not finish.
  function track(job: Job, session: string | false | undefined) {
    if (!dir || !session || job.tracked || job.state.done) return;
    try {
      receipts()
        .prepare("INSERT OR REPLACE INTO endings VALUES (?,?,?,NULL,NULL)")
        .run(job.receipt, session, Date.now());
      job.tracked = session;
    } catch {
      /* Without a row the chat only says that the answer was cut. */
    }
  }
  function untrack(job: Job, error?: string) {
    if (!job.tracked) return;
    delete job.tracked;
    try {
      if (error === undefined)
        receipts().prepare("DELETE FROM endings WHERE id=?").run(job.receipt);
      else
        receipts()
          .prepare("UPDATE endings SET ended=?,reason=? WHERE id=?")
          .run(Date.now(), endReason(error), job.receipt);
    } catch {
      /* Same as above. */
    }
  }
  function ending(session: string, at?: number) {
    if (!dir || !Number.isFinite(at)) return;
    try {
      return receipts()
        .prepare(
          "SELECT reason FROM endings WHERE session=? AND started<=? AND ended>=? ORDER BY started DESC LIMIT 1",
        )
        .get(session, at! + 5000, at!)?.reason as string | undefined;
    } catch {
      return;
    }
  }
  const streams = new Map<string, Job>();
  const digest = (path: string, data: unknown) =>
    createHash("sha256").update(path).update(JSON.stringify(data)).digest("hex");
  function follow(job: Job, res: View) {
    job.flush();
    res.write(JSON.stringify(job.state) + "\n");
    for (const approval of job.pending.values()) res.write(JSON.stringify({ approval }) + "\n");
    if (job.writableEnded) return res.end();
    job.views.add(res);
    res.once("close", () => job.views.delete(res));
  }
  function open(path: string, data: TurnRequest, res: View): Job {
    const id = data.clientId;
    let pendingFrame: (Frame & { delta: string }) | null | undefined,
      timer: NodeJS.Timeout | null | undefined,
      last = -Infinity;
    const receipt = receiptId(data);
    if (dir) {
      receipts()
        .prepare("DELETE FROM receipts WHERE updated<?")
        .run(Date.now() - 30 * 86400000);
      receipts().prepare("INSERT INTO receipts VALUES (?,?,?)").run(receipt, "started", Date.now());
    }
    const job: Job = Object.assign(new EventEmitter(), {
      receipt,
      state: {},
      views: new Set<View>(),
      pending: new Map<string, Approval>(),
      key: data.key,
      hash: digest(path, data),
      flush(this: Job) {
        clearTimeout(timer!);
        timer = null;
        if (!pendingFrame) return;
        const frame = pendingFrame;
        pendingFrame = null;
        this.publish(JSON.stringify(frame) + "\n");
      },
      write(this: Job, line: string) {
        if (this.writableEnded) return false;
        const evt = JSON.parse(line);
        const plain =
          typeof evt.delta === "string" &&
          evt.item &&
          Object.keys(evt).every((k) => ["item", "delta", "turnId"].includes(k));
        if (
          plain &&
          evt.item === this.state.item &&
          evt.turnId === this.state.turnId &&
          performance.now() - last < 40
        ) {
          if (pendingFrame) pendingFrame.delta += evt.delta;
          else pendingFrame = evt;
          timer ??= setTimeout(() => this.flush(), 40);
          return true;
        }
        this.flush();
        return this.publish(line);
      },
      publish(this: Job, line: string) {
        last = performance.now();
        if (this.writableEnded) return false;
        const { approval, approvalClosed, delta, nextTurn, ...rest }: Frame = JSON.parse(line);
        if (rest.session || nextTurn)
          track(this, rest.session || this.state.session || data.session);
        if (rest.done || rest.turnDone || rest.claudeReady) untrack(this);
        else if (rest.error) untrack(this, rest.error);
        if (nextTurn) {
          this.pending.clear();
          this.state = {
            session: this.state.session,
            model: this.state.model,
            tasks: this.state.tasks,
          };
        }
        if (approval) this.pending.set(approval.id, approval);
        if (approvalClosed) this.pending.delete(approvalClosed);
        if (rest.item && rest.item !== this.state.item) this.state.text = "";
        if (delta) this.state.text = (this.state.text || "") + delta;
        Object.assign(this.state, rest);
        if (rest.done) record(this, "done");
        else if (rest.error && !this.state.done) record(this, "interrupted");
        else if (rest.accepted || (delta && !this.status)) record(this, "accepted");
        for (const view of this.views) if (!view.destroyed) view.write(line);
        return true;
      },
      end(this: Job) {
        if (this.writableEnded) return;
        this.flush();
        untrack(this, "");
        this.writableEnded = true;
        this.removeAllListeners();
        this.pending.clear();
        for (const view of this.views) view.end();
        this.views.clear();
        const expire = () => {
          if (streams.get(id) === this) streams.delete(id);
        };
        setTimeout(expire, 120000).unref();
        const finished = [...streams].filter(([, j]) => j.writableEnded);
        for (const [id] of finished.slice(0, -32)) streams.delete(id);
      },
    });
    streams.set(data.clientId, job);
    track(job, data.session || (path === "/__forma/claude" && data.key && "claude-" + data.key));
    follow(job, res);
    return job;
  }
  function offer(data: TurnRequest, images: string[], messages?: Message[], links?: ChatLink[]) {
    const job = streams.get(data.parentId!);
    if (!job || job.key !== data.key || job.writableEnded || job.destroyed || !job.offerClaude)
      return false;
    job.acceptedIds ??= new Set();
    if (job.acceptedIds.has(data.clientId)) return false;
    if (!job.offerClaude(data, images, messages, links)) return false;
    job.acceptedIds.add(data.clientId);
    return true;
  }
  function abandoned() {
    try {
      receipts();
    } catch {
      /* Nothing to go by. */
    }
    return left;
  }
  return {
    open,
    offer,
    ending,
    abandoned,
    // Answers in progress and the commands they left in the background.
    running: () =>
      [...streams.values()].filter(
        ({ writableEnded, state }) =>
          !writableEnded && (state.tasks?.length || !(state.turnDone || state.claudeReady)),
      ).length,
    has: (data: TurnRequest) =>
      streams.has(data.clientId) ||
      !!(
        dir &&
        data.clientId &&
        receipts().prepare("SELECT 1 FROM receipts WHERE id=?").get(receiptId(data))
      ),
    connect(path: string | null, data: TurnRequest, res: Response) {
      const job = streams.get(data.clientId);
      if (!job && dir && data.action !== "stop-turn") {
        const row = receipts()
          .prepare("SELECT status FROM receipts WHERE id=?")
          .get(receiptId(data));
        if (row) {
          const error =
            row.status === "done"
              ? msg("The answer is already finished. Check the chat history.")
              : row.status === "interrupted"
                ? msg("The answer was interrupted. Check what has been done before trying again.")
                : msg(
                    "The result of the request is unknown. Check the chat history before sending again.",
                  );
          return res.end(JSON.stringify({ error, receipt: row.status }) + "\n");
        }
      }
      if (!job || job.key !== data.key) return res.writeHead(410).end();
      if (path && job.hash !== digest(path, data)) return res.writeHead(409).end();
      if (!path && data.action === "stop-turn") {
        if (!job.writableEnded) {
          untrack(job, stopped);
          job.write(JSON.stringify({ error: stopped }) + "\n");
          job.destroyed = true;
          job.emit("close");
          job.end();
        }
        if (!job.finished) return res.end('{"ok":true}');
        const timeout = setTimeout(() => res.writeHead(504).end(), 4000);
        return job.finished.then(() => {
          clearTimeout(timeout);
          if (!res.writableEnded) res.end('{"ok":true}');
        });
      }
      follow(job, res);
    },
  };
}
