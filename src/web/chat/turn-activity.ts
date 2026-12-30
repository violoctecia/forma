// The line and steps under the last message while an agent works.
import { t } from "../language.ts";
import { standalone } from "../../shared/codex-progress.ts";
import { activityIcon, timeline, turnMeter } from "./work-history.ts";
import { el } from "../ui/ui.ts";
import { working } from "../sessions/chat-sync.ts";
import { backgroundOnly } from "./claude-handoff.ts";
import { runningAccess } from "./turn.ts";
import type { taskIndicator } from "./task-indicator.ts";
import type { Step } from "../../shared/types.ts";
import type { Chat } from "../types.ts";

export function turnActivity(c: Chat, feed: HTMLElement, tasks: ReturnType<typeof taskIndicator>) {
  // Keep transient activity out of Markdown, copy, and quote offsets.
  const meter = turnMeter();
  const activity = el("work-status");
  const steps = timeline(c.session);
  steps.classList.add("live-steps");
  let shownSteps: Step[] | undefined, shownLabel: string | false | undefined;
  activity.setAttribute("role", "status");
  function update() {
    tasks.update(c.tasks, runningAccess(c));
    const running = working(c) && (!c.queueing || !!c.models?.at(-1)?.pending);
    const active = !backgroundOnly(c) && (running || (c.busy && !c.syncError));
    const nextSteps = (active && c.liveSteps) as Step[] | undefined;
    const label =
      active && (c.activity === "" ? t("Writing the answer") : (c.activity ?? t("Thinking")));
    const tail = (nextSteps?.length && nextSteps.at(-1)) as Step | undefined;
    const compacting = tail?.kind === "compact" && tail.status === "running";
    const merged = tail && !standalone(tail);
    if (nextSteps !== shownSteps || label !== shownLabel) {
      shownSteps = nextSteps;
      shownLabel = label;
      steps.update(nextSteps || [], c.session, label);
    }
    if (!nextSteps?.length) steps.remove();
    else {
      const anchor =
        feed.querySelector(".streaming") || (activity.parentNode === feed ? activity : null);
      if (!steps.isConnected || steps.nextElementSibling !== anchor)
        feed.insertBefore(steps, anchor);
    }
    if (compacting) {
      meter.show(steps.querySelector(".work-compact.work-status"), c.meter);
      activity.remove();
      return;
    }
    if (merged || !label) {
      meter.show(merged ? steps.querySelector("summary.work-status") : null, c.meter);
      activity.remove();
      return;
    }
    if (activity.querySelector("span")?.textContent !== label) {
      const title = el("", "", "span");
      title.textContent = label;
      activity.innerHTML = activityIcon(label);
      activity.append(title);
    }
    meter.show(activity, c.meter);
    if (feed.lastElementChild !== activity) feed.append(activity);
  }
  return { line: activity, steps, update, dispose: () => meter.stop() };
}
