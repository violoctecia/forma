import { t } from "../language.ts";
import { api, beginDrag, chatId, endDrag, paneFor, show, syncDock } from "../layout/dock.ts";
import { draft, get, ordered, projectArchived, projects, save, st } from "../state.ts";
import type { Chat } from "../types.ts";
import {
  Archive,
  ChevronDown,
  Folder,
  FolderOpen,
  FolderPlus,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
} from "../ui/icons.ts";
import { $, action, btn, el, esc, ic, logo, menu } from "../ui/ui.ts";

export type Row = HTMLButtonElement & { chat: Chat };
// What the buttons of the list do.
interface ListHost {
  create: (project: string) => void;
  pin: (chat: Chat) => void;
  archive: (chat: Chat) => void;
  archiveProject: (project: string) => void;
  openProject: () => void;
}

const nav = $("nav");
let host: ListHost;

export const compact = () => document.body.classList.contains("compact");
// The mark of a draft is only a small icon in the row.
export const rowLabel = (c: Chat) =>
  draft(c) ? t("{title} · Draft", { title: c.title }) : c.title;
export function highlight() {
  if (!api) return;
  const selected = chatId(api.activePanel);
  const visible = new Set(api.panels.filter((p) => p.api.isVisible).map(chatId));
  for (const b of nav.querySelectorAll<Row>(".row")) {
    const c = b.chat;
    b.classList.toggle("selected", selected === c.id);
    b.classList.toggle("visible", visible.has(c.id));
    b.classList.toggle("draft", draft(c));
    const current = selected === c.id ? "true" : "false";
    if (b.ariaCurrent !== current) b.ariaCurrent = current;
    const title = rowLabel(c);
    if (b.ariaLabel !== title) b.ariaLabel = title;
  }
  const project = get(selected)?.project;
  for (const h of nav.querySelectorAll<HTMLElement>(".project"))
    h.classList.toggle("active", project === h.dataset.project);
  syncDock();
}
// Keep the row under the pointer mounted, or its controls fade in again
// every time another chat appears or gets a title.
const rows = new WeakMap<Chat, HTMLElement>();
function row(c: Chat) {
  const key = [c.id, c.model, !!c.session, st.pin.includes(c.id)].join();
  let line = rows.get(c);
  if (line?.dataset.key !== key) {
    line = createRow(c);
    line.dataset.key = key;
    rows.set(c, line);
  }
  const title = line.querySelector(".row-title")!;
  if (title.textContent !== c.title) title.textContent = c.title;
  return line;
}
// Moving a node restarts its transitions, so leave those already in place.
function arrange(parent: Element, nodes: Node[]) {
  const wanted = new Set<Node>(nodes);
  for (const node of [...parent.childNodes]) if (!wanted.has(node)) node.remove();
  nodes.forEach((node, i) => {
    if (parent.childNodes[i] !== node) parent.insertBefore(node, parent.childNodes[i] || null);
  });
}
function createRow(c: Chat) {
  const line = el("thread");
  const b = btn(null, c.title, () => show(c.id), "row") as Row;
  delete b.dataset.tip;
  b.dataset.id = c.id;
  b.chat = c;
  b.draggable = true;
  const isPin = st.pin.includes(c.id);
  b.classList.toggle("pinned", isPin);
  b.innerHTML =
    (c.session ? logo(c.model) : "") +
    '<span class="row-title">' +
    esc(c.title) +
    '</span><span class="signals">' +
    (isPin ? ic(Pin, 12) : "") +
    '<i class="pen">' +
    ic(Pencil, 12) +
    '</i><i class="state"></i></span>';
  b.ondragstart = (e) => beginDrag(e, c);
  b.ondragend = endDrag;
  const controls = el("thread-actions");
  controls.append(
    btn(isPin ? PinOff : Pin, isPin ? t("Unpin") : t("Pin in project"), () => host.pin(c)),
    btn(Archive, t("Archive"), () => host.archive(c)),
  );
  line.append(b, controls);
  return line;
}
function projectMenu(anchor: HTMLElement, p: string) {
  menu(
    anchor,
    [
      p,
      { icon: Plus, text: t("New chat"), run: () => host.create(p) },
      { icon: Archive, text: t("Archive project"), run: () => host.archiveProject(p) },
      "",
      ...ordered(p).map((c) => ({
        icon: st.pin.includes(c.id) ? Pin : MessageSquare,
        text: c.title,
        selected: chatId(api.activePanel) === c.id,
        run: () => show(c.id),
      })),
    ],
    { label: p, cls: "project-menu", side: true },
  );
}
function syncProject(list: HTMLElement, rail: boolean) {
  const h = list.previousElementSibling!;
  const b = h.querySelector<HTMLElement>(".action")!;
  const closed = !!st.closed[list.dataset.project!];
  h.classList.toggle("shut", closed);
  list.classList.toggle("shut", closed);
  list.inert = closed || rail;
  b.setAttribute("aria-expanded", String(!rail && !closed));
  if (rail) {
    b.setAttribute("aria-haspopup", "menu");
    b.removeAttribute("aria-controls");
    b.dataset.tip = list.dataset.project;
  } else {
    b.removeAttribute("aria-haspopup");
    b.setAttribute("aria-controls", list.id);
    delete b.dataset.tip;
  }
}
export function syncProjects(rail: boolean) {
  for (const list of nav.querySelectorAll<HTMLElement>(".project-chats")) syncProject(list, rail);
}
const expanded = new Set<string>();
const navLabel = el("label", "<span>" + t("Projects") + "</span>");
export const sections = new Map<string, { h: HTMLElement; list: HTMLElement }>();
function createSection(p: string) {
  const h = el("project");
  h.dataset.project = p;
  const list = el("project-chats");
  list.dataset.project = p;
  list.append(el("group"));
  const b = action(null, p, (e) => {
    if (compact()) {
      projectMenu(e.currentTarget as HTMLElement, p);
      return;
    }
    st.closed[p] = !st.closed[p];
    syncProject(list, false);
    save();
  });
  b.prepend(el("project-symbol", ic(FolderOpen) + ic(Folder), "i"));
  b.append(el("arrow", ic(ChevronDown, 13), "span"));
  h.append(
    b,
    btn(Archive, t("Archive project"), () => host.archiveProject(p), "add put-away"),
    btn(Plus, t("New chat · {project}", { project: p }), () => host.create(p), "add"),
  );
  return { h, list };
}
export function renderNav() {
  const top = nav.scrollTop;
  const shown: HTMLElement[] = [navLabel];
  for (const [i, p] of projects.entries()) {
    if (projectArchived(p)) continue;
    if (!sections.has(p)) sections.set(p, createSection(p));
    const { h, list } = sections.get(p)!;
    list.id = "fold" + i;
    shown.push(h, list);
    const chats = ordered(p);
    const visible = chats.filter(
      (c, n) =>
        n < 7 ||
        !c.discovered ||
        expanded.has(p) ||
        paneFor(c.id) ||
        st.pin.includes(c.id) ||
        draft(c),
    );
    const nodes: HTMLElement[] = visible.map(row);
    if (visible.length < chats.length || expanded.has(p)) {
      const more = btn(
        null,
        expanded.has(p) ? t("Show fewer chats") : t("Show all chats"),
        () => {
          if (expanded.has(p)) expanded.delete(p);
          else expanded.add(p);
          renderNav();
        },
        "show-chats",
      );
      // The tooltip repeated the text and covered the last chat.
      delete more.dataset.tip;
      more.textContent = expanded.has(p)
        ? t("Show less")
        : t("{count} more", { count: chats.length - visible.length });
      nodes.push(more);
    }
    arrange(list.firstElementChild!, nodes);
  }
  arrange(nav, shown);
  syncProjects(compact());
  nav.scrollTop = top;
  highlight();
}
export function mountChatList(actions: ListHost) {
  host = actions;
  nav.ariaLabel = t("Chats");
  navLabel.append(btn(FolderPlus, t("Open project"), host.openProject, "add"));
}
