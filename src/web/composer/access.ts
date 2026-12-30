import { t } from "../language.ts";
import { renderQuestions } from "./codex-input.ts";
import { el, btn, note } from "../ui/ui.ts";
import { query } from "../sessions/query.ts";
import { notify } from "../sessions/chat-sync.ts";
import { st, save, projectId } from "../state.ts";
import { defaultAccess, validAccess } from "../../shared/access-modes.ts";
import type { AccessMode, Approval, Frame } from "../../shared/types.ts";
import type { Chat } from "../types.ts";

const prompts = new WeakMap<Chat, Map<string, Approval>>();
const scope = (chat: Chat) => chat.projectKey || projectId(chat.project);
export function projectAccess(chat: Chat): AccessMode {
  const mode = st.projectAccess?.[scope(chat)];
  return validAccess(mode) ? mode : defaultAccess;
}
export function accessMode(chat: Chat): AccessMode {
  return validAccess(chat.access) ? chat.access : projectAccess(chat);
}
export function setAccess(chat: Chat, mode: string, project = false) {
  if (mode && !validAccess(mode)) throw Error(t("Unknown access mode"));
  if (project) {
    (st.projectAccess ??= {})[scope(chat)] = mode as AccessMode;
    for (const other of st.chats)
      if (other !== chat && scope(other) === scope(chat)) notify(other, "state");
  } else if (mode) chat.access = mode as AccessMode;
  else delete chat.access;
  save();
}
export function approvalEvent(chat: Chat, data: Frame) {
  if (data.approval) {
    if (!prompts.has(chat)) prompts.set(chat, new Map());
    prompts.get(chat)!.set(data.approval.id, data.approval);
  }
  if (data.approvalClosed) prompts.get(chat)?.delete(data.approvalClosed);
}
export function clearApprovals(chat: Chat) {
  prompts.delete(chat);
}
export function approvalPanel(chat: Chat, status: HTMLElement) {
  const panel = el("permission-panel");
  panel.setAttribute("role", "region");
  panel.ariaLabel = t("Permission request");
  panel.hidden = true;
  status.before(panel);
  let shown: Approval | undefined;
  return () => {
    const list = prompts.get(chat);
    const item = list?.values().next().value;
    panel.hidden = !item;
    if (item === shown) return;
    shown = item;
    panel.replaceChildren();
    if (!item) {
      delete panel.dataset.request;
      return;
    }
    panel.dataset.request = item.id;
    panel.classList.toggle("codex-input", !!item.questions);
    if (item.questions) return renderQuestions(panel, item);
    panel.ariaLabel = t("Permission request");
    const title = el("", "", "strong"),
      detail = el("", "", "pre");
    title.textContent = item.title!;
    detail.textContent = item.detail!;
    const actions = el("permission-actions");
    for (const allow of [false, true]) {
      const label = allow ? t("Allow") : t("Deny");
      const button = btn(null, label, async () => {
        for (const b of actions.children as HTMLCollectionOf<HTMLButtonElement>) b.disabled = true;
        try {
          await query({ action: "approval", id: item.id, allow });
        } catch {
          if (shown !== item) return;
          note(t("Could not confirm the decision. Check the request."), false);
          for (const b of actions.children as HTMLCollectionOf<HTMLButtonElement>)
            b.disabled = false;
        }
      });
      button.textContent = label;
      actions.append(button);
    }
    panel.append(title, detail, actions);
  };
}
