// The message field and its buttons: what a click or a key does right now.
import { t } from "../language.ts";
import { localCommand, type suggestions } from "../composer/suggestions.ts";
import { terminal } from "../terminal/terminal.ts";
import { ArrowUp, Paperclip, Stop, SquareTerminal } from "../ui/icons.ts";
import { ic, btn } from "../ui/ui.ts";
import { save } from "../state.ts";
import { imageInput, releaseImages } from "../composer/attachments.ts";
import { voiceInput } from "../voice/voice.ts";
import { composerOptions } from "../composer/composer-options.ts";
import { agentName, blockReason, connection, settingsDiffer } from "../sessions/connection.ts";
import { live } from "../sessions/query.ts";
import { notify, stop, working } from "../sessions/chat-sync.ts";
import { prepareTurn } from "./agent-request.ts";
import { backgroundOnly } from "./claude-handoff.ts";
import { queueMessage } from "./queue-message.ts";
import { run } from "./turn.ts";
import type { promptHint } from "../composer/prompt-hint.ts";
import type { DraftContext } from "./draft-context.ts";
import type { FeedView } from "./message-view.ts";
import type { taskIndicator } from "./task-indicator.ts";
import type { Agent } from "../../shared/types.ts";
import type { Chat, TurnInfo } from "../types.ts";
import type { Holder } from "./session-notice.ts";

export interface ComposerHost {
  highlight: () => void;
  rename: (chat: Chat, title: string) => void;
  syncProvider: () => void;
}
interface ComposerParts {
  form: HTMLElement;
  bar: HTMLElement;
  q: HTMLTextAreaElement;
  status: HTMLElement;
  tasks: ReturnType<typeof taskIndicator>;
  hints: ReturnType<typeof suggestions> | null;
  prediction: ReturnType<typeof promptHint>;
  context: DraftContext;
  renderHistory: () => void;
}
export function composerForm(
  { chat: c, feed, scroll }: FeedView,
  { form, bar, q, status, tasks, hints, prediction, context, renderHistory }: ComposerParts,
  { highlight, rename, syncProvider }: ComposerHost,
) {
  const attach = btn(Paperclip, t("Attach a file"), () => pickImages(), "attach");
  const shell = terminal(c, form, q, live);
  const send = btn(
    ArrowUp,
    live ? t("Send to {agent}", { agent: agentName(c) }) : t("Send to demo"),
    () => {
      if (c.queueing || c.loadingImages) return;
      hints?.close();
      if (voice.recording() && send.dataset.mode !== "stop") return voice.finish(true);
      if (shell.active()) return shell.run();
      if (live && localCommand(c, q, input)) return;
      if (working(c)) {
        if (canQueueNow()) return queueMessage(c, q.value.trim(), [...(c.context || [])]);
        return stop(c);
      }
      if (blockReason(c)) return;
      const s = q.value.trim();
      if (!s && !context.hasComments()) return;
      const refs = c.context || [];
      if (live && c.writer) return queueMessage(c, s, [...refs]);
      feed.querySelector(".welcome")?.remove();
      if (!c.q && !c.history && !c.renamed)
        rename(
          c,
          (
            s ||
            refs.find((r) => r.annotation)?.annotation ||
            refs.find((r) => r.kind === "image" || r.upload)?.label ||
            t("Image")
          )
            .replace(/\s+/g, " ")
            .slice(0, 48),
        );
      const a = live
        ? ""
        : t("Demo · The message stayed in this chat. {agent} isn't connected.", { agent: c.model });
      const index = (c.history?.length || 0) / 2;
      (c.sent ??= {})[index] = refs;
      const info = live ? { agent: c.model, pending: true } : c.model;
      const models: (TurnInfo | Agent | null)[] = (c.models ??= []);
      models[index] = info;
      const compact = live && s === "/compact" && !refs.length;
      (c.history ??= []).push(compact ? null : s, a);
      c.context = [];
      q.value = "";
      context.render();
      input();
      renderHistory();
      if (live) run(c, index, s, refs);
      feed.scrollTop = feed.scrollHeight;
      scroll.pinned = true;
      scroll.update();
      q.focus();
    },
    "send",
    "↵",
  );
  bar.append(attach, send);
  const voice = voiceInput(form, bar, q, {
    edited(before, atEnd) {
      if (q.isConnected) {
        input();
        if (atEnd) q.scrollTop = q.scrollHeight;
      } else if ((c.draft || "") === before) {
        // The pane was closed while the last words were being recognized.
        c.draft = q.value;
        save();
        notify(c, "restore");
      }
    },
    changed: () => update(),
    submit: () => {
      if (!send.disabled) send.click();
    },
  });
  const { render: renderOptions, dispose: disposeOptions } = composerOptions(
    c,
    bar,
    send,
    q,
    status,
    update,
    highlight,
  );
  if (live) bar.insertBefore(voice.button, send);

  const pickImages = imageInput(form, q, c, context.add, update);
  const interrupt = btn(Stop, t("Stop answer"), () => stop(c), "interrupt");
  bar.insertBefore(interrupt, send);
  function canQueueNow() {
    return !!(
      (c.model === "Claude" || (connection.queue && c.model === "Codex")) &&
      working(c) &&
      c.session &&
      (q.value.trim() || context.hasComments())
    );
  }
  function update() {
    syncProvider();
    const adding = canQueueNow();
    const idle = backgroundOnly(c);
    interrupt.hidden = !adding || idle;
    const busy = working(c) && !idle && !c.queueing && !adding;
    const reason = idle || busy || adding ? "" : blockReason(c);
    prediction.render((reason as Holder).owner ? t("Write a draft…") : context.placeholder());
    renderOptions(reason);
    const ready = shell.ready();
    if (shell.active()) {
      interrupt.hidden = true;
      if (send.dataset.mode !== "terminal") {
        send.dataset.mode = "terminal";
        send.classList.remove("stopping");
        send.innerHTML = ic(SquareTerminal);
        send.ariaLabel = send.dataset.tip = t("Run in terminal");
        send.dataset.key = "";
      }
      send.disabled = !ready || !!c.queueing || !!c.loadingImages;
      return;
    }
    const queue = (adding && !idle) || !!(live && c.writer && !settingsDiffer(c));
    const mode = busy ? "stop" : queue ? "queue" : "send";
    if (send.dataset.mode !== mode) {
      send.dataset.mode = mode;
      send.classList.toggle("stopping", busy);
      send.innerHTML = ic(busy ? Stop : ArrowUp);
      send.dataset.key = busy ? "" : "↵";
    }
    if (live) {
      send.ariaLabel = busy
        ? t("Stop answer")
        : queue
          ? t("Queue for {agent}", { agent: c.model })
          : t("Send to {agent}", { agent: agentName(c) });
      send.dataset.tip =
        !busy && queue
          ? c.model === "Claude"
            ? t("After Claude's current answer")
            : t("Queue for Codex · Uses the open chat's model and permissions")
          : send.ariaLabel;
    }
    send.disabled =
      !busy &&
      (!!reason ||
        !!c.queueing ||
        !!c.loadingImages ||
        (voice.active() ? !voice.recording() : !q.value.trim() && !context.hasComments()));
  }
  function fit() {
    if (!q.isConnected || !q.clientWidth) return;
    if (!q.value) {
      q.style.removeProperty("height");
      return;
    }
    q.style.height = "auto";
    q.style.height = q.scrollHeight + "px";
  }
  function input() {
    const stay = scroll.atEnd();
    fit();
    if (stay) feed.scrollTop = feed.scrollHeight;
    c.draft = q.value;
    if (q.value.trim()) prepareTurn(c);
    update();
    highlight();
    save();
  }
  q.oninput = input;
  q.onkeydown = (e) => {
    if (
      e.isComposing ||
      shell.keydown(e) ||
      hints?.keydown(e) ||
      tasks.keydown(e) ||
      prediction.keydown(e)
    )
      return;
    if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (voice.active()) {
        if (!e.repeat && voice.recording()) voice.finish();
      } else if (!e.repeat && (shell.active() || !working(c) || canQueueNow())) send.click();
    }
    if (e.key === "Backspace" && !q.value && c.context?.length) {
      e.preventDefault();
      releaseImages([c.context.pop()!]);
      context.render();
    }
  };
  form.onmousedown = (e) => {
    if (e.target === form || e.target === bar) {
      e.preventDefault();
      q.focus();
    }
  };
  return {
    dictate: live ? voice.toggle : null,
    update,
    fit,
    dispose() {
      shell.dispose();
      voice.dispose();
      disposeOptions();
    },
  };
}
