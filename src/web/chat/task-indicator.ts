import { t, tn } from "../language.ts";
import type { Plural } from "../../shared/i18n/text.ts";
import {
  Activity,
  ArrowLeft,
  ChevronsRight,
  SquareTerminal,
  Users,
  type Icon,
} from "../ui/icons.ts";
import { accessLabels } from "../../shared/access-modes.ts";
import { btn, el, ic } from "../ui/ui.ts";
import { hoverPopover } from "../ui/hover-gap.ts";
import type { AccessMode, Task, TaskKind } from "../../shared/types.ts";
import "./task-indicator.css";

const kinds: Record<TaskKind, [icon: Icon, word: Plural]> = {
  terminal: [SquareTerminal, "terminals"],
  waiting: [Users, "agents"],
  agent: [Users, "subagents"],
  monitor: [Activity, "monitors"],
};
const title = t("Active tasks");

function elapsed(start: number) {
  const seconds = Math.max(0, Math.floor((Date.now() - start) / 1000));
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return t("{h}h {m}m", { h: Math.floor(minutes / 60), m: minutes % 60 });
  const s = seconds % 60;
  return minutes ? t("{m}m {s}s", { m: minutes, s }) : t("{s}s", { s });
}

// One status line per composer. Only an open list needs a running clock.
export function taskIndicator(root: HTMLElement, form: HTMLElement) {
  const node = el("task-strip");
  node.hidden = true;
  const button = btn(null, title, null, "task-summary");
  delete button.dataset.tip;
  node.append(button);
  const popup = el("task-popup");
  popup.popover = "auto";
  popup.setAttribute("role", "region");
  popup.ariaLabel = title;
  popup.tabIndex = -1;
  button.popoverTargetElement = popup;
  button.ariaExpanded = "false";
  root.append(popup);
  const list = el("", "", "ul");
  popup.append(el("task-caption", title), list);
  const open = () => popup.matches(":popover-open");
  let timer: ReturnType<typeof setInterval> | undefined,
    pinned = false,
    latest: Task[] | undefined,
    latestMode: AccessMode | undefined,
    signature: string | undefined;
  function position() {
    if (!open()) return;
    const r = button.getBoundingClientRect();
    const pane = root.getBoundingClientRect();
    const left = Math.max(8, pane.left + 8);
    const right = Math.min(innerWidth - 8, pane.right - 8);
    const top = Math.max(0, pane.top) + 8;
    // Keep the draft visible. A very short split may only have space over the form.
    const bottom = Math.min(r.top - 5, Math.max(top + 82, form.getBoundingClientRect().top - 6));
    popup.style.maxWidth = Math.max(0, right - left) + "px";
    popup.style.bottom = Math.round(innerHeight - bottom) + "px";
    popup.style.left = Math.max(left, Math.min(right - popup.offsetWidth, r.left)) + "px";
    popup.style.maxHeight = Math.max(0, bottom - top) + "px";
  }
  const resize = new ResizeObserver(position);
  function tick() {
    for (const time of list.querySelectorAll("time"))
      time.textContent = elapsed(+time.dataset.start!);
  }
  function cleanup() {
    cancelHover();
    clearInterval(timer);
    resize.disconnect();
    window.removeEventListener("resize", position);
    pinned = false;
    button.ariaExpanded = "false";
  }
  popup.onbeforetoggle = (e) => {
    if (e.newState === "closed") cleanup();
  };
  function show() {
    cancelHover();
    if (node.hidden || !button.isConnected || open()) return;
    popup.showPopover({ source: button });
    button.ariaExpanded = "true";
    resize.observe(root);
    resize.observe(form);
    resize.observe(button);
    window.addEventListener("resize", position);
    position();
    tick();
    timer = setInterval(tick, 1000);
  }
  function pin(keyboard: boolean) {
    show();
    pinned = true;
    if (keyboard) popup.focus({ preventScroll: true });
  }
  button.onclick = (e) => {
    e.preventDefault();
    if (pinned && open()) return popup.hidePopover();
    pin(e.detail === 0);
  };
  popup.onkeydown = (e) => {
    if (e.key === "Escape") e.stopPropagation();
  };
  const cancelHover = hoverPopover(button, popup, {
    show,
    hide: () => popup.hidePopover(),
    pinned: () => pinned,
    openDelay: 220,
    closeDelay: 240,
  });

  function update(tasks: Task[] | undefined, mode: AccessMode | undefined) {
    if (latest === tasks && latestMode === mode) return;
    latest = tasks;
    latestMode = mode;
    const next = JSON.stringify([tasks, mode]);
    if (next === signature) return;
    signature = next;
    node.hidden = !tasks?.length;
    if (node.hidden) {
      cancelHover();
      if (open()) popup.hidePopover();
      list.replaceChildren();
      return;
    }
    const parts: HTMLElement[] = [],
      labels: string[] = [],
      items: HTMLElement[] = [];
    for (const [kind, [icon, word]] of Object.entries(kinds)) {
      const group = tasks!.filter((task) => task.kind === kind);
      if (!group.length) continue;
      const count = kind === "waiting" ? group[0].count! : group.length;
      const counted = tn(word, count);
      labels.push(counted);
      const part = el(
        "task-count task-" + kind,
        kind === "waiting" ? ic(ArrowLeft, 13) : "",
        "span",
      );
      part.append(
        el("task-symbol", ic(icon, 13), "span"),
        String(count),
        // A narrow pane hides the word and keeps the number.
        el("task-word", counted.slice(String(count).length), "span"),
      );
      parts.push(part);
      for (const [i, task] of group.entries()) {
        const li = el("", ic(icon, 15), "li");
        const label = el("", "", "span");
        label.textContent = kind === "waiting" ? tn("agents waiting", count) : task.label!;
        if (task.number) label.append(" ", task.number);
        else if (count > 1 && group.some((other) => other !== task && other.label === task.label))
          label.append(" " + (i + 1));
        li.append(label);
        if (Number.isFinite(task.startedAt)) {
          const time = el("", "", "time");
          time.dataset.start = String(task.startedAt);
          li.append(time);
        }
        items.push(li);
      }
    }
    button.dataset.groups = String(parts.length);
    if (accessLabels[mode!]) {
      const access = el("task-mode", ic(ChevronsRight, 14), "span");
      access.append(t(accessLabels[mode!]));
      parts.unshift(access);
      labels.unshift(t(accessLabels[mode!]));
    }
    button.ariaLabel = title + " · " + labels.join(", ");
    button.replaceChildren(...parts);
    list.replaceChildren(...items);
    if (open()) {
      tick();
      position();
    }
  }
  return {
    node,
    update,
    keydown(e: KeyboardEvent) {
      // The composer gives suggestions priority. Never steal cursor movement
      // from an existing draft, text selection, or an IME.
      if (
        node.hidden ||
        e.key !== "ArrowDown" ||
        (e.target as HTMLTextAreaElement).value ||
        e.repeat ||
        e.altKey ||
        e.shiftKey ||
        e.metaKey ||
        e.ctrlKey
      )
        return false;
      e.preventDefault();
      e.stopPropagation();
      pin(true);
      return true;
    },
    dispose() {
      cleanup();
      popup.remove();
      node.remove();
    },
  };
}
