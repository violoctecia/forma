import { t } from "../language.ts";
import { ChevronDown, SquareTerminal, Layers } from "../ui/icons.ts";
import { btn, el, ic, note } from "../ui/ui.ts";
import { query } from "../sessions/query.ts";
import type { blockReason } from "../sessions/connection.ts";
import { sync } from "../sessions/chat-sync.ts";
import type { Chat } from "../types.ts";
import "./session-notice.css";

// Keep the disclosure mounted across keystrokes and history refreshes.
type Reason = ReturnType<typeof blockReason>;
// Another window that holds the chat. A plain text reason names nobody.
export type Holder = Partial<Exclude<Reason, string>>;
export function sessionNotice(chat: Chat, form: HTMLElement) {
  const notice = el("session-notice", "", "details");
  const summary = el("", "", "summary");
  const label = el("session-label", "", "span");
  const help = el("session-help", "", "span");
  const description = el("session-instructions");
  label.setAttribute("role", "status");
  summary.append(label, help, el("session-chevron", ic(ChevronDown, 14), "span"));
  notice.append(summary, description);
  notice.hidden = true;
  form.before(notice);

  // Closing the terminal is the only way to continue: two Claudes in one chat
  // would split its history.
  let waiting = false,
    closing = false;
  const take = btn(
    null,
    "",
    () => {
      if (previous.busy) {
        waiting = !waiting;
        return caption();
      }
      takeOver();
    },
    "session-take",
  );
  delete take.dataset.tip;
  function caption() {
    take.disabled = closing;
    take.textContent = closing
      ? t("Closing…")
      : waiting
        ? t("Waiting for the answer · Cancel")
        : previous.busy
          ? t("Continue after the answer")
          : t("Close and continue");
    take.ariaLabel = take.textContent;
  }
  async function takeOver() {
    waiting = false;
    closing = true;
    caption();
    try {
      await query({ action: "take-over", id: chat.session });
      await sync(chat);
      // The first read may have started before the terminal closed.
      if (chat.interactive) await sync(chat);
      form.querySelector("textarea")?.focus({ preventScroll: true });
    } catch (error) {
      note((error as Error).message, false);
    } finally {
      closing = false;
      caption();
    }
  }

  let previous: Holder = {};
  return (reason: Reason) => {
    const { owner, busy } = reason as Holder;
    if (owner === previous.owner && busy === previous.busy) return;
    const background = owner === "background";
    if (previous.owner !== owner) notice.open = waiting = false;
    previous = reason as Holder;
    notice.hidden = !owner;
    if (!owner) return;

    const title = background
      ? t("Claude Code is running in the background")
      : busy
        ? t("Claude Code is answering in the terminal")
        : t("The chat is open in the terminal");
    label.replaceChildren(
      el("session-icon", ic(background ? Layers : SquareTerminal, 15), "span"),
      title,
    );
    help.textContent = background ? t("How to continue?") : t("Continue here");
    summary.ariaLabel = title + ". " + help.textContent;
    if (background) {
      // The command stands in the middle of the sentence, in its own element.
      const [before, after] = t(
        "Open the background Claude Code session and type {command}. The chat history will be kept.",
      ).split("{command}");
      return description.replaceChildren(
        busy ? t("Wait for the work to finish.") + " " : "",
        before,
        el("", "/stop", "code"),
        after,
      );
    }
    // Keep the button mounted, or it would lose focus when the answer ends.
    if (!take.isConnected)
      description.replaceChildren(
        t(
          "Claude Code in the terminal will close and the history will be kept. Unsent text there will be lost.",
        ),
        take,
      );
    if (waiting && !busy) return void takeOver();
    caption();
  };
}
