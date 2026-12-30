import { t } from "../language.ts";
import type { Limit, ModelInfo } from "../../shared/types.ts";
import type { Chat } from "../types.ts";
import { live } from "./query.ts";

// What the signed-in agents offer, and whether a chat can use it right now.
export const connection: {
  enabled: boolean;
  // The server has said who is signed in.
  accounts?: boolean;
  claude: boolean;
  codex?: boolean;
  claudePicker?: boolean;
  queue?: boolean;
  models?: ModelInfo[];
  limits?: Limit[];
} = { enabled: false, claude: false, codex: false };

export const effortNames: Record<string, string> = {
  none: t("No reasoning"),
  minimal: t("Minimal"),
  low: t("Low"),
  medium: t("Medium"),
  high: t("High"),
  xhigh: t("Extra high"),
  max: t("Max"),
  ultra: t("Ultra"),
  persistent: t("Persistent"),
};
export const agentName = (chat: Chat) => (chat.model === "Claude" ? "Claude Code" : "Codex");
export const displayModel = (name?: string) => name?.replace(/^gpt-/, "GPT-");

export function nativeSpeed(chat: Chat) {
  const tier =
    chat.nativeTier !== undefined
      ? chat.nativeTier
      : connection.models?.find((m) => m.id === chat.nativeModel)?.tier;
  return tier === "priority" ? "priority" : "default";
}
// The owner of a shared thread sets the model. Returning to the exact
// effective settings must unlock the queue, including a native fast tier.
export function settingsDiffer(chat: Chat, settings = chat.settings) {
  if (!settings || chat.model !== "Codex") return false;
  return (
    settings.model !== chat.nativeModel ||
    settings.effort !== chat.nativeEffort ||
    (settings.serviceTier != null && settings.serviceTier !== nativeSpeed(chat))
  );
}
export function contextUsage(chat: Chat) {
  const { usage, settings } = chat;
  if (!usage) return;
  if (chat.model === "Claude") {
    const next = chat.claudeSettings?.model;
    return next && chat.nativeModel && next !== chat.nativeModel ? undefined : usage;
  }
  if (chat.model !== "Codex") return usage;
  // Changing just the effort preserves the tokenizer and the context size.
  const next = settings?.model || chat.nativeModel;
  if (next && (usage.model || chat.nativeModel) && next !== (usage.model || chat.nativeModel))
    return;
  if (settings?.serviceTier && settings.serviceTier !== nativeSpeed(chat)) return;
  return usage;
}

export function blockReason(
  chat: Chat,
): string | { owner: "background" | "terminal"; busy?: boolean } {
  if (!live) return "";
  if (chat.session) {
    if (chat.syncError) return t("History unavailable · Reconnecting");
    if (!chat.rev) return t("Loading history…");
    // An attached background session survives /exit. Give it precedence
    // over the interactive terminal when both are reported for this chat.
    if (chat.background) return { owner: "background", busy: chat.busy };
    if (chat.interactive) return { owner: "terminal", busy: chat.busy };
    if (chat.writer && settingsDiffer(chat)) return t("The open chat has its own settings");
    if (chat.busy && !chat.writer)
      return t("{agent} is answering in another window", { agent: agentName(chat) });
    if (!chat.canSend) return t("Read-only · Project unavailable");
  }
  if (connection.enabled && chat.model === "Claude" && !connection.claude)
    return t("Sign in to Claude Code");
  if (connection.enabled && chat.model === "Codex" && !connection.codex)
    return t("Sign in to Codex");
  return "";
}
