import { note } from "./ui/ui.ts";
import type { Chat, Store, TurnInfo } from "./types.ts";

// Sample answers have their own provenance. The composer can change independently.
const opus: TurnInfo = { agent: "Claude", model: "Claude Opus 4.6", effort: "Высокий" };
const sonnet: TurnInfo = {
  agent: "Claude",
  model: "Claude Sonnet 4.6",
  effort: "Средний",
};
const gpt: TurnInfo = { agent: "Codex", model: "GPT-5.4", effort: "Средний" };
type Sample = [
  id: string,
  title: string,
  project: string,
  info: TurnInfo,
  question: string,
  answer: string,
];
const initial: Sample[] = [
  [
    "brand",
    "Айдентика «Оригами»",
    "Оригами",
    opus,
    "Сделай несколько вариантов иконки для «Оригами». Хочу что-то простое и узнаваемое.",
    "Набросал четыре варианта. У каждого свой силуэт, чтобы птицу можно было узнать даже на маленькой иконке.",
  ],
  [
    "visits",
    "Статистика посещений",
    "Оригами",
    gpt,
    "Как изменилась посещаемость за последнюю неделю? Покажи по дням.",
    "За неделю было 12 486 посещений. Это на 18,4 % больше, чем за предыдущие семь дней.",
  ],
  [
    "paper",
    "Наборы бумаги",
    "Оригами",
    { ...gpt, effort: "Низкий" },
    "Как назовём два варианта?",
    "«Утренний туман» и «Красный клён». В магазине я бы показал оба набора на белом фоне.",
  ],
  [
    "order",
    "Форма заказа",
    "Оригами",
    sonnet,
    "Что проверить перед запуском?",
    "Для начала проверим обязательные поля и один тестовый заказ. Затем сверим доставку, сумму и письмо.",
  ],
  [
    "delivery",
    "Расходы на доставку",
    "Оригами",
    gpt,
    "Как сравнить расходы?",
    "Предлагаю посмотреть стоимость одной посылки и отдельно стоимость доставленного заказа.",
  ],
  [
    "ui",
    "Новый стартовый экран",
    "Orbit",
    sonnet,
    "Что вынесем на главный экран?",
    "План на сегодня, календарь и последние заметки. Остальное оставим в навигации.",
  ],
  [
    "api",
    "Документация API",
    "Orbit",
    gpt,
    "С чего начнём?",
    "Соберём короткий сценарий от авторизации до получения первого ответа.",
  ],
  [
    "db",
    "Сравнение баз данных",
    "Инфраструктура",
    { ...gpt, effort: "Высокий" },
    "Как сравнить две базы?",
    "На одинаковых запросах измерим время до первой строки, пропускную способность и расход памяти.",
  ],
  [
    "deploy",
    "Сборка и деплой",
    "Инфраструктура",
    opus,
    "Что можно ускорить?",
    "Посмотрим на длительность установки зависимостей и сравним две сборки с холодным и прогретым кешем.",
  ],
];
const demo = new URLSearchParams(location.search).get("demo") === "1";
const key = demo ? "forma.samples.v1" : "forma.demo.v1";
export const st: Store = JSON.parse(localStorage.getItem(key) || "null") || {
  chats: initial.map(([id, title, project, info, q, a]) => ({
    id,
    title,
    project,
    model: info.agent,
    q,
    a,
  })),
  closed: {},
  pin: ["paper"],
  light: true,
};
// Also restore the original attribution in already saved demo chats.
for (const [id, , , info, , answer] of initial) {
  const chat = st.chats.find((c) => c.id === id);
  if (chat?.a === answer) chat.answerInfo ??= info;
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
export const draft = (c: Partial<Chat>) => !!(c.draft?.trim() || c.context?.length);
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
  } catch {
    note("В браузере не осталось места для черновика", false);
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
