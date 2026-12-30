import { execFile } from "node:child_process";
import { resolve, sep } from "node:path";
import { promisify } from "node:util";
import { validAccess } from "../../shared/access-modes.ts";
import { claudeEnvironment } from "./claude-account.ts";
import type { Options, PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import type { AccessMode, InputQuestion, Wire } from "../../shared/types.ts";
import type { Questions } from "../codex/codex-input.ts";
import { msg } from "../../shared/i18n/text.ts";

export type AskPerson = (
  title: string,
  detail: string,
  signal: AbortSignal,
  id: string,
) => boolean | Promise<boolean>;

export async function claudeOptions(
  cwd: string,
  mode: AccessMode,
  ask: AskPerson,
  questions?: Questions,
  files?: string,
) {
  const permissionMode = (
    { ask: "default", edit: "acceptEdits", auto: "auto", full: "bypassPermissions" } as const
  )[mode];
  if (!validAccess(mode)) throw Error(msg("Unknown Claude mode"));
  const { stdout } = await promisify(execFile)("/usr/bin/which", ["claude"]);
  const env = claudeEnvironment();

  return {
    cwd,
    env,
    pathToClaudeCodeExecutable: stdout.trim(),
    systemPrompt: { type: "preset", preset: "claude_code" },
    includePartialMessages: true,
    settingSources: ["user", "project", "local"],
    tools: { type: "preset", preset: "claude_code" },
    permissionMode,
    ...(mode === "full" ? { allowDangerouslySkipPermissions: true } : {}),
    onElicitation: async (request, { signal }) => {
      const schema: Wire = request.requestedSchema;
      const fields: [string, Wire][] = Object.entries(schema?.properties ?? {});
      if (
        !questions ||
        signal.aborted ||
        request.mode === "url" ||
        schema?.type !== "object" ||
        !fields.length ||
        fields.some(
          ([, v]) =>
            v?.type !== "string" ||
            v.format ||
            v.pattern ||
            (v.enum &&
              (!Array.isArray(v.enum) || v.enum.some((x: unknown) => typeof x !== "string"))),
        )
      ) {
        return { action: "cancel" };
      }
      const key = Symbol(),
        cancel = () => questions.cancel(key);
      signal.addEventListener("abort", cancel, { once: true });
      try {
        const { answers } = await questions.ask(key, {
          questions: fields.map(([name, v], i) => ({
            id: String(i),
            header: "MCP · " + request.serverName,
            question: request.message + " · " + (v.title || name),
            options: v.enum?.map((label: string) => ({ label })),
          })),
        });
        const content = Object.create(null);
        for (const [i, [name, v]] of fields.entries()) {
          const value = answers[i]?.answers[0];
          if (
            !value ||
            (v.enum && !v.enum.includes(value)) ||
            value.length < v.minLength ||
            value.length > v.maxLength
          )
            return { action: "cancel" };
          content[name] = value;
        }
        return { action: "accept", content };
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    },
    canUseTool: async (name, input, { signal, toolUseID }) => {
      if (name === "AskUserQuestion") {
        const denied: PermissionResult = { behavior: "deny", message: "The question was skipped." };
        if (!questions || signal?.aborted || !Array.isArray(input.questions)) return denied;
        const key = Symbol(),
          cancel = () => questions.cancel(key);
        const list: (InputQuestion & { id: string })[] = input.questions.map((q: Wire, i) => ({
          ...q,
          id: String(i),
        }));
        signal?.addEventListener("abort", cancel, { once: true });
        try {
          const { answers } = await questions.ask(key, { questions: list });
          if (!list.length || list.some((q) => !answers[q.id])) return denied;
          return {
            behavior: "allow",
            updatedInput: {
              ...input,
              answers: Object.fromEntries(
                list.map((q) => [q.question, answers[q.id].answers.join(", ")]),
              ),
            },
          };
        } finally {
          signal?.removeEventListener("abort", cancel);
        }
      }
      // The person attached these files to this chat. Reading them needs no second consent.
      if (
        files &&
        name === "Read" &&
        typeof input.file_path === "string" &&
        resolve(input.file_path).startsWith(files + sep)
      )
        return { behavior: "allow", updatedInput: input };
      // If the SDK still asks in bypass mode, honor this explicit request for consent.
      if (
        await ask(
          "Claude Code · " + name,
          cwd + "\n" + JSON.stringify(input, null, 2),
          signal,
          toolUseID,
        )
      )
        return { behavior: "allow", updatedInput: input };
      return { behavior: "deny", message: "The action was not allowed in Forma." };
    },
  } satisfies Options;
}
