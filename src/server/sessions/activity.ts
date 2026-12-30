import type { LiveWork, Wire } from "../../shared/types.ts";
import { msg } from "../../shared/i18n/text.ts";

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
    return (
      JSON.parse(match[1]).replace(/\s+/gu, " ").trim().slice(0, 160) || msg("Use the browser")
    );
  } catch {
    return;
  }
}

export function browserCall(item: Wire): boolean {
  return item.server === "cua_repl" || item.tool === "mcp__cua_repl__js";
}

export const runCommand = msg("Run a command");
const running: Record<string, string> = {
  [msg("Run tests")]: msg("Running tests"),
  [msg("Build the project")]: msg("Building the project"),
  [msg("Search the project")]: msg("Searching the project"),
  [msg("Review changes")]: msg("Reviewing changes"),
};

// Classify common commands locally. Do not copy shell text or arguments.
export function commandLabel(command: unknown): string {
  if (Array.isArray(command)) command = command.at(-1);
  const line =
    typeof command === "string"
      ? command.trimStart().replace(/^(?:cd [^;&|\n]+?\s*&&\s*)/, "")
      : "";
  if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?test|node --test|pytest|go test|cargo test)\b/.test(line))
    return msg("Run tests");
  if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?build|go build|cargo build)\b/.test(line))
    return msg("Build the project");
  if (/^(?:rg|grep|find)\s/.test(line)) return msg("Search the project");
  if (/^git (?:diff|status)\b/.test(line)) return msg("Review changes");
  return runCommand;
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
  if (label === runCommand) return;
  if (completed) return label;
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
      if (actions.some((a: Wire) => a.type === "search")) return msg("Searching the project");
      if (actions.some((a: Wire) => a.type === "read")) return msg("Reading files");
      if (actions.some((a: Wire) => ["list_files", "listFiles"].includes(a.type)))
        return msg("Exploring the project structure");
      return (
        runningCommand(item.command, completed) ||
        (completed
          ? msg("Reviewing the command output")
          : work?.pendingHeading || msg("Running a command"))
      );
    }
    case "filechange":
      return completed ? msg("Reviewing changes") : msg("Making changes");
    case "extension":
      if (item.kind === "web.search")
        return completed ? msg("Reviewing the search results") : msg("Searching the web");
      if (item.kind === "clock.sleep") return completed ? msg("Continuing") : msg("Waiting");
      break;
    case "plan":
      return completed ? msg("Continuing") : msg("Making a plan");
    case "sleep":
      return completed ? msg("Continuing") : msg("Waiting");
    case "imagegeneration":
      return completed ? msg("Checking the image") : msg("Creating an image");
    case "subagentactivity":
    case "collabagenttoolcall":
      return completed ? msg("Reviewing the result") : msg("Working with a subagent");
    case "enteredreviewmode":
      return msg("Reviewing changes");
    case "websearch":
      return completed ? msg("Reviewing the search results") : msg("Searching the web");
    case "imageview":
      return msg("Looking at an image");
    case "dynamictoolcall":
    case "mcptoolcall":
      if (browserCall(item)) return msg("Using the browser");
      return completed ? msg("Reviewing the result") : msg("Using a tool");
    case "contextcompaction":
      return completed ? msg("Continuing") : msg("Compacting context");
  }
}

export function claudeActivity(block: Wire): string | undefined {
  if (block?.type === "thinking") return msg("Thinking");
  if (block?.type !== "tool_use") return;
  const description = actionDescription(block);
  if (description) return description;
  switch (block.name) {
    case "Read":
      return msg("Reading files");
    case "Grep":
    case "Glob":
      return msg("Searching the project");
    case "Edit":
    case "Write":
      return msg("Making changes");
    case "Bash":
      return runningCommand(block.input?.command, false) || msg("Running a command");
    case "Agent":
    case "Task":
      return msg("Working with a subagent");
    case "Monitor":
      return msg("Watching for changes");
    case "WebSearch":
      return msg("Searching the web");
    case "WebFetch":
      return msg("Reading a web page");
    default:
      return msg("Using a tool");
  }
}
