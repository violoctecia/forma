import { t } from "../language.ts";
import { connection } from "../sessions/connection.ts";

// Unknown until the first check, and again before a retry.
let connected: boolean | undefined;
export const statusKnown = () => connected !== undefined;
export function forgetStatus() {
  connected = undefined;
}
export function status(ok = connected) {
  connection.codex = connected = ok;
  const node = document.querySelector<HTMLElement>("footer .status");
  if (!node) return;
  const names = [ok && "Codex", connection.claude && "Claude"].filter(Boolean);
  // The rings next to it name the providers. Only speak up when one is missing.
  node.textContent = !names.length
    ? t("No connection")
    : names.length > 1
      ? ""
      : ok
        ? t("No Claude")
        : t("No Codex");
  node.dataset.tip =
    (ok ? t("Codex via ChatGPT") : t("Codex isn't connected")) +
    " · " +
    (connection.claude ? t("Claude Code via Claude.ai") : t("Claude Code isn't connected"));
  node.classList.toggle("connected", names.length > 0);
}
