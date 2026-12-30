import { query, live } from "../sessions/query.ts";
import { connection } from "../sessions/connection.ts";
import { notify } from "../sessions/chat-sync.ts";
import type { AccessMode, QueueItem, QueueView, Reference } from "../../shared/types.ts";
import type { Chat } from "../types.ts";

// What waits for the current answer to finish.
export interface QueueState {
  epoch: number;
  items?: QueueItem[];
  version?: string;
  canSteer?: boolean;
  turn?: string;
  // Entries this page has sent and may start itself.
  local?: Set<string>;
  read?: boolean;
  mutating?: boolean;
  failed?: boolean;
  change?: Promise<void>;
  sending?: Promise<void>;
}
export interface Followup {
  id: string;
  text: string;
  refs: Reference[];
  mode: AccessMode;
}

const states = new WeakMap<Chat, QueueState>();
export function queueState(chat: Chat): QueueState {
  if (!states.has(chat)) states.set(chat, { epoch: 0 });
  return states.get(chat)!;
}

export async function refreshQueue(
  chat: Chat,
  change?: Record<string, unknown>,
): Promise<QueueView | undefined> {
  if (!connection.queue || chat.model !== "Codex" || !chat.session) return;
  const state = queueState(chat);
  if (state.mutating || (!change && state.read)) return;
  const id = chat.session;
  const epoch = ++state.epoch;
  let finish: (() => void) | undefined;
  if (change)
    state.change = new Promise<void>((resolve) => {
      finish = resolve;
    });
  state.mutating = !!change;
  state.read = true;
  try {
    const data = await query({ action: "queue", id, rev: chat.rev, ...change });
    if (state.epoch !== epoch || chat.session !== id || !Array.isArray(data.items)) return;
    if (state.local && !chat.queueing) {
      for (const key of state.local)
        if (!data.items.some((item) => item.id === key)) state.local.delete(key);
    }
    Object.assign(state, data, { failed: false });
    delete chat.queued;
    return data;
  } catch (error) {
    if (state.epoch === epoch) state.failed = true;
    if (change) throw error;
  } finally {
    finish?.();
    if (state.epoch === epoch) {
      state.mutating = state.read = false;
      notify(chat, "state");
    }
  }
}
export function invalidateQueue(chat: Chat) {
  const state = queueState(chat);
  if (!state.mutating) {
    state.epoch++;
    state.read = false;
  }
}

// Only this pane can enqueue into its own Claude turn. A background CLI
// session never receives text from this list.
export function followups(chat: Chat): Followup[] {
  if (!live || chat.model !== "Claude" || !chat.session) return [];
  try {
    return JSON.parse(sessionStorage.getItem("forma.followups." + chat.session) || "[]");
  } catch {
    return [];
  }
}
export function storeFollowups(chat: Chat, list: Followup[]) {
  const key = "forma.followups." + chat.session;
  if (list.length) sessionStorage.setItem(key, JSON.stringify(list));
  else sessionStorage.removeItem(key);
  notify(chat, "state");
}
