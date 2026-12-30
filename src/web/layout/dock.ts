import { t } from "../language.ts";
import type {
  Direction,
  DockviewApi,
  DockviewGroupPanel,
  DockviewPanelApi,
  IDockviewPanel,
  Position,
} from "dockview-core";
import { createPane, singleChatLayout, type PaneHost } from "../chat/pane.ts";
import { get, save, st } from "../state.ts";
import type { Chat } from "../types.ts";
import { $, el, esc, logo, note } from "../ui/ui.ts";

declare global {
  interface Window {
    // Loaded by a script tag in index.html.
    "dockview-core": typeof import("dockview-core");
  }
}
interface DockHost extends Pick<PaneHost, "highlight" | "rename"> {
  renderNav: () => void;
}

const dock = $("#dock"),
  nav = $("nav"),
  body = document.body;
export let api: DockviewApi;
let host: DockHost,
  drag: string | null | undefined,
  layoutFrame = 0;

export const chatId = (panel?: IDockviewPanel): string | undefined => panel?.params?.chatId;
export const paneFor = (id: string) => api.panels.find((p) => chatId(p) === id);

function addPane(id: string, group?: DockviewGroupPanel, position?: Position) {
  const direction =
    ({ top: "above", bottom: "below" } as Record<string, Direction>)[position!] ||
    (position as Direction | undefined);
  return api.addPanel({
    id: crypto.randomUUID(),
    params: { chatId: id },
    title: get(id)!.title,
    component: "chat",
    ...(direction ? { position: { ...(group ? { referenceGroup: group } : {}), direction } } : {}),
  });
}
function replaceChat(panel: IDockviewPanel, id: string) {
  if (chatId(panel) === id) return;
  panel.api.updateParameters({ chatId: id });
  panel.api.setTitle(get(id)!.title);
}
export function show(id: string) {
  if (!get(id)) return;
  if (location.hash.startsWith("#chat=") && get(id)!.session !== location.hash.slice(6)) {
    history.replaceState(null, "", location.pathname + location.search);
  }
  const open = paneFor(id);
  if (open && api.hasMaximizedGroup() && open.group !== api.activeGroup) api.exitMaximizedGroup();
  const panel = open || api.activePanel || api.panels[0];
  if (!panel) return addPane(id);
  replaceChat(panel, id);
  panel.api.setActive();
  if (get(id)!.discovered && !nav.querySelector('[data-id="' + id + '"]')) host.renderNav();
  layoutChanged();
  return panel;
}
export function focusChat(id: string) {
  requestAnimationFrame(() => {
    const q = document.getElementById("q" + id);
    q?.focus({ preventScroll: true });
  });
}
function dropChat(id: string, group: DockviewGroupPanel | undefined, position: Position) {
  const source = paneFor(id);
  if (position === "center") {
    const target = group?.activePanel;
    if (!target || target === source) return show(id);
    // When both chats are on screen, swap them instead of losing a split.
    if (source) replaceChat(source, chatId(target)!);
    replaceChat(target, id);
    target.api.setActive();
  } else {
    if (source && source.group === group) return;
    if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
    if (source) {
      if (api.panels.length > 1) source.group.api.moveTo({ group, position });
      source.api.setActive();
    } else addPane(id, group, position);
  }
  layoutChanged();
}
function closePane(panel: DockviewPanelApi) {
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  panel.close();
}
export function maximize(group?: DockviewGroupPanel) {
  if (!group || api.panels.length < 2) return;
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  else group.api.maximize();
}

export function beginDrag(e: DragEvent, c: Chat) {
  const b = e.currentTarget as HTMLElement;
  if (b.closest(".pane-heading") && api.panels.length < 2) {
    e.preventDefault();
    return;
  }
  drag = c.id;
  b.classList.add("lifted");
  body.classList.add("dragging");
  e.dataTransfer!.setData("text/x-forma", c.id);
  e.dataTransfer!.effectAllowed = "move";
  const ghost = el("ghost", logo(c.model) + "<span>" + esc(c.title) + "</span>");
  body.append(ghost);
  e.dataTransfer!.setDragImage(ghost, 22, 16);
  requestAnimationFrame(() => ghost.remove());
}

export function endDrag() {
  drag = null;
  body.classList.remove("dragging");
  document.querySelector(".lifted")?.classList.remove("lifted");
}

// Set on every pane, so a saved layout or a split cannot make a smaller one.
const smallest = { minimumWidth: 256, minimumHeight: 212 };
// A small window scrolls to the panes that do not fit instead of cutting them off.
function fitPanes() {
  const zoomed = api.hasMaximizedGroup();
  dock.style.minWidth = (zoomed ? smallest.minimumWidth : api.minimumWidth) + "px";
  dock.style.minHeight = (zoomed ? smallest.minimumHeight : api.minimumHeight) + "px";
}
// The chat in the top left corner of the window.
function markCorner() {
  const { left, top } = dock.getBoundingClientRect();
  for (const { element } of api.groups) {
    const box = element.getBoundingClientRect();
    element.classList.toggle("corner", box.width > 0 && box.left - left < 4 && box.top - top < 4);
  }
}
export function syncDock() {
  dock.classList.toggle("split", api.panels.length > 1);
  dock.classList.toggle("zoomed", api.hasMaximizedGroup());
  $("#empty").hidden = !!api.panels.length;
}
export function layoutChanged() {
  cancelAnimationFrame(layoutFrame);
  layoutFrame = requestAnimationFrame(() => {
    fitPanes();
    markCorner();
    host.highlight();
    if (!api.hasMaximizedGroup() || !st.layout) st.layout = api.toJSON();
    else {
      // Keep unzoomed sizes, even when the maximized chat is replaced.
      for (const panel of api.panels) {
        const view = st.layout.panels[panel.id];
        if (view) {
          view.params = { chatId: chatId(panel) };
          view.title = panel.title;
        }
      }
      st.layout.activeGroup = api.activeGroup?.id;
    }
    save();
  });
}
export function reset(allowUndo = false) {
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  const prev = allowUndo && api.toJSON();
  api.clear();
  // Only the demo has chats that everyone knows.
  if (get("brand")) {
    const a = addPane("brand");
    if (dock.clientWidth > 525) addPane("visits", a.group, "right");
    a.api.setActive();
  }
  if (prev)
    note(t("Default layout"), () => {
      api.fromJSON(prev);
      layoutChanged();
    });
}
export function restoreLayout() {
  if (st.layout?.grid) {
    try {
      api.fromJSON(singleChatLayout(st.layout));
    } catch {
      reset();
    }
  } else reset();
}

export function mountDock(actions: DockHost) {
  host = actions;
  const { createDockview, themeDark } = window["dockview-core"];
  api = createDockview(dock, {
    theme: { ...themeDark, dndOverlayBorder: "1px solid var(--accent)" },
    disableFloatingGroups: true,
    createComponent: () =>
      createPane({
        show,
        highlight: host.highlight,
        rename: host.rename,
        beginDrag,
        maximize,
        closePane,
      }),
  });
  api.onDidAddGroup((group) => {
    group.header.hidden = true;
    group.api.setConstraints(smallest);
  });
  api.onUnhandledDragOver((e) => {
    if (drag) e.accept();
  });
  api.onDidDrop((e) => {
    if (!drag) return;
    const id = drag;
    endDrag();
    dropChat(id, e.group, e.position);
  });
  document.addEventListener("dragend", endDrag);
  document.addEventListener("drop", endDrag);
  api.onDidActivePanelChange(() => {
    requestAnimationFrame(() =>
      api.activeGroup?.element.scrollIntoView({ block: "nearest", inline: "nearest" }),
    );
    layoutChanged();
  });
  api.onDidLayoutChange(layoutChanged);
  api.onDidMaximizedGroupChange(layoutChanged);
}
