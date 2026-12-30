import { workPatch } from "./work-patch.ts";
import { standalone } from "../../shared/codex-progress.ts";
import {
  ChevronRight,
  Search,
  FileText,
  Terminal,
  Pencil,
  Globe,
  Wrench,
  Activity,
  AppWindow,
  Minimize2,
  Timer,
  ImagePlus,
  Users,
  ListChecks,
  Circle,
  CircleCheck,
  CircleDot,
  Info,
  Images,
  SquareEqual,
  BookOpen,
  CircleAlert,
  type Icon,
} from "../ui/icons.ts";
import { query } from "../sessions/query.ts";
import { markdown } from "../markdown/markdown.ts";
import { el, ic, modal, dlg } from "../ui/ui.ts";
import { plainAnswer } from "./annotations.ts";
import type { Meter, Step, StepDetail, Work } from "../../shared/types.ts";
import "./work-history.css";

// What the agent is doing now. Anything empty means the turn is over.
type Now = string | false | null | undefined;
// Actions in a row share one line. The other steps stand on their own.
type Group = { actions: Step[] };
type Item = (Step & { actions?: undefined }) | Group;
type Row = HTMLLIElement & { stepKey?: string; isGroup?: boolean };
export type Timeline = HTMLOListElement & {
  update: (steps: Step[], currentSession?: string, activity?: Now) => void;
};

const icons: Record<string, Icon | undefined> = {
  search: Search,
  read: FileText,
  command: Terminal,
  edit: Pencil,
  web: Globe,
  tool: Wrench,
  monitor: Activity,
  browser: AppWindow,
  compact: Minimize2,
  wait: Timer,
  generate: ImagePlus,
  agent: Users,
  review: ListChecks,
  notice: Info,
  image: Images,
};
function heading(ms: number | undefined) {
  if (!Number.isFinite(ms)) return "Ход работы";
  if (ms! < 1000) return "Работал меньше секунды";
  const seconds = Math.round(ms! / 1000);
  return (
    "Работал " +
    [
      Math.floor(seconds / 3600) && Math.floor(seconds / 3600) + " ч",
      Math.floor(seconds / 60) % 60 && (Math.floor(seconds / 60) % 60) + " мин",
      seconds % 60 && (seconds % 60) + " с",
    ]
      .filter(Boolean)
      .join(" ")
  );
}

const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
const plural = new Intl.PluralRules("ru-RU");
function outputLabel(count: number | undefined) {
  if (!(count! > 0)) return "";
  const unit = ({ one: "токен", few: "токена", many: "токенов" } as Record<string, string>)[
    plural.select(count!)
  ];
  const short = count! >= 1000 ? number.format(count! / 1000) + "k токенов" : count + " " + unit;
  return " · ↓ " + short;
}
function exactOutput(count: number) {
  return "Выходные токены за этот ответ — " + number.format(count);
}

export function workHistory(work: Work, onToggle: () => void, session?: string) {
  const section = el("work-history");
  const expandable = !!work.steps?.length;
  const toggle = el("work-toggle", "", expandable ? "button" : "div");
  // Keep compaction and failure notices visible when the work log is closed.
  const milestones = work.steps?.filter((step) => ["compact", "notice"].includes(step.kind));
  if (milestones?.length) {
    const summary = timeline(session);
    summary.classList.add("work-milestones");
    summary.update(milestones);
    section.append(summary);
  }
  section.append(toggle);
  toggle.append(heading(work.durationMs));
  if (work.output! > 0) {
    const count = el("work-output", "", "span");
    count.textContent = outputLabel(work.output);
    count.dataset.tip = exactOutput(work.output!);
    toggle.append(count);
  }
  if (!expandable) return section;
  toggle.insertAdjacentHTML("beforeend", ic(ChevronRight, 14));
  toggle.setAttribute("aria-expanded", "false");
  // Long imported chats only need one button per response until opened.
  toggle.onclick = () => {
    onToggle();
    const list = section.querySelector(":scope > ol:not(.work-milestones)");
    toggle.setAttribute("aria-expanded", String(!list));
    if (list) return list.remove();
    const rows = timeline(session);
    section.append(rows);
    rows.update(work.steps);
  };
  return section;
}

export function activityIcon(text: string) {
  if (text === "Думаю") return "";
  const icon = /браузер/i.test(text)
    ? AppWindow
    : /агент/i.test(text)
      ? Users
      : /отслежива/i.test(text)
        ? Activity
        : /команд|тест|сборк/i.test(text)
          ? Terminal
          : /сжима|контекст/i.test(text)
            ? Minimize2
            : /изображ/i.test(text)
              ? Images
              : /файл|структур/i.test(text)
                ? FileText
                : /ищу|поиск/i.test(text)
                  ? Search
                  : /измен/i.test(text)
                    ? Pencil
                    : SquareEqual;
  return ic(icon, 16);
}

function compactLabel(step: Step) {
  if (step.status === "running") return "Сжатие контекста · Это может занять несколько минут";
  if (!Number.isFinite(step.before) || !Number.isFinite(step.after)) return step.text;
  return (
    step.text +
    " · " +
    number.format(step.before!) +
    " → " +
    number.format(step.after!) +
    " токенов"
  );
}

function planRow(row: HTMLElement, step: Step) {
  const plan = el("work-plan", "", "details");
  const summary = el("", ic(ListChecks, 16), "summary");
  const done = step.plan!.filter((s) => s.status === "completed").length;
  summary.append("План · " + done + " из " + step.plan!.length);
  summary.insertAdjacentHTML("beforeend", ic(ChevronRight, 14));
  const list = el("work-details", "", "ol");
  for (const entry of step.plan!) {
    const icon =
      entry.status === "completed"
        ? CircleCheck
        : entry.status === "inProgress"
          ? CircleDot
          : Circle;
    const li = el("plan-" + entry.status, ic(icon, 14), "li");
    li.append(entry.text);
    list.append(li);
  }
  plan.append(summary, list);
  row.append(plan);
}
function caption(step: Pick<Step, "text"> & Partial<Step>) {
  const n = step.count || 1;
  const form = ({ one: 0, few: 1, many: 2 } as Record<string, number>)[plural.select(n)];
  if (step.kind === "image")
    return "Просмотрено " + n + " " + ["изображение", "изображения", "изображений"][form];
  if (!step.description && step.text === "Запуск команды" && !step.failed)
    return "Выполнил " + n + " " + ["команду", "команды", "команд"][form];
  return (
    (step.description || step.text) +
    (n > 1 ? " × " + n : "") +
    (step.failed && step.kind !== "notice" ? " · ошибка" : "")
  );
}

function gallery(step: Step, session: string) {
  const group = el("work-gallery", "", "details");
  const title = el("", ic(Images, 16), "summary");
  title.append(caption(step));
  title.insertAdjacentHTML("beforeend", ic(ChevronRight, 14));
  const strip = el("work-thumbs");
  group.append(title, strip);
  group.open = true;
  strip.textContent = "Загружаю превью…";
  async function load() {
    for (const delay of step.preview ? [0] : [350, 900, 1800]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (delay && !group.isConnected) return;
      const result = await query({
        action: "previews",
        id: session,
        key: step.preview,
        lookup: step.lookup,
      });
      if (result.images?.length) return result;
    }
    throw Error();
  }
  load()
    .then(({ images }: { images?: string[] } = {}) => {
      if (!images?.length) return;
      strip.replaceChildren();
      for (const [i, url] of images.entries()) {
        const image = new Image();
        image.alt = "Изображение " + (i + 1);
        image.src = url;
        const button = el("", "", "button");
        button.append(image);
        button.onclick = () => {
          modal(image.alt, "image-view");
          dlg.append(image.cloneNode());
        };
        strip.append(button);
      }
    })
    .catch(() => {
      strip.textContent = "Превью недоступно";
    });
  return group;
}

function groups(steps: Step[]) {
  const result: Item[] = [];
  for (const step of steps) {
    if (standalone(step)) {
      result.push(step as Item);
      continue;
    }
    if (!result.at(-1)?.actions) result.push({ actions: [] });
    result.at(-1)!.actions!.push(step);
  }
  return result;
}

// Between tool calls the provider can report an idle state without a new
// action. Keep the last visible step until a more specific update arrives.
const idleActivity = new Set<Now>([
  "Изучаю результат",
  "Изучаю результат команды",
  "Изучаю результаты поиска",
  "Продолжаю работу",
  "Думаю",
]);

function describe(actions: Step[], latestOnly: boolean): [icon: Icon | undefined, title: string] {
  const last = actions.at(-1)!;
  if (last.failed) return [CircleAlert, caption(last)];
  if (latestOnly)
    return [icons[last.kind], last.description ? caption(last) : last.heading || caption(last)];
  if (last.kind === "browser") return [AppWindow, last.heading || last.description || last.text];
  if (last.heading || last.description) return [icons[last.kind], last.heading || caption(last)];
  const heading = actions.findLast((step) => step.heading && !step.browserDone)?.heading;
  if (heading && last.text === "Запуск команды") return [icons[last.kind] || BookOpen, heading];
  const count = actions.reduce((n, s) => n + (s.count || 1), 0);
  if (actions.length === 1) return [icons[last.kind], caption(last)];
  if (
    actions[0].kind === "read" &&
    actions[0].count === 1 &&
    actions.slice(1).every((a) => a.kind === "command" && a.text === "Запуск команды")
  )
    return [Terminal, "Прочитал 1 файл · " + caption({ text: "Запуск команды", count: count - 1 })];
  if (actions.every((s) => ["search", "read", "command"].includes(s.kind)))
    return [Terminal, caption({ text: "Запуск команды", count })];
  const form = ({ one: 0, few: 1, many: 2 } as Record<string, number>)[plural.select(count)];
  return [icons[last.kind], count + " " + ["действие", "действия", "действий"][form]];
}

// The output of one action, while the server still keeps it.
interface Detail {
  text: string;
  truncated?: boolean;
  active?: boolean;
}
function detailLink({ key, label }: StepDetail) {
  const button = el("work-detail-link", "", "button");
  button.type = "button";
  button.textContent = label!;
  button.onclick = async () => {
    modal("Подробности действия", "work-output");
    const code = el("", "Загружаю…", "pre");
    dlg.append(code);
    async function refresh() {
      if (!dlg.open || !code.isConnected) return;
      try {
        const { detail }: { detail?: Detail | null } = await query({
          action: "work-detail",
          handle: key,
        });
        const atBottom = code.scrollHeight - code.scrollTop - code.clientHeight < 20;
        const text = detail
          ? (detail.truncated ? "… начало пропущено\n" : "") + detail.text
          : "Срок хранения вывода истёк.";
        if (code.textContent !== text) {
          code.textContent = text;
          if (atBottom) code.scrollTop = code.scrollHeight;
        }
        if (detail?.active) setTimeout(refresh, 750);
      } catch {
        code.textContent = "Не удалось загрузить вывод.";
      }
    }
    await refresh();
  };
  return button;
}
function actionGroup(row: HTMLElement, actions: Step[], activity: Now) {
  const last = actions.at(-1)!;
  const idle = idleActivity.has(activity);
  const [icon, title] = describe(actions, idle);
  row.classList.toggle("failed", !!last.failed && !activity);
  const details = row.querySelector("details") || el("work-group", "", "details");
  const summary: HTMLElement & { drawing?: string } =
    details.querySelector("summary") || el("", "", "summary");
  const label = summary.querySelector("span") || el("", "", "span");
  const list = el("work-details", "", "ol");
  for (const step of actions) {
    const item = el(
      step.failed ? "failed" : "",
      ic(step.failed ? CircleAlert : icons[step.kind] || Wrench, 15),
      "li",
    );
    item.append(caption(step));
    if (step.details?.length) {
      const links = el("work-detail-links");
      links.append(...step.details.map(detailLink));
      item.append(links);
    }
    list.append(item);
  }
  const useTitle = idle || (last.failed && activity === last.description);
  const text = useTitle ? title : activity || title;
  const expandable =
    last.details?.length || actions.length > 1 || !!activity || title !== caption(actions[0]);
  const drawing =
    activity &&
    !useTitle &&
    activity !== last.description &&
    (!last.browserDone || activity !== title)
      ? activityIcon(activity)
      : ic(icon || Wrench, 16);
  if (
    label.textContent !== text ||
    drawing !== summary.drawing ||
    !!activity !== summary.classList.contains("work-status")
  ) {
    summary.drawing = drawing;
    label.textContent = text;
    summary.innerHTML = drawing;
    summary.append(label);
    summary.classList.toggle("work-status", !!activity);
  }
  if (expandable) {
    if (!summary.querySelector(".group-arrow")) {
      summary.insertAdjacentHTML("beforeend", ic(ChevronRight, 14));
      summary.lastElementChild!.classList.add("group-arrow");
    }
    if (!details.parentNode) {
      details.append(summary, list);
      row.replaceChildren(details);
    } else details.querySelector("ol")!.replaceWith(list);
  } else {
    row.innerHTML = drawing;
    row.append(text);
  }
}

// Stable groups keep disclosure state as the current action changes.
export function timeline(session?: string) {
  const rows = el("work-steps", "", "ol") as Timeline;
  rows.update = (steps, currentSession = session, activity) => {
    const items = groups(steps);
    let i = 0;
    for (const step of items) {
      const status = step.actions && i === items.length - 1 ? activity : null;
      const key = JSON.stringify([step, status]);
      const old = rows.children[i++] as Row | undefined;
      if (old?.stepKey === key) continue;
      const row: Row = step.actions && old?.isGroup ? old : el("work-step", "", "li");
      row.stepKey = key;
      row.isGroup = !!step.actions;
      if (step.actions) {
        actionGroup(row, step.actions, status);
      } else if (step.kind === "patch") {
        row.append(workPatch(step, currentSession));
      } else if (step.kind === "summary") {
        row.classList.add("work-summary");
        for (const [i, part] of step.text.split(/\x60([^\x60\n]+)\x60/g).entries()) {
          if (i % 2 === 0) row.append(part);
          else {
            const code = el("", "", "code");
            code.textContent = part;
            row.append(code);
          }
        }
        row.append(el("", "· сводка", "small"));
      } else if (step.kind === "background") {
        const done = step.status === "completed";
        row.classList.toggle("completed-task", done);
        row.classList.toggle("failed", !!step.failed);
        row.innerHTML = ic(done ? CircleCheck : step.failed ? CircleAlert : Circle, 16);
        row.append(step.text);
      } else if (step.kind === "compact") {
        row.classList.add("work-compact");
        row.classList.toggle("failed", !!step.failed);
        row.dataset.state = step.status || "completed";
        const title = el("", "", "span");
        title.textContent = compactLabel(step);
        row.innerHTML = ic(step.failed ? CircleAlert : Minimize2, 16);
        row.append(title);
        if (step.status === "running") {
          row.classList.add("work-status");
          row.setAttribute("role", "status");
        }
      } else if (step.kind === "plan") {
        planRow(row, step);
        if (old?.querySelector(".work-plan[open]"))
          (row.firstElementChild as HTMLDetailsElement).open = true;
      } else if (step.kind === "note") {
        row.classList.add("work-note");
        markdown(row, plainAnswer(step.text), {});
      } else if (!step.failed && (step.preview || step.lookup) && currentSession) {
        row.append(gallery(step, currentSession));
      } else {
        row.classList.toggle("failed", !!step.failed);
        row.innerHTML = ic(step.failed ? CircleAlert : icons[step.kind] || Wrench, 16);
        row.append(caption(step));
      }
      if (!old) rows.append(row);
      else if (old !== row) old.replaceWith(row);
    }
    while (rows.children.length > i) rows.lastElementChild!.remove();
  };
  return rows;
}

// Only the small clock ticks. Keep the current disclosure and animation intact.
export function turnMeter() {
  const node = el("turn-meter", "", "small");
  node.setAttribute("aria-live", "off");
  let start: number | undefined,
    step: Meter["step"],
    tokenText: string | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  function duration(since: number) {
    const elapsed = Math.max(0, Math.floor((Date.now() - since) / 1000));
    const hours = Math.floor(elapsed / 3600),
      minutes = Math.floor(elapsed / 60) % 60;
    return (
      (hours ? hours + " ч " : "") +
      (minutes || hours ? minutes + " мин " : "") +
      (elapsed % 60) +
      " с"
    );
  }
  function tick() {
    // Most actions take a moment. Only a long one needs its own clock.
    const long = step && Date.now() - step.start >= 10000;
    const value =
      "(" +
      (long
        ? (step!.command ? "команда " : "шаг ") + duration(step!.start) + " · всего\u00a0"
        : "") +
      duration(start!) +
      tokenText +
      ")";
    if (node.textContent !== value) node.textContent = value;
    timer = setTimeout(tick, 1000 - (Math.max(0, Date.now() - start!) % 1000));
  }
  function stop() {
    clearTimeout(timer);
    node.remove();
    start = undefined;
  }
  function show(host: Element | null, meter: Meter | undefined) {
    if (!host || !Number.isFinite(meter?.start)) return stop();
    if (node.parentElement !== host) host.append(node);
    const count = meter!.output;
    const next = outputLabel(count);
    if (
      start === meter!.start &&
      next === tokenText &&
      node.dataset.output === String(count) &&
      step?.start === meter!.step?.start
    )
      return;
    step = meter!.step;
    node.dataset.output = String(count);
    node.dataset.tip = count! > 0 ? exactOutput(count!) : "Время с начала ответа";
    start = meter!.start;
    tokenText = next;
    clearTimeout(timer);
    tick();
  }
  return { show, stop };
}
