import { working, notify } from "../sessions/chat-sync.ts";
import type { Agent } from "../../shared/types.ts";
import type { Chat, TurnInfo } from "../types.ts";
import "./prompt-hint.css";

// The text and the answer it follows arrive after the turn ends.
interface Offer {
  agent: Agent;
  session?: string;
  id?: string;
  text?: string;
}
const options = new Map<Agent, boolean>();
const offers = new WeakMap<Chat, Offer>();
const key = (agent: Agent) => "forma.next-prompt." + agent;
function load(agent: Agent) {
  let value;
  try {
    value = localStorage.getItem(key(agent));
  } catch {}
  options.set(agent, value == null ? agent === "Claude" : value === "true");
}

export function promptSettings(panel: HTMLElement) {
  const section = document.createElement("section");
  section.className = "prompt-settings";
  section.innerHTML =
    "<strong>Подсказки следующего сообщения</strong><small>Дополнительные запросы расходуют лимит подписки.</small>";
  for (const agent of ["Claude", "Codex"] as const) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    const sync = () => {
      load(agent);
      input.checked = options.get(agent)!;
    };
    sync();
    input.onchange = () => {
      options.set(agent, input.checked);
      try {
        localStorage.setItem(key(agent), String(input.checked));
      } catch {}
      window.dispatchEvent(new Event("forma-prompt-setting"));
    };
    window.addEventListener("storage", (event) => {
      if (!event.key || event.key === key(agent)) {
        sync();
        window.dispatchEvent(new Event("forma-prompt-setting"));
      }
    });
    label.append(agent === "Claude" ? "Claude Code" : agent, input);
    section.append(label);
  }
  panel.append(section);
}

// One suggestion per native session, scoped to the current browser tab.
const cacheKey = (chat: Chat) => "forma.hint.v1." + chat.model + "." + chat.session;
function forget(chat: Chat) {
  offers.delete(chat);
  if (!chat.session) return;
  try {
    sessionStorage.removeItem(cacheKey(chat));
  } catch {}
}

function restore(chat: Chat): Offer | undefined {
  if (!chat.session || !chat.models?.length || !options.get(chat.model)) return;
  try {
    const saved: Pick<Offer, "id" | "text"> | null = JSON.parse(
      sessionStorage.getItem(cacheKey(chat))!,
    );
    if (!saved?.id || typeof saved.text !== "string") return;
    const offer = { ...saved, agent: chat.model, session: chat.session };
    offers.set(chat, offer);
    return offer;
  } catch {}
}

export function beginPrediction(chat: Chat, enabled: boolean) {
  forget(chat);
  if (!enabled || !options.get(chat.model)) return null;
  const offer: Offer = { agent: chat.model };
  offers.set(chat, offer);
  return (text: string | undefined, info: TurnInfo) => {
    if (
      offers.get(chat) !== offer ||
      !options.get(chat.model) ||
      !text ||
      chat.draft ||
      chat.context?.length
    )
      return;
    const id = info.turnId || info.messageId;
    if (!id) return;
    Object.assign(offer, { text, id, session: chat.session });
    if (chat.session) {
      try {
        sessionStorage.setItem(cacheKey(chat), JSON.stringify({ id, text }));
      } catch {}
    }
    if (!working(chat)) notify(chat, "state");
  };
}

export function promptHint(chat: Chat, input: HTMLTextAreaElement) {
  const hint = document.createElement("div");
  hint.className = "prompt-hint";
  hint.hidden = true;
  hint.innerHTML =
    '<div><span></span><button type="button" tabindex="-1" aria-label="Вставить подсказку">Tab</button></div>';
  input.before(hint);
  const text = hint.querySelector("span")!;
  const tab = hint.querySelector("button")!;
  let fallback = input.placeholder;
  function dismiss() {
    forget(chat);
    hint.hidden = true;
    input.placeholder = fallback;
    input.removeAttribute("aria-description");
  }
  function current() {
    const offer = offers.get(chat) ?? restore(chat);
    if (!offer?.text || working(chat) || chat.busy || chat.syncError) return null;
    const last = chat.models?.at(-1);
    if (
      offer.agent !== chat.model ||
      !options.get(chat.model) ||
      offer.session !== chat.session ||
      (last?.turnId !== offer.id && last?.messageId !== offer.id)
    ) {
      dismiss();
      return null;
    }
    if (input.value || chat.context?.length || chat.queueing || chat.loadingImages || !chat.canSend)
      return null;
    return offer.text;
  }
  function render(placeholder = fallback) {
    fallback = placeholder;
    const value = current();
    hint.hidden = !value;
    const prompt = value ? "" : fallback;
    if (input.placeholder !== prompt) input.placeholder = prompt;
    if (value) {
      text.textContent = value;
      input.setAttribute("aria-description", value + " — Tab, чтобы вставить");
    } else input.removeAttribute("aria-description");
  }
  function accept() {
    const value = current();
    if (!value) return;
    dismiss();
    input.focus({ preventScroll: true });
    input.setRangeText(value, 0, 0, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  tab.onmousedown = (e) => e.preventDefault();
  tab.onclick = accept;
  function keydown(e: KeyboardEvent) {
    if (
      hint.hidden ||
      e.shiftKey ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.keyCode === 229 ||
      !current()
    )
      return false;
    if (!["Tab", "ArrowRight", "Escape"].includes(e.key)) return false;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") dismiss();
    else accept();
    return true;
  }
  const refresh = () => render();
  window.addEventListener("forma-prompt-setting", refresh);
  return {
    render,
    keydown,
    dispose: () => window.removeEventListener("forma-prompt-setting", refresh),
  };
}
