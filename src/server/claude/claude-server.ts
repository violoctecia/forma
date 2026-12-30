import { randomUUID } from "node:crypto";
import { claudeStatus, claudeTrouble } from "./claude-account.ts";
import { claudeFrames } from "./claude-frames.ts";
import { claudeInput } from "./claude-input.ts";
import { claudeModels, claudeSelection } from "./claude-models.ts";
import { claudeOptions } from "./claude-options.ts";
import { brokeOff } from "./claude-tree.ts";
import { claudeReader, replyReader } from "../sessions/reply-reader.ts";
import { defaultAccess } from "../../shared/access-modes.ts";
import { whileAsking } from "../sessions/open-steps.ts";
import { startCompaction, endCompaction } from "../../shared/codex-progress.ts";
import { finishWork } from "../sessions/work-log.ts";
import { claudeTaskStream } from "../sessions/running-tasks.ts";
import { getSessionMessages, query } from "@anthropic-ai/claude-agent-sdk";
import { codexQuestions } from "../codex/codex-input.ts";
import { approvalChannel } from "../access-server.ts";
import { finishWithPrediction } from "../next-prompt.ts";
import type { UUID } from "node:crypto";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { AskPerson } from "./claude-options.ts";
import type { Frame, Settings, Step, Wire } from "../../shared/types.ts";
import type { ChatLink, ReadMessage } from "../sessions/reply-reader.ts";
import type { NativeTarget } from "../sessions/session-index.ts";
import type { AnswerStream } from "../sessions/turn-stream.ts";
import { msg } from "../../shared/i18n/text.ts";

// A follow-up taken into the running session, with the chats it may read.
interface Offered {
  id: string;
  read?: ReadMessage;
}

// Only resume a split session when the SDK will load the branch the user saw.
// Reading the SDK history is local and does not start a conversation.
export async function verifyClaudeBranch(
  native: NativeTarget | null | undefined,
  read: (
    uid: string,
    options: { dir?: string },
  ) => Promise<{ uuid: string }[]> = getSessionMessages,
) {
  if (!native) return;
  if (native.branch || native.interactive || native.background)
    throw Error(msg("This branch is read-only."));
  if (!((native.branches?.length as number) > 1)) return;
  const last = native.messages!.findLast((m) => !m.workOnly && !m.progress);
  const history = await read(native.uid, { dir: native.cwd });
  if (!last || !history.some((m) => m.uuid === last.id))
    throw Error(
      msg("Claude Code selected a different branch. Refresh the history before sending."),
    );
}

export async function runClaude(
  root: string,
  key: string,
  text: string,
  res: AnswerStream,
  native?: NativeTarget | null,
  images: string[] = [],
  mode = defaultAccess,
  suggest = false,
  settings?: Settings,
  linked?: ChatLink[],
  files?: string,
) {
  if (!(await claudeStatus())) throw Error(msg("Sign in to Claude Code with Claude.ai"));
  if (res.destroyed) return;
  const uid = native?.uid || key;
  const compact = text.trim() === "/compact" && !images.length;
  let compactStep: Step | undefined,
    compacted = false,
    postTokens: number | undefined;
  const event = (x: Frame) => {
    if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(x) + "\n");
  };
  const approvals = approvalChannel(res, event, mode);
  const frames = claudeFrames(event, native);
  const { turn } = frames;
  const ask: AskPerson = async (title, detail, signal, id) => {
    const answer = whileAsking(turn.work, id, () => approvals.ask(title, detail, signal));
    frames.report();
    await answer;
    frames.report();
    return answer;
  };
  const abortController = new AbortController();
  const questions = codexQuestions(event);
  const close = () => {
    questions.close();
    abortController.abort();
  };
  const timeout = setTimeout(close, 120000);
  res.once("close", close);
  const input = claudeInput(uid, text, images);

  let session: ReturnType<typeof query> | undefined;
  const background = new Set<string>();
  let boundaryTimer: NodeJS.Timeout | undefined,
    compactStarted = false,
    // An answer that is ready while its background tasks still run.
    waiting: Pick<Frame, "text" | "item" | "model" | "work"> | undefined,
    predictionUntil = 0,
    suggestion: string | undefined;

  const tasks = claudeTaskStream((tasks) => event({ tasks }));
  try {
    const options: Options = await claudeOptions(native?.cwd || root, mode, ask, questions, files);
    await verifyClaudeBranch(native);
    if (settings) Object.assign(options, claudeSelection(await claudeModels(options), settings));
    if (compact) {
      compactStep = startCompaction(turn.work, undefined, native?.usage?.used);
      event({ activity: msg("Compacting context"), liveSteps: turn.work.steps });
    }
    let read = replyReader(native?.messages, text, linked);
    if (!compact) {
      options.mcpServers = {
        forma_history: claudeReader(
          (args) =>
            read?.(args) ?? {
              isError: true,
              content: [{ type: "text", text: "The source is unavailable." }],
            },
        ),
      };
      options.allowedTools = ["mcp__forma_history__read_message"];
    }
    let ready: string | undefined, offered: Offered | undefined;
    function nextTurn(followup?: Offered, carryPrompt = false) {
      event({ turnDone: true, ...waiting, ...(carryPrompt && { carryPrompt }) });
      ready = undefined;
      waiting = undefined;
      frames.restart();
      if (followup) read = followup.read;
      event({
        nextTurn: true,
        ...(carryPrompt && { carryPrompt }),
        activity: followup || carryPrompt ? msg("Thinking") : msg("Continuing"),
        ...(followup && { followup: followup.id, accepted: true }),
      });
    }
    res.offerClaude = (request, files, history, sources) => {
      if (
        !ready ||
        request.ticket !== ready ||
        request.session !== "claude-" + uid ||
        request.mode !== mode ||
        JSON.stringify(request.settings ?? null) !== JSON.stringify(settings ?? null) ||
        abortController.signal.aborted ||
        request.text!.trim() === "/compact"
      )
        return false;
      const message = input.message(request.text!, files, request.clientId as UUID);
      offered = { id: request.clientId, read: replyReader(history, request.text!, sources) };
      nextTurn(offered);
      input.send(message);
      return true;
    };
    session = query({
      prompt: input.prompt(),
      options: {
        ...options,
        abortController,
        promptSuggestions: suggest && !compact,
        ...(native ? { resume: uid } : { sessionId: uid }),
      },
    });
    const stream = session[Symbol.asyncIterator]();
    for (;;) {
      let timer: NodeJS.Timeout | undefined;
      const next = stream.next();
      const { value: row, done }: { value?: Wire; done?: boolean } = predictionUntil
        ? await Promise.race([
            next.catch(() => ({ done: true })),
            new Promise<{ done: true }>((resolve) => {
              timer = setTimeout(
                () => resolve({ done: true }),
                Math.max(0, predictionUntil - Date.now()),
              );
            }),
          ]).finally(() => clearTimeout(timer))
        : await next;
      if (done) break;
      if (row.type === "system" && row.subtype?.startsWith("hook_")) continue;
      if (row.session_id && row.session_id !== uid)
        throw Error(msg("Claude Code opened a different chat"));
      // Resuming a chat whose background command died first closes that command
      // with an empty turn of its own. The person's message comes right after it.
      if (row.type === "result" && row.origin?.kind === "task-notification" && row.num_turns === 0)
        continue;
      if (row.type === "prompt_suggestion") {
        if (suggest && predictionUntil && row.session_id === uid) {
          suggestion = row.suggestion;
          break;
        }
        continue;
      }
      if (
        predictionUntil &&
        !row.parent_tool_use_id &&
        ((row.subtype === "task_started" && row.is_backgrounded) ||
          ["stream_event", "assistant", "result"].includes(row.type))
      ) {
        waiting = {
          text: turn.answer,
          item: turn.item,
          model: turn.model,
          work: finishWork(turn.work, new Date().toISOString(), turn.durationMs),
        };
        predictionUntil = 0;
      }
      if (
        waiting &&
        !row.parent_tool_use_id &&
        ["stream_event", "assistant", "result"].includes(row.type)
      ) {
        nextTurn();
      }
      if (!row.parent_tool_use_id || row.type === "system") tasks.notify(row);
      if (row.parent_tool_use_id) continue;
      if (row.subtype === "background_tasks_changed" && Array.isArray(row.tasks)) {
        background.clear();
        for (const t of row.tasks)
          if (!t.ambient && !t.parent_task_id && t.task_id) background.add(t.task_id);
      }
      if (row.subtype === "task_started" && row.is_backgrounded) background.add(row.task_id);
      if (row.subtype === "task_notification") background.delete(row.task_id);
      if (row.subtype === "api_retry")
        event({ activity: msg("Retrying the request · {attempt}", { attempt: row.attempt }) });
      if (row.type === "user" && Array.isArray(row.message?.content)) {
        frames.toolResults(row);
      }
      if (!compact && row.subtype === "compact_boundary") {
        frames.compacted(row);
      }
      if (row.type === "system" && row.subtype === "init") {
        clearTimeout(timeout);
        turn.model = row.model;
        for (const server of row.mcp_servers ?? [])
          if (["failed", "needs-auth"].includes(server.status))
            event({
              notice: msg(
                server.status === "needs-auth"
                  ? "Claude Code · MCP {name} needs you to sign in"
                  : "Claude Code · MCP {name} is unavailable",
                { name: server.name },
              ),
            });
        if (row.permissionMode && row.permissionMode !== options.permissionMode)
          event({
            notice: msg("Claude Code applied {actual} mode instead of {expected}", {
              actual: row.permissionMode,
              expected: options.permissionMode,
            }),
          });
        event({
          session: "claude-" + uid,
          model: turn.model,
          effort: row.effort ?? options.effort,
        });
      }
      // Manual /compact can finish without an assistant message. Only the
      // SDK's control events confirm it; never expose the generated summary.
      if (compact && row.type === "system") {
        if (row.subtype === "compact_boundary") {
          compacted = true;
          const meta = row.compact_metadata;
          if (Number.isSafeInteger(meta?.pre_tokens)) compactStep!.before = meta.pre_tokens;
          if (Number.isSafeInteger(meta?.post_tokens) && meta.post_tokens > 0)
            postTokens = meta.post_tokens;
        }
        if (row.subtype === "status") {
          if (row.status === "compacting") compactStarted = true;
          if (row.compact_result === "failed")
            throw Error(msg("Could not compact context in Claude Code."));
          if (row.compact_result === "success") compacted = true;
        }
      }
      if (compact && (row.type === "assistant" || row.type === "stream_event")) continue;
      if (!compact) frames.progress(row);
      if (row.type === "stream_event") frames.streamed(row);
      if (row.type === "assistant") frames.assistant(row);
      if (row.type === "result") {
        // A terminal notification can win the race with an offered human prompt.
        const ids =
          row.user_message_uuids ?? (row.user_message_uuid ? [row.user_message_uuid] : []);
        const foreign =
          offered &&
          (ids.length ? !ids.includes(offered.id) : row.origin?.kind === "task-notification");
        turn.durationMs = row.duration_ms;
        turn.ok = row.subtype === "success" && !row.is_error;
        if (compact && turn.ok && !compacted) {
          if (compactStarted)
            throw Error(msg("Claude Code did not confirm that context was compacted."));
          boundaryTimer ??= setTimeout(close, 120000);
          continue;
        }
        clearTimeout(boundaryTimer);
        const output = row.usage?.output_tokens;
        if (Number.isSafeInteger(output) && output > 0) {
          turn.work.output = output;
          event({ output });
        }
        if (turn.ok && row.result && !turn.synthetic) turn.answer = row.result;
        const trouble = !turn.ok && claudeTrouble(row.api_error_status, turn.apiError);
        if (trouble) throw Error(trouble);
        if (foreign && turn.ok) {
          waiting = {
            text: turn.answer,
            item: turn.item,
            model: turn.model,
            work: finishWork(turn.work, new Date().toISOString(), turn.durationMs),
          };
          nextTurn(undefined, true);
          continue;
        }
        offered = undefined;
        if (!compact && turn.ok && background.size && turn.answer) {
          waiting = {
            text: turn.answer,
            item: turn.item,
            model: turn.model,
            work: finishWork(turn.work, new Date().toISOString(), turn.durationMs),
          };
          ready = randomUUID();
          read = undefined;
          event({ ...waiting, claudeReady: ready, activity: "" });

          continue;
        }
        // A queued prompt can be preceded by a wake result even without
        // a local task_started. Drain adjacent frames through the same reader.
        if (turn.ok && !compact && turn.answer && !res.destroyed) {
          predictionUntil = Date.now() + (suggest ? 1500 : 350);
          continue;
        }
        break;
      }
    }
    if (compact) {
      if (!turn.ok || !compacted)
        throw Error(msg("Claude Code did not confirm that context was compacted."));
      endCompaction(turn.work, undefined, "completed", postTokens);
      event({
        done: true,
        workOnly: true,
        text: "",
        session: "claude-" + uid,
        work: finishWork(turn.work, new Date().toISOString(), turn.durationMs),
        usage: postTokens ? { used: postTokens, window: native?.usage?.window } : null,
      });
      return;
    }
    if (!turn.ok || !turn.answer) throw Error(brokeOff);
    await finishWithPrediction(
      event,
      {
        done: true,
        work: finishWork(turn.work, new Date().toISOString(), turn.durationMs),
        item: turn.item,
        text: turn.answer,
        model: turn.model,
        session: "claude-" + uid,
      },
      suggestion && !res.destroyed ? () => suggestion : null,
      close,
    );
  } catch (error) {
    if (/session is running in the background/i.test((error as Error).message))
      throw Error(
        msg(
          "This chat is running in the background in Claude Code. Stop the background session to continue in Forma.",
        ),
      );
    throw error;
  } finally {
    clearTimeout(boundaryTimer);
    delete res.offerClaude;
    input.send(null);
    clearTimeout(timeout);
    tasks.close();
    res.off("close", close);
    questions.close();
    approvals.close();
    session?.close();
  }
}
