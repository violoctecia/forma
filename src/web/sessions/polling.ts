import { refreshCatalog } from "./catalog.ts";
import { notify, sync, views } from "./chat-sync.ts";
import { connection } from "./connection.ts";
import { query } from "./query.ts";

let onStatus: ((ok?: boolean) => void) | undefined;
export function startSync(status: (ok?: boolean) => void) {
  if (connection.enabled) return;
  connection.enabled = true;
  onStatus = status;
  const refreshAccount = () =>
    query({ action: "credentials" })
      .then((data) => {
        connection.accounts = true;
        connection.claude = data.claude;
        connection.claudePicker = data.claudePicker;
        connection.queue = data.queue;
        if (data.models?.length) connection.models = data.models;
        if (data.limits) connection.limits = data.limits;
        onStatus?.(data.codex);
        for (const chat of views.keys()) notify(chat, "state");
      })
      .catch(() => {});
  refreshAccount();
  setInterval(() => {
    if (!document.hidden) refreshAccount();
  }, 60000);
  refreshCatalog();
  const update = () => {
    for (const chat of views.keys()) if (chat.session) sync(chat);
  };
  setInterval(() => {
    if (!document.hidden) update();
  }, 1500);
  setInterval(() => {
    if (!document.hidden) refreshCatalog();
  }, 23000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      update();
      refreshCatalog();
    }
  });
  window.addEventListener("focus", update);
}
