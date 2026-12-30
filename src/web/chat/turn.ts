// One turn from sending to the saved answer, and the queued turns that follow it.
import { t } from "../language.ts";
import { question } from "../../shared/reply-format.ts";
import { accessMode, clearApprovals, approvalEvent } from "../composer/access.ts";
import {
  queueState,
  refreshQueue,
  invalidateQueue,
  followups,
  storeFollowups,
} from "./queue-client.ts";
import { imagePayload, releaseImages, filePayload } from "../composer/attachments.ts";
import { note } from "../ui/ui.ts";
import { save } from "../state.ts";
import { beginPrediction } from "../composer/prompt-hint.ts";
import {
  connection,
  blockReason,
  effortNames,
  displayModel,
  agentName,
} from "../sessions/connection.ts";
import { jobs, whenIdle, working, notify, sync } from "../sessions/chat-sync.ts";
import { refreshCatalog } from "../sessions/catalog.ts";
import { request, type Failure } from "./agent-request.ts";
import { idleClaude, offering, offerNext } from "./claude-handoff.ts";
import { status } from "./connection-status.ts";
import { linkId, message } from "./outgoing-message.ts";
import type { AccessMode, Reference, QueueItem } from "../../shared/types.ts";
import type { Chat, TurnInfo } from "../types.ts";

export const compacting = new WeakSet<Chat>();
// The selected project default may change while a turn is running.
// Another client's permission mode is unknown to Forma.
const runningModes = new WeakMap<Chat, AccessMode>();
export const runningAccess = (chat: Chat) => runningModes.get(chat);

// A turn this tab was reading, kept across a reload.
export interface Resume {
  clientId: string;
  key: string;
  start: number;
  index: number;
  standalone?: boolean;
}
interface RunOptions {
  // The key of a native queue entry that starts this turn.
  queuedStart?: string;
  // A command without a question of its own.
  standalone?: boolean;
  resume?: Resume;
  queuedId?: string;
}
export async function run(
  chat: Chat,
  index: number,
  text: string,
  refs: Reference[],
  { queuedStart, standalone, resume, queuedId }: RunOptions = {},
) {
  const predict = beginPrediction(chat, !standalone && !text.trimStart().startsWith("/"));
  if (standalone || text.trim() === "/compact") compacting.add(chat);
  const mode = accessMode(chat);
  const controller = new AbortController();
  jobs.set(chat, controller);
  runningModes.set(chat, mode);
  chat.meter = { start: resume?.start || Date.now() };
  if (standalone) chat.activity = t("Compacting context");
  else delete chat.activity;
  let info: TurnInfo = chat.models![index]!;
  let answer = index * 2 + 1;
  let frame = 0;
  let savedSession: string | undefined;
  const update = () => {
    frame = 0;
    // Native stream deltas never belong in localStorage. Persist the new
    // session binding once, then only the final state and actual draft edits.
    if (chat.model !== "Codex" || !chat.session || !info.pending || savedSession !== chat.session)
      save();
    savedSession = chat.session;
    notify(chat);
  };
  let item: string | undefined,
    completed = false;
  const delivered = Promise.withResolvers<void>();
  chat.codexKey ??= crypto.randomUUID();
  const clientId = resume?.clientId || queuedId || crypto.randomUUID();
  const token = { clientId, key: chat.codexKey };
  const storage = "forma.turn." + chat.id;
  if (!resume)
    try {
      sessionStorage.setItem(
        storage,
        JSON.stringify({ ...token, start: chat.meter.start, index, standalone }),
      );
    } catch {}
  let stopping: Promise<boolean> | undefined;
  controller.signal.addEventListener(
    "abort",
    () => {
      stopping = fetch("/__forma/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forma": "1" },
        body: JSON.stringify({ ...token, action: "stop-turn" }),
        keepalive: true,
        signal: AbortSignal.timeout(5000),
      })
        .then((r) => r.ok)
        .catch(() => false);
    },
    { once: true },
  );
  update();
  try {
    const stream = request(
      resume
        ? { ...token, action: "resume-turn" }
        : {
            key: chat.codexKey,
            ...(predict ? { suggest: true } : {}),
            session: chat.session,
            projectKey: chat.projectKey,
            rev: chat.rev,
            mode,
            text: queuedStart ? "" : await message(text, refs),
            queuedStart,
            clientId,
            chatRefs: refs
              .filter((r) => r.kind === "chat")
              .map(linkId)
              .filter(Boolean),
            settings: chat.model === "Codex" ? chat.settings : chat.claudeSettings,
            images: await imagePayload(refs),
            files: await filePayload(refs, chat.codexKey),
          },
      controller.signal,
      (data) => {
        if (completed) {
          if (data.suggestion) predict?.(data.suggestion, info);
          return;
        }
        if (chat.model === "Codex" && data.usageChanged)
          window.dispatchEvent(new Event("forma-codex-usage"));
        if (data.nextTurn) {
          idleClaude.delete(chat);
          // Codex has already taken the next native queue entry. Keep this
          // job (and its Stop button) without submitting the same text again.
          clearApprovals(chat);
          index = chat.history!.length / 2;
          answer = index * 2 + 1;
          // A background result arrived before the SDK processed the next question.
          const carry = data.carryPrompt && chat.model === "Claude";
          const questionText = carry ? chat.history![answer - 3] : null;
          if (carry) {
            chat.history![answer - 3] = null;
            (chat.sent ??= {})[index] = refs;
            delete chat.sent[index - 1];
          }
          chat.history!.push(questionText, "");
          info = {
            agent: chat.model,
            pending: true,
            model: displayModel(chat.nativeModel),
            effort: effortNames[chat.nativeEffort!] || chat.nativeEffort,
          };
          chat.models!.push(info);
          item = undefined;
          chat.meter = { start: Date.now() };
          delete chat.activity;
          delete chat.liveSteps;
          notify(chat, "history");
        }
        if (data.followup && chat.model === "Claude") {
          const list = followups(chat);
          const sent = list.find((e) => e.id === data.followup);
          if (sent) {
            refs = sent.refs;
            chat.history![answer - 1] = sent.text;
            (chat.sent ??= {})[index] = refs;
            storeFollowups(
              chat,
              list.filter((e) => e.id !== sent.id),
            );
            notify(chat, "history");
          }
        }
        if (data.queuedInput && chat.model === "Codex") {
          const { clientId, text, images, files } = data.queuedInput;
          const state = queueState(chat);
          state.local?.delete(clientId);
          state.items = state.items?.filter((x) => x.id !== clientId);
          const q = question(text);
          chat.history![answer - 1] = q.text;
          const parts: Reference[] = [
            ...(q.refs || []),
            ...[...(q.files || []), ...(files || [])].map((label) => ({ kind: "file", label })),
          ];
          if (images)
            parts.push({
              kind: "file",
              label: images === 1 ? t("Image") : t("Images · {count}", { count: images }),
            });
          if (parts.length) (chat.sent ??= {})[index] = parts;
          notify(chat, "history");
        }
        if (data.notice) note(data.notice, false);
        approvalEvent(chat, data);
        // While the answer is typing, its cursor replaces the waiting line.
        if (data.delta || data.text) chat.activity = "";
        if (data.activity) chat.activity = data.activity;
        if (data.usage === null && data.workOnly) delete chat.usage;
        else if (data.usage)
          chat.usage =
            chat.model === "Codex"
              ? { ...data.usage, model: data.model || chat.nativeModel }
              : data.usage;
        if (data.workOnly) info.workOnly = true;
        if (data.accepted) info.accepted = true;
        if (chat.model === "Codex") {
          if (data.model) {
            if (!data.usage && chat.nativeModel && data.model !== chat.nativeModel)
              delete chat.usage;
            chat.nativeModel = data.model;
          }
          if (
            !data.usage &&
            Object.hasOwn(data, "serviceTier") &&
            chat.nativeTier !== undefined &&
            (data.serviceTier === "priority") !== (chat.nativeTier === "priority")
          )
            delete chat.usage;
          if (data.effort) chat.nativeEffort = data.effort;
          if (Object.hasOwn(data, "serviceTier")) chat.nativeTier = data.serviceTier;
        }
        if (Number.isFinite(data.output)) chat.meter!.output = data.output;
        if (data.step !== undefined && chat.meter) chat.meter.step = data.step;
        if (data.session) chat.session = data.session;
        if (data.model) {
          if (chat.model === "Codex") status(true);
          info.model = displayModel(data.model);
        }
        if (data.effort) info.effort = effortNames[data.effort] || data.effort;
        if (data.turnId) info.turnId = data.turnId;
        if (data.item) {
          info.messageId = data.item;
          if (data.proposal) info.proposal = true;
          else if (info.proposal && item !== data.item) delete info.proposal;
        }
        if (data.item && item !== data.item) {
          chat.history![answer] = "";
          item = data.item;
        }
        if (data.delta) chat.history![answer] += data.delta;
        if (data.text !== undefined) chat.history![answer] = data.text;
        if (data.liveSteps) chat.liveSteps = data.liveSteps;
        if (data.tasks) chat.tasks = data.tasks;
        if (data.work) info.work = data.work;
        if (data.claudeReady && !data.done && chat.model === "Claude") {
          info.pending = false;
          info.receivedAt ??= new Date().toISOString();
          delete chat.meter;
          delete chat.liveSteps;
          idleClaude.set(chat, {
            ticket: data.claudeReady,
            parentId: clientId,
            key: token.key,
            mode,
          });
          notify(chat, "history");
          void offerNext(chat);
        }
        if (data.turnDone || data.done) {
          if (data.done) {
            completed = true;
            if (data.predicting) delivered.resolve();
          }
          if (data.turnDone) {
            info.pending = false;
            if (!data.carryPrompt) {
              releaseImages(refs);
              refs = [];
            }
          }
          info.receivedAt ??= new Date().toISOString();
        }
        // A single frame can carry many small deltas from the provider.
        if (!frame) frame = requestAnimationFrame(update);
      },
      chat.model,
    );
    // A prediction may arrive later on the same stream. Keep the composer free.
    await Promise.race([stream, delivered.promise]);
    if (!completed)
      throw Error(t("The connection to {agent} was lost.", { agent: agentName(chat) }));
  } catch (error) {
    info.error = controller.signal.aborted
      ? (await stopping)
        ? t("Answer stopped")
        : t("Could not confirm the stop. Check the chat history.")
      : (error as Failure).message;
    if (controller.signal.aborted && !(await stopping)) note(info.error, false);
    if (chat.model === "Codex" && chat.liveSteps?.length) {
      info.work = {
        steps: chat.liveSteps,
        output: chat.meter?.output,
        durationMs: Date.now() - chat.meter!.start,
      };
    }
    if ((error as Failure).receipt || resume) note(info.error, false);
    if (
      !(error as Failure).receipt &&
      !resume &&
      (standalone ||
        (!controller.signal.aborted &&
          !item &&
          (!info.model || (chat.model === "Codex" && !info.turnId && !info.accepted))))
    ) {
      chat.history!.splice(index * 2, 2);
      chat.models!.splice(index, 1);
      if (chat.sent) delete chat.sent[index];
      if (!standalone) {
        if (!queuedStart) chat.draft = [text, chat.draft].filter(Boolean).join("\n");
        chat.context = [...refs, ...(chat.context || [])];
      }
      note(info.error, false);
      notify(chat, "history");
      if (!standalone) notify(chat, "restore");
    }
  } finally {
    try {
      sessionStorage.removeItem(storage);
    } catch {}
    cancelAnimationFrame(frame);
    clearApprovals(chat);
    delete chat.meter;
    delete chat.tasks;
    delete chat.liveSteps;
    info.pending = false;
    delete chat.activity;
    idleClaude.delete(chat);
    runningModes.delete(chat);
    compacting.delete(chat);
    if (!completed && whenIdle.delete(chat)) {
      sessionStorage.removeItem("forma.compact." + chat.id);
      note(t("Compaction canceled"), false);
    }
    jobs.delete(chat);
    update();
    if (completed && chat.session) releaseImages(refs);
    if (chat.session) await afterAnswer(chat, completed);
  }
}

// Catch up with the saved chat, then send what was waiting for this answer.
async function afterAnswer(chat: Chat, completed: boolean) {
  if (!chat.rev) await refreshCatalog();
  await sync(chat);
  if (working(chat)) return;
  if (completed && chat.model === "Claude" && !offering.has(chat) && followups(chat).length) {
    if (chat.busy || chat.interactive || chat.background) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      await sync(chat);
    }
    if (!working(chat)) await sendFollowup(chat);
  }
  if (connection.queue && chat.model === "Codex") {
    const state = queueState(chat);
    if (state.change) await state.change;
    if (state.sending) await state.sending;
    if (working(chat)) return;
    // The last CLI may still hold its writer lock just after the final delta.
    if (completed && state.local?.size) {
      for (const delay of [200, 500, 1000]) {
        if (!chat.writer && !chat.busy) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (working(chat)) return;
        await sync(chat);
      }
    }
    invalidateQueue(chat);
    const result = await refreshQueue(chat);
    const first = result?.items[0];
    if (completed && first && state.local?.has(first.id) && !state.failed)
      await startQueued(chat, first);
  }
}

// A stream belongs to its chat even while a different chat occupies the pane.
export function startQueued(chat: Chat, item?: QueueItem) {
  if (
    !item?.key ||
    item.steering ||
    item.delivered ||
    working(chat) ||
    chat.writer ||
    chat.busy ||
    chat.syncError
  )
    return;
  const index = chat.history!.length / 2;
  const state = queueState(chat);
  state.local?.delete(item.id);
  state.items = state.items?.filter((x) => x.key !== item.key);
  chat.history!.push(item.preview, "");
  chat.models!.push({ agent: "Codex", pending: true });
  notify(chat, "history");
  return run(chat, index, "", [], { queuedStart: item.key });
}

export async function sendFollowup(chat: Chat) {
  const [entry, ...tail] = followups(chat);
  if (!entry || working(chat) || blockReason(chat)) return;
  if (entry.mode !== accessMode(chat))
    return note(t("The access mode changed. Check the Claude queue."), false);
  storeFollowups(chat, tail);
  const index = chat.history!.length / 2;
  chat.history!.push(entry.text, "");
  chat.models!.push({ agent: "Claude", pending: true });
  (chat.sent ??= {})[index] = entry.refs;
  notify(chat, "history");
  await run(chat, index, entry.text, entry.refs, { queuedId: entry.id });
}
