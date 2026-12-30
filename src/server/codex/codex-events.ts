import { isDeepStrictEqual } from "node:util";
import type { Frame, Limit, LiveWork, Step, Usage, Wire } from "../../shared/types.ts";
import {
  startCompaction,
  endCompaction,
  settleCodexWork,
  updatePlan,
} from "../../shared/codex-progress.ts";
import {
  browserLabel,
  pendingBrowserLabel,
  codexActivity,
  summaryTitle,
} from "../sessions/activity.ts";
import { toolStart, toolEnd, toolsAway, toolBack } from "../sessions/open-steps.ts";
import { countCodexOutput } from "../sessions/turn-meter.ts";
import { workDetails } from "../sessions/work-detail.ts";
import {
  turnWork,
  codexStep,
  codexHook,
  codexNotice,
  finishWork,
  takeProposal,
  publicText,
} from "../sessions/work-log.ts";
import { codexFailure, mergeCodexLimits, tokenUsage } from "./codex-options.ts";
import type { CodexTurn } from "./codex-requests.ts";
import { msg } from "../../shared/i18n/text.ts";

interface Options {
  turn: CodexTurn;
  event(frame: Frame): void;
  reportStep(work: LiveWork): unknown;
  // Of the thread before this answer.
  usage?: Usage;
  onUserMessage(item: Wire, completed: boolean): void;
}
// What an answer is made of when it has no text.
const visibleWork = [
  "compact",
  "plan",
  "notice",
  "note",
  "browser",
  "edit",
  "command",
  "read",
  "search",
];

// Turns the notifications of one Codex answer into frames for the page.
export function codexEvents({ turn, event, reportStep, usage: before, onUserMessage }: Options) {
  const patches = new Map<string, Wire[]>();
  const pendingOutput = new Map<string, Step>();
  const messages = new Map<string, string>();
  const asyncMessages = new Set<string>(),
    completedItems = new Set<string>();
  let details = workDetails();
  let summaryKey: string | undefined,
    heading: string | undefined,
    lastItem: string | undefined,
    terminalError: Wire,
    retrying = false;
  let priorOutput = before?.outputTotal,
    latestUsage = before,
    activeLimits: Limit[] = [];

  const progress = () => event({ liveSteps: turn.work.steps });
  function removePending(id: string) {
    const step = pendingOutput.get(id);
    if (!step) return;
    pendingOutput.delete(id);
    const i = turn.work.steps.indexOf(step);
    if (i !== -1) turn.work.steps.splice(i, 1);
  }
  // Whether the account or its limits changed.
  function limits(method: string, p: Wire): boolean {
    const account = method === "account/updated";
    const next = account ? [] : mergeCodexLimits(activeLimits, p?.rateLimits);
    if (!account && isDeepStrictEqual(next, activeLimits)) return false;
    activeLimits = next;
    return true;
  }
  function handle(method: string, p: Wire) {
    const { work, turnId } = turn;
    if (method === "mcpServer/startupStatus/updated" && p.status === "failed") {
      event({
        notice: msg("Codex · MCP {name} is unavailable. Check the connection and sign-in.", {
          name: p.name,
        }),
      });
      return;
    }
    if (method === "warning" || method === "guardianWarning") {
      codexNotice(work, p.message);
      progress();
      return;
    }
    if (method === "hook/completed" && p.turnId) {
      codexHook(work, p.run);
      progress();
      return;
    }
    if (method === "item/autoApprovalReview/completed" && p.review?.status === "denied") {
      const reason = publicText(p.review.rationale ?? "");
      codexNotice(
        work,
        reason
          ? msg("Codex declined the action. {reason}", { reason })
          : msg("Codex declined the action"),
        true,
      );
      progress();
      return;
    }
    if (method === "error") {
      if (p.willRetry) {
        retrying = true;
        const attempt = p.error?.message?.match(/(\d+)\s*\/\s*(\d+)/);
        event({
          activity: attempt
            ? msg("Codex is retrying the request · {attempt} of {total}", {
                attempt: attempt[1],
                total: attempt[2],
              })
            : msg("Codex is retrying the request"),
        });
      } else terminalError = p.error;
      return;
    }
    if (retrying && (method.startsWith("item/") || method === "turn/plan/updated")) {
      retrying = false;
      event({ activity: msg("Continuing") });
    }
    if (method === "turn/plan/updated") {
      updatePlan(work, p.plan);
      progress();
    }
    if (method === "thread/compacted") {
      endCompaction(work, undefined, "completed", latestUsage?.used);
      progress();
      event({ activity: msg("Continuing") });
    }
    if (method === "thread/settings/updated" && p.threadSettings) {
      const { model, effort, serviceTier } = p.threadSettings;
      event({ model, effort, serviceTier });
    }
    if (method === "item/started" && p.item?.type === "fileChange")
      patches.set(p.item.id, p.item.changes);
    if (method === "item/commandExecution/terminalInteraction") {
      toolBack(work, p.itemId);
      reportStep(work);
    }
    if (method === "item/fileChange/patchUpdated") patches.set(p.itemId, p.changes);
    if (method === "item/commandExecution/outputDelta") {
      if (completedItems.has(p.itemId)) return;
      const key = details.chunk(p.itemId, p.delta);
      if (key && !pendingOutput.has(p.itemId)) {
        const step = {
          kind: "command",
          text: msg("Running a command"),
          details: [{ key, label: msg("Command output") }],
        };
        pendingOutput.set(p.itemId, step);
        work.steps.push(step);
        progress();
      }
      return;
    }
    if (method === "thread/tokenUsage/updated") {
      const usage = tokenUsage(p.tokenUsage);
      if (!usage) return;
      latestUsage = usage;
      if (turnId && p.turnId === turnId) countCodexOutput(work, usage, priorOutput);
      priorOutput = usage?.outputTotal;
      event({ usage, output: work.output });
    }
    if (method === "model/rerouted") event({ model: p.toModel });
    if (method === "item/reasoning/summaryTextDelta") {
      const key = p.itemId + ":" + p.summaryIndex;
      if (summaryKey !== key) {
        summaryKey = key;
        heading = "";
      }
      if (heading!.length < 128) {
        heading += p.delta.slice(0, 128);
        const activity = summaryTitle(heading);
        if (activity) event({ activity });
      }
    }
    if (method === "item/started" || method === "item/completed") {
      if (!p.item) return;
      if (p.item.type === "agentMessage" && p.item.delivery === "async")
        asyncMessages.add(p.item.id);
      if (method === "item/completed" && p.item.id) {
        if (completedItems.has(p.item.id)) return;
        removePending(p.item.id);
        completedItems.add(p.item.id);
      }
      if (p.item.type === "userMessage") onUserMessage(p.item, method === "item/completed");
      if (p.item?.type === "contextCompaction") {
        if (method === "item/started") startCompaction(work, p.item.id, latestUsage?.used);
        else endCompaction(work, p.item.id, p.item.status || "completed", latestUsage?.used);
        progress();
      } else if (method === "item/completed") {
        if (asyncMessages.has(p.item.id) && p.item.type === "agentMessage")
          codexNotice(work, p.item.text);
        else codexStep(work, p.item);
        const step = work.steps.at(-1);
        details.attach(step, p.item, patches.get(p.item.id));
        patches.delete(p.item.id);
        if (step?.kind === "image" && p.turnId && !step.lookup) {
          step.lookup = {
            turn: p.turnId,
            group: work.steps.filter((s) => s.kind === "image").length - 1,
          };
        }
        if (work.steps.length) event({ liveSteps: work.steps });
      }
      if (method === "item/completed") toolEnd(work, p.item.id);
      else if (/^(commandExecution|mcpToolCall|dynamicToolCall|imageGeneration)$/.test(p.item.type))
        toolStart(work, p.item.id, p.item.type, Date.now());
      else if (/^(reasoning|agentMessage)$/.test(p.item.type)) toolsAway(work);
      reportStep(work);
      const activity = codexActivity(p.item, method === "item/completed", work);
      if (activity) event({ activity });
    }
    if (method === "item/plan/delta") {
      if (!p.delta || completedItems.has(p.itemId)) return;
      const prior = work.proposal?.id === p.itemId ? work.proposal!.text : "";
      const value = prior + p.delta;
      if (!value.trim()) return;
      codexStep(work, { type: "plan", id: p.itemId, text: value });
      event({ item: p.itemId, turnId: p.turnId, proposal: true, delta: prior ? p.delta : value });
      return;
    }
    if (method === "item/agentMessage/delta") {
      if (!p.delta || asyncMessages.has(p.itemId) || completedItems.has(p.itemId)) return;
      const value = (messages.get(p.itemId) || "") + p.delta;
      messages.set(p.itemId, value);
      // Hold a possible desktop directive until it resolves. If the prefix
      // turns out to be prose, send the entire buffered start on first paint.
      if (lastItem !== p.itemId && pendingBrowserLabel(value)) return;
      if (lastItem !== p.itemId && !value.trim()) return;
      if (lastItem !== p.itemId) work.beforeAnswer = Date.now();
      event({ item: p.itemId, turnId: p.turnId, delta: lastItem === p.itemId ? p.delta : value });
      lastItem = p.itemId;
    }
    if (method === "item/completed" && p.item.type === "agentMessage") {
      if (asyncMessages.has(p.item.id) || !p.item.text?.trim()) return;
      const label = p.item.phase === "commentary" && browserLabel(p.item.text);
      if (label) {
        messages.delete(p.item.id);
        delete work.beforeAnswer;
        lastItem = undefined;
        event({ text: "", activity: label });
        return;
      }
      messages.set(p.item.id, p.item.text);
      lastItem = p.item.id;
      event({ item: lastItem, turnId: p.turnId, text: p.item.text });
      if (p.item.phase === "commentary") {
        delete work.beforeAnswer;
        lastItem = undefined;
        event({ text: "", activity: msg("Thinking") });
      }
    }
    if (method === "item/completed" && p.item.type === "exitedReviewMode" && p.item.review) {
      messages.set(p.item.id, p.item.review);
      lastItem = p.item.id;
    }
  }
  // The finished answer, or the reason there is none.
  function complete(result: Wire, command: string | null): Frame | Error {
    const { work } = turn;
    // An interrupted turn may not emit item/completed for open operations.
    for (const item of result.items || []) {
      if (
        item.type === "contextCompaction" &&
        !work.steps.some((step) => step.kind === "compact" && step.id === item.id)
      )
        endCompaction(work, item.id, result.status);
      else if (item.id && !completedItems.has(item.id) && item.type !== "contextCompaction") {
        removePending(item.id);
        if (item.delivery === "async") codexNotice(work, item.text);
        else {
          codexStep(work, item);
          details.attach(work.steps.at(-1), item, patches.get(item.id));
        }
      }
    }
    details.close();
    for (const step of pendingOutput.values()) step.text = msg("Command output");
    settleCodexWork(work, result.status, latestUsage?.used);
    if (work.steps.length) progress();
    const answer = result.items?.findLast(
      (item: Wire) =>
        item.type === "agentMessage" &&
        item.phase !== "commentary" &&
        item.delivery !== "async" &&
        !asyncMessages.has(item.id) &&
        item.text?.trim(),
    );
    const review = result.items?.findLast((item: Wire) => item.type === "exitedReviewMode")?.review;
    const assistantText = review || answer?.text || messages.get(lastItem!);
    const proposed = takeProposal(work, assistantText);
    const final =
      assistantText || proposed?.text || (command === "/review" ? msg("Review complete.") : "");
    if (proposed)
      event({ item: proposed.id, turnId: result.id, proposal: true, text: proposed.text });
    const workOnly = !final && work.steps.some((step) => visibleWork.includes(step.kind));
    if (result.status === "completed" && (final || workOnly))
      return {
        text: final || (command === "/compact" ? msg("Context compacted.") : ""),
        workOnly,
        work: finishWork(work, new Date().toISOString(), result.durationMs) ?? turnWork(result),
        item: answer?.id || proposed?.id || lastItem,
        proposal: proposed ? true : undefined,
        turnId: result.id,
      };
    return Error(
      codexFailure(result.error, activeLimits) ||
        codexFailure(terminalError, activeLimits) ||
        (result.status === "interrupted" ? msg("Answer stopped") : msg("Codex returned no text")),
    );
  }
  return {
    patches,
    limits,
    handle,
    complete,
    startCompaction() {
      startCompaction(turn.work, undefined, latestUsage?.used);
      event({ activity: msg("Compacting context"), liveSteps: turn.work.steps });
    },
    close: () => details.close(),
    // The next answer of the same connection: the queue has moved on.
    reset() {
      patches.clear();
      details.close();
      pendingOutput.clear();
      details = workDetails();
      messages.clear();
      asyncMessages.clear();
      completedItems.clear();
      lastItem = terminalError = summaryKey = heading = undefined;
      retrying = false;
    },
  };
}
