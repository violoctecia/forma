import { archiveMark, shareArchive } from "../sidebar/archive.ts";
import { listProjects, projectKey, projects, save, st } from "../state.ts";
import type { Chat } from "../types.ts";
import { notify, sync, views, working } from "./chat-sync.ts";
import { connection } from "./connection.ts";
import { query } from "./query.ts";

// The list of all chats and projects the server knows about.
let updateList: (() => void) | undefined,
  refreshing = false,
  read = false,
  retry: ReturnType<typeof setTimeout> | undefined;
export function onCatalog(callback: () => void) {
  updateList = callback;
}
// The first answer can come before the journals are read.
export const catalogRead = () => read;
export async function refreshCatalog() {
  if (!connection.enabled || refreshing) return;
  refreshing = true;
  try {
    const mark = archiveMark();
    const { sessions, ready, warming, workspace } = await query({ action: "list" });
    const present = new Set<string>();
    let changed = false;
    // An answer older than the folder just opened would drop it again.
    const folders = workspace && mark === archiveMark() ? workspace.folders : st.folders;
    const fresh: Chat[] = [];
    const sessionsById = new Map<string, Chat>(),
      draftsByKey = new Map<string, Chat>();
    for (const chat of st.chats) {
      if (chat.session) sessionsById.set(chat.session, chat);
      if (chat.codexKey) draftsByKey.set(chat.codexKey, chat);
    }
    const keys = new Map<string, Set<string>>();
    // A stored folder can carry a longer name, so only the server's are bases.
    for (const { project, projectKey } of [
      ...sessions,
      ...(folders === st.folders ? [] : folders),
    ]) {
      if (!projectKey) continue;
      if (!keys.has(project)) keys.set(project, new Set());
      keys.get(project)!.add(projectKey);
    }
    const namesByKey = new Map<string, string>();
    const reserved = new Set(keys.keys());
    for (const [base, ids] of keys) {
      [...ids].sort().forEach((id, i) => {
        let name = base;
        if (i) {
          const title = base + " · " + id.slice(-7);
          name = title;
          for (let n = 2; reserved.has(name); n++) name = title + " (" + n + ")";
          reserved.add(name);
        }
        namesByKey.set(id, name);
      });
    }
    const named = folders.map((f) => ({
      ...f,
      project: namesByKey.get(f.projectKey) || f.project,
    }));
    if (JSON.stringify(named) !== JSON.stringify(st.folders)) {
      st.folders = named;
      changed = true;
    }
    for (const chat of st.chats) {
      const name = namesByKey.get(chat.projectKey!);
      if (name && name !== chat.project) {
        chat.project = name;
        changed = true;
      }
    }
    for (const entry of sessions) {
      const { agent, id, title, link, updated } = entry;
      const project = namesByKey.get(entry.projectKey!) || entry.project;
      present.add(id);
      const draft = draftsByKey.get(link || (agent === "Claude" ? id.slice(7) : ""));
      let chat = sessionsById.get(id) || (draft?.model === agent && draft);
      if (!chat) {
        chat = {
          id,
          session: id,
          model: agent,
          title,
          project,
          discovered: true,
        };
        fresh.push(chat);
        changed = true;
      }
      if (!chat.session && !working(chat)) {
        chat.session = id;
        changed = true;
      }
      if (chat.discovered && !chat.renamed && chat.title !== title) {
        chat.title = title;
        changed = true;
      }
      if (chat.missing) {
        delete chat.missing;
        changed = true;
      }
      if (entry.projectKey && chat.projectKey !== entry.projectKey) {
        chat.projectKey = entry.projectKey;
        changed = true;
        notify(chat, "state");
      }
      chat.updated = updated;
    }
    for (const chat of st.chats) {
      if (
        chat.discovered &&
        ready[chat.model] &&
        !present.has(chat.session!) &&
        !chat.missing &&
        !working(chat)
      ) {
        chat.missing = true;
        changed = true;
      }
    }
    if (fresh.length) st.chats.unshift(...fresh);
    // An unsent chat can be left without a folder, and could not be sent.
    for (const chat of st.chats)
      if (!chat.session && !chat.projectKey) chat.projectKey = projectKey(chat.project);
    // A failure here must not hide the chats just found. The next refresh repeats it.
    if (await shareArchive(workspace, mark).catch(() => false)) changed = true;
    if (!read && !warming) read = changed = true;
    if (changed) {
      projects.splice(0, projects.length, ...listProjects());
      updateList?.();
      save();
    }
    for (const chat of views.keys()) if (chat.session && !chat.rev) sync(chat);
    clearTimeout(retry);
    if (warming) retry = setTimeout(refreshCatalog, 1300);
  } catch {
    clearTimeout(retry);
    retry = setTimeout(refreshCatalog, 5000);
  } finally {
    refreshing = false;
  }
}
