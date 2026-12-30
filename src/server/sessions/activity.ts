import type { LiveWork, Wire } from "../../shared/types.ts";

// Only the short display heading from Codex's public summary channel.
// Never use raw model content, tool arguments, file paths or output as labels.
export function summaryTitle(value: unknown) {
  if (typeof value !== "string") return;
  return /^\s*\*\*([^*\r\n]{1,120})\*\*\s*$/u.exec(value)?.[1].trim() || undefined;
}

// The desktop emits an activity boundary as a whole commentary message.
// Inline mentions, fenced examples and user messages are ordinary Markdown.
const browserPrefix = "::browser-complete{";
export function pendingBrowserLabel(text: string) {
  const value = text.trimStart();
  return (
    browserPrefix.startsWith(value) ||
    (value.startsWith(browserPrefix) && !value.trimEnd().includes("\n"))
  );
}

export function browserLabel(text: unknown): string | undefined {
  if (typeof text !== "string") return;
  const match = /^::browser-complete\{\s*title\s*=\s*("(?:[^"\\\r\n]|\\.)*")\s*\}$/.exec(
    text.trim(),
  );
  if (!match) return;
  try {
    return JSON.parse(match[1]).replace(/\s+/gu, " ").trim().slice(0, 160) || "Работа в браузере";
  } catch {
    return;
  }
}

export function browserCall(item: Wire): boolean {
  return item.server === "cua_repl" || item.tool === "mcp__cua_repl__js";
}

// Classify common commands locally. Do not copy shell text or arguments.
export function commandLabel(command: unknown): string {
  if (Array.isArray(command)) command = command.at(-1);
  const line =
    typeof command === "string"
      ? command.trimStart().replace(/^(?:cd [^;&|\n]+?\s*&&\s*)/, "")
      : "";
  if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?test|node --test|pytest|go test|cargo test)\b/.test(line))
    return "Запуск тестов";
  if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?build|go build|cargo build)\b/.test(line))
    return "Сборка проекта";
  if (/^(?:rg|grep|find)\s/.test(line)) return "Поиск в проекте";
  if (/^git (?:diff|status)\b/.test(line)) return "Проверка изменений";
  return "Запуск команды";
}

// Only explicit display fields, never arbitrary tool input or command output.
export function actionDescription(item: Wire): string | undefined {
  let value: unknown;
  switch (item.type?.toLowerCase()) {
    case "tool_use":
      if (["Bash", "Agent", "Task", "Monitor"].includes(item.name)) value = item.input?.description;
      break;
    case "commandexecution":
      value = item.description;
      break;
    case "dynamictoolcall":
    case "mcptoolcall":
      if (browserCall(item)) value = item.arguments?.title;
  }
  if (typeof value !== "string" || /[\r\n\x00-\x08\x0b-\x1f]/u.test(value)) return;
  const text = value.trim().replace(/\s+/gu, " ");
  // Ignore descriptions that repeat the executable input, even with a prefix.
  const raw = item.input?.command ?? item.arguments?.code ?? item.command;
  const command = Array.isArray(raw) ? raw.at(-1) : raw;
  if (
    !text ||
    (typeof command === "string" && command.trim() && text.includes(command.trim())) ||
    /(?:Bearer\s+|(?:password|token|api[_-]?key)\s*[:=]|(?:^|\s)\/(?:Users|home|private|root)\/)/i.test(
      text,
    )
  )
    return;
  return text.length > 160 ? text.slice(0, 159) + "…" : text;
}

function runningCommand(command: unknown, completed: boolean): string | undefined {
  const label = commandLabel(command);
  if (label === "Запуск команды") return;
  if (completed) return label;
  const running: Record<string, string> = {
    "Запуск тестов": "Запускаю тесты",
    "Сборка проекта": "Собираю проект",
    "Поиск в проекте": "Ищу в проекте",
    "Проверка изменений": "Проверяю изменения",
  };
  return running[label];
}

export function codexActivity(item: Wire, completed: boolean, work?: LiveWork): string | undefined {
  const description = actionDescription(item);
  if (description) return description;
  switch (item.type?.toLowerCase()) {
    case "reasoning":
      return summaryTitle((item.summary_text ?? item.summary)?.at(-1));
    case "commandexecution": {
      const actions = item.commandActions ?? item.parsed_cmd ?? [];
      if (actions.some((a: Wire) => a.type === "search")) return "Ищу в проекте";
      if (actions.some((a: Wire) => a.type === "read")) return "Изучаю файлы";
      if (actions.some((a: Wire) => ["list_files", "listFiles"].includes(a.type)))
        return "Изучаю структуру проекта";
      return (
        runningCommand(item.command, completed) ||
        (completed ? "Изучаю результат команды" : work?.pendingHeading || "Выполняю команду")
      );
    }
    case "filechange":
      return completed ? "Проверяю изменения" : "Вношу изменения";
    case "extension":
      if (item.kind === "web.search")
        return completed ? "Изучаю результаты поиска" : "Ищу в интернете";
      if (item.kind === "clock.sleep") return completed ? "Продолжаю работу" : "Жду";
      break;
    case "plan":
      return completed ? "Продолжаю работу" : "Составляю план";
    case "sleep":
      return completed ? "Продолжаю работу" : "Жду";
    case "imagegeneration":
      return completed ? "Проверяю изображение" : "Создаю изображение";
    case "subagentactivity":
    case "collabagenttoolcall":
      return completed ? "Изучаю результат" : "Работаю с агентом";
    case "enteredreviewmode":
      return "Проверяю изменения";
    case "websearch":
      return completed ? "Изучаю результаты поиска" : "Ищу в интернете";
    case "imageview":
      return "Рассматриваю изображение";
    case "dynamictoolcall":
    case "mcptoolcall":
      if (browserCall(item)) return "Работаю в браузере";
      return completed ? "Изучаю результат" : "Работаю с инструментом";
    case "contextcompaction":
      return completed ? "Продолжаю работу" : "Сжимаю контекст";
  }
}

export function claudeActivity(block: Wire): string | undefined {
  if (block?.type === "thinking") return "Думаю";
  if (block?.type !== "tool_use") return;
  const description = actionDescription(block);
  if (description) return description;
  switch (block.name) {
    case "Read":
      return "Изучаю файлы";
    case "Grep":
    case "Glob":
      return "Ищу в проекте";
    case "Edit":
    case "Write":
      return "Вношу изменения";
    case "Bash":
      return runningCommand(block.input?.command, false) || "Выполняю команду";
    case "Agent":
    case "Task":
      return "Работаю с агентом";
    case "Monitor":
      return "Отслеживаю изменения";
    case "WebSearch":
      return "Ищу в интернете";
    case "WebFetch":
      return "Читаю страницу";
    default:
      return "Работаю с инструментом";
  }
}
