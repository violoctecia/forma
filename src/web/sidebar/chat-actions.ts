import { t } from "../language.ts";
import { api, chatId, focusChat, layoutChanged, paneFor, show } from "../layout/dock.ts";
import { live } from "../sessions/query.ts";
import { get, projectArchived, projectKey, projects, save, st } from "../state.ts";
import type { Chat } from "../types.ts";
import { $, note } from "../ui/ui.ts";
import { chatsAndProjects, setArchived } from "./archive.ts";
import { compact, renderNav, rowLabel, sections, type Row } from "./chat-list.ts";
import { pickProject } from "./project-picker.ts";

// What can be done with a chat or a project from the sidebar.
type PutAway = ReturnType<typeof chatsAndProjects>;

const nav = $("nav");

export function create(project?: string) {
  const id = crypto.randomUUID(),
    current = get(chatId(api.activePanel));
  project ||=
    current && !projectArchived(current.project)
      ? current.project
      : projects.find((p) => !projectArchived(p));
  if (!project) return openProject();
  const c: Chat = {
    id,
    title: t("New chat"),
    model: current?.model || "Codex",
    project,
  };
  if (live) c.projectKey = projectKey(project);
  st.chats.unshift(c);
  st.closed[c.project] = false;
  save();
  renderNav();
  show(id);
  focusChat(id);
  nav.querySelector('[data-id="' + id + '"]')?.scrollIntoView({ block: "nearest" });
}
export function rename(c: Chat, title: string) {
  c.title = title;
  paneFor(c.id)?.api.setTitle(title);
  layoutChanged();
  document
    .getElementById("q" + c.id)
    ?.setAttribute("aria-label", t("Message · {title}", { title }));
  // A blur can be the start of a click on another row. Keep that target mounted.
  const row = nav.querySelector<Row>('[data-id="' + c.id + '"]');
  if (row) {
    row.querySelector(".row-title")!.textContent = title;
    row.ariaLabel = rowLabel(c);
  }
  save();
}
export function pin(c: Chat) {
  const was = st.pin.includes(c.id);
  st.pin = was ? st.pin.filter((id) => id !== c.id) : [c.id, ...st.pin];
  renderNav();
  save();
  const r = nav.querySelector('[data-id="' + c.id + '"]');
  if (!compact()) {
    r?.scrollIntoView({ block: "nearest" });
    r?.classList.add("found");
  }
}
// Show the change at once, and put it back if the server did not keep it.
function putAway(change: PutAway, on: boolean) {
  const saved = setArchived(change, on);
  renderNav();
  void saved.then((ok) => ok || renderNav());
}
export function restore(c: Chat) {
  st.closed[c.project] = false;
  putAway(chatsAndProjects([c], projectArchived(c.project) ? [c.project] : []), false);
}
export function archive(c: Chat) {
  putAway(chatsAndProjects([c], []), true);
  note(t("Chat archived"), () => restore(c));
}
export function restoreProject(p: string) {
  st.closed[p] = false;
  putAway(chatsAndProjects([], [p]), false);
  sections.get(p)?.h.scrollIntoView({ block: "nearest" });
}
// Its chats leave with it. Those put away one by one stay away on return.
export function archiveProject(p: string) {
  putAway(chatsAndProjects([], [p]), true);
  note(t("Project “{name}” archived", { name: p }), () => restoreProject(p));
}
export function openProject() {
  if (!live) return note(t("Folders are not available in the demo"), false);
  const current = get(chatId(api.activePanel));
  pickProject(projectKey(current?.project), (project) => {
    // Its old chats, if there are any, are one click away in the sidebar.
    renderNav();
    create(project);
  });
}
