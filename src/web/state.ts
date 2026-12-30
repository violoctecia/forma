import { t } from "./language.ts";
import { keepPage } from "./settings/page-copy.ts";
import { note } from "./ui/ui.ts";
import { samples } from "./demo-chats.ts";
import type { Chat, Store } from "./types.ts";

const demo = new URLSearchParams(location.search).get("demo") === "1";
const key = demo ? "forma.samples.v1" : "forma.demo.v1";
export const draft = (c: Partial<Chat>) => !!(c.draft?.trim() || c.context?.length);
export const st: Store = JSON.parse(localStorage.getItem(key) || "null") || {
  chats: demo
    ? samples.map(([id, title, project, info, q, a]) => ({
        id,
        title,
        project,
        model: info.agent,
        q,
        a,
        answerInfo: info,
      }))
    : [],
  closed: {},
  pin: demo ? ["paper"] : [],
  light: true,
};
// The samples used to greet everyone. Those nobody wrote in leave.
if (!demo) {
  const ids = new Set(samples.map(([id]) => id));
  st.chats = st.chats.filter(
    (c) => !ids.has(c.id) || c.session || c.codexKey || c.history?.length || draft(c),
  );
}
if (!st.linen) {
  st.light = true;
  st.linen = true;
}
st.archived ??= [];
st.archivedProjects ??= [];
st.folders ??= [];
export const get = (id: string | undefined) => st.chats.find((c) => c.id === id);
export const chatArchived = (c: Chat) =>
  st.archived.includes(c.id) || (!!c.session && st.archived.includes(c.session));
// A project is its folder. The name on screen can change when another folder
// with the same name appears.
export const projectKey = (name?: string) =>
  st.folders.find((f) => f.project === name)?.projectKey ||
  st.chats.find((c) => c.project === name && c.projectKey && !c.missing)?.projectKey;
export const projectId = (name: string) => projectKey(name) || "name:" + name;
export const projectArchived = (name: string) => st.archivedProjects.includes(projectId(name));
// The latest activity first. Opening a folder counts as activity.
export function listProjects() {
  const last = new Map<string, number>();
  const seen = (name: string, at?: number) =>
    last.set(name, Math.max(last.get(name) ?? -Infinity, at || 0));
  for (const c of st.chats) if (!c.missing) seen(c.project, c.updated);
  for (const f of st.folders) seen(f.project, f.added);
  return [...last.keys()].sort((a, b) => last.get(b)! - last.get(a)!);
}
export const projects = listProjects();
export function ordered(project: string) {
  const visible = (c?: Chat): c is Chat => c?.project === project && !c.missing && !chatArchived(c);
  const inProject = st.chats.filter(visible);
  inProject.sort(
    (a, b) =>
      Number(!!a.discovered) - Number(!!b.discovered) || (b.updated || 0) - (a.updated || 0),
  );
  return [...st.pin.map(get).filter(visible), ...inProject.filter((c) => !st.pin.includes(c.id))];
}
// Compare the last local draft with this tab, never with a merged snapshot.
const draftFields = ["draft", "context"] as const;
function snapshot(chats: Chat[]) {
  return new Map(
    chats.map((c) => [c.id, draftFields.map((k) => JSON.stringify(c[k]) as string | undefined)]),
  );
}
let previous = snapshot(st.chats);
let task: ReturnType<typeof setTimeout> | 0 = 0;
function persist() {
  if (task) clearTimeout(task);
  task = 0;
  try {
    // Native history lives outside the web root. Only persist layout, local
    // edits and references needed to reopen a pane, never a second transcript.
    const chats = st.chats
      .filter(
        (c) =>
          !c.discovered ||
          draft(c) ||
          c.renamed ||
          st.pin.includes(c.id) ||
          c.localQuotes ||
          c.settings ||
          c.claudeSettings ||
          c.access ||
          c.queued ||
          Object.values(st.layout?.panels || {}).some((p) => p.params?.chatId === c.id),
      )
      .map((c): Chat => {
        if (!c.session) {
          const { loadingImages, activity, liveSteps, tasks, meter, usage, ...draft } = c;
          return draft;
        }
        const {
          history,
          models,
          userInfo,
          sent,
          rev,
          busy,
          activity,
          liveSteps,
          tasks,
          meter,
          syncError,
          loadingImages,
          writer,
          background,
          interactive,
          branches,
          branch,
          interrupted,
          usage,
          limits,
          nativeModel,
          nativeEffort,
          nativeTier,
          forking,
          queueing,
          canSend,
          ...local
        } = c;
        return local;
      });
    // Shell commands can contain secrets. Keep unsent ones in memory only.
    for (const chat of chats) {
      if (chat.draft?.startsWith("!") && !chat.draft.startsWith("![")) delete chat.draft;
    }
    const sources = new Map(st.chats.map((c) => [c.id, c.session]));
    for (const c of chats)
      if (c.context)
        c.context = c.context.map((r) =>
          r.kind === "chat" && !r.session ? { ...r, session: sources.get(r.id!) } : r,
        );
    const next = snapshot(st.chats);
    const stored: Partial<Store> = JSON.parse(localStorage.getItem(key) || "{}");
    const merged = new Map(chats.map((c) => [c.id, c]));
    for (const other of stored.chats || []) {
      const old = previous.get(other.id),
        local = next.get(other.id);
      let target = merged.get(other.id);
      if (!target && draft(other) && (!old || local)) {
        target = { ...other };
        merged.set(other.id, target);
      }
      if (!target) continue;
      const kept = target;
      draftFields.forEach((k, i) => {
        if (local?.[i] === old?.[i]) Object.assign(kept, { [k]: other[k] });
        else if (!chats.includes(kept)) delete kept[k];
      });
    }
    localStorage.setItem(key, JSON.stringify({ ...st, chats: [...merged.values()] }));
    previous = next;
    keepPage();
  } catch {
    note(t("The browser has no room left for the draft"), false);
  }
}
export function save() {
  if (!task) task = setTimeout(persist, 85);
}
window.addEventListener("pagehide", () => {
  if (task) persist();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && task) persist();
});
