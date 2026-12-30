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
    ? "Нет связи"
    : names.length > 1
      ? ""
      : ok
        ? "Нет Claude"
        : "Нет Codex";
  node.dataset.tip =
    (ok ? "Codex через ChatGPT" : "Codex не подключён") +
    " · " +
    (connection.claude ? "Claude Code через Claude.ai" : "Claude Code не подключён");
  node.classList.toggle("connected", names.length > 0);
}
