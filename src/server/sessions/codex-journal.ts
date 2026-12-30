import {
  startCompaction,
  endCompaction,
  settleCodexWork,
  updatePlan,
} from "../../shared/codex-progress.ts";
import { codexTurns } from "../codex/codex-history.ts";
import { tokenUsage, mergeCodexLimits, codexFailure } from "../codex/codex-options.ts";
import { userCaption } from "../../shared/reply-format.ts";
import { countCodexOutput } from "./turn-meter.ts";
import {
  beginWork,
  codexStep,
  codexNotice,
  codexHook,
  codexCommentary,
  takeProposal,
  finishWork,
} from "./work-log.ts";
import { codexActivity } from "./activity.ts";
import { codexInventory, codexItemTasks } from "./running-tasks.ts";
import { pictureKey } from "./codex-pictures.ts";
import { blocks, digest } from "./journal.ts";
import { realpathSync } from "node:fs";
import type { Frame, Message, Wire } from "../../shared/types.ts";
import type { Rpc } from "../codex/codex-spare.ts";
import type { Timeline } from "./journal.ts";
import { msg } from "../../shared/i18n/text.ts";

export const rolloutKey = (path: string) => digest(realpathSync(path));

function add(state: Timeline, message: Message) {
  if (!message.text?.trim() && !message.images && !message.files?.length && !message.workOnly)
    return;
  const id = message.id || String(state.offset);
  if (state.seen!.has(id)) return;
  state.seen!.add(id);
  state.messages.push({ ...message, id });
}

// Keep the temporary bubble for a native queue continuation as small as
// the history row. Do not send attachment bytes or local paths over NDJSON.
export function queuedCaption(item: Wire) {
  const content: Wire[] = Array.isArray(item.content) ? item.content : [];
  const row = {
    clientId: item.clientId,
    images: content.filter((i) => /image/i.test(i?.type)).length,
  } as NonNullable<Frame["queuedInput"]>;
  row.text = userCaption(blocks(content), row);
  return row;
}

// Use only public chat items. In particular, never index the model's raw
// input, tool output, system messages, reasoning, or any inline image bytes.
export function codexRecord(state: Timeline, r: Wire) {
  const p = r.payload;
  if (r.type === "response_item") {
    state.tasks = codexInventory(state.tasks, p);
    return;
  }
  if (r.type === "turn_context") {
    state.model = p.model;
    state.effort = p.effort;
    return;
  }
  if (r.type !== "event_msg" || !p) return;
  if (p.type === "thread_settings_applied" && p.thread_settings) {
    const { model, reasoning_effort, service_tier } = p.thread_settings;
    if (model) state.model = model;
    if (reasoning_effort) state.effort = reasoning_effort;
    state.serviceTier = service_tier;
    return;
  }
  if (
    p.turn_id &&
    state.active &&
    p.turn_id !== state.active &&
    !["task_started", "turn_started"].includes(p.type)
  )
    return;
  if (p.type === "item_completed" || p.type === "item_started")
    state.tasks = codexItemTasks(
      state.tasks,
      p.item,
      Date.parse(r.timestamp),
      p.type === "item_completed",
    );
  if (p.type === "model_reroute" || p.type === "model_rerouted") {
    if (p.to_model) state.rerouted = p.to_model;
    return;
  }
  if (p.type === "plan_update" || p.type === "plan_updated") {
    updatePlan(state.work, p.plan);
    return;
  }
  if (p.type === "hook_completed") {
    codexHook(state.work, p.run);
    return;
  }
  if (p.type === "warning" || p.type === "guardian_warning") {
    codexNotice(state.work, p.message);
    return;
  }
  if (p.type === "item_started" && state.work && p.item) {
    if (p.item.type === "ContextCompaction")
      startCompaction(state.work, p.item.id, state.usage?.used);
    state.activity = codexActivity(p.item, false, state.work) || state.activity;
    return;
  }
  if (p.type === "context_compacted" && state.work) {
    endCompaction(state.work, undefined, "completed", state.usage?.used);
    state.activity = undefined;
    return;
  }
  if (p.type === "token_count") {
    const usage = tokenUsage(p.info);
    if (usage) {
      if (!p.turn_id || p.turn_id === state.active)
        countCodexOutput(state.work, usage, state.usage?.outputTotal);
      state.usage = { ...usage, model: state.rerouted || state.model };
    }
    if (p.rate_limits) state.limits = mergeCodexLimits(state.limits, p.rate_limits);
    return;
  }
  if (p.type === "error" && state.work && !p.will_retry && p.codex_error_info) {
    // Keep only a recognized, public failure category in the local cache.
    const text = codexFailure(
      { codex_error_info: p.codex_error_info },
      state.limits,
      Date.parse(r.timestamp),
    );
    if (text) codexNotice(state.work, text, true);
    return;
  }
  if (p.type === "task_started" || p.type === "turn_started") {
    if (state.active === p.turn_id && state.work) return;
    state.active = p.turn_id;
    delete state.rerouted;
    delete state.pendingImages;
    state.work = beginWork(r.timestamp);
    state.activity = undefined;
    state.progress = null;
  } else if (
    ["task_complete", "turn_completed", "turn_aborted", "turn_failed", "task_failed"].includes(
      p.type,
    )
  ) {
    if (!p.turn_id || p.turn_id === state.active) {
      const status =
        p.type === "turn_aborted"
          ? "interrupted"
          : p.type.endsWith("_failed")
            ? "failed"
            : p.status || "completed";
      if (status !== "completed") state.tasks = [];
      settleCodexWork(state.work, status, state.usage?.used);
      let answer = (state.work?.answerId &&
        state.messages.findLast(
          (m) => m.id === state.work!.answerId && m.turnId === state.active,
        )) as Message | undefined;
      const proposal = takeProposal(state.work, answer?.text);
      if (
        !answer &&
        status !== "completed" &&
        state.work &&
        !state.work.steps.some(
          (x) =>
            (x.kind === "compact" && x.status !== "completed") || (x.kind === "notice" && x.failed),
        )
      ) {
        state.work.steps.push({
          kind: "notice",
          text: status === "failed" ? msg("Codex finished with an error") : msg("Answer stopped"),
          failed: status === "failed",
          count: 1,
        });
      }
      if (state.work) {
        if (proposal && !state.seen!.has(proposal.id)) {
          add(state, {
            role: "assistant",
            ...proposal,
            proposal: true,
            turnId: state.active!,
            receivedAt: r.timestamp,
            model: state.rerouted || state.model,
            effort: state.effort,
          });
          answer = state.messages.at(-1);
        }
        const work = finishWork(state.work, r.timestamp, p.duration_ms);
        if (answer) answer.work = work;
        else if (work?.steps.length) {
          // Bare /compact and interrupted runs have no assistant bubble.
          add(state, {
            role: "assistant",
            id: "work:" + state.active,
            turnId: state.active!,
            text: "",
            workOnly: true,
            work,
            receivedAt: r.timestamp,
          });
        }
      }
      delete state.rerouted;
      delete state.work;
      state.active = null;
      state.activity = undefined;
      state.progress = null;
    }
  } else if (p.type === "item_completed") {
    const item = p.item;
    if (!item) return;
    if (item.type === "ContextCompaction") {
      endCompaction(state.work, item.id, item.status || "completed", state.usage?.used);
      state.activity = undefined;
      return;
    }
    if (item.type === "ExitedReviewMode" && typeof item.review === "string" && item.review.trim()) {
      add(state, {
        role: "assistant",
        id: item.id,
        turnId: p.turn_id,
        text: item.review,
        receivedAt: r.timestamp,
        model: state.rerouted || state.model,
        effort: state.effort,
      });
      if (state.work) state.work.answerId = item.id;
      return;
    }
    if (!["UserMessage", "AgentMessage"].includes(item.type)) {
      if (state.active && (!p.turn_id || state.active === p.turn_id)) {
        // The journal has completion times, but no first delta for final text.
        if (state.work)
          state.work.beforeAnswer = item.type === "Reasoning" ? Date.parse(r.timestamp) : undefined;
        codexStep(state.work, item);
        if (item.type === "ImageView" && state.work) {
          const index = state.work.steps.length - 1;
          if (state.pendingImages?.index !== index) state.pendingImages = { index, paths: [] };
          state.pendingImages.paths.push(pictureKey(state.active, item.path));
        }
        const next = codexActivity(item, true);
        if (next) state.activity = next;
      }
      return;
    }
    state.activity = undefined;
    const user = item.type === "UserMessage";
    const text =
      blocks(item.content) ||
      (user && item.content?.some((i: Wire) => /image/i.test(i.type)) ? msg("Image") : "");
    const row: Message = {
      role: user ? "user" : "assistant",
      text,
      id: item.id,
      receivedAt: r.timestamp,
      clientId: user ? item.client_id : undefined,
      images:
        user && Array.isArray(item.content)
          ? item.content.filter((c: Wire) => /image/i.test(c.type)).length || undefined
          : undefined,
      turnId: p.turn_id,
      model: state.rerouted || state.model,
      effort: state.effort,
    };
    if (!user && item.delivery === "async" && state.work) {
      codexNotice(state.work, text);
      return;
    }
    if (user && !state.seen!.has(row.id)) {
      row.text = userCaption(text, row);
      if (row.images) {
        const source = state.inputImages;
        if (source && source.count === row.images) {
          row.imageKey = source.key;
          (state.snapshots ??= {})[source.key] = [source.start, source.size, "user"];
        }
      }
      if (state.active === p.turn_id && state.work?.steps.length && !state.work.answerId) {
        row.before = state.work.steps;
        state.work.steps = [];
        delete state.work.beforeAnswer;
      }
    }
    if (!user && item.phase === "commentary") {
      if (state.active === p.turn_id) {
        if (state.work) delete state.work.beforeAnswer;
        const label = codexCommentary(state.work, text);
        if (label) {
          state.activity = label;
          state.progress = null;
          return;
        }
      }
      state.progress = row;
      return;
    }
    state.progress = null;
    add(state, row);
    if (!user && state.work && state.active === p.turn_id) state.work.answerId = row.id;
  }
}

// Reuse the journal projection for the prefix retained by a native revert.
// Keep only visible items from the exact thread. Do not cache raw RPC data.
export async function nativeHistory(rpc: Rpc, uid: string, boundary?: string): Promise<Message[]> {
  const view: Timeline = { messages: [], seen: new Set() };
  const iso = (ms: number) =>
    Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined;
  for await (const turn of codexTurns(rpc, uid)) {
    if (turn.id === boundary || turn.status === "inProgress") break;
    const at = iso(turn.startedAt * 1000),
      end = iso(turn.completedAt * 1000);
    const emit = (event: Wire, timestamp?: string) =>
      codexRecord(view, {
        type: "event_msg",
        timestamp,
        payload: { turn_id: turn.id, ...event },
      });
    emit({ type: "task_started" }, at);
    for (const i of turn.items || []) {
      if (!i?.type) continue;
      const item = { ...i, type: i.type[0].toUpperCase() + i.type.slice(1) };
      if (i.type === "userMessage") item.client_id = i.clientId;
      if (i.type === "agentMessage") item.content = i.text;
      emit(
        { type: "item_completed", item },
        iso(i.completedAtMs) || (i.type === "userMessage" ? at : end),
      );
    }
    emit({ type: "turn_completed", status: turn.status, duration_ms: turn.durationMs }, end);
  }
  return view.messages;
}
