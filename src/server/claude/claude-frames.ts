// Turns what the SDK reports about one answer into frames for the page.
import { startCompaction, endCompaction } from "../../shared/codex-progress.ts";
import { claudeActivity } from "../sessions/activity.ts";
import { toolStart, toolEnd, toolsAway, stepReporter } from "../sessions/open-steps.ts";
import { countClaudeOutput } from "../sessions/turn-meter.ts";
import { beginWork, claudeStep, commentary } from "../sessions/work-log.ts";
import { taskEvent, publicUpdate, patchSteps } from "./claude-events.ts";
import type { LiveWork, Step, Wire } from "../../shared/types.ts";
import type { Emit } from "../access-server.ts";
import type { NativeTarget } from "../sessions/session-index.ts";
import { msg } from "../../shared/i18n/text.ts";

// The answer being written. The run reads it to decide when the turn is over.
interface ClaudeTurn {
  work: LiveWork;
  answer?: string;
  item?: string;
  model?: string;
  durationMs?: number;
  ok: boolean;
  synthetic?: boolean;
  apiError?: string;
}

export function claudeFrames(event: Emit, native?: NativeTarget | null) {
  const turn: ClaudeTurn = { work: beginWork(new Date().toISOString()), ok: false };
  const reportStep = stepReporter(event);
  const report = () => reportStep(turn.work);
  const tools = new Map<string, Step>();
  let messageId: string | undefined, pendingNote: string | undefined;
  let input = 0;
  function measure(id: string | undefined, usage: Wire) {
    if (usage?.input_tokens > 0)
      input =
        usage.input_tokens +
        (usage.cache_read_input_tokens || 0) +
        (usage.cache_creation_input_tokens || 0);
    if (
      input &&
      native?.usage?.window &&
      turn.model === native.model &&
      usage?.output_tokens != null
    )
      event({
        usage: {
          ...native.usage,
          input,
          output: usage.output_tokens,
          used: input + usage.output_tokens,
        },
      });
    const output = countClaudeOutput(turn.work, id, usage);
    if (output) event({ output });
  }
  // Forget the finished answer. The model and the input size carry over.
  function restart() {
    turn.work = beginWork(new Date().toISOString());
    report();
    tools.clear();
    pendingNote = turn.answer = turn.item = messageId = turn.durationMs = undefined;
    turn.synthetic = turn.ok = false;
  }
  function toolResults(row: Wire) {
    for (const b of row.message.content)
      if (b.type === "tool_result") toolEnd(turn.work, b.tool_use_id);
    report();
    for (const b of row.message.content)
      if (b.type === "tool_result" && b.is_error && tools.has(b.tool_use_id)) {
        tools.get(b.tool_use_id)!.failed = true;
        event({ liveSteps: turn.work.steps });
      }
  }
  function compacted(row: Wire) {
    startCompaction(turn.work, undefined, row.compact_metadata?.pre_tokens);
    endCompaction(turn.work, undefined, "completed", row.compact_metadata?.post_tokens);
    event({ liveSteps: turn.work.steps, activity: msg("Context compacted") });
  }
  function progress(row: Wire) {
    const status = taskEvent(row) || publicUpdate(row);
    const changes =
      row.type === "user" && row.uuid
        ? patchSteps(row.tool_use_result ?? row.toolUseResult, row.uuid)
        : [];
    if (status || changes.length) {
      if (status) turn.work.steps.push(status);
      turn.work.steps.push(...changes);
      event({ liveSteps: turn.work.steps });
    }
  }
  function streamed(row: Wire) {
    const e = row.event;
    if (e?.type === "message_start") {
      messageId = turn.item = e.message?.id;
      toolsAway(turn.work);
      report();
      measure(messageId, e.message?.usage);
      turn.model = e.message?.model || turn.model;
    }
    if (e?.type === "message_delta") measure(messageId, e.usage);
    if (e?.type === "content_block_start") {
      const activity = claudeActivity(e.content_block);
      if (activity) event({ activity });
    }
    if (e?.delta?.type === "text_delta") event({ item: turn.item, delta: e.delta.text });
  }
  function assistant(row: Wire) {
    turn.apiError = row.error;
    turn.synthetic = row.message?.model === "<synthetic>" && !row.isApiErrorMessage;
    if (turn.synthetic) return;
    measure(row.message?.id || messageId, row.message?.usage);
    const visible = row.message?.content
      ?.filter((b: Wire) => b.type === "text")
      .map((b: Wire) => b.text)
      .join("\n");
    const tool = row.message?.content?.findLast((b: Wire) => b.type === "tool_use");
    if (tool || row.message?.stop_reason === "tool_use") {
      if (pendingNote) commentary(turn.work, pendingNote);
      commentary(turn.work, visible);
      pendingNote = undefined;
      turn.answer = undefined;
    } else if (visible) pendingNote = visible;
    for (const block of row.message?.content ?? []) {
      claudeStep(turn.work, block);
      if (block.type === "tool_use" && block.id && turn.work.steps.length)
        tools.set(block.id, turn.work.steps.at(-1)!);
      if (block.type === "tool_use") toolStart(turn.work, block.id, block.name, Date.now());
    }
    report();
    if (turn.work.steps.length) event({ liveSteps: turn.work.steps });
    if (tool || row.message?.stop_reason === "tool_use") {
      event({ text: "", activity: claudeActivity(tool) || msg("Running an action") });
    } else if (visible) {
      turn.answer = visible;
      turn.item = row.uuid || row.message.id;
      event({ item: turn.item, text: turn.answer, model: row.message.model || turn.model });
    }
  }
  return { turn, report, restart, toolResults, compacted, progress, streamed, assistant };
}
