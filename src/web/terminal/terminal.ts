import { parseAnswer, t } from "../language.ts";
import { SquareTerminal, Stop, X } from "../ui/icons.ts";
import { el, btn, ic, note } from "../ui/ui.ts";
import "./terminal.css";
import type { Chat } from "../types.ts";

// The server first names the folder, then sends output and the exit code.
interface TerminalEvent {
  cwd?: string;
  output?: string;
  code?: number | null;
  signal?: string | null;
  stopped?: string;
}

function lineEditing(q: HTMLTextAreaElement) {
  let killed = "";
  return (e: KeyboardEvent) => {
    if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
    const key = e.code;
    if (!["KeyW", "KeyU", "KeyK", "KeyY", "KeyA", "KeyE"].includes(key)) return false;
    // Leave Ctrl+A to Select All on Windows/Linux.
    if (key === "KeyA" && !navigator.platform.includes("Mac")) return false;
    e.preventDefault();
    e.stopPropagation();
    const s = q.value,
      a = q.selectionStart,
      b = q.selectionEnd;
    const start = s.slice(0, a).lastIndexOf("\n") + 1;
    const end = s.indexOf("\n", b) < 0 ? s.length : s.indexOf("\n", b);
    if (key === "KeyA" || key === "KeyE") {
      const pos = key === "KeyA" ? start : end;
      q.setSelectionRange(pos, pos);
      return true;
    }
    if (key === "KeyY") {
      if (killed) document.execCommand("insertText", false, killed);
      return true;
    }
    let from = a,
      to = b;
    if (a === b) {
      if (key === "KeyW") {
        while (from && /\s/u.test(s[from - 1])) from--;
        while (from && !/\s/u.test(s[from - 1])) from--;
      }
      if (key === "KeyU") from = start;
      if (key === "KeyK") to = end === b ? Math.min(b + 1, s.length) : end;
    }
    if (from < to) {
      killed = s.slice(from, to);
      q.setSelectionRange(from, to);
      document.execCommand("delete");
    }
    return true;
  };
}

export function terminal(c: Chat, form: HTMLElement, q: HTMLTextAreaElement, live: boolean) {
  const edit = lineEditing(q);
  const panel = el("command-panel"),
    header = el("command-heading", ic(SquareTerminal, 15));
  const name = el("command-name"),
    status = el("command-status");
  const output = el("command-output", "", "pre");
  const cancel = btn(Stop, t("Stop the command"), () => controller?.abort());
  const close = btn(X, t("Close the output"), () => {
    output.textContent = "";
    name.textContent = "";
    panel.hidden = true;
    q.focus();
  });
  header.append(name, status, cancel, close);
  panel.append(header, output);
  panel.hidden = true;
  form.before(panel);
  const mode = el("command-mode", ic(SquareTerminal, 14) + t("Terminal · local"));
  mode.hidden = true;
  q.before(mode);
  const active = () => live && /^!(?!\[)/.test(q.value);
  let controller: AbortController | null | undefined,
    typed = false;
  q.addEventListener("input", (e) => {
    if (!active()) typed = false;
    else if (e.inputType === "insertText" && e.data === "!" && q.selectionStart === 1) typed = true;
    else if (["insertFromPaste", "insertFromDrop"].includes(e.inputType)) typed = false;
  });
  function ready() {
    mode.hidden = !active();
    if (!mode.hidden) {
      mode.dataset.tip = typed
        ? t("Enter to run · Ctrl+C to stop")
        : t("Check the command and press the run button");
      mode.lastChild!.textContent = controller
        ? t("The command is still running")
        : q.value.length > 32769
          ? t("The command is too long")
          : typed
            ? t("Terminal · local")
            : t("Terminal · run with the button");
    }
    return !controller && !!q.value.slice(1).trim() && q.value.length <= 32769;
  }
  async function run() {
    if (!ready() || !active()) return;
    const command = q.value.slice(1).trim();
    controller = new AbortController();
    panel.hidden = cancel.hidden = false;
    close.hidden = true;
    name.textContent = command;
    delete name.dataset.tip;
    status.textContent = t("Starting…");
    output.textContent = "";
    q.value = "";
    q.dispatchEvent(new Event("input"));
    q.focus();
    try {
      const response = await fetch("/__forma/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forma": "1" },
        body: JSON.stringify({
          action: "terminal",
          session: c.session,
          projectKey: c.projectKey,
          command,
        }),
        signal: controller.signal,
      });
      if (!response.ok)
        throw Error(
          response.status === 403
            ? t("The project folder is unavailable")
            : t("Could not start the command"),
        );
      let pending = "",
        done = false;
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      for (let part; !(part = await reader.read()).done;) {
        const lines = (pending + part.value).split("\n");
        pending = lines.pop()!;
        for (const line of lines) {
          const event: TerminalEvent = parseAnswer(line);
          if (event.cwd) {
            name.dataset.tip = event.cwd;
            status.textContent = t("Running");
          }
          if (event.output) {
            const follow = output.scrollHeight - output.clientHeight - output.scrollTop < 20;
            output.append(event.output);
            if (follow) output.scrollTop = output.scrollHeight;
          }
          if ("code" in event) {
            done = true;
            status.textContent =
              event.stopped ||
              event.signal ||
              (event.code === 0 ? t("Done") : t("Exit code {code}", { code: event.code }));
          }
        }
      }
      if (!done) throw Error(t("The command ended without a status"));
    } catch (error) {
      status.textContent = controller.signal.aborted ? t("Stopped") : (error as Error).message;
    } finally {
      controller = null;
      cancel.hidden = true;
      close.hidden = false;
      if (q.isConnected) q.dispatchEvent(new Event("input"));
    }
  }
  function keydown(e: KeyboardEvent) {
    if (edit(e)) return true;
    if (
      controller &&
      e.ctrlKey &&
      e.code === "KeyC" &&
      q.selectionStart === q.selectionEnd &&
      !window.getSelection()!.toString()
    ) {
      e.preventDefault();
      controller.abort();
      return true;
    }
    if (!active()) return false;
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.altKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      (!typed || e.repeat)
    ) {
      e.preventDefault();
      if (!e.repeat) note(t("Check the command and press the run button"), false);
      return true;
    }
    return false;
  }
  return { active, ready, run, keydown, dispose: () => controller?.abort() };
}
