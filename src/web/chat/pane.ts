import { t } from "../language.ts";
import type {
  DockviewGroupPanel,
  DockviewPanelApi,
  GroupPanelPartInitParameters,
  IContentRenderer,
  PanelUpdateEvent,
  SerializedDockview,
} from "dockview-core";
import type { Agent } from "../../shared/types.ts";
import type { Chat } from "../types.ts";
import { Pencil, X } from "../ui/icons.ts";
import { btn, el, ic, logo, clearTip } from "../ui/ui.ts";
import { get } from "../state.ts";
import { conversation, type ConversationHost } from "./conversation.ts";

type GridNode = SerializedDockview["grid"]["root"];
type GridLeaf = Exclude<GridNode["data"], GridNode[]>;

// Keep the saved split tree (including sizes and focus). Earlier builds stored
// a stack of chat IDs in each leaf. The chat records live separately in st.chats.
export function singleChatLayout(saved: SerializedDockview) {
  const layout = structuredClone(saved);
  const panels: SerializedDockview["panels"] = {};
  const visit = (node: GridNode): void => {
    if (node.type === "branch") return (node.data as GridNode[]).forEach(visit);
    const group = node.data as GridLeaf;
    const id = [group.activeView, ...group.views].find((key) => {
      const v = layout.panels[key!];
      return v && group.views.includes(key!) && get(v.params?.chatId ?? v.id);
    });
    if (!id) throw new Error("No chat in saved pane");
    const view = layout.panels[id];
    const c = get(view.params?.chatId ?? view.id)!;
    group.views = [id];
    group.activeView = id;
    group.hideHeader = true;
    delete group.tabGroups;
    delete view.tabComponent;
    view.params = { chatId: c.id };
    view.title = c.title;
    panels[id] = view;
  };
  visit(layout.grid.root);
  layout.panels = panels;
  return layout;
}

// One persistent Dockview panel per split. Switching conversations changes
// only its content and leaves the surrounding panes and sash positions alone.
export interface PaneHost extends Omit<ConversationHost, "syncProvider"> {
  beginDrag: (event: DragEvent, chat: Chat) => void;
  maximize: (group: DockviewGroupPanel) => void;
  closePane: (panel: DockviewPanelApi) => void;
}
export function createPane({
  show,
  highlight,
  rename,
  beginDrag,
  maximize,
  closePane,
}: PaneHost): IContentRenderer {
  const element = el("chat");
  const heading = el("pane-heading", "", "header");
  const title = el("pane-title", "", "h2");
  const provider = el("pane-provider", "", "span");
  provider.setAttribute("role", "img");
  const label = el("title-text", "", "span");
  const name = btn(null, t("Rename chat"), edit, "title-action");
  name.append(label, el("title-pencil", ic(Pencil, 13), "span"));
  name.draggable = true;
  const field = el("title-edit", "", "input");
  field.type = "text";
  field.maxLength = 60;
  field.autocomplete = "off";
  field.setAttribute("aria-label", t("Chat name"));
  field.hidden = true;
  const close = btn(X, t("Close pane"), () => closePane(panel), "close-pane");
  title.append(provider, name, field);
  heading.append(title, close);
  let panel: DockviewPanelApi,
    current: Chat,
    cleanup: (() => void) | undefined,
    listener: { dispose: () => void } | undefined,
    editing: Chat | null | undefined,
    firstClick: boolean | undefined;
  let shownProvider: Agent | undefined;
  function syncProvider() {
    if (current.model === shownProvider) return;
    shownProvider = current.model;
    provider.innerHTML = logo(shownProvider);
    provider.ariaLabel = shownProvider === "Claude" ? "Claude" : "ChatGPT";
  }
  function syncTitle() {
    label.textContent = current.title;
    name.ariaLabel = t("Rename chat “{title}”", { title: current.title });
    name.dataset.tip = t("Rename chat");
    element.setAttribute("aria-label", current.title);
  }
  function edit(e: MouseEvent) {
    if (editing || e.detail > 1) return;
    clearTip();
    panel.setActive();
    editing = current;
    firstClick = e.detail === 1;
    field.value = current.title;
    name.hidden = true;
    field.hidden = false;
    title.classList.add("editing");
    field.focus({ preventScroll: true });
    field.select();
  }
  function finish(commit: boolean, focus = false) {
    if (!editing) return;
    const chat = editing;
    const value = field.value.trim();
    editing = null;
    firstClick = false;
    name.hidden = false;
    field.hidden = true;
    title.classList.remove("editing");
    if (commit && value && value !== chat.title) {
      chat.renamed = true;
      rename(chat, value);
    }
    if (focus) name.focus({ preventScroll: true });
  }
  field.onblur = () => finish(true);
  field.oninput = () => {
    firstClick = false;
  };
  field.onkeydown = (e) => {
    e.stopPropagation();
    firstClick = false;
    if (e.isComposing) return;
    if (e.key === "Escape" || e.key === "Enter") {
      e.preventDefault();
      finish(e.key === "Enter", true);
    }
  };
  // Expanding on mousedown can move the header under the pointer and cause
  // a second zoom on mouseup. Wait for Chrome to complete the double click.
  field.onmousedown = (e) => {
    if (e.detail !== 2 || e.button !== 0) firstClick = false;
  };
  field.ondblclick = (e) => {
    if (!firstClick || !element.closest("#dock.split")) return;
    e.preventDefault();
    finish(false);
    maximize(panel.group);
  };
  name.onpointerenter = () => {
    name.dataset.tip =
      label.scrollWidth > label.clientWidth
        ? t("{title} · Rename", { title: current.title })
        : t("Rename chat");
  };
  name.ondragstart = (e) => beginDrag(e, current);
  heading.ondblclick = (e) => {
    if (e.target === heading) maximize(panel.group);
  };
  function display({ params }: PanelUpdateEvent) {
    const chat = get(params.chatId)!;
    if (current === chat) return;
    finish(true);
    cleanup?.();
    current = chat;
    syncTitle();
    element.replaceChildren(heading);
    cleanup = conversation(chat, element, { show, highlight, rename, syncProvider });
  }
  return {
    element,
    init(p: GroupPanelPartInitParameters) {
      panel = p.api;
      listener = panel.onDidTitleChange(syncTitle);
      display(p);
    },
    update: display,
    dispose() {
      listener?.dispose();
      cleanup?.();
      element.remove();
    },
  };
}
