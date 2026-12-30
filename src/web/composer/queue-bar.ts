import { t } from "../language.ts";
import {
  CornerDownRight,
  ListEnd,
  Trash2,
  Ellipsis,
  ArrowUp,
  ArrowDown,
  Pencil,
  Image,
  ExternalLink,
  Play,
} from "../ui/icons.ts";
import { el, btn, dlg, menu, modal, note, ic, closeMenu } from "../ui/ui.ts";
import { live } from "../sessions/query.ts";
import { connection } from "../sessions/connection.ts";
import { working } from "../sessions/chat-sync.ts";
import { queueState, refreshQueue, followups, storeFollowups } from "../chat/queue-client.ts";
import { startQueued, sendFollowup } from "../chat/turn.ts";
import type { QueueItem } from "../../shared/types.ts";
import type { Chat } from "../types.ts";
import "./queue-bar.css";

// A Claude entry lives in this tab, a Codex entry in its native queue.
type Row = QueueItem & { local?: boolean };

export function queueBar(chat: Chat, form: HTMLElement) {
  const bar = el("queue-bar");
  bar.ariaLabel = t("Codex queue");
  bar.setAttribute("role", "region");
  form.before(bar);
  const state = queueState(chat);
  let last: ReturnType<typeof setTimeout> | undefined,
    current: string | undefined,
    disposed: boolean | undefined,
    signature: string | undefined,
    idle = 0;
  function poll() {
    if (
      !disposed &&
      !document.hidden &&
      !chat.queueing &&
      (chat.writer ||
        chat.busy ||
        working(chat) ||
        chat.queued ||
        state.items?.length ||
        ++idle % 5 === 0)
    )
      refreshQueue(chat);
  }
  const timer = live && setInterval(poll, 1800);

  async function change(op: string, item: Row, version?: string, text?: string) {
    if (item.local) {
      const list = followups(chat);
      const i = list.findIndex((x) => x.id === item.id);
      if (i < 0 || list[i].text !== item.text) return false;
      if (op === "delete") list.splice(i, 1);
      else if (op === "edit") list[i].text = text!;
      else if (op === "up" || op === "down") {
        const j = i + (op === "up" ? -1 : 1);
        if (!list[j]) return false;
        [list[i], list[j]] = [list[j], list[i]];
      } else return false;
      storeFollowups(chat, list);
      return true;
    }
    if (state.mutating || chat.queueing) return false;
    if (op === "steer") state.local?.delete(item.id);
    bar.inert = true;
    try {
      const result = await refreshQueue(chat, {
        op,
        key: item.key,
        version,
        turn: state.turn,
        text,
      });
      if (!result) return false;
      if (op === "steer" && !result.items.some((x) => x.id === item.id))
        note(t("Steering message sent"));
      return true;
    } catch (err) {
      note((err as Error).message, false);
      await refreshQueue(chat);
      return false;
    } finally {
      bar.inert = false;
    }
  }

  function edit(item: Row, version?: string) {
    modal(t("Queued message"), "queue-dialog");
    const field = el("", "", "textarea");
    field.ariaLabel = t("Queued text");
    field.value = item.text!;
    field.readOnly = !item.editable;
    const save = btn(null, t("Save"), async () => {
      save.disabled = true;
      if (await change("edit", item, version, field.value)) {
        if (dlg.contains(field)) dlg.close();
      } else save.disabled = false;
    });
    save.textContent = t("Save");
    const update = () => (save.disabled = !field.value.trim() || field.value === item.text);
    field.oninput = update;
    field.onkeydown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && item.editable) save.click();
    };
    update();
    dlg.append(field);
    if (item.images)
      dlg.append(el("queue-info", t("Attachments · {count}", { count: item.images })));
    if (item.editable) dlg.append(save);
    field.focus();
  }

  function render() {
    if (disposed) return;
    const session = chat.model === "Codex" && chat.session;
    if (session && connection.queue && session !== current && (chat.rev || working(chat))) {
      current = session;
      refreshQueue(chat);
    }
    bar.ariaLabel = session ? t("Codex queue") : t("Claude queue");
    const items: Row[] = session
      ? (state.items ?? chat.queued ?? [])
      : followups(chat).map((x) => ({
          ...x,
          local: true,
          key: x.id,
          preview: x.text || x.refs[0]?.label || t("Quote"),
          editable: true,
          images: x.refs.filter((r) => r.kind === "image").length,
        }));
    const sig = JSON.stringify([
      state.version,
      state.canSteer,
      state.turn,
      state.failed,
      chat.busy,
      chat.writer,
      working(chat),
      items.map((x) => [x.id, x.steering, x.delivered, x.preview]),
    ]);
    if (sig === signature) return;
    signature = sig;
    if (bar.querySelector(".pressed")) closeMenu();
    const nodes = items.map((item, index) => {
      const version = state.version;
      const row = el("queued-note", ic(ListEnd, 15));
      row.dataset.id = item.id;
      const preview = btn(null, t("Queued message"), () => edit(item, version), "queue-preview");
      preview.textContent = item.preview;
      preview.disabled = !item.key;
      preview.dataset.tip = item.preview.slice(0, 220);
      if (item.images) preview.insertAdjacentHTML("afterbegin", ic(Image, 14));
      row.append(preview);
      if (!item.key) return row;
      if (item.steering || item.delivered) {
        preview.disabled = true;
        row.append(el("queue-receipt", item.delivered ? t("In history") : t("Waiting for Codex")));
        if (item.delivered)
          row.append(
            btn(Trash2, t("Remove the copy from the queue"), () => change("delete", item, version)),
          );
        return row;
      }
      if (state.canSteer) {
        const steer = btn(
          CornerDownRight,
          t("Steer"),
          () => change("steer", item, version),
          "queue-steer",
        );
        steer.append(el("", t("Steer"), "span"));
        row.append(steer);
      } else if (chat.writer) {
        const link = el(
          "queue-steer",
          ic(ExternalLink, 14) + "<span>" + t("In Codex") + "</span>",
          "a",
        );
        link.href = "codex://threads/" + (session as string).slice(6);
        link.ariaLabel = link.dataset.tip = t("Steer in the open Codex chat");
        row.append(link);
      } else if (!chat.busy && !working(chat) && !index) {
        row.append(
          btn(Play, t("Send now"), () =>
            item.local ? sendFollowup(chat) : startQueued(chat, item),
          ),
        );
      }
      const trash = btn(Trash2, t("Remove from queue"), () => change("delete", item, version));
      const more = btn(Ellipsis, t("Message actions"), () => {
        const actions = [
          {
            text: item.editable ? t("Edit") : t("View"),
            icon: Pencil,
            run: () => edit(item, version),
          },
        ];
        if (index)
          actions.push({
            text: t("Move up"),
            icon: ArrowUp,
            run: () => change("up", item, version),
          });
        if (index + 1 < items.length)
          actions.push({
            text: t("Move down"),
            icon: ArrowDown,
            run: () => change("down", item, version),
          });
        menu(more, actions, { above: true, end: true, cls: "queue-menu" });
      });
      row.append(trash, more);
      return row;
    });
    if (state.failed && nodes.length)
      nodes.push(el("queue-warning", t("Could not update the queue")));
    if (nodes.length) bar.replaceChildren(...nodes);
    bar.classList.toggle("open", !!nodes.length);
    bar.inert = !nodes.length;
    clearTimeout(last);
    if (!nodes.length) last = setTimeout(() => bar.replaceChildren(), 200);
  }
  return {
    render,
    dispose() {
      disposed = true;
      clearTimeout(last);
      clearInterval(timer as ReturnType<typeof setInterval>);
    },
  };
}
