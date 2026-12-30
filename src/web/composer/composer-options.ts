import { approvalPanel } from "./access.ts";
import { queueBar } from "./queue-bar.ts";
import { sessionNotice } from "../chat/session-notice.ts";
import { modelPicker } from "./model-picker.ts";
import { btn, el } from "../ui/ui.ts";
import { agentName, connection, settingsDiffer, type blockReason } from "../sessions/connection.ts";
import { working } from "../sessions/chat-sync.ts";
import type { Chat } from "../types.ts";
import { contextMeter } from "./context-meter.ts";
import "./composer-options.css";

export function composerOptions(
  c: Chat,
  bar: HTMLElement,
  send: HTMLElement,
  q: HTMLTextAreaElement,
  status: HTMLElement,
  update: () => void,
  highlight: () => void,
) {
  const renderApproval = approvalPanel(c, status);
  const picker = modelPicker(c, q, update, highlight);
  const context = contextMeter(c, q);
  const notice = sessionNotice(c, q.parentElement!);
  const queue = queueBar(c, q.parentElement!);
  bar.insertBefore(context.node, send);
  bar.insertBefore(picker.button, send);
  function render(reason: ReturnType<typeof blockReason>) {
    renderApproval();
    picker.render();
    context.render();
    const lines: (Node | string)[] = [];
    queue.render();
    notice(reason);
    if (
      c.writer &&
      settingsDiffer(c) &&
      c.canSend &&
      c.rev &&
      !c.syncError &&
      !working(c) &&
      connection.codex
    ) {
      const row = el("writer-note");
      row.append("У открытого чата свои настройки. Чтобы поставить сообщение в очередь, верни их.");
      const reset = btn(null, "Вернуть настройки чата", () => picker.reset());
      reset.append("Вернуть настройки");
      row.append(reset);
      lines.push(row);
    } else if (reason) {
      if (typeof reason === "string") lines.push(reason);
    } else if (
      c.interrupted &&
      !working(c) &&
      !c.busy &&
      !c.models?.at(-1)?.work?.steps?.some((s) => s.kind === "notice")
    )
      lines.push(agentName(c) + " не завершил ответ. Сообщение сохранено в истории.");
    if (c.queueing) lines.push("Передаю в очередь Codex…");
    if (c.loadingImages) lines.push("Добавляю изображение…");
    if (lines.length || status.hasChildNodes()) status.replaceChildren(...lines);
  }
  return {
    render,
    dispose() {
      context.dispose();
      queue.dispose();
      picker.dispose();
    },
  };
}
