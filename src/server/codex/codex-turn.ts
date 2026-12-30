import { isDeepStrictEqual } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Frame, Settings, Wire } from "../../shared/types.ts";
import { approvalChannel, codexPolicy, type Mode, type Policy } from "../access-server.ts";
import { finishWithPrediction, sampleCodex } from "../next-prompt.ts";
import { stepReporter } from "../sessions/open-steps.ts";
import {
  codexReaders,
  replyReader,
  type ChatLink,
  type HistoryTool,
  type ReadMessage,
} from "../sessions/reply-reader.ts";
import { codexTasks } from "../sessions/running-tasks.ts";
import { queuedCaption, rolloutKey } from "../sessions/codex-journal.ts";
import { uuid } from "../sessions/journal.ts";
import { type NativeTarget } from "../sessions/session-index.ts";
import type { AnswerStream } from "../sessions/turn-stream.ts";
import { beginWork } from "../sessions/work-log.ts";
import { skillInput } from "../suggestions.ts";
import { connect } from "./codex-connection.ts";
import { codexEvents } from "./codex-events.ts";
import { preferences } from "./codex-options.ts";
import { enqueue, owners, type Owner } from "./codex-owners.ts";
import { assertAccount } from "./codex-query.ts";
import { codexRequests, type CodexTurn } from "./codex-requests.ts";
import { spawnCodex, type Rpc, type Spares } from "./codex-spare.ts";
import { finishSteers, listQueue, recordSteer } from "./native-queue.ts";
import { msg } from "../../shared/i18n/text.ts";

type HistoryLease = ReturnType<ReturnType<typeof codexReaders>["open"]>;
export interface TurnOptions {
  native?: NativeTarget | null;
  // Where the thread IDs of Forma's own chats are kept.
  folder?: string;
  images?: string[];
  settings?: Settings;
  queue?: boolean;
  queuedStart?: string;
  suggest?: boolean;
  historyEndpoint?: (read: ReadMessage) => HistoryLease;
  linked?: ChatLink[];
  mode?: Mode;
  invalidateUsage?: () => void;
  clientId?: string;
  spares?: Spares;
}
interface Session extends Partial<Policy> {
  cwd: string;
  modelProvider: string;
  model?: string;
  serviceTier?: string;
  config?: Record<string, unknown>;
}

const baseOptions = (cwd: string): Session => ({
  cwd,
  sandbox: "read-only",
  approvalPolicy: "on-request",
  modelProvider: "openai",
});
function assertSession(session: Wire, mode: Mode) {
  if (
    session.sandbox?.type !==
      {
        "read-only": "readOnly",
        "workspace-write": "workspaceWrite",
        "danger-full-access": "dangerFullAccess",
      }[codexPolicy(mode).sandbox] ||
    (mode !== "locked" &&
      (!isDeepStrictEqual(session.approvalPolicy, codexPolicy(mode).approvalPolicy) ||
        session.approvalsReviewer !== codexPolicy(mode).approvalsReviewer)) ||
    session.modelProvider !== "openai" ||
    !uuid.test(session.thread?.id)
  )
    throw Error(msg("Could not confirm the Codex mode"));
}
// The thread of a chat started in Forma, if it already has one.
async function savedThread(folder: string, file: string): Promise<string | undefined> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  try {
    const id = await readFile(file, "utf8");
    if (!uuid.test(id)) throw Error(msg("Invalid Forma session"));
    return id;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
// The text of the queue entry that is about to run.
async function queuedPrompt(
  rpc: Rpc,
  threadId: string,
  entry: string,
  messages: NativeTarget["messages"],
): Promise<string> {
  const first = (await listQueue(rpc, threadId))[0];
  if (first?.id !== entry) throw Error(msg("The queue has changed. Check the first message."));
  if (
    first.clientUserMessageId &&
    messages!.some((m) => m.role === "user" && m.clientId === first.clientUserMessageId)
  )
    throw Error(msg("Codex has already recorded this message. Delete its copy from the queue."));
  return first.input
    .filter((item: Wire) => item.type === "text")
    .map((item: Wire) => item.text)
    .join("\n");
}

// One message to Codex and its whole answer, including the entries of the
// native queue that start right after it. The server resolves native IDs. The
// browser cannot specify paths or RPCs.
export async function runCodex(
  root: string,
  key: string,
  text: string,
  res: AnswerStream,
  {
    native,
    folder,
    images = [],
    settings,
    queue = false,
    queuedStart,
    suggest = false,
    historyEndpoint,
    linked,
    mode = "locked",
    invalidateUsage,
    clientId,
    spares,
  }: TurnOptions = {},
): Promise<void> {
  let command =
    !queuedStart && !images.length && ["/compact", "/review"].includes(text.trim())
      ? text.trim()
      : null;
  if (command && (queue || (!native && command === "/compact")))
    throw Error(msg("This command needs an idle Codex chat"));
  const cwd = native?.cwd || root;
  const file = native ? undefined : join(folder!, key);
  const turn: CodexTurn = {
    threadId: file ? await savedThread(folder!, file) : native!.uid,
    done: false,
    work: beginWork(),
  };
  if (res.destroyed) return;
  const warm = await spares?.take(root);
  const codex = warm || spawnCodex(root);

  let owner: Owner | undefined,
    historyLease: HistoryLease | undefined,
    activeReader: HistoryTool | undefined,
    firstTurnId: string | undefined,
    startSent = false,
    accepted = false;
  // After an answer: what to report unless the queue starts another one.
  let settled: Frame | undefined,
    idleTimer: NodeJS.Timeout | undefined,
    awaitingInput = false,
    queueChanged = false;
  const completedTurns = new Set<string>();
  let finish!: (result: Frame) => void, fail!: (error: Error) => void;
  const completion = new Promise<Frame>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  completion.catch(() => {});

  const event = (data: Frame) => {
    if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(data) + "\n");
  };
  const reportStep = stepReporter(event);
  const approvals = approvalChannel(res, event, mode);
  const connection = connect(codex, {
    patience: 120000,
    res,
    onMessage: receive,
    onClose(error) {
      tracker?.close();
      requests.close();
      approvals.close();
      clearTimeout(idleTimer);
      if (settled) finish(settled);
      if (turn.done) return;
      if (turn.turnId)
        connection.post("turn/interrupt", { threadId: turn.threadId, turnId: turn.turnId });
      fail(error);
    },
  });
  const { rpc } = connection;
  const tracker = queue ? null : codexTasks(rpc, (tasks) => event({ tasks }));
  const events = codexEvents({
    turn,
    event,
    reportStep,
    usage: native?.usage,
    onUserMessage(item, completed) {
      recordSteer(owner, item.clientId);
      if (!awaitingInput || !completed) return;
      awaitingInput = false;
      const queuedInput = queuedCaption(item);
      if (historyLease) activeReader = replyReader(native!.messages, queuedInput.text);
      event({ queuedInput });
    },
  });
  const requests = codexRequests({
    turn,
    connection,
    event,
    ask: approvals.ask,
    reportStep,
    tracker,
    cwd,
    patches: events.patches,
  });
  res.once("close", () => events.close());

  function acceptTurn(id: string, started = true) {
    if (!id || (turn.turnId && turn.turnId !== id) || turn.done || connection.closed) return;
    firstTurnId ??= id;
    turn.turnId = id;
    if (!owner) {
      owner = { rpc, turnId: id, active: false, cwd };
      owners.set(turn.threadId!, owner);
    }
    if (started) {
      // A queued ACK has startedAt:null. Keep the startup watchdog until
      // Codex actually starts, then never time out a long-running answer.
      connection.stopWatchdog();
      owner.active = true;
    }
    if (!accepted) {
      accepted = true;
      event({ turnId: id, accepted: true, nextTurn: awaitingInput || undefined });
    }
  }
  // The native queue can consume the next entry *before* a second queue/list
  // call. Closing stdio at the first turn/completed then aborts the next turn.
  // Keep the same writer, channel for approvals and stream during the handoff.
  function waitForIdle(delay: number) {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!settled) return;
      finish(settled);
      settled = undefined;
    }, delay);
  }
  function continueQueue(id: string) {
    clearTimeout(idleTimer);
    event({ ...settled, turnDone: true });
    settled = undefined;
    requests.reset();
    events.reset();
    command = null;
    turn.work = beginWork(new Date().toISOString());
    reportStep(turn.work);
    turn.done = accepted = queueChanged = false;
    awaitingInput = true;
    turn.turnId = undefined;
    owner!.turnId = id;
    acceptTurn(id);
  }
  function completeTurn(result: Wire) {
    activeReader = undefined;
    acceptTurn(result.id);
    if (owner) owner.active = false;
    turn.done = true;
    for (const item of result.items || [])
      if (item.type === "userMessage") recordSteer(owner, item.clientId);
    const frame = events.complete(result, command);
    if (frame instanceof Error) return fail(frame);
    completedTurns.add(result.id);
    settled = frame;
    waitForIdle(queueChanged ? 500 : 100);
  }
  // Every message of the App Server that is not an answer to our request.
  function receive({ id, method, params: p }: Wire) {
    if (id != null) return requests.answer(id, method, p);
    if (!turn.done && !connection.closed && turn.turnId) requests.trackChildren(method, p);
    if (typeof method !== "string" || connection.closed) return;
    if (method === "account/rateLimits/updated" || method === "account/updated") {
      if (events.limits(method, p)) {
        invalidateUsage?.();
        event({ usageChanged: true });
      }
      return;
    }
    if (method === "serverRequest/resolved" && requests.isFromChild(p))
      return requests.resolved(p.requestId);
    const { threadId } = turn;
    if (method === "thread/status/changed" && p?.threadId !== threadId)
      tracker?.notify(method, p, threadId!);
    if (!threadId || p?.threadId !== threadId) return;
    if (method === "thread/queue/changed") {
      queueChanged = true;
      if (settled) waitForIdle(700);
      return;
    }
    if (settled && method === "thread/status/changed" && p.status?.type === "active")
      waitForIdle(2500);
    if (settled && method === "turn/started" && p.turn?.id && !completedTurns.has(p.turn.id))
      return continueQueue(p.turn.id);
    if (turn.done) return;
    if (method === "serverRequest/resolved") return requests.resolved(p.requestId);
    const incomingId = p.turnId || p.turn?.id;
    if (!startSent && incomingId) return;
    if (turn.turnId && incomingId && incomingId !== turn.turnId) return;
    tracker?.notify(method, p, threadId);
    if (method === "turn/started") acceptTurn(p.turn.id);
    if (method === "thread/closed")
      connection.close(Error(msg("Codex closed the chat before the answer was finished")));
    else if (method === "turn/completed") completeTurn(p.turn);
    else events.handle(method, p);
  }

  try {
    if (!warm) await connection.greet();
    await assertAccount(rpc);
    const input = [
      ...(text.trim() ? [{ type: "text", text, text_elements: [] }] : []),
      ...(await skillInput(rpc, cwd, text)),
      ...images.map((url) => ({ type: "image", url })),
    ];
    if (queue) {
      if (!native?.writer || !uuid.test(clientId!) || settings)
        throw Error(msg("Check the Codex queue settings"));
      const ack = await enqueue(rpc, turn.threadId!, input, clientId!);
      turn.done = true;
      event(ack);
      return;
    }
    const prefs = await preferences(rpc, settings, images, native?.model);
    const options = { ...baseOptions(cwd), ...codexPolicy(mode) };
    if (historyEndpoint && (native?.messages || linked?.length)) {
      const prompt = queuedStart
        ? await queuedPrompt(rpc, turn.threadId!, queuedStart, native!.messages)
        : text;
      activeReader = replyReader(native?.messages, prompt, linked);
      if (activeReader || native?.messages?.length) {
        // The writer can live across queued turns. The grant to read a
        // quoted answer belongs only to the user message that quoted it.
        historyLease = historyEndpoint(async (args) =>
          activeReader
            ? activeReader(args)
            : {
                isError: true,
                content: [{ type: "text", text: "The current request has no such quote." }],
              },
        );
        options.config = { "mcp_servers.forma_history": historyLease.config };
      }
    }
    if (prefs.model) options.model = prefs.model;
    if (prefs.serviceTier !== undefined) options.serviceTier = prefs.serviceTier;
    const session = turn.threadId
      ? await rpc("thread/resume", { ...options, threadId: turn.threadId, excludeTurns: true })
      : await rpc("thread/start", options);
    assertSession(session, mode);
    if (turn.threadId && turn.threadId !== session.thread.id)
      throw Error(msg("Codex opened a different session"));
    if (
      native?.rolloutKey &&
      session.thread.path &&
      rolloutKey(session.thread.path) !== native.rolloutKey
    )
      throw Error(msg("The Codex history has changed. Wait for it to sync and send again."));
    if (!turn.threadId) {
      turn.threadId = session.thread.id as string;
      if (!uuid.test(turn.threadId)) throw Error(msg("Could not create a session"));
      await writeFile(file!, turn.threadId, { mode: 0o600, flag: "wx" });
    }
    const threadId = turn.threadId;
    event({
      model: prefs.model || session.model,
      effort: prefs.effort || session.reasoningEffort,
      serviceTier: prefs.serviceTier ?? session.serviceTier,
      session: "codex-" + threadId,
    });
    turn.work.start = Date.now();
    if (queuedStart && (await listQueue(rpc, threadId))[0]?.id !== queuedStart)
      throw Error(msg("The queue has changed. Check the first message."));
    startSent = true;
    if (command === "/compact") {
      events.startCompaction();
      await rpc("thread/compact/start", { threadId });
      event({ done: true, ...(await completion) });
      return;
    }
    const { turn: started } =
      command === "/review"
        ? await rpc("review/start", {
            threadId,
            target: { type: "uncommittedChanges" },
            delivery: "inline",
          })
        : queuedStart
          ? await rpc("thread/queue/start", { threadId, queuedSubmissionId: queuedStart })
          : await rpc("turn/start", {
              threadId,
              input,
              ...prefs,
              clientUserMessageId: clientId,
            });
    if (!started?.id || (firstTurnId && started.id !== firstTurnId))
      throw Error(msg("Codex returned a different answer. Check the chat history."));
    acceptTurn(started.id, started.startedAt !== null || accepted);
    const result = await completion.finally(() => finishSteers(owner));
    const predict = suggest && !command && !result.workOnly && !result.proposal && !res.destroyed;
    await finishWithPrediction(
      event,
      { done: true, ...result, session: "codex-" + threadId },
      predict ? () => sampleCodex(rpc, threadId, result.turnId) : null,
      async () => {
        connection.close(Error("The suggestion was canceled"));
        const { proc } = codex;
        if (proc.exitCode === null && !proc.signalCode) {
          await new Promise((resolve) => proc.once("exit", resolve));
        }
      },
    );
  } finally {
    activeReader = undefined;
    historyLease?.close();
    if (owner && owners.get(turn.threadId!) === owner) {
      owner.active = false;
      owners.delete(turn.threadId!);
    }
    connection.close(Error(msg("The request is finished")));
  }
}
