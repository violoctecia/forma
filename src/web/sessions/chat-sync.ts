import type { Message } from "../../shared/types.ts";
import type { Change, Chat } from "../types.ts";
import { connection } from "./connection.ts";
import { installHistory } from "./history.ts";
import { live, query } from "./query.ts";

export const jobs = new WeakMap<Chat, AbortController>();
// One deferred action per chat, consumed only after a fresh native read.
export const whenIdle = new WeakMap<Chat, () => void>();
type Render = (change?: Change) => void;
// The chats on screen.
export const views = new Map<Chat, Render>();
const reads = new WeakMap<Chat, Promise<void>>();
export const working = (chat: Chat) => jobs.has(chat);
export const stop = (chat: Chat) => jobs.get(chat)?.abort();
export function notify(chat: Chat, change?: Change) {
  views.get(chat)?.(change);
}

const snapshots = new WeakMap<Chat, { id: string; rev: string; messages: Message[] }>();
export async function sync(chat: Chat): Promise<void> {
  if (!live || !connection.enabled || !chat.session || working(chat)) return;
  if (reads.has(chat)) return reads.get(chat);
  const rev = chat.rev,
    id = chat.session;
  const work = (async () => {
    try {
      const prior = snapshots.get(chat);
      const base = prior?.id === id && prior?.rev === rev ? rev : undefined;
      const result = await query({ action: "read", id, rev: base, delta: true });
      if (working(chat) || id !== chat.session || chat.rev !== rev) return;
      if (result.patch) {
        const { start, tail, rows } = result.patch;
        if (!prior || result.patch.base !== base || start + tail > prior.messages.length) {
          snapshots.delete(chat);
          throw Error("The full history is needed");
        }
        result.messages = [
          ...prior.messages.slice(0, start),
          ...rows,
          ...prior.messages.slice(prior.messages.length - tail),
        ];
      }
      const { messages } = result;
      const changed = messages !== undefined;
      const refresh =
        changed ||
        chat.busy !== result.busy ||
        chat.activity !== result.activity ||
        JSON.stringify(chat.tasks) !== JSON.stringify(result.tasks) ||
        chat.meter?.start !== result.meter?.start ||
        chat.meter?.output !== result.meter?.output ||
        chat.meter?.step?.start !== result.meter?.step?.start ||
        chat.interactive !== result.interactive ||
        chat.background !== result.background ||
        chat.interrupted !== result.interrupted ||
        chat.canSend !== result.canSend ||
        (result.projectKey && chat.projectKey !== result.projectKey) ||
        chat.writer !== result.writer ||
        chat.nativeModel !== result.model ||
        chat.nativeEffort !== result.effort ||
        chat.nativeTier !== result.serviceTier ||
        JSON.stringify(chat.usage) !== JSON.stringify(result.usage) ||
        JSON.stringify(chat.limits) !== JSON.stringify(result.limits) ||
        chat.syncError;
      if (changed) {
        installHistory(chat, messages);
        snapshots.set(chat, { id, rev: result.rev, messages });
      }
      Object.assign(chat, {
        rev: result.rev,
        projectKey: result.projectKey || chat.projectKey,
        writer: result.writer,
        usage: result.usage,
        limits: result.limits,
        nativeModel: result.model,
        nativeEffort: result.effort,
        nativeTier: result.serviceTier,
        busy: result.busy,
        activity: result.activity,
        tasks: result.tasks,
        meter: result.meter,
        background: result.background,
        interactive: result.interactive,
        interrupted: result.interrupted,
        canSend: result.canSend,
        syncError: false,
      });
      if (refresh) notify(chat, changed ? "history" : "state");
      if (
        !chat.busy &&
        !chat.writer &&
        !chat.queueing &&
        !working(chat) &&
        !sessionStorage.getItem("forma.turn." + chat.id)
      ) {
        const action = whenIdle.get(chat);
        if (action) {
          whenIdle.delete(chat);
          action();
        }
      }
    } catch {
      if (!working(chat)) {
        delete chat.tasks;
        chat.syncError = true;
        notify(chat, "state");
      }
    } finally {
      reads.delete(chat);
    }
  })();
  reads.set(chat, work);
  return work;
}

export function subscribe(chat: Chat, render: Render) {
  views.set(chat, render);
  if (chat.session) queueMicrotask(() => sync(chat));
  return () => {
    if (views.get(chat) === render) views.delete(chat);
  };
}
