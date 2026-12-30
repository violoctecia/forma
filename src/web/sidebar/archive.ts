import { t } from "../language.ts";
import { note } from "../ui/ui.ts";
import { live, query } from "../sessions/query.ts";
import type { Workspace } from "../../shared/types.ts";
import type { Chat } from "../types.ts";
import { st, get, save, listProjects, projectId, projects } from "../state.ts";

// The archive and the opened folders live in Forma's data, so every window and
// browser shows the same list. This page keeps the last answer for a quick start.
let changes = 0,
  pending = 0;
export const archiveMark = () => (pending ? -1 : changes);

interface Change {
  chats?: string[];
  projects?: string[];
}

const names = (c: Chat) => (c.session && c.session !== c.id ? [c.session, c.id] : [c.id]);
export const chatsAndProjects = (chats: Chat[], list: string[]) => ({
  chats: chats.flatMap(names),
  projects: list.map(projectId),
});
function apply({ chats = [], projects = [] }: Change, on: boolean) {
  const put = (list: string[], ids: string[]) => [
    ...list.filter((id) => !ids.includes(id)),
    ...(on ? ids : []),
  ];
  st.archived = put(st.archived, chats);
  st.archivedProjects = put(st.archivedProjects, projects);
  save();
}
// Shown at once. False means the server did not take it and the list is back.
export async function setArchived(change: Change, on: boolean) {
  apply(change, on);
  if (!live) return true;
  changes++;
  pending++;
  try {
    await query({ action: "archive", ...change, on });
    return true;
  } catch {
    apply(change, !on);
    note(t("Could not save the archive. Try again."), false);
    return false;
  } finally {
    pending--;
  }
}

// Take the server's list. Returns whether the sidebar has to change.
export async function shareArchive(shared: Workspace | undefined, mark: number) {
  if (!shared || mark < 0 || mark !== archiveMark()) return false;
  const held = new Set(shared.chats);
  // Earlier the archive was kept in this browser. A chat put away before its
  // session appeared is known only by its local number.
  const local = st.archiveShared ? shared.chats : [...st.archived, ...shared.chats];
  const add = [...new Set(local.map((id) => get(id)?.session || id))].filter((id) => !held.has(id));
  if (add.length) {
    await query({ action: "archive", chats: add, on: true });
    if (mark !== archiveMark()) return false;
  }
  st.archiveShared = true;
  const next = { archived: [...shared.chats, ...add], archivedProjects: shared.projects };
  const changed = (Object.keys(next) as (keyof typeof next)[]).some(
    (k) => JSON.stringify([...st[k]].sort()) !== JSON.stringify([...next[k]].sort()),
  );
  Object.assign(st, next);
  return changed;
}

export async function addFolder(path: string, name?: string) {
  const folder = await query({ action: "add-folder", path, name });
  const known = st.chats.find((c) => c.projectKey === folder.projectKey && !c.missing)?.project;
  const taken =
    projects.includes(folder.project) && projectId(folder.project) !== folder.projectKey;
  const project =
    known || (taken ? folder.project + " · " + folder.projectKey.slice(-7) : folder.project);
  changes++;
  st.folders = [
    ...st.folders.filter((f) => f.projectKey !== folder.projectKey),
    { ...folder, project, added: Date.now() },
  ];
  st.archivedProjects = st.archivedProjects.filter((id) => id !== folder.projectKey);
  projects.splice(0, projects.length, ...listProjects());
  save();
  return project;
}
